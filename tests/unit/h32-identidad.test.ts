import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createSimulatedDossierStore,dossierLimits,restoreSimulatedDossierStore,type DossierActor} from '../../scripts/clinics/private-dossier.ts';
import {editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
import {clinicBytes,otherBytes,anchor,engineResult,now,other,withGit} from './h31-fixture.ts';

const engine:DossierActor={role:'engine',id:'engine-bot'};
const editor:DossierActor={role:'editor',id:'editor-one'};

test('H32 no ingesta una corrida válida de otra sede',async()=>{
 const result=await engineResult(other);
 assert.equal(result.sources[0].code,'available');
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now);
 assert.throws(()=>ingestEngineCandidates(store,engine,id,result,now),{code:'branch_mismatch'});
 assert.equal(store.read(editor,id,now).entries.length,0);
});

test('H32 una aprobación no sigue a otra sede ni a otro commit y puede revocarse',async()=>{
 const snapshot=withGit(base=>base.snapshot);
 const result=await engineResult(anchor,snapshot);
 withGit(base=>{
  const store=createSimulatedDossierStore();
  const id=store.open(editor,'sede',now,90,base.snapshot);
  ingestEngineCandidates(store,engine,id,result,now,clinicBytes);
  const {candidateId}=editorQueue(store,editor,id,now).find(x=>x.field==='web')!;
  const decide=(outcome:'approve'|'reject')=>store.append(editor,id,{kind:'decision',candidateId,outcome,reviewRef:'review-h32'},now);
  const b={slug:'otra',baseCommit:base.snapshot.baseCommit,blobSha:base.hash(otherBytes)};
  const changedCommit=base.git(['hash-object','-t','commit','-w','--stdin'],Buffer.from(base.baseCommitBytes.toString().replace('Fixture\n','Base avanzada\n')));
  const moved={...base.snapshot,baseCommit:changedCommit};
  assert.equal(projectReviewedLinkPatch(b,otherBytes,{web:'https://sede.example.org/'}).status,'projected');
  assert.equal(projectReviewedLinkPatch(moved,clinicBytes,{web:'https://sede.example.org/'}).status,'projected');
  decide('approve');
  assert.equal(proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now).status,'ready_for_authorization');
  const statuses=[proposeLinkChange(store,editor,id,b,otherBytes,now).status,proposeLinkChange(store,editor,id,moved,clinicBytes,now).status];
  decide('reject');
  assert.equal(proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now).status,'nothing_approved');
  assert.deepEqual(statuses,['blocked','blocked']);
 });
});

test('H32 una ingesta repetida no duplica ni altera decisiones',async()=>{
 const result=await engineResult();
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now);
 const first=ingestEngineCandidates(store,engine,id,result,now);
 assert.ok(first.appended>0);
 const before=store.read(editor,id,now);
 assert.equal(ingestEngineCandidates(store,engine,id,result,now).appended,0);
 assert.deepEqual(store.read(editor,id,now),before);
});

test('H32 la ingesta es atómica ante límite y se abstiene ante corrida interrumpida',async()=>{
 const result=await engineResult();
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now);
 for(let i=0;i<dossierLimits.maxEntries-1;i++)store.append(engine,id,{kind:'observation',text:'sintética'},now);
 const before=store.read(editor,id,now);
 const serialized=store.serialize(editor,now);
 assert.equal(ingestEngineCandidates(store,engine,id,{...result,runStatus:'transport_stalled'},now).appended,0);
 assert.deepEqual(store.read(editor,id,now),before);
 assert.throws(()=>ingestEngineCandidates(store,engine,id,result,now),{code:'entry_limit'});
 assert.deepEqual(store.read(editor,id,now),before);
 assert.equal(store.serialize(editor,now),serialized,'no se consumen identificadores');
});

test('H32 restauración conserva base, procedencia y revocación; un cambio aislado se detecta',async()=>{
 const snapshot=withGit(base=>base.snapshot);
 const result=await engineResult(anchor,snapshot);
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now,90,snapshot);
 assert.throws(()=>ingestEngineCandidates(store,engine,id,{...result,editorialSnapshot:undefined},now),{code:'snapshot_mismatch'});
 const multiSource={...result,sources:[...result.sources,
  {id:'s2',provenanceId:'P2',code:'available',retryAt:null,identity:'matched'},
  {id:'s3',provenanceId:'P3',code:'available',retryAt:null,identity:'matched'}],
  candidateClaims:[...result.candidateClaims!,{field:'facebook',value:'https://facebook.com/sede-oficial',sourceId:'s2'}]};
 ingestEngineCandidates(store,engine,id,multiSource,now,clinicBytes);
 const fb=store.read(editor,id,now).entries.find(e=>e.kind==='candidate'&&e.field==='facebook')!;
 assert.equal(fb.kind,'candidate');
 if(fb.kind!=='candidate')return;
 assert.deepEqual(fb.sources,[{id:'s1',provenanceId:'p1'},{id:'s2',provenanceId:'P2'}]);
 const decide=(outcome:'approve'|'reject')=>store.append(editor,id,{kind:'decision',candidateId:fb.id,outcome,reviewRef:'review-h32'},now);
 decide('approve');
 decide('reject');
 const serialized=store.serialize(editor,now);
 const restored=restoreSimulatedDossierStore(serialized);
 assert.deepEqual(restored.read(editor,id,now),store.read(editor,id,now));
 assert.equal(proposeLinkChange(restored,editor,id,snapshot,clinicBytes,now).status,'nothing_approved');
 const truncated=JSON.parse(serialized);
 truncated.dossiers[0].entries.pop();
 assert.throws(()=>restoreSimulatedDossierStore(JSON.stringify(truncated)),{code:'invalid_snapshot'});
 const downgrade={schemaVersion:1,counters:truncated.counters,dossiers:truncated.dossiers};
 assert.throws(()=>restoreSimulatedDossierStore(JSON.stringify(downgrade)),{code:'invalid_snapshot'});
 for(const alter of [
  (d:any)=>{d.snapshot.baseCommit='1'.repeat(40);},
  (d:any)=>{d.entries.find((e:any)=>e.id===fb.id).sources[1].provenanceId='different';},
  (d:any)=>{d.dossierId='dos-0002';}
 ]){
  const {integrity:_,...changed}=JSON.parse(serialized);
  changed.counters.dossier=2;
  alter(changed.dossiers[0]);
  const integrity=createHash('sha256').update('vet24:simulated-dossier-store:v2\0').update(JSON.stringify(changed)).digest('hex');
  assert.throws(()=>restoreSimulatedDossierStore(JSON.stringify({...changed,integrity})),{code:'invalid_snapshot'});
 }
});

test('H32 exportación y purga requieren editor, y el reloj no revive expedientes',()=>{
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now,1);
 store.append(editor,id,{kind:'informant',contact:{name:'PRIVATE_MARKER_INFORMANT'}},now);
 assert.throws(()=>store.serialize(engine,now),{code:'not_permitted'});
 assert.throws(()=>store.serialize(undefined as never,now),{code:'invalid_actor'});
 assert.throws(()=>store.purgeExpired(engine,now),{code:'not_permitted'});
 const until=new Date(now.getTime()+86_400_000);
 const exportBefore=JSON.parse(store.serialize(editor,now));
 assert.equal(exportBefore.dossiers.length,1);
 assert.throws(()=>store.read(editor,id,until),{code:'dossier_expired'});
 assert.throws(()=>store.read(editor,id,now),{code:'dossier_expired'});
 const expired=store.serialize(editor,until);
 assert.equal(expired.includes('PRIVATE_MARKER'),false);
 assert.throws(()=>restoreSimulatedDossierStore(expired).read(editor,id,now),{code:'invalid_clock'});
 assert.equal(store.purgeExpired(editor,until),1);
});

test('H32 una URL sintácticamente válida con canario privado se rechaza',()=>{
 const store=createSimulatedDossierStore();
 const id=store.open(editor,'sede',now);
 for(const value of ['https://a.example.org/PRIVATE_MARKER_NOTE','https://a.example.org/%50RIVATE%5fMARKER_NOTE','https://private-marker.example.org/']){
  assert.equal(projectReviewedLinkPatch(withGit(base=>base.snapshot),clinicBytes,{web:value}).status,'projected','control de formato del proyector');
  assert.throws(()=>store.append(engine,id,{kind:'candidate',field:'web',value,sourceRef:'s1'},now),{code:'value_not_allowed'});
 }
 assert.equal(store.read(editor,id,now).entries.length,0);
});
