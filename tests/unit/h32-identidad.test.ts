import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {approvedLinkPatchOf,dossierLimits,type DossierActor} from '../../scripts/clinics/private-dossier.ts';
import {editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
import {clinicBytes,otherBytes,anchor,engineResult,now,other,resealedExport,withGit} from './h31-fixture.ts';
import {createStore,restoreStore,testRegistry,type StoreOptions,type StorageHandle} from '../helpers/dossier-backend.ts';

const engine:DossierActor={role:'engine',id:'engine-bot'};
const editor:DossierActor={role:'editor',id:'editor-one'};

test('H32 no ingesta una corrida válida de otra sede',async()=>{
 const result=await engineResult(other);
 assert.equal(result.sources[0].code,'available');
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 await assert.rejects(async()=>await ingestEngineCandidates(store,engine,id,result,now),{code:'branch_mismatch'});
 assert.equal((await store.read(editor,id,now)).entries.length,0);
});

test('H32 una aprobación no sigue a otra sede ni a otro commit y puede revocarse',async()=>{
 const snapshot=withGit(base=>base.snapshot);
 const result=await engineResult(anchor,snapshot);
 await withGit(async base=>{
  const store=await createStore();
  const id=await store.open(editor,'sede',now,90,base.snapshot);
  await ingestEngineCandidates(store,engine,id,result,now,clinicBytes);
  const {candidateId}=(await editorQueue(store,editor,id,now)).find(x=>x.field==='web')!;
  const decide=async(outcome:'approve'|'reject')=>await store.append(editor,id,{kind:'decision',candidateId,outcome,reviewRef:'review-h32'},now,
   {expectedRevision:(await store.read(editor,id,now)).revision});
  const b={slug:'otra',baseCommit:base.snapshot.baseCommit,blobSha:base.hash(otherBytes)};
  const changedCommit=base.git(['hash-object','-t','commit','-w','--stdin'],Buffer.from(base.baseCommitBytes.toString().replace('Fixture\n','Base avanzada\n')));
  const moved={...base.snapshot,baseCommit:changedCommit};
  assert.equal(projectReviewedLinkPatch(b,otherBytes,{web:'https://sede.example.org/'}).status,'projected');
  assert.equal(projectReviewedLinkPatch(moved,clinicBytes,{web:'https://sede.example.org/'}).status,'projected');
  await decide('approve');
  assert.equal((await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now)).status,'ready_for_authorization');
  const statuses=[(await proposeLinkChange(store,editor,id,b,otherBytes,now)).status,(await proposeLinkChange(store,editor,id,moved,clinicBytes,now)).status];
  await decide('reject');
  assert.equal((await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now)).status,'nothing_approved');
  assert.deepEqual(statuses,['blocked','blocked']);
 });
});

test('H32 una ingesta repetida no duplica ni altera decisiones',async()=>{
 const result=await engineResult();
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 const first=await ingestEngineCandidates(store,engine,id,result,now);
 assert.ok(first.appended>0);
 const before=await store.read(editor,id,now);
 assert.equal((await ingestEngineCandidates(store,engine,id,result,now)).appended,0);
 assert.deepEqual(await store.read(editor,id,now),before);
});

test('H32 la ingesta es atómica (una sola transición) y se abstiene ante corrida interrumpida; sin espacio, los candidatos se omiten y se cuentan',async()=>{
 const result=await engineResult();
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 for(let i=0;i<dossierLimits.maxEntries-1;i++)await store.append(engine,id,{kind:'observation',text:'sintética'},now);
 const before=await store.read(editor,id,now);
 const serialized=await store.serialize(editor,now);
 assert.equal((await ingestEngineCandidates(store,engine,id,{...result,runStatus:'transport_stalled'},now)).appended,0);
 assert.deepEqual(await store.read(editor,id,now),before);
 assert.equal(await store.serialize(editor,now),serialized,'no se consumen identificadores');
 // H36: a run that does not fit is not rejected whole (that would also drop its negative evidence):
 // the candidates that fit enter, the rest are skipped and counted, in ONE transition.
 const summary=await ingestEngineCandidates(store,engine,id,result,now);
 const after=await store.read(editor,id,now);
 assert.equal(summary.appended,1);
 assert.ok(summary.skippedCapacity>0);
 assert.equal(after.revision,before.revision+1,'una sola transición');
 assert.equal(after.entries.length,dossierLimits.maxEntries);
});

test('H32 restauración conserva base, procedencia y revocación; un cambio aislado se detecta',async()=>{
 const snapshot=withGit(base=>base.snapshot);
 const result=await engineResult(anchor,snapshot);
 const store=await createStore();
 const id=await store.open(editor,'sede',now,90,snapshot);
 await assert.rejects(async()=>await ingestEngineCandidates(store,engine,id,{...result,editorialSnapshot:undefined},now),{code:'snapshot_mismatch'});
 const multiSource={...result,sources:[...result.sources,
  {id:'s2',provenanceId:'P2',code:'available',retryAt:null,identity:'matched'},
  {id:'s3',provenanceId:'P3',code:'available',retryAt:null,identity:'matched'}],
  candidateClaims:[...result.candidateClaims!,{field:'facebook',value:'https://facebook.com/sede-oficial',sourceId:'s2'}]};
 await ingestEngineCandidates(store,engine,id,multiSource,now,clinicBytes);
 const fb=(await store.read(editor,id,now)).entries.find(e=>e.kind==='candidate'&&e.field==='facebook')!;
 assert.equal(fb.kind,'candidate');
 if(fb.kind!=='candidate')return;
 assert.deepEqual(fb.sources,[{id:'s1',provenanceId:'p1'},{id:'s2',provenanceId:'P2'}]);
 const decide=async(outcome:'approve'|'reject')=>await store.append(editor,id,{kind:'decision',candidateId:fb.id,outcome,reviewRef:'review-h32'},now,
  {expectedRevision:(await store.read(editor,id,now)).revision});
 await decide('approve');
 await decide('reject');
 const serialized=await store.serialize(editor,now);
 const restored=await restoreStore(serialized);
 assert.deepEqual(await restored.read(editor,id,now),await store.read(editor,id,now));
 // H40 (H39-02): a documental restore is never projected; the restored history still has nothing approved.
 assert.deepEqual(approvedLinkPatchOf(await restored.read(editor,id,now)),{});
 await assert.rejects(async()=>await proposeLinkChange(restored,editor,id,snapshot,clinicBytes,now),{code:'continuity_required'});
 const truncated=JSON.parse(serialized);
 truncated.dossiers[0].entries.pop();
 await assert.rejects(async()=>await restoreStore(JSON.stringify(truncated)),{code:'invalid_snapshot'});
 const downgrade={schemaVersion:1,counters:truncated.counters,dossiers:truncated.dossiers};
 await assert.rejects(async()=>await restoreStore(JSON.stringify(downgrade)),{code:'invalid_snapshot'});
 // H36 (H35-04): an unkeyed sha256 checksum (the H34 v2 envelope) is no longer a valid integrity tag.
 for(const alter of [
  (d:any)=>{d.snapshot.baseCommit='1'.repeat(40);},
  (d:any)=>{d.entries.find((e:any)=>e.id===fb.id).sources[1].provenanceId='different';},
  (d:any)=>{d.dossierId='dos-0002';}
 ]){
  const {mac:_,keyId:__,...changed}=JSON.parse(serialized);
  changed.counters.dossier=2;
  alter(changed.dossiers[0]);
  const integrity=createHash('sha256').update('vet24:simulated-dossier-store:v2\0').update(JSON.stringify(changed)).digest('hex');
  await assert.rejects(async()=>await restoreStore(JSON.stringify({...changed,integrity})),{code:'invalid_snapshot'});
  // Re-signed with the fixture key, the semantic validation still refuses the isolated change.
  await assert.rejects(async()=>await restoreStore(await resealedExport(serialized,x=>{x.counters.dossier=2;alter(x.dossiers[0]);})),{code:'invalid_snapshot'});
 }
});

test('H32 exportación y purga requieren editor, y el reloj no revive expedientes',async()=>{
 const store=await createStore();
 const id=await store.open(editor,'sede',now,1);
 await store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_INFORMANT'}},now);
 await assert.rejects(async()=>await store.serialize(engine,now),{code:'not_permitted'});
 await assert.rejects(async()=>await store.serialize(undefined as never,now),{code:'invalid_actor'});
 await assert.rejects(async()=>await store.purgeExpired(engine,now),{code:'not_permitted'});
 const until=new Date(now.getTime()+86_400_000);
 const exportBefore=JSON.parse(await store.serialize(editor,now));
 assert.equal(exportBefore.dossiers.length,1);
 await assert.rejects(async()=>await store.read(editor,id,until),{code:'dossier_expired'});
 // H36 (H35-02): that refusal left no effect, so the legitimate clock still reads the dossier.
 assert.equal((await store.read(editor,id,now)).dossierId,id);
 // An ACCEPTED operation at `until` makes the expiry irreversible: no earlier clock revives it.
 const expired=await store.serialize(editor,until);
 await assert.rejects(async()=>await store.read(editor,id,until),{code:'dossier_expired'});
 await assert.rejects(async()=>await store.read(editor,id,now),{code:'invalid_clock'});
 assert.equal(expired.includes('PRIVATE_MARKER'),false);
 await assert.rejects(async()=>(await restoreStore(expired)).read(editor,id,now),{code:'invalid_clock'});
 assert.equal(await store.purgeExpired(editor,until),1);
});

test('H32 una URL sintácticamente válida con canario privado se rechaza',async()=>{
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 for(const value of ['https://a.example.org/PRIVATE_MARKER_NOTE','https://a.example.org/%50RIVATE%5fMARKER_NOTE','https://private-marker.example.org/']){
  assert.equal(projectReviewedLinkPatch(withGit(base=>base.snapshot),clinicBytes,{web:value}).status,'projected','control de formato del proyector');
  await assert.rejects(async()=>await store.append(engine,id,{kind:'candidate',field:'web',value,sourceRef:'s1'},now),{code:'value_not_allowed'});
 }
 assert.equal((await store.read(editor,id,now)).entries.length,0);
});
