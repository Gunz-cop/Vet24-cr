#!/usr/bin/env node
// H34 — campaña de mutación sobre las guardas corregidas (H33-01..H33-09).
//
// Uso: node docs/admin/auditorias/h34-mutacion.mjs <raíz-de-un-worktree-aislado> [--full-on-survivor]
//
// Cada mutante es una sustitución literal que DEBE aplicar exactamente una vez
// (si no aplica o aplica más de una vez, la campaña falla: así se evita el caso
// M08 de H33, «el patrón no aplicó»). Se ejecutan las pruebas objetivo del
// mutante; un código de salida distinto de 0 lo mata. Con --full-on-survivor, un
// superviviente se reintenta contra toda la suite unitaria antes de declararlo.
// El archivo se restaura siempre. No hay red, Git ni D1.
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const root=process.argv[2];
const fullOnSurvivor=process.argv.includes('--full-on-survivor');
if(!root)throw Error('usage: h34-mutacion.mjs <worktree-root> [--full-on-survivor]');

const T={
 dossier:['h34-correcciones','h31-expediente-privado','h31-flujo-editorial','h31-frontera-marcadores','h32-identidad'],
 freeze:['h34-correcciones','h30-congelacion','h30-ensayo-escala'],
 coverage:['h34-correcciones','h29-consolidated-coverage','clinic-batch-simulation','clinic-interrupted-run'],
 acquire:['h34-correcciones','clinic-acquisition','branch-identity','clinic-simulation'],
 schedule:['h34-correcciones','h29-schedule','h32-horarios'],
 provinces:['h34-correcciones','provinces','h29-region-location','agent-markdown'],
};
const PD='scripts/clinics/private-dossier.ts',EB='scripts/clinics/editorial-baseline.ts',BR='scripts/clinics/editorial-bridge.ts',
 EF='scripts/clinics/evaluation-freeze.ts',CC='scripts/clinics/consolidated-coverage.ts',LG='scripts/clinics/link-semantic-gate.ts',
 AQ='scripts/clinics/acquire-source.ts',SC='scripts/clinics/schedule-candidate-review.ts',FV='scripts/clinics/field-values.ts';

/** [id, hallazgo, archivo, buscar, reemplazar, pruebas, equivalente?] — `equivalente` es la justificación
 * de un mutante que no cambia el comportamiento observable; sobrevivir es entonces lo esperado. */
const mutants=[
 // H33-09: los tres supervivientes de H33, recreados con su definición publicada.
 ['M07','H33-09',CC,"const outcome=(s:Slot):Slot=>runStatus?{action:'keep',reason:'run_interrupted',candidateCount:0}:s;","const outcome=(s:Slot):Slot=>s;",T.coverage],
 ['M11','H33-09',PD,"if(interrupted)return {appended:0,skippedNotAllowed:0};","",T.dossier],
 ['M15','H33-09',EF,"return key?mac(key,FREEZE_DOMAINS.manifest,m)","return key?mac(key,FREEZE_DOMAINS.reference,m)",T.freeze],
 ['M15b','H33-09',EF,":domainSha(FREEZE_DOMAINS.manifest,canonical(m));",":domainSha(FREEZE_DOMAINS.publicReference,canonical(m));",T.freeze],
 // H33-01: línea base contra los bytes auténticos.
 ['B01','H33-01',PD,"if(baselineMismatches(verification.baseline,derived.values).length)throw new DossierError('baseline_mismatch');","",T.dossier],
 ['B02','H33-01',PD,"if(derived.status!=='derived')throw new DossierError('baseline_unverified');","",T.dossier],
 ['B03','H33-01',PD,"!Object.hasOwn(verification.baseline,e.field))throw new DossierError('baseline_unverified');","false)throw new DossierError('baseline_unverified');",T.dossier],
 ['B04','H33-01',PD,"equivalentValue(c.field,declared.current,c.value)&&!declared.protected)","equivalentValue(c.field,declared.current,c.value)&&false)",T.dossier],
 ['B05','H33-01',EB,"if(gitBlobSha(source)!==snapshot.blobSha)return","if(false)return",T.dossier],
 ['B06','H33-01',EB,"if(!c||c.slug!==snapshot.slug)return","if(!c)return",T.dossier],
 ['B07','H33-01',EB,"a[0]===b[0]&&a[1]===b[1]","a[0]===b[0]",T.dossier],
 // Equivalente declarado: canonicalFieldValue devuelve null para '' y un '' en ubicacion no da dos coordenadas,
 // así que sin la guarda el resultado es el mismo (false). Se conserva la guarda como claridad, no como control.
 ['B08','H33-01',EB," if(!declared||!actual)return false;\n","",T.dossier,'canonicalFieldValue(f,\'\')===null y \'\'.split(\',\') tiene longitud 1: sameValue ya devuelve false'],
 ['B09','H33-01',PD,"if(!verification||!plain(verification)||!plain(verification.baseline))throw new DossierError('baseline_unverified');","if(!verification)return {appended:0,skippedNotAllowed:0};",T.dossier],
 // H33-02b: invalidación de aprobaciones por evidencia negativa posterior.
 ['I01','H33-02b',PD,"state.set(candidateId,'invalidated');","void 0;",T.dossier],
 ['I02','H33-02b',PD,"if(current==='approve'&&c&&c.field===e.field&&","if(c&&c.field===e.field&&",T.dossier],
 ['I03','H33-02b',PD,"e.values.some(v=>equivalentValue(c.field,v,c.value))","true",T.dossier],
 ['I04','H33-02b',PD,"if(current==='approve'&&c&&c.field===e.field&&","if(current==='approve'&&c&&",T.dossier],
 ['I05','H33-02b',BR,"invalidated?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:","false?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:",T.dossier],
 ['I06','H33-02b',BR,"if(negative(d))entries.push(","if(false)entries.push(",T.dossier],
 ['I07','H33-02b',BR,"const values=reason==='retired_value'?b.retired:b.current?[b.current]:[];","const values=b.current?[b.current]:[];",T.dossier],
 // H33-02a: hallazgos negativos sin candidato en la cobertura.
 ['C01','H33-02a',CC,"else if((negativeFindingReasons as readonly string[]).includes(s.reason)){","else if(false){",T.coverage],
 ['C02','H33-02a',CC,"export const negativeFindingReasons=['retired_link','shortener_review_required'] as const;","export const negativeFindingReasons=['retired_link'] as const;",T.coverage],
 // H33-03: el reloj solo avanza con operaciones aceptadas; la caducidad observada es irreversible.
 ['K01','H33-03',PD,"   if(pendingTime!==null)lastTime=Math.max(lastTime??pendingTime,pendingTime);\n","",T.dossier],
 ['K02','H33-03',PD,"  return pendingTime=now.getTime();","  lastTime=now.getTime();return pendingTime=now.getTime();",T.dossier],
 ['K03','H33-03',PD,"const expired=(d:Dossier,now:number)=>expiredSeen.has(d.dossierId)||","const expired=(d:Dossier,now:number)=>",T.dossier],
 ['K04','H33-03',PD,"  if(expiredSeen.has(d.dossierId))throw new DossierError('dossier_expired');\n","",T.dossier],
 ['K05','H33-03',PD,"{expiredSeen.add(d.dossierId);throw","{throw",T.dossier],
 // H33-04: muestra, compromiso del pool, semilla, HMAC, dominios, clave.
 ['F01','H33-04',EF,"new Set(key).size>=16","true",T.freeze],
 ['F02','H33-04',EF,"key.byteLength===FREEZE_KEY_BYTES&&","key.byteLength>=16&&",T.freeze],
 ['F03','H33-04',EF,"if(committedPool!==undefined&&committedPool!==pool)throw Error('pool_commitment_mismatch');","",T.freeze],
 ['F04','H33-04',EF,"if(seedFingerprint(evidence.seed)!==selection.seedFingerprint)issues.add('seed_mismatch');","if(false)issues.add('seed_mismatch');",T.freeze],
 ['F05','H33-04',EF,"else if(poolCommitment(evidence.pool)!==selection.poolCommitment)issues.add('pool_mismatch');","else if(false)issues.add('pool_mismatch');",T.freeze],
 ['F06','H33-04',EF,"if(shape(expected)!==shape(manifest))issues.add('selection_mismatch');else","if(false)issues.add('selection_mismatch');else",T.freeze],
 ['F07','H33-04',EF,"if(!evidence||typeof evidence.seed!=='string'||!Array.isArray(evidence.pool))issues.add('selection_unverified');","if(!evidence||typeof evidence.seed!=='string'||!Array.isArray(evidence.pool)){}",T.freeze],
 ['F08','H33-04',EF,"export const seedFingerprint=(seed:string)=>domainSha(FREEZE_DOMAINS.seed,seed);","export const seedFingerprint=(seed:string)=>domainSha(FREEZE_DOMAINS.rank,seed);",T.freeze],
 ['F09','H33-04',EF,"canonical(candidates.filter(c=>!tuning.has(c.slug)).map(c=>[c.slug,c.stratum])","canonical(candidates.map(c=>[c.slug,c.stratum])",T.freeze],
 ['F10','H33-04',EF,"return key&&e.holdout?mac(key,FREEZE_DOMAINS.reference,","return key&&e.holdout?mac(key,FREEZE_DOMAINS.manifest,",T.freeze],
 ['F11','H33-04',EF,".map(c=>[c.slug,c.stratum]).sort(",".map(c=>[c.slug]).sort(",T.freeze],
 // H33-05: puerta semántica de enlaces por campo.
 ['S01','H33-05',LG,"if(listed(MESSAGING,host,path))return 'messaging_link';","",T.dossier],
 ['S02','H33-05',LG,"if(/@/.test(path)||/^\\/?mailto:/i.test(path))return 'email_in_path';","",T.dossier],
 ['S03','H33-05',LG,"if(phoneLike(path))return 'phone_in_path';","",T.dossier],
 ['S04','H33-05',LG,"if(listed(MAPS,host,path))return 'map_listing';","",T.dossier],
 ['S05','H33-05',LG,"if(listed(DOCUMENTS,host,path))return 'document_or_file';","",T.dossier],
 ['S06','H33-05',LG,"if(listed(SOCIAL,host,path))return 'wrong_platform';","",T.dossier],
 ['S07','H33-05',LG,"if(!platform.some(p=>under(host,p)))return 'wrong_platform';","",T.dossier],
 ['S08','H33-05',LG,"if(nonProfile.includes(first))return 'not_a_profile';","",T.dossier],
 ['S09','H33-05',LG,"if(/private[-_]?marker/i.test(decoded(value)))return 'private_marker';","",T.dossier],
 ['S10','H33-05',LG,"\\d{4}[\\s._-]?\\d{4}(?!\\d)/","\\d{4}[\\s._-]?\\d{4}/",T.dossier],
 ['S11','H33-05',PD,"return linkSemanticIssue(field,value)===null;","return true;",T.dossier],
 ['S12','H33-05',LG,"if(under(host,'google.com')&&/^\\/(?:maps|url)(?:\\/|$)/i.test(path))return 'map_listing';","",T.dossier],
 // H33-06: abstención ante señales secundarias compartidas con otra sede.
 ['H01','H33-06',AQ,"if(acceptedEntity&&hybridWithOtherSede(acceptedEntity,found,target,catalog))","if(false)",T.acquire],
 ['H02','H33-06',AQ,"||(accepted.geo!==undefined&&other.geo!==undefined&&near(accepted.geo,other.geo))","",T.acquire],
 ['H03','H33-06',AQ,"[...secondaryKeys(other)].some(k=>mine.has(k))||","",T.acquire],
 ['H04','H33-06',AQ,"catalog.some(b=>b.slug!==target&&resolveBranchIdentity(","catalog.some(b=>(",T.acquire],
 // H33-07 y H33-08: horarios.
 ['SC01','H33-07',SC,"const retiredNormal=(retired??[]).map(normalizedDay);","const retiredNormal=(retired??[]);",T.schedule],
 ['SC02','H33-08',SC,"if(typeof review.baselineDigest!=='string'||review.baselineDigest!==scheduleBaselineDigest(next))throw Error('baseline_mismatch');","",T.schedule],
 ['SC03','H33-08',SC,"  if(!isDeepStrictEqual(d.current,next.days[i]))throw Error('baseline_mismatch');\n","",T.schedule],
 ['SC04','H33-08',SC,"  if(!isDeepStrictEqual(e.decision.current,next.exceptions.find(x=>x.date===date)?.day??null))throw Error('baseline_mismatch');\n","",T.schedule],
 // Bloque 1: provincias con fuente única.
 ['P01','Bloque 1',FV,"export const PROVINCES = publishedProvinces.map(p=>p.nombre)","export const PROVINCES = publishedProvinces.slice(1).map(p=>p.nombre)",T.provinces],
];

const run=(files)=>spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',maxBuffer:64<<20,timeout:900_000});
const testFiles=(names)=>names.map(n=>join('tests/unit',n+'.test.ts'));
const allUnit=()=>spawnSync('sh',['-c','ls tests/unit/*.test.ts'],{cwd:root,encoding:'utf8'}).stdout.trim().split('\n');
const count=(hay,needle)=>hay.split(needle).length-1;

// Línea base: cada conjunto de pruebas pasa sin mutar.
for(const [name,set] of Object.entries(T)){
 const r=run(testFiles(set));
 if(r.status!==0)throw Error('baseline_failed:'+name+'\n'+r.stdout.slice(-3000));
}
const results=[];
for(const [id,finding,file,find,replace,set,equivalent] of mutants){
 const path=join(root,file),original=readFileSync(path,'utf8');
 const n=count(original,find);
 if(n!==1){results.push({id,finding,file,verdict:'not_applied',matches:n});console.log(id,'NOT_APPLIED',n);continue;}
 writeFileSync(path,original.replace(find,()=>replace));
 try{
  let r=run(testFiles(set)),scope='targeted';
  if(r.status===0&&fullOnSurvivor){r=run(allUnit());scope='full_unit';}
  const failed=[...(r.stdout??'').matchAll(/^✖ (.+?) \(\d/gm)].map(m=>m[1]).filter((v,i,a)=>a.indexOf(v)===i).slice(0,3);
  const verdict=r.status===0?(equivalent?'equivalent':'survived'):'killed';
  results.push({id,finding,file,verdict,scope,killedBy:failed,...(equivalent?{equivalence:equivalent}:{})});
  console.log(id,verdict.toUpperCase(),scope,failed[0]??'');
 }finally{writeFileSync(path,original);}
}
const summary={total:results.length,killed:results.filter(r=>r.verdict==='killed').length,
 equivalent:results.filter(r=>r.verdict==='equivalent').map(r=>r.id),
 survived:results.filter(r=>r.verdict==='survived').map(r=>r.id),notApplied:results.filter(r=>r.verdict==='not_applied').map(r=>r.id)};
console.log(JSON.stringify(summary));
writeFileSync(join(root,'h34-mutacion-resultado.json'),JSON.stringify({node:process.version,summary,results},null,1)+'\n');
process.exit(summary.survived.length||summary.notApplied.length?1:0);
