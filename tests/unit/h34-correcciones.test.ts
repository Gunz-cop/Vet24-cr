import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {anchor,other,now,clinicBytes,clinicText,otherBytes} from './h31-fixture.ts';
import * as B from '../../scripts/clinics/editorial-baseline.ts';
import {simulateClinic} from '../../scripts/clinics/simulate-clinic.ts';
import * as D from '../../scripts/clinics/private-dossier.ts';
import {editorFindings,editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import * as F from '../../scripts/clinics/evaluation-freeze.ts';
import * as S from '../../scripts/clinics/schedule-candidate-review.ts';
import {emptySchedule,scheduleSchema} from '../../src/lib/clinic-schema.ts';
import {consolidateCoverage} from '../../scripts/clinics/consolidated-coverage.ts';
import {acquireSource} from '../../scripts/clinics/acquire-source.ts';
import {linkSemanticIssue} from '../../scripts/clinics/link-semantic-gate.ts';
import {publishedProvinces} from '../../src/lib/provinces.ts';
import type {SimulationResult} from '../../scripts/clinics/simulate-clinic.ts';
import {createStore,restoreStore,testRegistry,type StoreOptions,type StorageHandle} from '../helpers/dossier-backend.ts';

// H34 — regressions for the H33 findings. Each H33 counterexample is kept unchanged in
// docs/admin/auditorias/h33-contraejemplos.test.ts as historical evidence; the tests here assert
// the CORRECTED behaviour (the inverse of each counterexample) plus positive controls.
// Fully synthetic: no network, Git, D1, Cloudflare or real data.

const editor={role:'editor',id:'editor-aaaa'} as const,engine={role:'engine',id:'engine-aaaa'} as const,viewer={role:'viewer',id:'viewer-aaaa'} as const;
const url=anchor.branchUrls[0];
const OLD='https://old.example.org/'; // the web value in the snapshot bytes
const blobSha=createHash('sha1').update('blob '+clinicBytes.length+'\0').update(clinicBytes).digest('hex');
const snapshot={slug:'sede',baseCommit:'b'.repeat(40),blobSha};
const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address},telephone:'2222-1111',url};
const transport=async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(entity))});
const run=(currentWeb:Record<string,unknown>,t:Date=now)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],
 allowedUrls:new Set([url]),currentPhone:{current:'2222-1111'},currentWeb:currentWeb as never,editorialSnapshot:snapshot,now:t},transport);
const bound=async()=>{const store=await createStore();return {store,id:await store.open(editor,'sede',now,90,snapshot)};};
// H36: an approval in a bound dossier names the revision it was decided on.
const rev=async(store:D.DossierStore,id:string,t:Date=now)=>({expectedRevision:(await store.read(editor,id,t)).revision});
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return (e as {code?:string}).code??'other';}};
const later=(days:number)=>new Date(now.getTime()+days*86_400_000);

// ---------------------------------------------------------------- H33-01
test('H33-01 (invertido) una línea base obsoleta o vacía no entra en un expediente ligado al snapshot',async()=>{
 for(const currentWeb of [{current:url,candidateSourceIds:['s1']},{current:'',candidateSourceIds:['s1'],protectedDecision:false}]){
  const {store,id}=await bound();
  assert.equal(await code(async()=>await ingestEngineCandidates(store,engine,id,undefined as never,now)),'invalid_entry');
  const r=await run(currentWeb);
  assert.equal(await code(async()=>await ingestEngineCandidates(store,engine,id,r,now,clinicBytes)),'baseline_mismatch');
  assert.equal((await store.read(editor,id,now)).entries.length,0,'nothing was ingested');
  assert.deepEqual(await proposeLinkChange(store,editor,id,snapshot,clinicBytes,now),{status:'nothing_approved'});
 }
});

test('H33-01 sin bytes o con bytes de otro blob la línea base queda sin verificar; con la base auténtica se ingiere',async()=>{
 const r=await run({current:OLD,candidateSourceIds:['s1']});
 assert.deepEqual(r.baseline?.web,{current:OLD,protected:false,retired:[]});
 const a=await bound();
 assert.equal(await code(async()=>await ingestEngineCandidates(a.store,engine,a.id,r,now)),'baseline_unverified');
 assert.equal(await code(async()=>await ingestEngineCandidates(a.store,engine,a.id,r,now,new TextEncoder().encode(clinicText+' '))),'baseline_unverified');
 // A run that leaves a candidate's field out of its baseline cannot skip the comparison.
 assert.equal(await code(async()=>await a.store.ingest(engine,a.id,'sede',snapshot,[{kind:'candidate',field:'web',value:url,sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}],false,now,
  {source:clinicBytes,baseline:{}})),'baseline_unverified');
 const s=await ingestEngineCandidates(a.store,engine,a.id,r,now,clinicBytes);
 assert.equal(s.appended,1);
 const item=(await editorQueue(a.store,editor,a.id,now)).find(i=>i.field==='web')!;
 assert.equal(item.value,url);
 await a.store.append(editor,a.id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-h34'},now,await rev(a.store,a.id));
 const p=await proposeLinkChange(a.store,editor,a.id,snapshot,clinicBytes,now);
 assert.equal(p.status,'ready_for_authorization');
 assert.equal(p.status==='ready_for_authorization'&&p.authorization,'not_granted');
});

test('H33-01 la derivación exige que los bytes sean de la sede del snapshot y compara ambas coordenadas',async()=>{
 const sha=(b:Uint8Array)=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
 // Authentic bytes of ANOTHER sede under this sede's slug: the blob SHA matches the bytes, but the record is not this sede.
 assert.deepEqual(B.deriveSnapshotValues({slug:'sede',baseCommit:'b'.repeat(40),blobSha:sha(otherBytes)},otherBytes),{status:'unverified',reason:'invalid_source'});
 const derived=B.deriveSnapshotValues(snapshot,clinicBytes);
 assert.equal(derived.status,'derived');
 if(derived.status!=='derived')return;
 assert.equal(derived.values.ubicacion,'9.93,-84.08');
 const at=(current:string)=>B.baselineMismatches({ubicacion:{current,protected:false,retired:[]}},derived.values);
 assert.deepEqual(at('9.93,-84.08'),[]);
 assert.deepEqual(at('9.930,-84.080'),[],'numeric equality, not text');
 assert.deepEqual(at('9.93,-84.09'),['ubicacion'],'same latitude, other longitude');
 assert.deepEqual(at('9.94,-84.08'),['ubicacion'],'other latitude, same longitude');
 assert.deepEqual(at(''),['ubicacion'],'an empty declared value never matches a real one');
});

test('H33-01 una ingesta directa en un expediente ligado sin verificación, o con una verificación no plana, se rechaza',async()=>{
 const {store,id}=await bound();
 const entries=[{kind:'candidate',field:'web',value:url,sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}] as never;
 const baseline={web:{current:OLD,protected:false,retired:[]}};
 for(const verification of [undefined,[clinicBytes,baseline],{source:clinicBytes,baseline:[baseline]},{source:clinicBytes,baseline:new Map()}])
  assert.equal(await code(async()=>await store.ingest(engine,id,'sede',snapshot,entries,false,now,verification as never)),'baseline_unverified');
 assert.equal((await store.read(editor,id,now)).entries.length,0);
 assert.equal((await store.ingest(engine,id,'sede',snapshot,entries,false,now,{source:clinicBytes,baseline})).appended,1);
});

test('H33-01 la protección sale de las decisiones del expediente: un valor vigente aprobado exige protectedDecision',async()=>{
 // Dossier not bound to a snapshot: only the protection rule applies.
 const store=await createStore(),id=await store.open(editor,'sede',now);
 const first=await simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),
  currentPhone:{current:'2222-1111'},currentWeb:{current:OLD,candidateSourceIds:['s1']},now},transport);
 await ingestEngineCandidates(store,engine,id,first,now);
 const item=(await editorQueue(store,editor,id,now)).find(i=>i.field==='web')!;
 await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-h34'},now);
 // Later the approved value is the current one. A run that does not protect it is refused.
 const again=(protectedDecision:boolean)=>simulateClinic({target:'sede',catalog:[anchor,other],requests:[{id:'s1',url,provenanceId:'p1',reuse:'public_fact'}],allowedUrls:new Set([url]),
  currentPhone:{current:'2222-1111'},currentWeb:{current:url,candidateSourceIds:['s1'],protectedDecision},now:later(1)},transport);
 assert.equal(await code(async()=>await ingestEngineCandidates(store,engine,id,undefined as never,later(1))),'invalid_entry');
 const unprotected=await again(false);
 assert.equal(await code(async()=>await ingestEngineCandidates(store,engine,id,unprotected,later(1))),'baseline_mismatch');
 await assert.doesNotReject(async()=>await ingestEngineCandidates(store,engine,id,{...unprotected,baseline:{...unprotected.baseline,web:{...unprotected.baseline!.web!,protected:true}}},later(1)));
});

// ---------------------------------------------------------------- H33-02a
test('H33-02a (invertido) un retiro sin candidato llega al expediente como hallazgo tipado y la cobertura lo nombra',async()=>{
 const r=await run({current:OLD,retiredHrefs:[OLD],candidateSourceIds:['s1']});
 assert.equal(r.websiteReview?.reason,'retired_link');
 const {store,id}=await bound();
 const s=await ingestEngineCandidates(store,engine,id,r,now,clinicBytes);
 assert.equal(s.appended,1,'the finding is the appended entry');
 assert.deepEqual((await editorFindings(store,editor,id,now)).map(f=>[f.field,f.reason,f.values]),[['web','retired_link',[OLD]]]);
 assert.equal((await editorQueue(store,editor,id,now)).filter(i=>i.field==='web').length,0,'still no candidate');
 // A repeated identical run does not pile up the same finding.
 assert.equal((await ingestEngineCandidates(store,engine,id,r,now,clinicBytes)).appended,0);
 const input={target:'sede',now,requests:[],allowedUrls:new Set<string>(),currentPhone:{current:'x'},currentWeb:{current:OLD,candidateSourceIds:['s1']}};
 const cov=consolidateCoverage([input],[r]).fields.web;
 assert.equal(cov.outcomes.abstentions,0);
 assert.equal(cov.abstentionReasons.other,0);
 assert.equal(cov.outcomes.negativeFindings,1);
 assert.equal(cov.negativeFindingReasons.retired_link,1);
 // Only the viewer of findings is an editor.
 for(const actor of [engine,viewer])assert.equal(await code(async()=>await editorFindings(store,actor as never,id,now)),'not_permitted');
});

// ---------------------------------------------------------------- H33-02b
test('H33-02b (invertido) evidencia negativa posterior invalida la aprobación sin borrar historial ni revocaciones',async()=>{
 const {store,id}=await bound();
 await ingestEngineCandidates(store,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=(await editorQueue(store,editor,id,now)).find(i=>i.field==='web')!;
 await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,await rev(store,id,now));
 assert.equal((await proposeLinkChange(store,editor,id,snapshot,clinicBytes,now)).status,'ready_for_authorization');
 const t2=later(1);
 const r2=await run({current:OLD,retiredHrefs:[url],candidateSourceIds:['s1']},t2);
 assert.equal(r2.websiteReview?.reason,'retired_value');
 const before=(await store.read(editor,id,t2)).entries;
 await ingestEngineCandidates(store,engine,id,r2,t2,clinicBytes);
 const after=(await store.read(editor,id,t2)).entries;
 assert.deepEqual(after.slice(0,before.length),before,'the history is append-only');
 assert.equal(after.filter(e=>e.kind==='decision').length,1,'no decision was written by the engine');
 assert.equal((await editorQueue(store,editor,id,t2)).find(i=>i.field==='web')!.state,'invalidated');
 assert.deepEqual(await proposeLinkChange(store,editor,id,snapshot,clinicBytes,t2),{status:'blocked',reason:'approval_invalidated',privateOnlyApproved:0});
 assert.deepEqual(await store.approvedLinkPatch(editor,id,t2),{});
 // The state survives serialization and the strict restore.
 const restored=await restoreStore(await store.serialize(editor,t2));
 // H40 (H39-02): the restored history keeps the state; a documental restore is never projected.
 assert.equal(D.candidateStates((await restored.read(editor,id,t2)).entries).get(item.candidateId),'invalidated');
 await assert.rejects(async()=>await editorQueue(restored,editor,id,t2),{code:'continuity_required'});
 // Only a LATER human decision approves it again; a later rejection still revokes it.
 await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-bbb'},t2,await rev(store,id,t2));
 assert.equal((await proposeLinkChange(store,editor,id,snapshot,clinicBytes,t2)).status,'ready_for_authorization');
 await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'reject',reviewRef:'review-ccc'},t2);
 assert.equal((await editorQueue(store,editor,id,t2)).find(i=>i.field==='web')!.state,'rejected');
 // A later finding never turns a rejection into anything else.
 await ingestEngineCandidates(store,engine,id,r2,later(2),clinicBytes);
 assert.equal((await editorQueue(store,editor,id,later(2))).find(i=>i.field==='web')!.state,'rejected');
});

test('H33-02b un hallazgo sobre otro valor o en otro campo no invalida la aprobación',async()=>{
 const {store,id}=await bound();
 await ingestEngineCandidates(store,engine,id,await run({current:OLD,candidateSourceIds:['s1']}),now,clinicBytes);
 const item=(await editorQueue(store,editor,id,now)).find(i=>i.field==='web')!;
 await store.append(editor,id,{kind:'decision',candidateId:item.candidateId,outcome:'approve',reviewRef:'review-aaa'},now,await rev(store,id,now));
 const unbound=await createStore(),u=await unbound.open(editor,'otra',now);
 await unbound.append(engine,u,{kind:'finding',field:'facebook',reason:'retired_value',values:[url]},now);
 const states=D.candidateStates([...(await store.read(editor,id,now)).entries,{kind:'finding',id:'e-ffff',field:'web',reason:'retired_value',complete:true,values:['https://otro.example.org/']}]);
 assert.equal(states.get(item.candidateId),'approve');
 const equivalent=D.candidateStates([...(await store.read(editor,id,now)).entries,{kind:'finding',id:'e-ffff',field:'web',reason:'retired_value',complete:true,values:['https://www.sede.example.org']}]);
 assert.equal(equivalent.get(item.candidateId),'invalidated','an equivalent retired form (www, no trailing slash) counts');
 // The same text retired under ANOTHER field is not evidence about this field.
 const otherField=D.candidateStates([...(await store.read(editor,id,now)).entries,{kind:'finding',id:'e-ffff',field:'facebook',reason:'retired_value',complete:true,values:[url]}]);
 assert.equal(otherField.get(item.candidateId),'approve');
});

test('H33-02a un acortador vigente sin candidato es un hallazgo negativo con su propio motivo',async()=>{
 const short='https://bit.ly/sede-h34';
 const r=await run({current:short,candidateSourceIds:['s1']});
 assert.equal(r.websiteReview?.reason,'shortener_review_required');
 const input={target:'sede',now,requests:[],allowedUrls:new Set<string>(),currentPhone:{current:'x'},currentWeb:{current:short,candidateSourceIds:['s1']}};
 const cov=consolidateCoverage([input],[r]).fields.web;
 assert.equal(cov.outcomes.negativeFindings,1);
 assert.equal(cov.negativeFindingReasons.shortener_review_required,1);
 assert.equal(cov.outcomes.abstentions,0);
});

// ---------------------------------------------------------------- H33-03
test('H33-03 (invertido) las operaciones rechazadas no envenenan el reloj',async()=>{
 const future=later(3650);
 const a=await createStore(),ida=await a.open(editor,'sede',now);
 assert.equal(await code(async()=>await a.append(viewer,ida,{kind:'observation',text:'x'},future)),'not_permitted');
 await assert.doesNotReject(async()=>await a.append(editor,ida,{kind:'observation',text:'ok'},now));
 const b=await createStore();
 assert.equal(await code(async()=>await b.open(editor,'BAD SLUG',future)),'invalid_slug');
 await assert.doesNotReject(async()=>await b.open(editor,'sede',now));
 assert.equal(await code(async()=>await b.open(viewer,'otra',future)),'not_permitted');
 assert.equal(await code(async()=>await b.append(editor,'dos-9999',{kind:'observation',text:'x'},future)),'unknown_dossier');
 assert.equal(await code(async()=>await b.append(editor,await b.open(editor,'otra',now),{kind:'bogus'} as never,future)),'invalid_entry');
 await assert.doesNotReject(async()=>await b.serialize(editor,now));
});

// H36 (H35-02): this test used to assert that a REJECTED read fixed the expiry for good
// (`expiredSeen`). That was the H35-02 defect. The irreversibility is now bound to the ACCEPTED
// clock: a refusal leaves no effect, and an accepted operation past the retention fixes it.
test('H33-03 → H35-02 un vencimiento solo es irreversible con el reloj aceptado; un rechazo no deja efectos',async()=>{
 const c=await createStore(),idc=await c.open(editor,'sede',now),other=await c.open(editor,'otra',now);
 const future=later(3650);
 assert.equal(await code(async()=>await c.read(viewer,idc,future)),'dossier_expired');
 assert.equal(await code(async()=>await c.read(viewer,idc,now)),null,'a refusal is not an observation: nothing to resurrect');
 assert.equal(await code(async()=>await c.read(editor,idc,now)),null);
 // The clock did not move: the other dossier is still usable at the legitimate time.
 await assert.doesNotReject(async()=>await c.read(viewer,other,now));
 const exported=JSON.parse(await c.serialize(editor,now));
 assert.deepEqual(exported.dossiers.map((d:{slug:string})=>d.slug),['sede','otra'],'nothing was hidden from the export');
 assert.equal(await c.purgeExpired(editor,now),0,'and nothing is purged before its retention');
 // An accepted operation still advances the clock, and an expiry it carries is irreversible.
 const d=await createStore(),idd=await d.open(editor,'sede',now,1),keep=await d.open(editor,'otra',now,365);
 await d.read(editor,keep,later(2));
 assert.equal(await code(async()=>await d.read(editor,idd,later(2))),'dossier_expired');
 assert.equal(await code(async()=>await d.read(editor,idd,now)),'invalid_clock','no earlier clock revives it');
 assert.equal(await code(async()=>await d.read(editor,keep,now)),'invalid_clock');
 assert.deepEqual(JSON.parse(await d.serialize(editor,later(2))).dossiers.map((x:{slug:string})=>x.slug),['otra']);
 assert.equal(await d.purgeExpired(editor,later(2)),1);
});

// ---------------------------------------------------------------- H33-04
const freezeKey=(label:string)=>new Uint8Array(createHash('sha256').update(label).digest());
test('H33-04 (invertido) una muestra escogida a mano no verifica: el verificador re-deriva la selección',async()=>{
 const all=F.syntheticCandidates(112),key=freezeKey('h34 key'),seed='semilla-honesta';
 const committed=F.poolCommitment(all);
 const honest=F.freezeEvaluationSet(all,seed,7,key,committed);
 const easy=(c:F.Candidate)=>['Zona 0','Zona 1','Zona 2'].includes(String(c.reference.zona));
 const picked=(['historical_flag','control'] as const).flatMap(st=>{const pool=all.filter(c=>c.stratum===st);return [...pool.filter(easy),...pool.filter(c=>!easy(c))].slice(0,21);});
 const manip=F.freezeEvaluationSet(picked,seed,7,key);
 assert.equal(manip.selection.seedFingerprint,honest.selection.seedFingerprint);
 // Hand-picked manifest, honest seed: the committed pool differs, and with the borrowed digest the selection differs.
 const v=F.verifyFreeze(manip,all,key,{seed,pool:all});
 assert.equal(v.ok,false);assert.ok(v.issues.includes('pool_mismatch'));
 const borrowed={...manip,selection:{...manip.selection,poolCommitment:committed}};
 assert.ok(F.verifyFreeze(borrowed,all,key,{seed,pool:all}).issues.includes('selection_mismatch'));
 // Without the seed and pool, integrity alone is never reported as a verified selection.
 const integrityOnly=F.verifyFreeze(honest,all,key);
 assert.equal(integrityOnly.ok,false);assert.deepEqual(integrityOnly.issues,['selection_unverified']);assert.equal(integrityOnly.selection,'unverified');
 assert.ok(F.verifyFreeze(honest,all,key,{seed:'otra-semilla-x',pool:all}).issues.includes('seed_mismatch'));
 const ok=F.verifyFreeze(honest,all,key,{seed,pool:all});
 assert.deepEqual(ok,{ok:true,issues:[],drifted:0,unsealedHoldout:false,selection:'derived',poolBinding:'catalog',exclusions:0,poolDrift:{added:0,removed:0},entropy:'not_demonstrated'});
 assert.equal(honest.selection.seedSource,'caller_supplied_unverified');
 await assert.rejects(async()=>F.freezeEvaluationSet(all,seed,7,key,'0'.repeat(64)),/pool_commitment_mismatch/);
 // The commitment covers the stratum too: moving one sede to the other stratum changes it.
 const moved=all.map((c,i)=>i===0?{...c,stratum:c.stratum==='control'?'historical_flag' as const:'control' as const}:c);
 assert.notEqual(F.poolCommitment(moved),committed);
 assert.ok(F.verifyFreeze(honest,all,key,{seed,pool:moved}).issues.includes('pool_mismatch'));
});

test('H33-04 claves degeneradas o de longitud distinta de 32 bytes se rechazan',async()=>{
 const all=F.syntheticCandidates(112);
 const constant=new Uint8Array(32).fill(7),zeros=new Uint8Array(32),long=new Uint8Array(64).map((_,i)=>i),short=freezeKey('x').slice(0,31);
 const lowDiversity=new Uint8Array(32).map((_,i)=>i%8);
 for(const bad of [constant,zeros,long,short,lowDiversity]){
  assert.equal(F.validKey(bad),false);
  await assert.rejects(async()=>F.freezeEvaluationSet(all,'semilla-x-123',7,bad),/invalid_key/);
 }
 const good=F.freezeEvaluationSet(all,'semilla-x-123',7,freezeKey('h34 key'));
 for(const bad of [zeros,long])assert.ok(F.verifyFreeze(good,all,bad,{seed:'semilla-x-123',pool:all}).issues.includes('commitment_mode'));
});

test('H33-09 M15 cada compromiso usa su propia etiqueta de dominio (vector conocido) y no son intercambiables',async()=>{
 const all=F.syntheticCandidates(112),key=freezeKey('h34 kat key'),seed='semilla-kat-001';
 assert.deepEqual(F.FREEZE_DOMAINS,{seed:'vet24:freeze:seed:v3',pool:'vet24:freeze:pool:v3',rank:'vet24:freeze:rank:v3',
  reference:'vet24:freeze:reference:v3',publicReference:'vet24:freeze:public-reference:v3',manifest:'vet24:freeze:manifest:v3'});
 const m=F.freezeEvaluationSet(all,seed,7,key);
 const {manifestFingerprint,...body}=m;
 const hmac=(domain:string)=>createHmac('sha256',key).update(domain+'\0').update(F.canonical(body)).digest('hex');
 assert.equal(manifestFingerprint,hmac('vet24:freeze:manifest:v3'),'manifest HMAC under its exact label');
 for(const wrong of ['vet24:freeze:reference:v3','vet24:freeze:manifest:v2','vet24:freeze:reference:v2'])assert.notEqual(manifestFingerprint,hmac(wrong));
 // A manifest authenticated under another domain is rejected.
 assert.ok(F.verifyFreeze({...m,manifestFingerprint:hmac('vet24:freeze:reference:v3')},all,key,{seed,pool:all}).issues.includes('manifest_altered'));
 const sha=(domain:string,text:string)=>createHash('sha256').update(domain+'\0').update(text).digest('hex');
 assert.equal(m.selection.seedFingerprint,sha('vet24:freeze:seed:v3',seed));
 assert.notEqual(m.selection.seedFingerprint,createHash('sha256').update(seed).digest('hex'));
 const holdout=m.entries.find(e=>e.holdout)!,ref=all.find(c=>c.slug===holdout.slug)!.reference;
 assert.equal(holdout.fingerprint,createHmac('sha256',key).update('vet24:freeze:reference:v3\0')
  .update(F.canonical({slug:holdout.slug,stratum:holdout.stratum,seedFingerprint:m.selection.seedFingerprint,reference:ref})).digest('hex'));
 const unkeyed=F.freezeEvaluationSet(all,seed,7);
 const {manifestFingerprint:plainFp,...plainBody}=unkeyed;
 assert.equal(plainFp,sha('vet24:freeze:manifest:v3',F.canonical(plainBody)));
});

// ---------------------------------------------------------------- H33-05
test('H33-05 (invertido) la puerta de enlaces rechaza familias semánticamente ajenas al campo',async()=>{
 const rejected=['https://wa.me/50688881111','https://t.me/juan_perez_vet','https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit',
  'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view','https://www.google.com/maps/place/Clinica+Perez','https://example.org/contacto/maria-perez-88881111'];
 for(const v of rejected){
  const s=await createStore(),id=await s.open(editor,'sede',now);
  assert.equal(await code(async()=>await s.append(engine,id,{kind:'candidate',field:'web',value:v,sourceRef:'s1'},now)),'value_not_allowed',v);
 }
 const cases:[('web'|'facebook'|'instagram'),string,string|null][]=[
  ['web','https://sede.example.org/',null],['web','https://sede.example.org/contacto',null],
  ['web','https://facebook.com/sede-oficial','wrong_platform'],['web','https://waze.com/ul?ll=9.9,-84.0','map_listing'],
  ['web','https://example.org/tel-8888-1111','phone_in_path'],['web','https://example.org/pagina/123456789012',null],
  ['web','https://example.org/equipo/maria.perez@correo.example','email_in_path'],['web','https://example.org/mailto:maria','email_in_path'],
  ['web','https://sede.example.org/private-marker-7f3a','private_marker'],['instagram','https://instagram.com/PRIVATE_MARKER_x','private_marker'],
  ['facebook','https://facebook.com/sede-oficial',null],['facebook','https://facebook.com/groups/vecinos','not_a_profile'],
  ['facebook','https://facebook.com/photo.php','not_a_profile'],['facebook','https://instagram.com/sede','wrong_platform'],
  ['instagram','https://instagram.com/sede.oficial',null],['instagram','https://instagram.com/p/AbCdEf','not_a_profile'],
  ['instagram','https://instagram.com/reel/AbCdEf','not_a_profile']];
 for(const [field,value,expected] of cases)assert.equal(linkSemanticIssue(field,value),expected,field+' '+value);
});

test('H33-05 una URL que pasa la puerta sigue exigiendo la decisión humana',async()=>{
 const s=await createStore(),id=await s.open(editor,'sede',now);
 await s.append(engine,id,{kind:'candidate',field:'web',value:'https://sede.example.org/',sourceRef:'s1'},now);
 assert.deepEqual((await editorQueue(s,editor,id,now)).map(i=>i.state),['pending']);
 assert.deepEqual(await s.approvedLinkPatch(editor,id,now),{});
 // Stored values that the stricter gate now refuses invalidate a restored snapshot (strict restore).
 const raw=JSON.parse(await s.serialize(editor,now));
 const legacy={schemaVersion:1,counters:raw.counters,dossiers:raw.dossiers.map((d:{entries:{value?:string}[]})=>({...d,entries:d.entries.map(e=>({...e,value:'https://wa.me/50688881111'}))}))};
 assert.equal(await code(async()=>await restoreStore(JSON.stringify(legacy))),'invalid_snapshot');
});

// ---------------------------------------------------------------- H33-06
const graphTransport=(graph:unknown)=>async(u:string)=>({status:200,finalUrl:u,contentType:'application/ld+json',body:Buffer.from(JSON.stringify({'@graph':graph}))});
const node=(branch:typeof anchor,patch:Record<string,unknown>={})=>({'@type':'VeterinaryCare',name:branch.name,url:branch.branchUrls[0],
 address:{addressLocality:branch.zone,streetAddress:branch.address},...patch});
const acquire=(graph:unknown)=>acquireSource({id:'s1',url,provenanceId:'p1',reuse:'public_fact'},'sede',[anchor,other],new Set([url]),graphTransport(graph),now);
test('H33-06 un nodo híbrido con señales secundarias de otra sede en el mismo documento se abstiene',async()=>{
 const shared={sameAs:['https://facebook.com/otra-oficial'],geo:{'@type':'GeoCoordinates',latitude:9.5,longitude:-84.5}};
 for(const graph of [[node(anchor,shared),node(other,shared)],[node(other,shared),node(anchor,shared)],
  [node(anchor,{telephone:'2222-7777'}),node(other,{telephone:'2222-7777'})],
  [node(anchor,{geo:shared.geo}),node(other,{geo:{'@type':'GeoCoordinates',latitude:9.5002,longitude:-84.5001}})]]){
  const r=await acquire(graph);
  assert.equal(r.code,'identity_unresolved');
  assert.deepEqual([r.contacts,r.socials],[[],[]]);
  assert.equal(r.targetPhoneConcern,'unresolved');
 }
});
test('H33-06 control: páginas multi-sede con señales propias siguen resolviendo en ambos órdenes',async()=>{
 const a=node(anchor,{sameAs:['https://facebook.com/sede-oficial'],telephone:'2222-1111'}),b=node(other,{sameAs:['https://facebook.com/otra-oficial'],telephone:'2222-1112'});
 for(const graph of [[a,b],[b,a]]){
  const r=await acquire(graph);
  assert.equal(r.code,'available');
  assert.deepEqual(r.socials.map(s=>s.value),['https://facebook.com/sede-oficial']);
 }
});

// ---------------------------------------------------------------- H33-07 / H33-08
const clock=new Date('2026-12-06T18:00:00Z');
const obs=[{sourceId:'s1',observedAt:'2026-12-05T10:00:00-06:00',identity:'matched' as const,weekdays:[{day:1,kind:'open' as const,intervals:[{start:480,end:1020}]}]}];
test('H33-07 (invertido) un horario retirado sin normalizar bloquea su equivalente normalizado',async()=>{
 const cur=scheduleSchema.parse(emptySchedule('unknown'));
 for(const raw of [[{start:720,end:1020},{start:480,end:720}],[{start:480,end:720},{start:720,end:1020}],[{start:480,end:1020}]])
  assert.equal(S.reconcileSchedule('t',{current:cur,retiredDays:{1:[{kind:'open',intervals:raw} as never]}},obs,clock).weekdays[1].reason,'retired_value');
 // Another value for the same day is still offered.
 assert.equal(S.reconcileSchedule('t',{current:cur,retiredDays:{1:[{kind:'open',intervals:[{start:480,end:1000}]}]}},obs,clock).weekdays[1].reason,'schedule_review_required');
 const dated=S.reconcileSchedule('t',{current:cur,retiredDates:{'2026-12-25':[{kind:'open',intervals:[{start:600,end:720},{start:480,end:600}]}] as never}},
  [{...obs[0],weekdays:[],exceptions:[{date:'2026-12-25',kind:'open',intervals:[{start:480,end:720}]}]}],clock);
 assert.equal(dated.exceptions[0].decision.reason,'retired_value');
});

test('H33-08 (invertido) una revisión de horario solo se aplica sobre la línea base con la que se calculó',async()=>{
 const old=scheduleSchema.parse(emptySchedule('unknown'));
 const rev=S.reconcileSchedule('t',{current:old},obs,clock);
 assert.equal(rev.baselineDigest,S.scheduleBaselineDigest(old));
 const newer=scheduleSchema.parse({...old,days:old.days.map((d,i)=>i===1?{kind:'closed'}:d)});
 await assert.rejects(async()=>S.previewAcceptedCandidates(newer,rev,{weekdays:[1]}),/baseline_mismatch/);
 await assert.rejects(async()=>S.previewAcceptedCandidates(newer,rev,{}),/baseline_mismatch/);
 await assert.rejects(async()=>S.previewAcceptedCandidates(old,{...rev,baselineDigest:undefined} as never,{}),/baseline_mismatch/);
 // A tampered per-day `current` is refused even with the right digest.
 const forged={...rev,weekdays:rev.weekdays.map((d,i)=>i===1?{...d,current:{kind:'closed' as const}}:d)};
 await assert.rejects(async()=>S.previewAcceptedCandidates(old,forged,{weekdays:[1]}),/baseline_mismatch/);
 assert.deepEqual(S.previewAcceptedCandidates(old,rev,{weekdays:[1]}).days[1],{kind:'open',intervals:[{start:480,end:1020}]});
 // The same for an exception date: a tampered `current` is refused even with the right digest.
 const exRev=S.reconcileSchedule('t',{current:old},[{sourceId:'s1',observedAt:'2026-12-05T10:00:00-06:00',identity:'matched' as const,
  exceptions:[{date:'2026-12-25',kind:'closed' as const,reason:'holiday' as const}]}],clock);
 assert.equal(exRev.exceptions[0]?.decision.reason,'schedule_review_required');
 const exForged={...exRev,exceptions:exRev.exceptions.map(e=>({...e,decision:{...e.decision,current:{kind:'open' as const,intervals:[{start:480,end:720}]}}}))};
 await assert.rejects(async()=>S.previewAcceptedCandidates(old,exForged as never,{dates:['2026-12-25']}),/baseline_mismatch/);
 assert.deepEqual(S.previewAcceptedCandidates(old,exRev,{dates:['2026-12-25']}).exceptions,[{date:'2026-12-25',day:{kind:'closed'}}]);
 // Recomputed on the newer baseline, the human decision is visible again as a difference to review.
 assert.equal(S.reconcileSchedule('t',{current:newer},obs,clock).weekdays[1].current?.kind,'closed');
});

// ---------------------------------------------------------------- H33-09 (M07, M11)
test('H33-09 M07 la cobertura de una corrida interrumpida no cuenta candidatos de web ni de redes',async()=>{
 const r=await run({current:OLD,candidateSourceIds:['s1']});
 assert.equal(r.websiteReview?.candidates.length,1);
 const interrupted:SimulationResult={...r,runStatus:'transport_stalled'};
 // applyRunAbstention only rewrites phone proposals and schedules: the web candidate is still in the result.
 assert.equal(interrupted.websiteReview?.candidates.length,1);
 const input={target:'sede',now,requests:[],allowedUrls:new Set<string>(),currentPhone:{current:'2222-1111'},currentWeb:{current:OLD,candidateSourceIds:['s1']}};
 const cov=consolidateCoverage([input],[interrupted]);
 assert.equal(cov.runStatus,'transport_stalled');
 assert.deepEqual([cov.fields.web.outcomes.candidates,cov.fields.web.outcomes.abstentions,cov.fields.web.abstentionReasons.run_interrupted],[0,1,1]);
 assert.equal(cov.clinicsWithAnyCandidate,0);
 assert.equal(consolidateCoverage([input],[r]).fields.web.outcomes.candidates,1,'control without interruption');
});

test('H33-09 M11 una ingesta marcada interrumpida no escribe nada aunque reciba entradas',async()=>{
 const s=await createStore(),id=await s.open(editor,'sede',now);
 const entries=[{kind:'candidate' as const,field:'web' as const,value:'https://sede.example.org/',sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]},
  {kind:'finding' as const,field:'web' as const,reason:'retired_link' as const,values:[OLD]}];
 assert.deepEqual(await s.ingest(engine,id,'sede',undefined,entries,true,now),{appended:0,skippedNotAllowed:0,skippedCapacity:0});
 assert.equal((await s.read(editor,id,now)).entries.length,0);
 assert.deepEqual(await s.ingest(engine,id,'sede',undefined,entries,false,now),{appended:2,skippedNotAllowed:0,skippedCapacity:0},'control');
});

// ---------------------------------------------------------------- Provinces
test('H34 provincias: una sola fuente (src/lib/provinces.ts) para el motor y el espejo; las vistas la reflejan',async()=>{
 const {PROVINCES}=await import('../../scripts/clinics/field-values.ts');
 const {MIRROR_PROVINCES}=await import('../../src/lib/agent-markdown.ts');
 assert.deepEqual([...PROVINCES],publishedProvinces.map(p=>p.nombre));
 assert.equal(MIRROR_PROVINCES,publishedProvinces);
 // Presentation lists that keep their own markup still name exactly the published provinces.
 const filters=readFileSync(new URL('../../src/components/FiltrosProvincia.astro',import.meta.url),'utf8');
 assert.deepEqual([...filters.matchAll(/nombre: "([^"]+)", slug: "([^"]+)"/g)].map(m=>[m[1],m[2]]).filter(([n])=>n!=='Todas'),publishedProvinces.map(p=>[p.nombre,p.slug]));
 for(const file of ['scripts/clinics/field-values.ts','src/lib/agent-markdown.ts']){
  const text=readFileSync(new URL('../../'+file,import.meta.url),'utf8');
  assert.doesNotMatch(text,/'Guanacaste'|"Guanacaste"/,file+' must not keep its own copy');
 }
});
