import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import {resealSimulatedExport} from '../../scripts/clinics/private-dossier.ts';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';
import type {planSimulatedGitObjects} from '../../scripts/clinics/plan-simulated-git-objects.ts';

// Shared synthetic fixture for H31.2/H31.3. Native Git is used only to build a throwaway local
// repository in a temp directory so object identifiers are the real ones; nothing is fetched.
export const now=new Date('2026-11-29T12:00:00Z');
export const operationId='12345678-1234-4234-8234-123456789abc';
export const MARKERS={
 name:'PRIVATE_MARKER_INFORMANT_NAME',email:'PRIVATE_MARKER_INFORMANT@example.invalid',phone:'PRIVATE_MARKER_INFORMANT_PHONE',
 note:'PRIVATE_MARKER_EDITOR_NOTE',raw:'PRIVATE_MARKER_RAW_EVIDENCE',privateField:'PRIVATE_MARKER_PRIVATE_FIELD_VALUE',
 query:'PRIVATE_MARKER_QUERY_TOKEN',credential:'PRIVATE_MARKER_CREDENTIAL'
} as const;
export const markerValues=Object.values(MARKERS);
export const containsMarker=(text:string)=>markerValues.some(m=>text.includes(m))||/PRIVATE_MARKER/.test(text);

export const anchor:BranchAnchor={slug:'sede',name:'Clínica de prueba',zone:'Centro',address:'Calle de prueba',phones:['2222-1111'],branchUrls:['https://sede.example.org/']};
export const other:BranchAnchor={slug:'otra',name:'Otra sede',zone:'Zona',address:'Calle otra',phones:['2222-1112'],branchUrls:['https://otra.example.org/']};
// A valid, strictly parseable clinic record (CRLF, comments and Markdown body kept byte for byte).
export const clinicText=['---','id: 1','nombre: Clínica de prueba','provincia: San José','zona: Centro','direccion: Calle de prueba','telefono1: "2222-1111"',
 'horarioTexto: Por confirmar','categoriaHorario: Horario normal','emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false',
 'slug: sede','estado: pendiente','copyDiferenciador: Texto público','latitude: 9.93','longitude: -84.08',
 'web: "https://old.example.org/" # conservar comentario','facebook: ""','instagram: ""','---','','Cuerpo público','---',''].join('\r\n');
export const clinicBytes=new TextEncoder().encode(clinicText);

export const otherBytes=new TextEncoder().encode(clinicText
 .replace('id: 1','id: 2').replace('Clínica de prueba',other.name).replace('zona: Centro','zona: Zona')
 .replace('Calle de prueba',other.address).replace('slug: sede','slug: otra'));

// H34 (H33-01): the baseline below is exactly the record in `clinicBytes` (phone, province and
// location included), as a bound dossier now verifies it against the snapshot bytes. The observed
// entity reports another province and a point ~800 m away, so both stay private review candidates.
export async function engineResult(branch=anchor,editorialSnapshot?:GitInput['snapshot']){
 const url=branch.branchUrls[0];
 const entity={'@type':'VeterinaryCare',name:branch.name,address:{addressLocality:branch.zone,streetAddress:branch.address,addressRegion:'Heredia'},
  telephone:'2222-9999',url,sameAs:['https://facebook.com/'+branch.slug+'-oficial','https://instagram.com/'+branch.slug+'.oficial'],
  contactPoint:[{'@type':'ContactPoint',contactType:'WhatsApp',telephone:'8888-1111'}],geo:{'@type':'GeoCoordinates',latitude:9.9341,longitude:-84.0877}};
 return simulateClinic({target:branch.slug,catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),
  currentPhone:{current:branch.phones[0]},currentAdditionalContacts:{whatsapp:{current:''}},currentWeb:{current:'https://old.example.org/',candidateSourceIds:['s1']},
  currentSocials:{facebook:{current:''},instagram:{current:''}},currentLocation:{current:{lat:9.93,lng:-84.08}},currentIdentity:{provincia:{current:'San José'},zona:{current:'Centro'}},editorialSnapshot,now},
  async u=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))}));
}

export type GitInput=Parameters<typeof planSimulatedGitObjects>[0];
/** Builds a throwaway repository whose base commit holds the clinic file, an unrelated
 * clinic, a sidecar-like file and a name that sorts next to the clinic directory. */
export function withGit<T>(fn:(base:{snapshot:GitInput['snapshot'];baseCommitBytes:Buffer;baseEntries:GitInput['baseEntries'];hash:(bytes:Uint8Array)=>string;git:(args:string[],input?:string|Uint8Array)=>string})=>T):T{
 const dir=mkdtempSync(join(tmpdir(),'vet24-h31-'));
 const git=(args:string[],input?:string|Uint8Array)=>execFileSync('git',['-C',dir,...args],{input,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
 let async=false;
 try{
  git(['init','--quiet','--object-format=sha1']);
  const leaf=(bytes:string|Uint8Array)=>git(['hash-object','-w','--stdin'],bytes);
  const path='src/content/clinicas/sede.md';
  const entries:GitInput['baseEntries']=[{path,mode:'100644',sha:leaf(clinicBytes)},{path:'src/content/clinicas/otra.md',mode:'100644',sha:leaf(otherBytes)},
   {path:'src/content/clinicas.json',mode:'100644',sha:leaf('prefix sort')},{path:'research/clinics/sede.json',mode:'100644',sha:leaf('existing public sidecar')}];
  git(['read-tree','--empty']);
  git(['update-index','--index-info'],entries.map(e=>e.mode+' '+e.sha+'\t'+e.path+'\n').join(''));
  const root=git(['write-tree']);
  const baseCommitBytes=Buffer.from('tree '+root+'\nauthor Fixture <fixture@example.invalid> 0 +0000\ncommitter Fixture <fixture@example.invalid> 0 +0000\n\nFixture\n');
  const baseCommit=git(['hash-object','-t','commit','-w','--stdin'],baseCommitBytes);
  const hash=(bytes:Uint8Array)=>createHash('sha1').update('blob '+bytes.byteLength+'\0').update(bytes).digest('hex');
  const result=fn({snapshot:{slug:'sede',baseCommit,blobSha:entries[0].sha},baseCommitBytes,baseEntries:entries,hash,git});
  // H36: an async callback keeps the repository until it settles.
  if(result instanceof Promise){async=true;return result.finally(()=>rmSync(dir,{recursive:true,force:true})) as T;}
  return result;
 }finally{if(!async)rmSync(dir,{recursive:true,force:true});}
}


/** H36: edits a keyed export and re-signs it with the FIXTURE key, so a test reaches the semantic
 * validation behind the MAC. (The legacy unsigned envelope is no longer restorable: H35-04.) */
export async function resealedExport(serialized:string,edit:(x:any)=>void=()=>{}):Promise<string>{
 const x=JSON.parse(serialized);
 edit(x);
 return resealSimulatedExport(x);
}
