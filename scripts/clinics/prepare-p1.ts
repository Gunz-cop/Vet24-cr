import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectClinicDocument, type ClinicRecord } from './clinic-frontmatter.ts';
import { canonicalFieldValue } from './field-values.ts';

export const pilotSlugs=[
  'atlantic-vet-guapiles','hospital-vet-drs-chacon-guadalupe','hospital-vet-medical-care-heredia',
  'pets-plus-gravilias-desamparados','pets-plus-san-antonio-belen','veterinaria-gocha-santo-domingo'
] as const;
type RecordRef={path:string;fileSlug:string;gitBlob:string;rawSha256:string;recordSha256:string};
type RecordInfo={ref:RecordRef;clinic:ClinicRecord|null;issueCodes:string[]};
const phones=['telefono1','telefono2','whatsapp'] as const;
const links=['web','facebook','instagram'] as const;
function phoneKeys(c:ClinicRecord):string[]{
  return [...new Set(phones.map(f=>canonicalFieldValue(f,c[f])).filter((v):v is string=>v!==null))];
}
function hostKeys(c:ClinicRecord):string[]{
  // Web host is a collision hint only. Shared Facebook/Instagram hosts are not useful.
  const v=canonicalFieldValue('web',c.web);
  return v?[new URL(v).hostname.replace(/^www\./,'')]:[];
}
export function collisionPeers(target:string, records:readonly {slug:string;keys:readonly string[]}[]):string[]{
  const current=records.find(r=>r.slug===target);
  if(!current) return [];
  const keys=new Set(current.keys);
  return [...new Set(records.filter(r=>r.slug!==target&&r.keys.some(k=>keys.has(k))).map(r=>r.slug))].sort();
}
export function preparePilot(ref:string) {
  if(!ref||ref.startsWith('-'))throw new Error('Ref inválida');
  const inventory=JSON.parse(execFileSync(process.execPath,[
    fileURLToPath(new URL('./inventory-tree.mjs',import.meta.url)),ref,'--sha256'
  ],{encoding:'utf8',maxBuffer:16*1024*1024})) as {baselineCommit:string;clinicCount:number;evidenceCount:number;records:RecordRef[]};
  const records:RecordInfo[]=inventory.records.map(r=>{
    const inspected=inspectClinicDocument(r.path,execFileSync('git',['cat-file','blob',r.gitBlob],{maxBuffer:16*1024*1024}));
    return {ref:r,clinic:inspected.clinic,issueCodes:inspected.issues.map(i=>i.code+':'+i.field).sort()};
  });
  const parsed=records.filter(r=>r.clinic!==null);
  const phoneIndex=parsed.map(r=>({slug:r.ref.fileSlug,keys:phoneKeys(r.clinic!)}));
  const hostIndex=parsed.map(r=>({slug:r.ref.fileSlug,keys:hostKeys(r.clinic!)}));
  const sample=pilotSlugs.map(slug=>{
    const r=records.find(r=>r.ref.fileSlug===slug);
    if(!r)throw new Error('missing_pilot_record:'+slug);
    return {slug,path:r.ref.path,gitBlob:r.ref.gitBlob,rawSha256:r.ref.rawSha256,recordSha256:r.ref.recordSha256,
      parsed:r.clinic!==null,issueCodes:r.issueCodes,
      existingContactFields:r.clinic?[...phones,...links].filter(f=>!!r.clinic![f]):[],
      sharedPhoneWith:collisionPeers(slug,phoneIndex),sharedWebHostWith:collisionPeers(slug,hostIndex),
      identityStatus:'not_independently_reviewed'};
  });
  return {schemaVersion:1,scope:'historical-catalog-pilot-preparation-only',baselineCommit:inventory.baselineCommit,
    catalogCount:inventory.clinicCount,parsedCatalogCount:parsed.length,evidenceCount:inventory.evidenceCount,sampleCount:sample.length,sample};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  if(process.argv.length>3)throw new Error('Uso: node scripts/clinics/prepare-p1.ts [ref]');
  console.log(JSON.stringify(preparePilot(process.argv[2]??'HEAD'),null,2));
}
