#!/usr/bin/env node
// H37 — reproducción de la campaña H36 (120 mutantes) contra los DOS almacenes del expediente
// (A: simulado en memoria; B: D1 sobre Miniflare local) y ampliación con las guardas de F4.1.
//
// Uso: node docs/admin/auditorias/h37-mutacion.mjs <raíz-de-un-worktree-aislado> [--only=ID,...] [--no-d1]
//
// Reglas de H36 sin cambios: cada mutante es una sustitución literal que DEBE aplicar exactamente
// una vez; se ejecutan las pruebas objetivo; un código de salida distinto de 0 lo mata; el archivo se
// restaura siempre. Novedades de H37:
// - un mutante del código que recorre el almacén D1 (núcleo, servicio, puente, adaptadores) se
//   ejecuta también con VET24_DOSSIER_BACKEND=d1 sobre la batería de paridad; el veredicto por
//   almacén queda en el resultado y el mutante muere si muere en cualquiera de los dos;
// - en la ejecución D1 se omiten las tres pruebas de saturación (cientos de confirmaciones, minutos
//   cada una en Miniflare); esas reglas son del núcleo y se ejercen en la ejecución simulada;
// - los mutantes V01..V07, O01, O02 y K06 conservan su id e intención, reescritos sobre el código
//   actual (la verificación de la exportación pasó de simulated.ts al servicio compartido; los
//   retiros del registro son marcas; K06 usa la confirmación con manifiesto).
// Ningún recurso remoto: solo Miniflare local.
//
// --- Cabecera original (H36) ---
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
const noD1=process.argv.includes('--no-d1');
const fullOnSurvivor=process.argv.includes('--full-on-survivor');
// --only=ID1,ID2 ejecuta solo esos mutantes (reanudar una campaña interrumpida); el resumen indica el filtro.
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7).split(',');
if(import.meta.main&&!root)throw Error('usage: h37-mutacion.mjs <worktree-root> [--full-on-survivor] [--only=ID,...] [--no-d1]');

const T={
 dossier:['h36-f4-0','h34-correcciones','h31-expediente-privado','h31-flujo-editorial','h31-frontera-marcadores','h32-identidad','auditoria-regresiones','h37-f4-1-paridad'],
 d1:['h37-f4-1-d1','h37-f4-1-paridad','h36-f4-0','h31-expediente-privado'],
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
 GB='scripts/admin/check-engine-boundary.mjs',D1='scripts/clinics/dossier/d1.ts',MG='scripts/clinics/dossier/migrations/0009_private_dossier.sql';

/** [id, hallazgo, archivo, buscar, reemplazar, pruebas, equivalente?] */
export const mutants=[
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
 ['K06','H35-02',SV,"   const code=error instanceof DossierError?error.code:'internal_error';","   const code=error instanceof DossierError?error.code:'internal_error';\n   {const h=await storage.head();if(h&&requested instanceof Date){const n={...h.value,version:h.value.version+1,lastTime:Math.max(h.value.lastTime??0,requested.getTime())};await storage.commit({expectedVersion:h.value.version,head:{value:n,manifest:h.manifest,seal:await sealHead(n,h.manifest),keyId:integrity.keyId},keyId:integrity.keyId,writes:[],audit:{op,outcome:code,role}});}}",T.dossier],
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
 ['V01','H35-04',SV,"if(!h||h.keyId!==integrity.keyId||!validManifest(h.manifest)||!(await integrity.verify(INTEGRITY_DOMAINS.head,headText(h.value,h.manifest),h.seal)))","if(!h)",T.dossier],
 ['V02','H35-04',SV,"if(row.keyId!==integrity.keyId||!(await integrity.verify(INTEGRITY_DOMAINS.row,canonicalJson(row.value),row.seal)))throw","if(false)throw",T.dossier],
 ['V03','H35-04',SV," if(d.dossierId!==dossierId)throw new DossierError('integrity_failure');\n","",T.dossier],
 ['V04','H35-04',SV," if(!(await integrity.verify(INTEGRITY_DOMAINS.export,text,mac)))throw new DossierError('invalid_snapshot');\n","",T.dossier],
 ['V05','H35-04',SV,"||raw.keyId!==integrity.keyId||","||",T.dossier],
 ['V06','H35-04',SV,"((ref!.minVersion!==undefined&&head.version<ref!.minVersion)||","((false)||",T.dossier],
 ['V07','H35-04',SV,"(ref!.minLastTime!==undefined&&(head.lastTime??-Infinity)<ref!.minLastTime))","false)",T.dossier],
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
 ['O01','H35 O-1',CO,"  if(known.protected!==null&&declared.protected!==known.protected)throw new DossierError('protection_mismatch');\n","",T.dossier],
 ['O02','H35 O-1',CO,"  if(known.retired.some(m=>!declaredMarks.has(m)))throw new DossierError('retirement_mismatch');\n","",T.dossier],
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
 // ======================================================= H37 (F4.1): guardas nuevas, compartidas y de D1
 // Núcleo: retiros por marcas (compatibilidad 0003) y protección desconocida.
 ['C37-01','H37 0003',CO,"  marks.push('href0003:'+sha256('vet24:retired:href:v1\\0'+url.href));\n","",T.d1],
 ['C37-02','H37 0003',CO,"  marks.push('host0003:'+sha256('vet24:retired:host:v1\\0'+url.hostname.replace(/^www\\./,'').replace(/\\.$/,'')));\n","",T.d1],
 ['C37-03','H37 0003',CO,"'equiv:'+sha256('vet24:dossier:retired:v1\\0'+field+'\\0'+(key===null?'r:'+value:'k:'+key))","'equiv:'+sha256('vet24:dossier:retired:v1\\0'+field+'\\0'+value)",T.dossier],
 ['C37-04','H37 0003',CO,"if(known.protected!==null&&declared.protected!==known.protected)","if(declared.protected!==known.protected)",T.d1],
 // Servicio: manifiesto de filas (eliminación, intercambio, restauración parcial, filas ajenas).
 ['N01','H37 2.6',SV,"  if(!expected||row.seal!==expected.seal||row.value?.revision!==expected.revision)throw new StaleRead();\n","",T.dossier],
 ['N02','H37 2.6',SV,"  if(!row){if(vouched(ctx,dossierId))throw new StaleRead();return null;}","  if(!row)return null;",T.dossier],
 ['N03','H37 2.6',SV,"  if(ids.size!==rows.length||Object.keys(ctx.manifest).some(id=>!ids.has(id)))throw new StaleRead();\n","",T.dossier],
 ['N04','H37 2.6',SV,"     if((await loadHead()).head.version!==loaded.head.version)continue;\n","     continue;\n",T.dossier],
 ['N05','H37 2.6',SV,"const headText=(head:StoreHead,manifest:RowManifest)=>canonicalJson({head,manifest});","const headText=(head:StoreHead,manifest:RowManifest)=>canonicalJson({head});",T.dossier],
 ['N06','H37 2.8',SV,"  if(witness&&behind(h.value,await io(()=>witness.read())))throw new DossierError('rollback_detected');\n","",T.dossier],
 ['N07','H37 2.8',SV,"     if(witness)try{await witness.observe({version:next.version,lastTime:next.lastTime});}catch{}\n","",T.dossier],
 ['N08','H37 2.5',SV,"     ...(consulted?{registryGuard:consulted}:{}),audit:ok};","     audit:ok};",T.dossier],
 ['N09','H37 2.4',SV,"     if(consulted&&(await loadHead()).head.version!==head.version)continue;\n","",T.dossier],
 ['N10','H37 2.6',SV," if(d.dossierId!==dossierId)throw new DossierError('integrity_failure');\n","",T.d1],
 // Servicio: taxonomía de fallos, resultado incierto y auditoría.
 ['T01','H37 2.2',SV,"     if(kind==='constraint')throw new DossierError('storage_constraint');\n","",T.d1],
 ['T02','H37 2.2',SV,"     if(!applied){lastMiss='failed';continue;}","     if(!applied){continue;}",T.dossier],
 ['T03','H37 2.7',SV,"try{applied=await storage.committed(next.version,headSeal);}catch{throw new UncertainCommit();}","try{applied=await storage.committed(next.version,headSeal);}catch{applied=true;}",T.dossier],
 ['T04','H37 2.3',SV,"     try{await audit.record(ok);}catch{throw new DossierError('audit_unavailable');}","     try{await audit.record(ok);}catch{}",T.dossier],
 ['T05','H37 2.3',SV,"   try{await audit.record({op,outcome:code,role});}catch{throw new DossierError('audit_unavailable');}","   try{await audit.record({op,outcome:code,role});}catch{}",T.dossier],
 ['T06','H37 2.7',SV,"     if(kind==='unavailable')throw new DossierError('storage_unavailable');\n","",T.d1],
 ['T07','H37 2.2',SV,"  if(error instanceof StorageFault&&error.kind==='integrity')throw new DossierError('integrity_failure');\n","",T.d1],
 // Adaptador simulado: CAS del registro, auditoría dentro de la confirmación, registro de confirmaciones.
 ['T08','H37 2.5',SM,"   if(c.registryGuard&&options.registryRevision&&options.registryRevision(c.registryGuard.slug)!==c.registryGuard.revision)return false;\n","",T.dossier],
 ['T09','H37 2.3',SM,"   try{options.onCommittedAudit?.(c.audit);}catch{throw new StorageFault('unavailable');}","   try{options.onCommittedAudit?.(c.audit);}catch{}",T.dossier],
 ['T10','H37 2.7',SM,"   if(version>headRow.value.version)return false;\n","",T.dossier],
 ['T11','H37 2.7',SM,"   log.set(c.head.value.version,c.head.seal);\n","",T.dossier],
 ['T12','H37 2.8',SM,"  set(slug,fields){map.set(slug,registryMarks(fields));revisions.set(slug,(revisions.get(slug)??0)+1);},","  set(slug,fields){map.set(slug,registryMarks(fields));},",T.dossier],
 // Adaptador D1 (H36 spec §8): guarda de versión, de revisión, UNIQUE(slug), limpieza de la guarda,
 // key_id, columna revision frente a body.revision; más clasificación de errores, registro y reloj.
 ['D01','H37 §8',D1,"   stmts.push(guard('(SELECT version FROM dossier_head WHERE id=1)=?',c.expectedVersion));\n","",T.d1],
 ['D02','H37 §8',D1,"WHERE id=1 AND version=?')\n    .bind(h.version,h.lastTime,h.counters.dossier,h.counters.entry,JSON.stringify(c.head.manifest),c.head.seal,c.head.keyId,c.expectedVersion));",
  "WHERE id=1')\n    .bind(h.version,h.lastTime,h.counters.dossier,h.counters.entry,JSON.stringify(c.head.manifest),c.head.seal,c.head.keyId));",T.d1,
  'equivalente: la guarda de versión (D01) ya aborta el lote si la versión cambió; la condición del UPDATE es redundante dentro de la misma transacción'],
 ['D03','H37 §8',D1,"     stmts.push(guard('(SELECT revision FROM dossier_rows WHERE dossier_id=?)=?',d.dossierId,write.expectedRevision));\n","",T.d1],
 ['D04','H37 §8',D1,"     stmts.push(guard('(SELECT revision FROM dossier_rows WHERE dossier_id=?)=?',write.dossierId,write.expectedRevision));\n","",T.d1],
 ['D05','H37 §8',MG,"  slug TEXT NOT NULL UNIQUE CHECK","  slug TEXT NOT NULL CHECK",T.d1],
 ['D06','H37 §8',D1,"   stmts.push(db.prepare('DELETE FROM dossier_cas_guard'));\n","",T.d1],
 ['D07','H37 §8',D1," if(body===null||typeof body!=='object'||body.revision!==row.revision||body.slug!==row.slug)throw"," if(body===null||typeof body!=='object'||body.slug!==row.slug)throw",T.d1],
 ['D08','H37 §8',D1," if(body===null||typeof body!=='object'||body.revision!==row.revision||body.slug!==row.slug)throw"," if(body===null||typeof body!=='object'||body.revision!==row.revision)throw",T.d1],
 ['D09','H37 §8',SV,"  if(row.keyId!==integrity.keyId||!(await integrity.verify(INTEGRITY_DOMAINS.row,","  if(!(await integrity.verify(INTEGRITY_DOMAINS.row,",T.dossier],
 ['D10','H37 2.2',D1,"    if(CAS_GUARD.test(message))return false;\n","",T.d1],
 ['D11','H37 2.2',D1,"    if(NEW_ROW_TAKEN.test(message)&&c.writes.some(w=>w.write.kind==='put'&&w.write.expectedRevision===null))return false;\n","",T.d1],
 ['D12','H37 2.2',D1,"    if(CONSTRAINT.test(message))throw new StorageFault('constraint');\n","",T.d1],
 ['D13','H37 2.5',D1,"   if(options.registryGuard&&c.registryGuard)stmts.push(","   if(false)stmts.push(",T.d1],
 ['D14','H37 2.3',D1,"   if(options.auditInCommit)stmts.push(db.prepare(`INSERT INTO dossier_audit","   if(false)stmts.push(db.prepare(`INSERT INTO dossier_audit",T.d1],
 ['D15','H37 2.1',D1,"||Number(headUpdate?.meta?.changes)!==1)","){}else if(false)",T.d1,
  'equivalente: con la guarda de versión en el mismo lote, un lote confirmado siempre actualiza exactamente una cabecera'],
 ['D16','H37 2.7',D1,"   if(entry)return entry.seal===seal;","   if(entry)return true;",T.d1],
 ['D17','H37 2.7',D1,"   if(typeof current==='number'&&current<version)return false;\n","",T.d1],
 ['D18','H37 2.6',D1,"  WHERE NOT EXISTS (SELECT 1 FROM dossier_head) AND NOT EXISTS (SELECT 1 FROM dossier_rows) AND NOT EXISTS (SELECT 1 FROM dossier_commit_log)`)","  WHERE NOT EXISTS (SELECT 1 FROM dossier_head)`)",T.d1],
 ['D19','H37 respaldo',D1,"CASE WHEN NOT EXISTS (SELECT 1 FROM dossier_head) AND NOT EXISTS (SELECT 1 FROM dossier_rows) THEN 1 ELSE NULL END'","CASE WHEN 1 THEN 1 ELSE NULL END'",T.d1],
 ['D20','H37 reloj',D1," return {kind:'server',read:()=>({t:source(),attested:true})};"," return {kind:'server',read:({requested})=>({t:requested instanceof Date?requested.getTime():source(),attested:true})};",T.d1],
 ['D21','H37 reloj',D1," return {kind:'server',read:()=>({t:source(),attested:true})};"," return {kind:'server',read:()=>({t:source(),attested:false})};",T.d1],
 ['D22','H37 2.5',D1,"const REGISTRY_REVISION=\"(SELECT count(*)||'.'||coalesce(max(rowid),0)||'.'||coalesce(sum(recorded_at),0) FROM admin_link_retirements WHERE slug=?)||':'||\"+","const REGISTRY_REVISION=\"(SELECT 0 WHERE ?=?)||':'||\"+",T.d1],
 ['D23','H37 0003',D1,"  for(const r of legacy)at(r.field).retired.add((r.scope==='href'?'href0003:':'host0003:')+r.value_sha256);\n","",T.d1],
 ['D24','H37 registro',D1,"   if(e.kind==='clear'){delete fields[e.field as CandidateField];continue;}","   if(e.kind==='clear'){continue;}",T.d1],
 ['D25','H37 2.1',MG,"CREATE TABLE IF NOT EXISTS dossier_cas_guard (ok INTEGER NOT NULL CHECK (ok = 1));","CREATE TABLE IF NOT EXISTS dossier_cas_guard (ok INTEGER CHECK (ok = 1));",T.d1],
];

const run=(files,env={})=>spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',maxBuffer:64<<20,timeout:1_800_000,env:{...process.env,...env}});
// The parity battery on D1 (B). Saturation tests are skipped there (see the header).
const PARITY=['h31-expediente-privado','h31-flujo-editorial','h31-frontera-marcadores','h32-identidad','h34-correcciones','h36-f4-0','auditoria-regresiones','h37-f4-1-paridad'];
const SKIP_D1='un expediente lleno sigue registrando|sin espacio, una corrida registra|limits: dossiers per store';
const runD1=()=>spawnSync(process.execPath,['--test','--test-skip-pattern='+SKIP_D1,...testFiles(PARITY),...testFiles(['h37-f4-1-d1'])],
 {cwd:root,encoding:'utf8',maxBuffer:64<<20,timeout:1_800_000,env:{...process.env,VET24_DOSSIER_BACKEND:'d1'}});
const STORE_PATH=new Set([CO,SV,SM,BR,EB,LG,FV,D1,MG]);
const testFiles=(names)=>names.map(n=>join('tests/unit',n+'.test.ts'));
const allUnit=()=>spawnSync('sh',['-c','ls tests/unit/*.test.ts'],{cwd:root,encoding:'utf8'}).stdout.trim().split('\n');
const count=(hay,needle)=>hay.split(needle).length-1;
const failedOf=(r)=>[...(r.stdout??'').matchAll(/^✖ (.+?) \(\d/gm)].map(m=>m[1]).filter((v,i,a)=>a.indexOf(v)===i).slice(0,3);

if(import.meta.main){
// Línea base: cada conjunto de pruebas pasa sin mutar, en los dos almacenes.
for(const [name,set] of Object.entries(T)){
 const r=run(testFiles(set));
 if(r.status!==0)throw Error('baseline_failed:'+name+'\n'+r.stdout.slice(-3000));
}
if(!noD1){const r=runD1();if(r.status!==0)throw Error('baseline_failed:d1\n'+r.stdout.slice(-3000));}
const results=[];
for(const [id,finding,file,find,replace,set,equivalent] of mutants.filter(m=>!only||only.includes(m[0]))){
 const path=join(root,file),original=readFileSync(path,'utf8');
 const n=count(original,find);
 if(n!==1){results.push({id,finding,file,verdict:'not_applied',matches:n});console.log(id,'NOT_APPLIED',n);continue;}
 writeFileSync(path,original.replace(find,()=>replace));
 try{
  let r=run(testFiles(set)),scope='targeted';
  if(r.status===0&&fullOnSurvivor){r=run(allUnit());scope='full_unit';}
  const simulated=r.status===0?'survived':'killed',killedBy=failedOf(r);
  let d1='not_run',d1KilledBy=[];
  if(!noD1&&STORE_PATH.has(file)){const x=runD1();d1=x.status===0?'survived':'killed';d1KilledBy=failedOf(x);}
  const killed=simulated==='killed'||d1==='killed';
  const verdict=killed?'killed':(equivalent?'equivalent':'survived');
  results.push({id,finding,file,verdict,scope,simulated,d1,killedBy,d1KilledBy,...(equivalent?{equivalence:equivalent}:{})});
  console.log(id,verdict.toUpperCase(),'sim='+simulated,'d1='+d1,killedBy[0]??d1KilledBy[0]??'');
 }finally{writeFileSync(path,original);}
}
const summary={...(only?{only}:{}),total:results.length,killed:results.filter(r=>r.verdict==='killed').length,
 killedSimulated:results.filter(r=>r.simulated==='killed').length,killedD1:results.filter(r=>r.d1==='killed').length,
 equivalent:results.filter(r=>r.verdict==='equivalent').map(r=>r.id),
 survived:results.filter(r=>r.verdict==='survived').map(r=>r.id),notApplied:results.filter(r=>r.verdict==='not_applied').map(r=>r.id)};
console.log(JSON.stringify(summary));
writeFileSync(join(root,'h37-mutacion-resultado.json'),JSON.stringify({node:process.version,summary,results},null,1)+'\n');
process.exit(summary.survived.length||summary.notApplied.length?1:0);
}
