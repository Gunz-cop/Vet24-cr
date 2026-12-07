#!/usr/bin/env node
// H36 — campaña de mutación H34 adaptada al contrato asíncrono F4.0 y ampliada con las guardas nuevas
// (H35-01..H35-05, registro de protecciones, revisiones/CAS, integridad, retroceso, frontera motor→runtime).
//
// Uso: node docs/admin/auditorias/h36-mutacion.mjs <raíz-de-un-worktree-aislado> [--full-on-survivor]
//
// Mismas reglas que h34-mutacion.mjs (que se conserva sin cambios): cada mutante es una sustitución
// literal que DEBE aplicar exactamente una vez; si no aplica o aplica más de una vez, la campaña
// falla. Se ejecutan las pruebas objetivo; un código de salida distinto de 0 lo mata. Con
// --full-on-survivor, un superviviente se reintenta contra toda la suite unitaria. El archivo se
// restaura siempre. No hay red, Git remoto ni D1.
//
// Correspondencia con H34: los mutantes conservan su id. Los que apuntaban a private-dossier.ts
// apuntan ahora a dossier/core.ts (reglas), dossier/service.ts (orquestación) o
// dossier/simulated.ts (adaptador). K01..K05 (H33-03, `expiredSeen`) se sustituyen por K01..K07
// sobre la semántica H35-02 (reloj aceptado y atestiguado); S12 (google.com) por G01..G06.
import {readFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';

const root=process.argv[2];
const fullOnSurvivor=process.argv.includes('--full-on-survivor');
// --only=ID1,ID2 ejecuta solo esos mutantes (reanudar una campaña interrumpida); el resumen indica el filtro.
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7).split(',');
if(!root)throw Error('usage: h36-mutacion.mjs <worktree-root> [--full-on-survivor] [--only=ID,...]');

const T={
 dossier:['h36-f4-0','h34-correcciones','h31-expediente-privado','h31-flujo-editorial','h31-frontera-marcadores','h32-identidad','auditoria-regresiones'],
 freeze:['h36-f4-0','h34-correcciones','h30-congelacion','h30-ensayo-escala'],
 coverage:['h34-correcciones','h29-consolidated-coverage','clinic-batch-simulation','clinic-interrupted-run'],
 acquire:['h34-correcciones','clinic-acquisition','branch-identity','clinic-simulation'],
 schedule:['h34-correcciones','h29-schedule','h32-horarios'],
 provinces:['h34-correcciones','provinces','h29-region-location','agent-markdown'],
 boundary:['h36-frontera-motor','h31-frontera-marcadores'],
};
const CO='scripts/clinics/dossier/core.ts',SV='scripts/clinics/dossier/service.ts',SM='scripts/clinics/dossier/simulated.ts',
 EB='scripts/clinics/editorial-baseline.ts',BR='scripts/clinics/editorial-bridge.ts',
 EF='scripts/clinics/evaluation-freeze.ts',CC='scripts/clinics/consolidated-coverage.ts',LG='scripts/clinics/link-semantic-gate.ts',
 AQ='scripts/clinics/acquire-source.ts',SC='scripts/clinics/schedule-candidate-review.ts',FV='scripts/clinics/field-values.ts',
 GB='scripts/admin/check-engine-boundary.mjs';

/** [id, hallazgo, archivo, buscar, reemplazar, pruebas, equivalente?] */
const mutants=[
 // H33-09: los tres supervivientes de H33, recreados con su definición publicada.
 ['M07','H33-09',CC,"const outcome=(s:Slot):Slot=>runStatus?{action:'keep',reason:'run_interrupted',candidateCount:0}:s;","const outcome=(s:Slot):Slot=>s;",T.coverage],
 ['M11','H33-09',CO,"if(i.interrupted)return {value:{appended:0,skippedNotAllowed:0,skippedCapacity:0},head:advance(i.head,i.reading),writes:[]};","",T.dossier],
 ['M15','H33-09',EF,"return key?mac(key,FREEZE_DOMAINS.manifest,m)","return key?mac(key,FREEZE_DOMAINS.reference,m)",T.freeze],
 ['M15b','H33-09',EF,":domainSha(FREEZE_DOMAINS.manifest,canonical(m));",":domainSha(FREEZE_DOMAINS.publicReference,canonical(m));",T.freeze],
 // H33-01: línea base contra los bytes auténticos.
 ['B01','H33-01',CO,"if(baselineMismatches(verification.baseline,derived.values).length)throw new DossierError('baseline_mismatch');","",T.dossier],
 ['B02','H33-01',CO,"if(derived.status!=='derived')throw new DossierError('baseline_unverified');","",T.dossier],
 ['B03','H33-01',CO,"for(const field of runFields)if(!Object.hasOwn(verification.baseline,field))throw","for(const field of runFields)if(false)throw",T.dossier],
 ['B04','H33-01',CO,"equivalentValue(c.field,declared.current,c.value)&&!declared.protected)","equivalentValue(c.field,declared.current,c.value)&&false)",T.dossier],
 ['B05','H33-01',EB,"if(gitBlobSha(source)!==snapshot.blobSha)return","if(false)return",T.dossier],
 ['B06','H33-01',EB,"if(!c||c.slug!==snapshot.slug)return","if(!c)return",T.dossier],
 ['B07','H33-01',EB,"a[0]===b[0]&&a[1]===b[1]","a[0]===b[0]",T.dossier],
 // Equivalente declarado: canonicalFieldValue devuelve null para '' y un '' en ubicacion no da dos coordenadas,
 // así que sin la guarda el resultado es el mismo (false). Se conserva la guarda como claridad, no como control.
 ['B08','H33-01',EB," if(!declared||!actual)return false;\n","",T.dossier,'canonicalFieldValue(f,\'\')===null y \'\'.split(\',\') tiene longitud 1: sameValue ya devuelve false'],
 ['B09','H33-01',CO,"if(!verification||!plain(verification)||!plain(verification.baseline))throw new DossierError('baseline_unverified');","if(!verification)return {value:{appended:0,skippedNotAllowed:0,skippedCapacity:0},head:i.head,writes:[]};",T.dossier],
 // H33-02b: invalidación de aprobaciones por evidencia negativa posterior.
 ['I01','H33-02b',CO,"if(current==='approve'&&c&&findingCovers(e,c))state.set(candidateId,'invalidated');","",T.dossier],
 ['I02','H33-02b',CO,"if(current==='approve'&&c&&findingCovers(e,c))","if(c&&findingCovers(e,c))",T.dossier],
 ['I03','H33-02b',CO,"f.values.some(v=>equivalentValue(c.field,v,c.value))","true",T.dossier],
 ['I04','H33-02b',CO," c.field===f.field&&(f.complete===false||"," (f.complete===false||",T.dossier],
 ['I05','H33-02b',BR,"invalidated?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:","false?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:",T.dossier],
 ['I06','H33-02b',BR,"if(negative(d))entries.push(","if(false)entries.push(",T.dossier],
 ['I07','H33-02b',BR,"const raw:unknown[]=reason==='retired_value'?(Array.isArray(b.retired)?b.retired:[]):b.current?[b.current]:[];","const raw:unknown[]=b.current?[b.current]:[];",T.dossier],
 // H33-02a: hallazgos negativos sin candidato en la cobertura.
 ['C01','H33-02a',CC,"else if((negativeFindingReasons as readonly string[]).includes(s.reason)){","else if(false){",T.coverage],
 ['C02','H33-02a',CC,"export const negativeFindingReasons=['retired_link','shortener_review_required'] as const;","export const negativeFindingReasons=['retired_link'] as const;",T.coverage],
 // H33-04: muestra, compromiso del pool, semilla, HMAC, dominios, clave.
 ['F01','H33-04',EF,"new Set(key).size>=16","true",T.freeze],
 ['F02','H33-04',EF,"key.byteLength===FREEZE_KEY_BYTES&&","key.byteLength>=16&&",T.freeze],
 ['F03','H33-04',EF,"if(committedPool!==undefined&&committedPool!==pool)throw Error('pool_commitment_mismatch');","",T.freeze],
 ['F04','H33-04',EF,"if(seedFingerprint(evidence.seed)!==selection.seedFingerprint)issues.add('seed_mismatch');","if(false)issues.add('seed_mismatch');",T.freeze],
 ['F05','H33-04',EF,"else if(poolCommitment(evidence.pool)!==selection.poolCommitment)issues.add('pool_mismatch');","else if(false)issues.add('pool_mismatch');",T.freeze],
 ['F06','H33-04',EF,"if(shape(expected.map(x=>({slug:x.c.slug,stratum:x.stratum,holdout:x.holdout})))!==shape(manifest.entries))issues.add('selection_mismatch');else","if(false)issues.add('selection_mismatch');else",T.freeze],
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
 ['S11','H33-05',CO,"return linkSemanticIssue(field,value)===null;","return true;",T.dossier],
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
 // H35-02: el reloj aceptado y atestiguado sustituye a `expiredSeen`; una operación rechazada no deja efectos.
 ['K01','H35-02',CO,"const lastTime=reading.attested?Math.max(head.lastTime??reading.t,reading.t):head.lastTime;","const lastTime=Math.max(head.lastTime??reading.t,reading.t);",T.dossier],
 ['K02','H35-02',CO,"export const expiredAtAcceptedClock=(d:Dossier,head:StoreHead)=>head.lastTime!==null&&Date.parse(d.retentionUntil)<=head.lastTime;","export const expiredAtAcceptedClock=(d:Dossier,head:StoreHead)=>false;",T.dossier,
  'admitClock exige t>=head.lastTime antes de assertLive, así que retentionUntil<=lastTime implica retentionUntil<=t y la comprobación siguiente lanza el mismo dossier_expired; la irreversibilidad la garantiza la monotonía (K04 la mata)'],
 ['K03','H35-02',CO," if(Date.parse(d.retentionUntil)<=t)throw new DossierError('dossier_expired');\n","",T.dossier],
 ['K04','H35-02',CO,"(head.lastTime!==null&&reading.t<head.lastTime))","false)",T.dossier],
 ['K05','H35-02',SM,"attested:attesting.has(role)})","attested:true})",T.dossier],
 // K06 reintroduce exactamente el defecto H35-02: una operación rechazada persiste su reloj.
 ['K06','H35-02',SV,"   const code=error instanceof DossierError?error.code:'internal_error';","   const code=error instanceof DossierError?error.code:'internal_error';\n   {const h=await storage.head();if(h&&requested instanceof Date){const n={...h.value,version:h.value.version+1,lastTime:Math.max(h.value.lastTime??0,requested.getTime())};await storage.commit({expectedVersion:h.value.version,head:{value:n,seal:await sealHead(n)},writes:[]});}}",T.dossier],
 ['K07','H35-02',CO," if(t<Date.parse(d.openedAt))throw new DossierError('invalid_clock');\n","",T.dossier],
 // H35-03: sin truncado; hallazgo incompleto cubre el campo; reserva y saturación.
 ['X01','H35-03',CO," if(saturated(d))return patch;\n","",T.dossier],
 ['X02','H35-03',BR," if(view.saturated)return {status:'blocked',reason:'dossier_saturated',privateOnlyApproved};\n","",T.dossier],
 ['X03','H35-03',CO,"c.field===f.field&&(f.complete===false||","c.field===f.field&&(",T.dossier],
 ['X04','H35-03',BR,"valid.length<=dossierLimits.maxFindingValues&&","",T.dossier],
 ['X05','H35-03',BR,"const complete=valid.length===new Set(raw).size&&","const complete=",T.dossier],
 ['X06','H35-03',CO,"const ordered=[...i.entries].sort((a,b)=>Number(plain(b)&&b.kind==='finding')-Number(plain(a)&&a.kind==='finding'));","const ordered=[...i.entries];",T.dossier],
 ['X07','H35-03',CO,"const capacity=dossierLimits.maxEntries+(clean.kind==='finding'?dossierLimits.findingReserve:0);","const capacity=dossierLimits.maxEntries;",T.dossier],
 ['X08','H35-03',CO,"   if(d.entries.length+pending.length>=dossierLimits.maxEntries+dossierLimits.findingReserve)throw new DossierError('entry_limit');\n","   if(d.entries.length+pending.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');\n",T.dossier],
 ['X09','H35-03',CO,"if(d.entries.length+pending.length>=dossierLimits.maxEntries){skippedCapacity++;continue;}","if(d.entries.length+pending.length>=dossierLimits.maxEntries)throw new DossierError('entry_limit');",T.dossier],
 // H35-04: sin restauración ordinaria sin integridad; retroceso solo con referencia externa.
 ['V01','H35-04',SV,"if(!h||!(await integrity.verify(INTEGRITY_DOMAINS.head,canonicalJson(h.value),h.seal)))","if(!h)",T.dossier],
 ['V02','H35-04',SV,"if(!(await integrity.verify(INTEGRITY_DOMAINS.row,canonicalJson(row.value),row.seal)))throw","if(false)throw",T.dossier],
 ['V03','H35-04',SV," if(d.dossierId!==dossierId)throw new DossierError('integrity_failure');\n","",T.dossier],
 ['V04','H35-04',SM," if(!(await integrity.verify(INTEGRITY_DOMAINS.export,text,mac)))throw new DossierError('invalid_snapshot');\n","",T.dossier],
 ['V05','H35-04',SM,"||raw.keyId!==integrity.keyId||","||",T.dossier],
 ['V06','H35-04',SM,"(ref.minVersion!==undefined&&head.version<ref.minVersion)||","",T.dossier],
 ['V07','H35-04',SM,"||(ref.minLastTime!==undefined&&(head.lastTime??-Infinity)<ref.minLastTime)","",T.dossier],
 ['V08','H35-04',SM,"verify:async(domain,data,tag)=>typeof tag==='string'&&","verify:async(domain,data,tag)=>true||",T.dossier],
 // Revisiones, precondiciones y compromiso atómico (diseño para D1).
 ['R01','F4.0',CO," if(precondition.expectedRevision!==d.revision)throw new DossierError('revision_conflict');\n","",T.dossier],
 ['R02','F4.0',CO,"   if(d.snapshot&&i.precondition===undefined)throw new DossierError('precondition_required');\n","",T.dossier],
 ['R03','F4.0',CO,"=>({...d,revision:d.revision+1,","=>({...d,revision:d.revision,",T.dossier],
 ['R04','F4.0',SM,"   if(headRow.value.version!==c.expectedVersion)return false;\n","",T.dossier],
 ['R05','F4.0',SM,"}else if(!current||current.value.revision!==write.expectedRevision)return false;","}else if(!current)return false;",T.dossier],
 ['R06','F4.0',SM,"if(current||[...map.values()].some(r=>r.value.slug===write.dossier.slug))return false;","if(current)return false;",T.dossier],
 ['R07','F4.0',SV,"for(let attempt=0;attempt<MAX_COMMIT_ATTEMPTS;attempt++)","for(let attempt=0;attempt<1;attempt++)",T.dossier],
 ['R08','F4.0',SV,"    const next:StoreHead={...p.head,version:head.version+1};","    const next:StoreHead={...p.head,version:head.version};",T.dossier],
 // H35 O-1: protecciones y retiros desde el registro, no solo desde el motor.
 ['O01','H35 O-1',CO,"  if(declared.protected!==known.protected)throw new DossierError('protection_mismatch');\n","",T.dossier],
 ['O02','H35 O-1',CO,"  if(known.retired.some(v=>!declared.retired.some(r=>typeof r==='string'&&equivalentValue(field,r,v))))throw new DossierError('retirement_mismatch');\n","",T.dossier],
 ['O03','H35 O-1',CO,"   if(registryRetires(i.registry,target.field,target.value))throw new DossierError('value_retired');\n","",T.dossier],
 ['O04','H35 O-1',CO,"  if(current==='approve'&&c&&registryRetires(registry,c.field,c.value))state.set(candidateId,'invalidated');\n","",T.dossier],
 ['O05','H35 O-1',CO," checkRunAgainstRegistry(verification?.baseline??{},i.registry,runFields);\n","",T.dossier],
 ['O06','H35 O-1',CO,"if(runFields.has(field)&&(known.protected||known.retired.length))throw","if(false)throw",T.dossier],
 // H35-01: el pool comprometido es el catálogo elegible; deriva explícita, exclusiones autorizadas, manipulación.
 ['PB01','H35-01',EF,"     issues.add(exact?'pool_drift':'pool_not_catalog');\n","",T.freeze],
 ['PB02','H35-01',EF,"poolBinding=exact?'explicit_drift':'unbound';","poolBinding='explicit_drift';",T.freeze],
 ['PB03','H35-01',EF,"[...declared.added].sort().join(',')===slugs(added)&&","",T.freeze],
 ['PB04','H35-01',EF," if(!validExclusions(exclusions,eligible))throw Error('invalid_exclusions');\n","",T.freeze],
 ['PB05','H35-01',EF,"raw.length>maxExclusions(eligible.length)","false",T.freeze],
 ['PB06','H35-01',EF,"poolCommitment(frozenCatalog)!==selection.catalogCommitment)issues.add('selection');","false)issues.add('selection');",T.freeze],
 ['PB07','H35-01',EF,"!tuning.has(c.slug)&&!out.has(c.slug)","!tuning.has(c.slug)",T.freeze],
 ['PB08','H35-01',EF,"if(!added.length&&!removed.length)poolBinding=","if(true)poolBinding=",T.freeze],
 // H35-05: familias de Google Maps, dominios regionales y g.page.
 ['G01','H35-05',LG," if(listed(GOOGLE_PLACES,host,path))return 'map_listing';\n","",T.dossier],
 ['G02','H35-05',LG," if(/^(?:maps|local)\\./.test(host)||['maps','local'].includes(first))return 'map_listing';\n","",T.dossier],
 ['G03','H35-05',LG," if(['url','search','webhp'].includes(first))return 'search_or_redirect';\n","",T.dossier],
 ['G04','H35-05',LG,"const GOOGLE=/(?:^|\\.)google\\.(?:com|[a-z]{2}|co\\.[a-z]{2}|com\\.[a-z]{2})$/;","const GOOGLE=/(?:^|\\.)google\\.com$/;",T.dossier],
 ['G05','H35-05',LG,"const GOOGLE_PLACES=['g.page',","const GOOGLE_PLACES=[",T.dossier],
 ['G06','H35-05',LG," if(field==='web'){const google=googleIssue(host,path);if(google)return google;}\n","",T.dossier],
 // H35 O-3: frontera automática motor→runtime (fuentes transitivas y bundle).
 ['BD01','H35 O-3',GB,"const FORBIDDEN=[...ENGINE,'tests/','docs/'];","const FORBIDDEN=[...ENGINE];",T.boundary],
 ['BD02','H35 O-3',GB,"if(!edge.literal){violations.push(","if(!edge.literal){continue;violations.push(",T.boundary],
 ['BD03','H35 O-3',GB,"if(r.missing){violations.push(","if(r.missing){continue;violations.push(",T.boundary],
 ['BD04','H35 O-3',GB," add(/\\bexport\\s+(?:type\\s+)?[\\w${}\\s,*]*?\\s*from\\s*['\"]([^'\"]+)['\"]/g,'export');\n","",T.boundary],
 ['BD05','H35 O-3',GB," add(/\\bimport\\s*['\"]([^'\"]+)['\"]/g,'side_effect');\n","",T.boundary],
 ['BD06','H35 O-3',GB," add(/\\brequire\\s*\\(\\s*['\"]([^'\"]+)['\"]\\s*\\)/g,'require');\n","",T.boundary],
 ['BD07','H35 O-3',GB," add(/\\bimport\\s*\\(\\s*['\"`]([^'\"`$]+)['\"`]\\s*[,)]/g,'dynamic');\n","",T.boundary],
 ['BD08','H35 O-3',GB," add(/\\bimport\\.meta\\.glob\\s*\\(\\s*['\"`]([^'\"`$]+)['\"`]/g,'glob');\n","",T.boundary],
 ['BD09','H35 O-3',GB,"if(forbidden(baseDir)||forbidden(join(baseDir,'x')))violations.push","if(false)violations.push",T.boundary],
 ['BD10','H35 O-3',GB,"if(!seen.has(t)){seen.add(t);parent.set(t,file);queue.push(t);}","if(!seen.has(t)){seen.add(t);parent.set(t,file);}",T.boundary],
 ['BD11','H35 O-3',GB,"if(spec.startsWith('/'))return resolveFile(join(root,spec));","if(spec.startsWith('/'))return {external:true};",T.boundary],
 ['BD12','H35 O-3',GB,"  if(hit)violations.push(","  if(false)violations.push(",T.boundary],
 ['BD13','H35 O-3',GB," if(markers.length<10)return"," if(false)return",T.boundary],
 ['BD14','H35 O-3',GB,",...['astro.config.mjs','astro.config.ts'].map(f=>join(root,f)).filter(existsSync)]","]",T.boundary],
 ['BD15','H35 O-3',GB," add(/\\bimport\\.meta\\.glob\\s*\\(\\s*\\[\\s*['\"`]([^'\"`$]+)['\"`]/g,'glob');\n","",T.boundary],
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
for(const [id,finding,file,find,replace,set,equivalent] of mutants.filter(m=>!only||only.includes(m[0]))){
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
const summary={...(only?{only}:{}),total:results.length,killed:results.filter(r=>r.verdict==='killed').length,
 equivalent:results.filter(r=>r.verdict==='equivalent').map(r=>r.id),
 survived:results.filter(r=>r.verdict==='survived').map(r=>r.id),notApplied:results.filter(r=>r.verdict==='not_applied').map(r=>r.id)};
console.log(JSON.stringify(summary));
writeFileSync(join(root,'h36-mutacion-resultado.json'),JSON.stringify({node:process.version,summary,results},null,1)+'\n');
process.exit(summary.survived.length||summary.notApplied.length?1:0);
