import test from 'node:test';
import assert from 'node:assert/strict';
import {emptySchedule,scheduleSchema,type ScheduleV1} from '../../src/lib/clinic-schema.ts';
import {reconcileSchedule,type ScheduleObservation} from '../../scripts/clinics/schedule-candidate-review.ts';
import {reconcileLocation} from '../../scripts/clinics/location-candidate-review.ts';
import {createSimulatedDossierStore,restoreSimulatedDossierStore,DossierError,type DossierActor} from '../../scripts/clinics/private-dossier.ts';
import {editorQueue,ingestEngineCandidates} from '../../scripts/clinics/editorial-bridge.ts';
import {engineResult,resealedExport,now as dossierNow} from './h31-fixture.ts';

// Regressions for findings of the post-H31 audit (own code, synthetic data only).
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return e instanceof DossierError?e.code:'other';}};
const editor:DossierActor={role:'editor',id:'editor-one'},engine:DossierActor={role:'engine',id:'engine-bot'};

test('AUD-01 a restored snapshot cannot carry counters behind its own ids (no id collision, no silent overwrite)',async()=>{
 const store=await createSimulatedDossierStore();
 const id=await store.open(editor,'sede-uno',dossierNow);
 for(const v of ['https://a.example.org/','https://b.example.org/','https://c.example.org/'])
  await store.append(engine,id,{kind:'candidate',field:'web',value:v,sourceRef:'s1'},dossierNow);
 const snapshot=await store.serialize(editor,dossierNow);
 for(const counters of [{dossier:0,entry:0},{dossier:1,entry:2},{dossier:-1,entry:3},{dossier:1,entry:-4}])
  assert.equal(await code(async()=>await restoreSimulatedDossierStore(await resealedExport(snapshot,x=>{x.counters=counters;}))),'invalid_snapshot',JSON.stringify(counters));
 // A faithful snapshot still restores, and new ids continue after the existing ones.
 const again=await restoreSimulatedDossierStore(await store.serialize(editor,dossierNow));
 const second=await again.open(editor,'sede-dos',dossierNow);
 assert.notEqual(second,id);
 assert.equal((await again.read(editor,id,dossierNow)).entries.length,3);
 // Exhaustion must fail without allocating an out-of-range identifier.
 const exhausted=await resealedExport(await store.serialize(editor,dossierNow),x=>{x.counters.entry=0xffffffff;x.counters.dossier=0xffffffff;});
 const stale=await restoreSimulatedDossierStore(exhausted);
 await assert.rejects(async()=>await stale.open(editor,'otra',dossierNow),{code:'invalid_snapshot'});
 await assert.rejects(async()=>await stale.append(engine,id,{kind:'observation',text:'prueba'},dossierNow),{code:'invalid_snapshot'});
 assert.deepEqual(JSON.parse(await stale.serialize(editor,dossierNow)),JSON.parse(exhausted));
});

test('AUD-02 an interrupted engine run appends no candidates to the dossier',async()=>{
 const result=await engineResult();
 const store=await createSimulatedDossierStore();
 const id=await store.open(editor,'sede',dossierNow);
 const summary=await ingestEngineCandidates(store,engine,id,{...result,runStatus:'transport_stalled'},dossierNow);
 assert.deepEqual(summary,{appended:0,skippedNotAllowed:0,skippedCapacity:0,skippedNoCandidate:0,interrupted:true});
 assert.equal((await editorQueue(store,editor,id,dossierNow)).length,0);
});

const now=new Date('2026-12-05T12:00:00Z');
const t=(h:number)=>h*60;
const obs=(patch:Partial<ScheduleObservation>):ScheduleObservation=>({sourceId:'o1',observedAt:'2026-12-01T12:00:00Z',identity:'matched',...patch});
const base=():ScheduleV1=>scheduleSchema.parse(emptySchedule());

test('AUD-03 midnight spill-over from one source is never hidden by another source or by an explicit unknown',async()=>{
 // Source A: Friday 22:00-02:00 (spills into Saturday 00:00-02:00). Source B: Saturday 08:00-18:00.
 const split=reconcileSchedule('s',{current:base()},[
  obs({sourceId:'a',weekdays:[{day:5,kind:'open',intervals:[{start:t(22),end:t(2)}]}]}),
  obs({sourceId:'b',weekdays:[{day:6,kind:'open',intervals:[{start:t(8),end:t(18)}]}]})],now);
 assert.deepEqual([split.weekdays[6].action,split.weekdays[6].reason,split.weekdays[6].candidates],['review','partial_day',[]]);
 // Same source: Friday spill plus an explicit unknown Saturday.
 const unknown=reconcileSchedule('s',{current:base()},[
  obs({weekdays:[{day:5,kind:'open',intervals:[{start:t(22),end:t(2)}]},{day:6,kind:'unknown'}]})],now);
 assert.deepEqual([unknown.weekdays[6].action,unknown.weekdays[6].reason],['review','partial_day']);
 // Without any spill the ordinary single claim is unchanged.
 const plain=reconcileSchedule('s',{current:base()},[obs({weekdays:[{day:6,kind:'open',intervals:[{start:t(8),end:t(18)}]}]})],now);
 assert.equal(plain.weekdays[6].reason,'schedule_review_required');
});

const a={slug:'aud-a',name:'Veterinaria AUD A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://aud.example.org/a']};
const b={slug:'aud-b',name:'Veterinaria AUD B',zone:'Zona B',address:'Calle B',phones:['2222-1112'],branchUrls:['https://aud.example.org/b']};
const identity=(ids:string[])=>({catalog:[a,b],bySource:new Map(ids.map(id=>[id,{name:a.name,address:a.address}]))});
const pt=(sourceId:string,lat:number,lng=-84.0877)=>({sourceId,lat,lng});

test('AUD-04 location grouping does not depend on observation order',async()=>{
 const pts=[pt('s1',9.9),pt('s2',9.9004),pt('s3',9.9008)];
 const orders=[[0,1,2],[1,0,2],[2,1,0],[1,2,0],[0,2,1],[2,0,1]];
 const results=orders.map(o=>reconcileLocation(a.slug,{current:null},o.map(i=>pts[i]),identity(['s1','s2','s3'])));
 for(const r of results)assert.deepEqual([r.action,r.reason],['review','conflict']);
 assert.equal(new Set(results.map(r=>JSON.stringify(r))).size,1,'identical result for every order');
});

test('AUD-05 a point outside the territory contradicts an inside point and is never silently dropped',async()=>{
 const r=reconcileLocation(a.slug,{current:{lat:9.9,lng:-84.0877}},[pt('s1',9.9),pt('s2',40.7,-74)],identity(['s1','s2']));
 assert.deepEqual([r.action,r.reason],['review','conflict']);
 // All points outside stays a plain keep, as before.
 const outside=reconcileLocation(a.slug,{current:null},[pt('s2',40.7,-74)],identity(['s2']));
 assert.deepEqual([outside.action,outside.reason],['keep','out_of_territory']);
});
