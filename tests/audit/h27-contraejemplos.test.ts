// Contraejemplos de la auditoría independiente H27 (SHA 8986821857a2c82c49e2c3e7bf33337c49fb2300).
// Fixtures exclusivamente sintéticos, reloj fijo y transporte inyectado; sin red.
// Fuera del glob de CI (tests/unit/*.test.ts) a propósito: cada prueba AFIRMA el
// comportamiento defectuoso observado en el SHA auditado, junto con un control
// que muestra que la protección sí funciona con la forma canónica exacta.
// Cuando se corrija un hallazgo, la prueba correspondiente debe fallar y
// reescribirse como prueba de regresión del comportamiento correcto.
// Ejecutar: node --test tests/audit/h27-contraejemplos.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateClinic,type SimulationInput} from '../../scripts/clinics/simulate-clinic.ts';
import {simulateClinicBatch,type BatchClinic} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {acquireBatch,type SourceTransport,type TransportResponse} from '../../scripts/clinics/acquire-source.ts';
import {HostCooldowns} from '../../scripts/clinics/host-cooldowns.ts';
import type {BranchAnchor} from '../../scripts/clinics/branch-identity.ts';
import {runSyntheticSimulation,summarizeSyntheticSimulation} from '../../scripts/clinics/synthetic-simulation.ts';
import {runSyntheticBatch,summarizeSyntheticBatch} from '../../scripts/clinics/synthetic-batch.ts';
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

// A27-01 — Retiro de perfil social eludido por variante de alias (www / barra final / m.)
test('A27-01 social: un perfil retirado reaparece como candidato nuevo si cambia www o la barra final',async()=>{
 const retired='https://facebook.com/audit-vet-a';
 const run=(sameAs:string)=>simulateClinic(input({currentSocials:{facebook:{current:'',retiredValues:[retired],protectedDecision:true}}}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:[sameAs]}))}));
 // Control: misma forma exacta -> se conserva el retiro.
 const control=await run(retired);
 assert.deepEqual([control.socialReviews.facebook?.action,control.socialReviews.facebook?.reason],['keep','retired_value']);
 // Contraejemplos: mismo perfil, otra grafía -> candidato "nuevo", motivo sin rastro del retiro.
 for(const variant of ['https://www.facebook.com/audit-vet-a','https://facebook.com/audit-vet-a/','https://m.facebook.com/audit-vet-a']){
  const r=await run(variant);
  // Con decisión protegida el motivo es protected_decision; nunca retired_value.
  assert.equal(r.socialReviews.facebook?.action,'review');
  assert.equal(r.socialReviews.facebook?.reason,'protected_decision');
  assert.deepEqual(r.socialReviews.facebook?.candidates.length,1);
 }
 // Efecto colateral: un valor actual que coincide salvo www se manda a revisión en vez de "agrees".
 const agree=await simulateClinic(input({currentSocials:{facebook:{current:retired}}}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:['https://www.facebook.com/audit-vet-a/']}))}));
 assert.equal(agree.socialReviews.facebook?.reason,'profile_review_required');
});

// A27-02 — Retiro de web eludido por barra final o www (retiredHrefs compara href exacto)
test('A27-02 web: una URL retirada reaparece como candidata si difiere solo en barra final o www',async()=>{
 const web='https://audit.example.org/sede-a';
 const catalog=[{...a,branchUrls:[web]},b];
 const run=(retiredHrefs:string[])=>simulateClinic(input({catalog,requests:[req('s1',web)],allowedUrls:new Set([web]),
  currentWeb:{current:'https://old.example.org/',candidateSourceIds:['s1'],retiredHrefs}}),fixed({[web]:ok(web,entity(catalog[0],'2222-1111'))}));
 const control=await run([web]);
 assert.deepEqual([control.websiteReview?.action,control.websiteReview?.reason],['keep','retired_value']);
 for(const variant of [web+'/','https://www.audit.example.org/sede-a']){
  const r=await run([variant]);
  assert.deepEqual([r.websiteReview?.action,r.websiteReview?.reason,r.websiteReview?.candidates],['review','website_review_required',[web]]);
 }
});

// A27-03 — Retiro de identidad eludido por mayúsculas; coincidencias de mayúsculas producen revisión espuria
test('A27-03 identidad: dirección retirada en otra capitalización se presenta como cambio protegido ordinario',async()=>{
 const run=(address:string)=>simulateClinic(input({currentIdentity:{direccion:{current:a.address,retiredValues:['Calle Vieja A']}}}),
  fixed({[urlA]:ok(urlA,entity(a,'2222-1111',{address:{addressLocality:a.zone,streetAddress:address}}))}));
 const control=await run('Calle Vieja A');
 assert.deepEqual([control.identityReviews.direccion?.action,control.identityReviews.direccion?.reason],['keep','retired_value']);
 const bypass=await run('CALLE VIEJA A');
 assert.deepEqual([bypass.identityReviews.direccion?.action,bypass.identityReviews.direccion?.reason,bypass.identityReviews.direccion?.candidates],
  ['review','protected_decision',['CALLE VIEJA A']]);
 // La identidad de sede (NFKC + minúsculas) acepta 'CALLE A' como la misma dirección,
 // pero la reconciliación (NFC, sensible a mayúsculas) la trata como cambio.
 const spurious=await run('CALLE A');
 assert.equal(spurious.sources[0].identity,'matched');
 assert.deepEqual([spurious.identityReviews.direccion?.action,spurious.identityReviews.direccion?.reason],['review','protected_decision']);
});

// A27-04 — Contradicción sobre la propia sede suprimida: se propone igualmente
test('A27-04 contradicción intra/entre fuentes descartada como abstención y teléfono propuesto',async()=>{
 // (a) Mismo documento: entidad completa con 2222-3333 y entidad parcial de la MISMA sede (nombre+zona) con 2222-4444.
 const partial={'@type':'VeterinaryCare',name:a.name,address:{addressLocality:a.zone},telephone:'2222-4444'};
 const one=await simulateClinic(input({}),fixed({[urlA]:ok(urlA,{'@graph':[entity(a,'2222-3333'),partial]})}));
 assert.deepEqual([one.phone.action,one.phone.reason,one.phone.candidates],['propose','single_candidate',['2222-3333']]);
 // (b) Dos fuentes: la segunda contiene dos entidades completas de la sede con teléfonos distintos -> se abstiene
 // (identity_unresolved) y su contradicción desaparece; la primera basta para proponer.
 const two=await simulateClinic(input({requests:[req('s1',urlA),req('s2',contactA)]}),fixed({
  [urlA]:ok(urlA,entity(a,'2222-3333')),
  [contactA]:ok(contactA,[entity(a,'2222-3333'),entity(a,'2222-4444')])}));
 assert.deepEqual(two.sources.map(s=>s.code),['available','identity_unresolved']);
 assert.deepEqual([two.phone.action,two.phone.reason],['propose','single_candidate']);
 // Control: si ambas fuentes se aceptan por separado, el conflicto sí se detecta.
 const control=await simulateClinic(input({requests:[req('s1',urlA),req('s2',contactA)]}),fixed({
  [urlA]:ok(urlA,entity(a,'2222-3333')),[contactA]:ok(contactA,entity(a,'2222-4444'))}));
 assert.deepEqual([control.phone.action,control.phone.reason],['review','conflict']);
});

// A27-05 — Cooldown por hostname literal: alias www del mismo host no queda diferido
test('A27-05 cooldown: un 429 en audit.example.org no difiere www.audit.example.org',async()=>{
 const bWww={...b,branchUrls:['https://www.audit.example.org/b']};
 const catalog=[a,bWww];
 const clinic=(x:BranchAnchor):BatchClinic=>({target:x.slug,now,requests:[req('s1',x.branchUrls[0])],
  allowedUrls:new Set(x.branchUrls),currentPhone:{current:x.phones[0]}});
 const hosts:string[]=[];
 const transport:SourceTransport=async u=>{hosts.push(new URL(u).hostname);
  return u===urlA?ok(u,{}, {status:429,retryAfter:'600'}):ok(u,entity(bWww,'2222-1112'));};
 const batch=await simulateClinicBatch(catalog,[clinic(a),clinic(bWww)],transport);
 assert.deepEqual(batch.clinics.map(c=>c.result.sources[0].code),['rate_limited','available']);
 assert.deepEqual(hosts,['audit.example.org','www.audit.example.org']);
 // Control: misma grafía de host -> la segunda sede sí queda diferida sin llamada.
 const cool=new HostCooldowns();
 cool.defer(urlA,'rate_limited',null,now);
 assert.notEqual(cool.get('https://audit.example.org/b',now),null);
 assert.equal(cool.get('https://www.audit.example.org/b',now),null);
});

// A27-06 — Presupuesto sin límite por host ni deduplicación: 256 llamadas al mismo host al mismo instante
test('A27-06 presupuesto: el lote admite 256 llamadas al mismo host y la misma URL repetida entre sedes',async()=>{
 const catalog:BranchAnchor[]=Array.from({length:32},(_,i)=>({slug:'audit-'+i,name:'Vet '+i,zone:'Z '+i,address:'Calle '+i,
  phones:['2222-'+String(2000+i)],branchUrls:['https://one.example.org/'+i]}));
 const shared='https://one.example.org/sedes';
 const inputs:BatchClinic[]=catalog.map(x=>{
  const urls=[shared,...Array.from({length:7},(_,j)=>'https://one.example.org/'+x.slug+'/'+j)];
  return {target:x.slug,now,requests:urls.map((u,j)=>req('s'+j,u)),allowedUrls:new Set(urls),currentPhone:{current:x.phones[0]}};
 });
 let calls=0,sharedCalls=0;
 const batch=await simulateClinicBatch(catalog,inputs,async u=>{calls++;if(u===shared)sharedCalls++;return ok(u,{});});
 assert.equal(batch.requestedSources,256);
 assert.equal(calls,256);
 assert.equal(sharedCalls,32);
 assert.ok(inputs.every(x=>x.now.getTime()===now.getTime()));
});

// A27-07 — Transporte que ignora la cancelación: llamadas solapadas tras el timeout
test('A27-07 transporte: tras el timeout, una llamada que ignora AbortSignal sigue en vuelo mientras empieza la siguiente',{timeout:20000},async()=>{
 let inflight=0,maxInflight=0;
 const urls=['https://slow1.example.org/a','https://slow2.example.org/a'];
 const transport:SourceTransport=async()=>{inflight++;maxInflight=Math.max(maxInflight,inflight);
  await new Promise(r=>setTimeout(r,7000));inflight--;return ok(urls[0],{});};
 const results=await acquireBatch(urls.map((u,i)=>req('s'+i,u)),a.slug,[a,b],new Set(urls),transport,now);
 assert.deepEqual(results.map(r=>r.code),['temporary_failure','temporary_failure']);
 assert.equal(maxInflight,2);
});

// A27-08 — El gate P1 congela nombres y conteos de adquisición, no la decisión de cada caso requerido
test('A27-08 gate: aprueba aunque un caso requerido cambie su decisión semántica',async()=>{
 const individual=summarizeSyntheticSimulation(await runSyntheticSimulation());
 const batch=summarizeSyntheticBatch(await runSyntheticBatch());
 assert.equal(evaluateSyntheticP1(individual,batch).status,'passed');
 // Simula un cambio coordinado de fixture+oráculo que debilita 'retired_contact'
 // (el retiro deja de protegerse) y 'other_branch' (deja de reportarse otra sede).
 const weakened={...individual,cases:individual.cases.map(c=>c.name==='retired_contact'
  ?{...c,phoneAction:'propose' as const,phoneReason:'single_candidate' as const,phoneCandidateCount:1}:c),
  metrics:{...individual.metrics,phone:{...individual.metrics.phone,keep:individual.metrics.phone.keep-1,propose:individual.metrics.phone.propose+1}}};
 assert.equal(evaluateSyntheticP1(weakened,batch).status,'passed');
 // Tampoco se fijan las acciones por campo del lote individual (social/web/identidad):
 const noReviews={...individual,metrics:{...individual.metrics,socialReviews:{keep:5,review:0},identityReviews:{keep:7,review:0}}};
 assert.equal(evaluateSyntheticP1(noReviews,batch).status,'passed');
});

// A27-09 — Sin control de unicidad entre sedes para perfiles sociales (el teléfono sí lo tiene vía catálogo)
test('A27-09 multisede: el perfil social vigente de la sede B se ofrece como candidato nuevo para A sin señal de cruce',async()=>{
 const fbB='https://facebook.com/audit-vet-b';
 const clinic=(x:BranchAnchor,fb:string):BatchClinic=>({target:x.slug,now,requests:[req('s1',x.branchUrls[0])],
  allowedUrls:new Set(x.branchUrls),currentPhone:{current:x.phones[0]},currentSocials:{facebook:{current:fb}}});
 const pages:Record<string,TransportResponse>={[urlA]:ok(urlA,entity(a,'2222-1111',{sameAs:[fbB]})),
  [b.branchUrls[0]]:ok(b.branchUrls[0],entity(b,'2222-1112',{sameAs:[fbB]}))};
 const batch=await simulateClinicBatch([a,b],[clinic(a,''),clinic(b,fbB)],fixed(pages));
 const [ra,rb]=batch.clinics.map(c=>c.result.socialReviews.facebook);
 assert.deepEqual([ra?.action,ra?.reason,ra?.candidates],['review','profile_review_required',[fbB]]);
 assert.deepEqual([rb?.action,rb?.reason],['keep','agrees']);
 assert.equal(batch.coverage.facebook.identityUnresolved,0);
 // Control: el teléfono de B en la página de A sí se detecta por el catálogo y se retiene.
 const phone=await simulateClinic(input({}),fixed({[urlA]:ok(urlA,entity(a,b.phones[0]))}));
 assert.deepEqual(phone.sources.map(s=>s.code),['identity_unresolved']);
});

// Comprobaciones negativas (no defectos): el gate no autoriza y el informe no filtra valores.
test('A27-OK gate no concede autorización y el informe CLI no contiene valores de fixtures',async()=>{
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
