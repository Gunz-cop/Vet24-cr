// H33 — contraejemplos de la auditoría independiente. Se ejecutan FUERA del árbol auditado.
// Cada prueba afirma el comportamiento DEFECTUOSO observado en 972fc95: pasa mientras el defecto existe
// y debe invertirse (o fallar) cuando se corrija. No modifican el repositorio ni tocan red, D1 o Cloudflare.
//
//   PR63=/ruta/al/worktree/de/972fc95 node --test h33-contraejemplos.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const W=(process.env.PR63??(()=>{throw Error('Defina PR63=/ruta/al/worktree/de/972fc95')})()).replace(/\/?$/,'/');
const load=(p:string)=>import(pathToFileURL(W+p).href);
const fx=await load('tests/unit/h31-fixture.ts');
const {simulateClinic}=await load('scripts/clinics/simulate-clinic.ts');
const D=await load('scripts/clinics/private-dossier.ts');
const {ingestEngineCandidates,editorQueue,proposeLinkChange}=await load('scripts/clinics/editorial-bridge.ts');
const F=await load('scripts/clinics/evaluation-freeze.ts');
const S=await load('scripts/clinics/schedule-candidate-review.ts');
const {emptySchedule,scheduleSchema}=await load('src/lib/clinic-schema.ts');
const {consolidateCoverage}=await load('scripts/clinics/consolidated-coverage.ts');
const {anchor,other,now,clinicBytes}=fx;

const editor={role:'editor',id:'editor-aaaa'},engine={role:'engine',id:'engine-aaaa'},viewer={role:'viewer',id:'viewer-aaaa'};
const url=anchor.branchUrls[0];
const blobSha=createHash('sha1').update('blob '+clinicBytes.length+'\0').update(clinicBytes).digest('hex');
const snapshot={slug:'sede',baseCommit:'b'.repeat(40),blobSha};
const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},telephone:'2222-1111',url};
const transport=async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))});
const run=(currentWeb:any,t:Date=now)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],
 allowedUrls:new Set([url]),currentPhone:{current:anchor.phones[0]},currentWeb,editorialSnapshot:snapshot,now:t},transport);

test('H33-01 la línea base del motor no está ligada a los bytes del snapshot',async()=>{
 // Los bytes del snapshot tienen web "https://old.example.org/".
 const stale=await run({current:url,candidateSourceIds:['s1']});          // base obsoleta: dice que ya vale el candidato
 assert.equal(stale.websiteReview.reason,'agrees');                        // falso acuerdo: la discrepancia real no se ve
 const empty=await run({current:'',candidateSourceIds:['s1'],protectedDecision:false}); // base vacía: ignora el valor y su protección reales
 const store=D.createSimulatedDossierStore(),id=store.open(editor,'sede',now,90,snapshot);
 ingestEngineCandidates(store,engine,id,empty,now);
 const item=editorQueue(store,editor,id,now).find((i:any)=>i.field==='web');
 store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now);
 const p=proposeLinkChange(store,editor,id,snapshot,clinicBytes,now);
 assert.equal(p.status,'ready_for_authorization');                         // la proyección reemplaza el valor real sin que nadie lo comparara
 assert.deepEqual(p.changedFields,['web']);
});

test('H33-02a un retiro/revisión sin candidato no llega al expediente y la cobertura lo cuenta como abstención «other»',async()=>{
 const r=await run({current:'https://old.example.org/',retiredHrefs:['https://old.example.org/'],candidateSourceIds:['s1']});
 assert.equal(r.websiteReview.reason,'retired_link');
 assert.deepEqual(r.websiteReview.candidates,[]);
 const store=D.createSimulatedDossierStore(),id=store.open(editor,'sede',now,90,snapshot);
 const s=ingestEngineCandidates(store,engine,id,r,now);
 assert.equal(editorQueue(store,editor,id,now).filter((i:any)=>i.field==='web').length,0);
 assert.ok(s.skippedNoCandidate>0);
 const input={target:'sede',now,requests:[],allowedUrls:new Set<string>(),currentPhone:{current:'x'},currentWeb:{current:'https://old.example.org/',candidateSourceIds:['s1']}};
 const cov=consolidateCoverage([input],[r]);
 assert.equal(cov.fields.web.outcomes.abstentions,1);
 assert.equal(cov.fields.web.abstentionReasons.other,1);
});

test('H33-02b una aprobación vigente sobrevive a un retiro posterior (sin invalidación por evidencia negativa)',async()=>{
 const store=D.createSimulatedDossierStore(),id=store.open(editor,'sede',now,90,snapshot);
 ingestEngineCandidates(store,engine,id,await run({current:'',candidateSourceIds:['s1']}),now);
 const item=editorQueue(store,editor,id,now).find((i:any)=>i.field==='web');
 store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now);
 const t2=new Date(now.getTime()+86400000);
 const r2=await run({current:'',retiredHrefs:[url],candidateSourceIds:['s1']},t2);
 assert.equal(r2.websiteReview.reason,'retired_value');
 ingestEngineCandidates(store,engine,id,r2,t2);
 assert.equal(proposeLinkChange(store,editor,id,snapshot,clinicBytes,t2).status,'ready_for_authorization');
});

test('H33-03 el reloj monótono del almacén se envenena con un rol sin permisos o con una operación fallida',()=>{
 const future=new Date(now.getTime()+3650*86400000);
 const a=D.createSimulatedDossierStore(),ida=a.open(editor,'sede',now);
 assert.throws(()=>a.append(viewer,ida,{kind:'observation',text:'x'},future));     // viewer: ni siquiera puede escribir
 assert.throws(()=>a.append(editor,ida,{kind:'observation',text:'ok'},now),(e:any)=>e.code==='invalid_clock');
 const b=D.createSimulatedDossierStore();
 assert.throws(()=>b.open(editor,'BAD SLUG',future),(e:any)=>e.code==='invalid_slug');
 assert.throws(()=>b.open(editor,'sede',now),(e:any)=>e.code==='invalid_clock');   // una apertura inválida bloqueó las legítimas
 const c=D.createSimulatedDossierStore(),idc=c.open(editor,'sede',now);
 assert.throws(()=>c.read(viewer,idc,future));
 assert.throws(()=>c.read(viewer,idc,now),(e:any)=>e.code==='invalid_clock');
});

test('H33-04 un manifiesto con muestra escogida a mano verifica contra el catálogo completo',()=>{
 const all=F.syntheticCandidates(112),key=new Uint8Array(32).fill(7);
 const honest=F.freezeEvaluationSet(all,'semilla-honesta',7,key);
 const easy=(c:any)=>['Zona 0','Zona 14','Zona 28'].includes(c.reference.zona);
 const picked=['historical_flag','control'].flatMap(st=>{const pool=all.filter((c:any)=>c.stratum===st);return [...pool.filter(easy),...pool.filter((c:any)=>!easy(c))].slice(0,21);});
 const manip=F.freezeEvaluationSet(picked,'semilla-honesta',7,key);
 const hs=new Set(honest.entries.map((e:any)=>e.slug));
 assert.ok(manip.entries.filter((e:any)=>hs.has(e.slug)).length<42);          // no es la selección reproducible por semilla
 assert.equal(manip.selection.seedFingerprint,honest.selection.seedFingerprint);
 assert.equal(F.verifyFreeze(manip,all,key).ok,true);                         // y el verificador la acepta
 for(const bad of [new Uint8Array(32),new Uint8Array(64)])
  assert.equal(F.verifyFreeze(F.freezeEvaluationSet(all,'semilla-x-123',7,bad),all,bad).ok,true); // claves degeneradas aceptadas
});

test('H33-05 la puerta de enlaces del expediente es solo sintáctica',()=>{
 const accepted:string[]=[];
 for(const v of ['https://wa.me/50688881111','https://t.me/juan_perez_vet','https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit',
  'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view','https://www.google.com/maps/place/Clinica+Perez','https://example.org/contacto/maria-perez-88881111']){
  const s=D.createSimulatedDossierStore(),id=s.open(editor,'sede',now);
  try{s.append(engine,id,{kind:'candidate',field:'web',value:v,sourceRef:'s1'},now);accepted.push(v);}catch{}
 }
 assert.equal(accepted.length,6);
});

test('H33-07 un valor de horario retirado y escrito sin normalizar no bloquea su equivalente normalizado',()=>{
 const cur=scheduleSchema.parse(emptySchedule('unknown'));
 const obs=[{sourceId:'s1',observedAt:'2026-12-05T10:00:00-06:00',identity:'matched',weekdays:[{day:1,kind:'open',intervals:[{start:480,end:1020}]}]}];
 const raw=[{kind:'open',intervals:[{start:720,end:1020},{start:480,end:720}]}];
 const clock=new Date('2026-12-06T18:00:00Z');
 assert.equal(S.reconcileSchedule('t',{current:cur,retiredDays:{1:raw}},obs,clock).weekdays[1].reason,'schedule_review_required'); // re-propone lo retirado
 assert.equal(S.reconcileSchedule('t',{current:cur,retiredDays:{1:[{kind:'open',intervals:[{start:480,end:1020}]}]}},obs,clock).weekdays[1].reason,'retired_value');
});

test('H33-08 previewAcceptedCandidates aplica una revisión calculada contra otra línea base',()=>{
 const clock=new Date('2026-12-06T18:00:00Z'),old=scheduleSchema.parse(emptySchedule('unknown'));
 const rev=S.reconcileSchedule('t',{current:old},[{sourceId:'s1',observedAt:'2026-12-05T10:00:00-06:00',identity:'matched',weekdays:[{day:1,kind:'open',intervals:[{start:480,end:1020}]}]}],clock);
 const newer=scheduleSchema.parse({...old,days:old.days.map((d:any,i:number)=>i===1?{kind:'closed'}:d)}); // decisión humana posterior
 assert.deepEqual(S.previewAcceptedCandidates(newer,rev,{weekdays:[1]}).days[1],{kind:'open',intervals:[{start:480,end:1020}]});
});
