// Regresiones de los contraejemplos originales de la auditoría independiente H27
// (informe 84377ea3ef7ea84bde2f7ecbb269e43c3caadf77, tests/audit/h27-contraejemplos.test.ts).
// Los contraejemplos originales AFIRMABAN el defecto; aquí cada uno afirma la conducta
// correcta posterior a H28.2/H28.3. Un cambio coordinado de fixture y oráculo no debe
// poder debilitar estos casos: ver también el gate semántico congelado (A27-08).
// Corregido por el implementador; el cierre exige revisión independiente.
import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {simulateClinicBatch,type BatchClinic} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {acquireBatch,limits,type SourceTransport,type TransportResponse} from '../../scripts/clinics/acquire-source.ts';
import {HostCooldowns} from '../../scripts/clinics/host-cooldowns.ts';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';
import {runSyntheticSimulation,summarizeSyntheticSimulation} from '../../scripts/clinics/synthetic-simulation.ts';
import {runSyntheticBatch,summarizeBatchResult,summarizeSyntheticBatch} from '../../scripts/clinics/synthetic-batch.ts';
import {evaluateSyntheticP1} from '../../scripts/clinics/synthetic-p1-acceptance.ts';

const now=new Date('2026-11-29T12:00:00Z');
const a:BranchAnchor={slug:'audit-a',name:'Veterinaria Auditoria A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://audit.example.org/a']};
const b:BranchAnchor={slug:'audit-b',name:'Veterinaria Auditoria B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://audit.example.org/b']};
const urlA=a.branchUrls[0],contactA='https://audit.example.org/contacto-a';
const ok=(u:string,body:unknown,patch:Partial<TransportResponse>={}):TransportResponse=>
 ({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body)),...patch});
const entity=(x:BranchAnchor,phone:string,extra:Record<string,unknown>={})=>({'@type':'VeterinaryCare',name:x.name,
 address:{addressLocality:x.zone,streetAddress:x.address},telephone:phone,url:x.branchUrls[0],...extra});
const req=(id:string,u:string)=>({id,url:u,provenanceId:'p-'+id,reuse:'public_fact' as const});
const fixed=(map:Record<string,TransportResponse>):SourceTransport=>async u=>{const r=map[u];if(!r)throw Error('unexpected_fixture_request');return r;};
const input=(patch:Partial<SimulationInput>):SimulationInput=>({target:a.slug,catalog:[a,b],requests:[req('s1',urlA)],
 allowedUrls:new Set([urlA,contactA]),currentPhone:{current:'2222-1111'},now,...patch});


// A27-01 — un perfil social retirado nunca reaparece como candidato nuevo por alias
test('A27-01 regresión: www, m., barra final, mayúsculas y parámetros no restauran un perfil retirado',async()=>{
 const retired='https://facebook.com/audit-vet-a';
 const run=(sameAs:string,extra:Partial<SimulationInput>={})=>simulateClinic(input({currentSocials:{facebook:{current:'',retiredValues:[retired],protectedDecision:true}},...extra}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:[sameAs]}))}));
 for(const variant of [retired,'https://www.facebook.com/audit-vet-a','https://facebook.com/audit-vet-a/','https://m.facebook.com/audit-vet-a','https://www.facebook.com/Audit-Vet-A/']){
  const r=await run(variant);
  assert.deepEqual([r.socialReviews.facebook?.action,r.socialReviews.facebook?.reason,r.socialReviews.facebook?.candidates],['keep','retired_value',[]],variant);
 }
 const agree=await simulateClinic(input({currentSocials:{facebook:{current:retired}}}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:['https://www.facebook.com/audit-vet-a/']}))}));
 assert.equal(agree.socialReviews.facebook?.reason,'agrees');
 assert.equal(agree.socialReviews.facebook?.current,retired);
});
// A27-02
test('A27-02 regresión: barra final y www de una web retirada siguen retiradas, el href exacto no cambia',async()=>{
 const web='https://audit.example.org/sede-a';
 const catalog=[{...a,branchUrls:[web]},b];
 const run=(retiredHrefs:string[])=>simulateClinic(input({catalog,requests:[req('s1',web)],allowedUrls:new Set([web]),
  currentWeb:{current:'https://old.example.org/',candidateSourceIds:['s1'],retiredHrefs}}),fixed({[web]:ok(web,entity(catalog[0],'2222-1111'))}));
 for(const retired of [web,web+'/','https://www.audit.example.org/sede-a']){
  const r=await run([retired]);
  assert.deepEqual([r.websiteReview?.action,r.websiteReview?.reason,r.websiteReview?.candidates],['keep','retired_value',[]],retired);
 }
 assert.equal((await run([])).websiteReview?.candidates[0],web);
});
// A27-03
test('A27-03 regresión: la identidad retirada y la vigente se comparan igual que el resolvedor',async()=>{
 const run=(address:string)=>simulateClinic(input({currentIdentity:{direccion:{current:a.address,retiredValues:['Calle Vieja A']}}}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{address:{addressLocality:a.zone,streetAddress:address}}))}));
 for(const written of ['Calle Vieja A','CALLE VIEJA A','calle   vieja a']){
  const r=await run(written);
  assert.deepEqual([r.identityReviews.direccion?.action,r.identityReviews.direccion?.reason,r.identityReviews.direccion?.candidates],['keep','retired_value',[]],written);
 }
 const same=await run('CALLE A');
 assert.equal(same.sources[0].identity,'matched');
 assert.deepEqual([same.identityReviews.direccion?.action,same.identityReviews.direccion?.reason],['keep','agrees']);
});
// A27-04
test('A27-04 regresión: una contradicción sobre la propia sede veta la propuesta telefónica',async()=>{
 const partial={'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone},telephone:'2222-4444'};
 const one=await simulateClinic(input({}),fixed({[urlA]:ok(urlA,{'@graph':[entity(a,'2222-3333'),partial]})}));
 assert.notEqual(one.phone.action,'propose');
 assert.equal(one.sources[0].targetPhoneConcern,'conflict');
 const two=await simulateClinic(input({requests:[req('s1',urlA),req('s2',contactA)]}),fixed({
  [urlA]:ok(urlA,entity(a,'2222-3333')),
  [contactA]:ok(contactA,[entity(a,'2222-3333'),entity(a,'2222-4444')])}));
 assert.deepEqual(two.sources.map(s=>s.code),['available','identity_unresolved']);
 assert.notEqual(two.phone.action,'propose');
 assert.equal(two.phone.reason,'conflict');
 const control=await simulateClinic(input({requests:[req('s1',urlA),req('s2',contactA)]}),fixed({
  [urlA]:ok(urlA,entity(a,'2222-3333')),[contactA]:ok(contactA,entity(a,'2222-4444'))}));
 assert.deepEqual([control.phone.action,control.phone.reason],['review','conflict']);
});
// A27-05
test('A27-05 regresión: un 429 en el dominio base también difiere a www sin hacer la llamada',async()=>{
 const bWww={...b,branchUrls:['https://www.audit.example.org/b']};
 const catalog=[a,bWww];
 const clinic=(x:BranchAnchor):BatchClinic=>({target:x.slug,now,requests:[req('s1',x.branchUrls[0])],allowedUrls:new Set(x.branchUrls),currentPhone:{current:x.phones[0]}});
 const hosts:string[]=[];
 const batch=await simulateClinicBatch(catalog,[clinic(a),clinic(bWww)],async u=>{hosts.push(new URL(u).hostname);return ok(u,{}, {status:429,retryAfter:'600'});});
 assert.deepEqual(batch.clinics.map(c=>c.result.sources[0].code),['rate_limited','rate_limited']);
 assert.deepEqual(hosts,['audit.example.org']);
 const cool=new HostCooldowns();
 cool.defer(urlA,'rate_limited',null,now);
 assert.notEqual(cool.get('https://audit.example.org/b',now),null);
 assert.notEqual(cool.get('https://www.audit.example.org/b',now),null);
 assert.equal(cool.get('https://other.audit.example.org/b',now),null);
});
// A27-06
test('A27-06 regresión: el lote de 256 solicitudes a un host y la URL repetida se rechazan antes de la primera llamada',async()=>{
 const catalog:BranchAnchor[]=Array.from({length:32},(_,i)=>({slug:'audit-'+i,name:'Vet '+i,zone:'Z '+i,address:'Calle '+i,
  phones:['2222-'+String(2000+i)],branchUrls:['https://one.example.org/'+i]}));
 const shared='https://one.example.org/sedes';
 const inputs:BatchClinic[]=catalog.map(x=>{
  const urls=[shared,...Array.from({length:7},(_,j)=>'https://one.example.org/'+x.slug+'/'+j)];
  return {target:x.slug,now,requests:urls.map((u,j)=>req('s'+j,u)),allowedUrls:new Set(urls),currentPhone:{current:x.phones[0]}};
 });
 let calls=0;
 await assert.rejects(simulateClinicBatch(catalog,inputs,async u=>{calls++;return ok(u,{});}),/invalid_batch_plan/);
 assert.equal(calls,0);
});
// A27-07
test('A27-07 regresión: un transporte que ignora AbortSignal cierra la corrida y nunca solapa una segunda llamada',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 let inflight=0,maxInflight=0;const entered=Promise.withResolvers<void>();
 const urls=['https://slow1.example.org/a','https://slow2.example.org/a'];
 const transport:SourceTransport=()=>{inflight++;maxInflight=Math.max(maxInflight,inflight);entered.resolve();return new Promise(()=>{});};
 const pending=acquireBatch(urls.map((u,i)=>req('s'+i,u)),a.slug,[a,b],new Set(urls),transport,now);
 await entered.promise;
 t.mock.timers.tick(limits.timeoutMs);
 for(let n=0;n<8;n++)await Promise.resolve();
 t.mock.timers.tick(limits.abortDrainMs);
 const results=await pending;
 assert.deepEqual(results.map(r=>r.code),['transport_stalled','transport_stalled']);
 assert.equal(maxInflight,1);
});
// A27-08
test('A27-08 regresión: el gate rechaza un caso requerido debilitado o totales semánticos alterados',async()=>{
 const individual=summarizeSyntheticSimulation(await runSyntheticSimulation());
 const batch=summarizeSyntheticBatch(await runSyntheticBatch());
 assert.equal(evaluateSyntheticP1(individual,batch).status,'passed');
 const weakened={...individual,cases:individual.cases.map(c=>c.name==='retired_contact'
  ?{...c,phoneAction:'propose' as const,phoneReason:'single_candidate' as const,phoneCandidateCount:1}:c),
  metrics:{...individual.metrics,phone:{...individual.metrics.phone,keep:individual.metrics.phone.keep-1,propose:individual.metrics.phone.propose+1}}};
 const w=evaluateSyntheticP1(weakened,batch);
 assert.equal(w.status,'failed');
 assert.ok(w.issues.includes('case_semantics_changed'));
 const noReviews={...individual,metrics:{...individual.metrics,socialReviews:{keep:5,review:0},identityReviews:{keep:7,review:0}}};
 assert.equal(evaluateSyntheticP1(noReviews,batch).status,'failed');
 // H28.3: a batch that reports an interrupted run or a cross-branch warning is not a clean frozen batch.
 const interrupted={...batch,runStatus:'transport_stalled' as unknown as null};
 assert.equal(evaluateSyntheticP1(individual,interrupted).status,'failed');
 const warned={...batch,clinics:batch.clinics.map((c,i)=>i===2?{...c,linkWarnings:['facebook']}:c)} as unknown as typeof batch;
 assert.equal(evaluateSyntheticP1(individual,warned).status,'failed');
});
// A27-09
test('A27-09 regresión: el perfil vigente de otra sede genera un aviso, nunca un cambio',async()=>{
 const fbB='https://facebook.com/audit-vet-b';
 const clinic=(x:BranchAnchor,fb:string):BatchClinic=>({target:x.slug,now,requests:[req('s1',x.branchUrls[0])],
  allowedUrls:new Set(x.branchUrls),currentPhone:{current:x.phones[0]},currentSocials:{facebook:{current:fb}}});
 const pages:Record<string,TransportResponse>={[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:[fbB]})),
  [b.branchUrls[0]]:ok(b.branchUrls[0],entity(b,'2222-1112',{sameAs:[fbB]}))};
 const batch=await simulateClinicBatch([a,b],[clinic(a,''),clinic(b,fbB)],fixed(pages));
 const [ra,rb]=batch.clinics.map(c=>c.result.socialReviews.facebook);
 assert.deepEqual([ra?.action,ra?.reason,ra?.candidates],['review','profile_review_required',[fbB]]);
 assert.deepEqual([rb?.action,rb?.reason],['keep','agrees']);
 assert.deepEqual(batch.clinics.map(c=>c.linkWarnings),[{facebook:'cross_branch_candidate'},{facebook:'cross_branch_candidate'}]);
 assert.deepEqual(summarizeBatchResult(batch).clinics.map(c=>c.linkWarnings),[['facebook'],['facebook']]);
 const phone=await simulateClinic(input({}),fixed({[urlA]:ok(urlA,entity(a,b.phones[0]))}));
 assert.deepEqual(phone.sources.map(s=>s.code),['identity_unresolved']);
});
// A27-OK
test('A27-OK regresión: el gate no concede autorización y la salida pública no contiene valores de fixtures',async()=>{
 const individual=summarizeSyntheticSimulation(await runSyntheticSimulation());
 const batch=summarizeSyntheticBatch(await runSyntheticBatch());
 const acceptance=evaluateSyntheticP1(individual,batch);
 assert.equal(acceptance.realPilot.status,'not_authorized');
 assert.equal(acceptance.realPilot.recoveryRate,null);
 assert.equal(acceptance.publication.status,'not_authorized');
 const text=JSON.stringify({...individual,batch,acceptance});
 for(const needle of ['PRIVATE_SYNTHETIC_MARKER','2222-','example','facebook.com','instagram.com','Calle','Veterinaria','fixture-a','batch-a','audit-'])
  assert.equal(text.includes(needle),false,needle);
});
