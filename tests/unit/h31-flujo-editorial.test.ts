import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DossierError,type DossierActor,type DossierStore} from '../../scripts/clinics/private-dossier.ts';
import {editorQueue,ingestEngineCandidates,proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {inspectClinicDocument} from '../../scripts/clinics/clinic-frontmatter.ts';
import {planSimulatedGitObjects} from '../../scripts/clinics/plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from '../../scripts/clinics/plan-simulated-git-ref.ts';
import {planSimulatedDraftPr} from '../../scripts/clinics/plan-simulated-draft-pr.ts';
import {anchor,clinicBytes,clinicText,engineResult,now,operationId,withGit} from './h31-fixture.ts';
import {createStore,restoreStore,testRegistry,type StoreOptions,type StorageHandle} from '../helpers/dossier-backend.ts';

// H31.3 — simulated editorial flow: engine candidates → private dossier → editor → link-only projection.
const engine:DossierActor={role:'engine',id:'engine-bot'},editor:DossierActor={role:'editor',id:'editor-one'},viewer:DossierActor={role:'viewer',id:'viewer-one'};
const code=async(fn:()=>unknown)=>{try{await fn();return null;}catch(e){return e instanceof DossierError?e.code:'other';}};
async function setup(snapshot=withGit(base=>base.snapshot)){
 const store=await createStore();
 const id=await store.open(editor,'sede',now,90,snapshot);
 const summary=await ingestEngineCandidates(store,engine,id,await engineResult(anchor,snapshot),now,clinicBytes);
 return {store,id,summary,queue:async()=>await editorQueue(store,editor,id,now)};
}
// H36: a decision names the revision it was taken on (required for an approval in a bound dossier).
const approve=async(store:DossierStore,id:string,candidateId:string,outcome:'approve'|'reject'='approve')=>
 await store.append(editor,id,{kind:'decision',candidateId,outcome,reviewRef:'review-flow'},now,{expectedRevision:(await store.read(editor,id,now)).revision});
const byField=(queue:Awaited<ReturnType<typeof editorQueue>>,field:string)=>queue.find(i=>i.field===field)!;

test('H31.3 every engine candidate reaches the dossier as a private pending item; only three fields are publishable',async()=>{
 const {summary,queue}=await setup();
 assert.deepEqual(summary,{appended:7,skippedNotAllowed:0,skippedCapacity:0,skippedNoCandidate:4,interrupted:false});
 const q=await queue();
 assert.deepEqual(q.map(i=>i.field),['telefono1','whatsapp','web','facebook','instagram','provincia','ubicacion']);
 assert.equal(q.every(i=>i.state==='pending'),true);
 assert.deepEqual(q.filter(i=>i.publishable).map(i=>i.field),['web','facebook','instagram']);
 // The engine proposed a phone change; in the dossier it is only a candidate an editor may decide on.
 assert.equal(byField(q,'telefono1').value,'2222-9999');
});

test('H31.3 nobody but the engine role ingests; the engine cannot decide or read back',async()=>{
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 const result=await engineResult();
 for(const actor of [editor,viewer])assert.equal(await code(async()=>await ingestEngineCandidates(store,actor,id,result,now)),'not_permitted');
 assert.equal((await store.read(editor,id,now)).entries.length,0,'a refused ingest stores nothing');
 await ingestEngineCandidates(store,engine,id,result,now);
 const first=(await store.read(editor,id,now)).entries[0];
 assert.equal(await code(async()=>await store.append(engine,id,{kind:'decision',candidateId:first.id,outcome:'approve',reviewRef:'review-self'},now)),'not_permitted');
 assert.equal(await code(async()=>await editorQueue(store,engine,id,now)),'not_permitted');
});

test('H31.3 link-only projection: exactly the approved values change, every other byte is preserved, authorization is not granted',async()=>{
 const {store,id,queue}=await setup();
 for(const field of ['web','facebook','instagram','telefono1'])await approve(store,id,byField(await queue(),field).candidateId);
 await withGit(async base=>{
  const proposal=await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now);
  assert.equal(proposal.status,'ready_for_authorization');if(proposal.status!=='ready_for_authorization')return;
  assert.equal(proposal.authorization,'not_granted');
  assert.deepEqual(proposal.changedFields,['web','facebook','instagram']);
  assert.equal(proposal.privateOnlyApproved,1,'the approved phone stayed private');
  const expected=clinicText.replace('"https://old.example.org/"','"https://sede.example.org/"').replace('facebook: ""','facebook: "https://facebook.com/sede-oficial"').replace('instagram: ""','instagram: "https://instagram.com/sede.oficial"');
  assert.equal(new TextDecoder().decode(proposal.bytes),expected);
  assert.equal(proposal.sha256,createHash('sha256').update(proposal.bytes).digest('hex'));
  // Every other field of the record is untouched.
  const before=inspectClinicDocument(proposal.path,clinicBytes).clinic!,after=inspectClinicDocument(proposal.path,proposal.bytes).clinic!;
  const changed=Object.keys(after).filter(k=>JSON.stringify((after as Record<string,unknown>)[k])!==JSON.stringify((before as Record<string,unknown>)[k]));
  assert.deepEqual(changed.sort(),['facebook','instagram','web']);
  assert.equal(after.telefono1??'',before.telefono1??'','the approved phone candidate never reached the record');
  // Deterministic: the same dossier and snapshot give identical bytes.
  const again=await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now);
  assert.equal(again.status==='ready_for_authorization'&&again.sha256,proposal.sha256);
 });
});

test('H31.3 the projection continues through the simulated Git planners to a draft PR plan, with fixed text and one changed path',async()=>{
 const {store,id,queue}=await setup();
 await approve(store,id,byField(await queue(),'web').candidateId);
 await withGit(async base=>{
  const proposal=await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now);
  assert.equal(proposal.status,'ready_for_authorization');if(proposal.status!=='ready_for_authorization')return;
  const blobSha=base.hash(proposal.bytes);
  const objects:Parameters<typeof planSimulatedGitObjects>[0]={snapshot:base.snapshot,baseCommitBytes:base.baseCommitBytes,baseEntries:base.baseEntries,
   projected:{status:'ready_for_simulated_blob',path:proposal.path,bytes:proposal.bytes,blobSha,sha256:proposal.sha256},simulatedBlobSha:blobSha};
  const planned=planSimulatedGitObjects(objects);
  assert.equal(planned.status,'planned');if(planned.status!=='planned')return;
  assert.equal(planned.changedPath,'src/content/clinicas/sede.md');
  // Native Git agrees on the tree and commit identifiers and sees exactly one changed path.
  assert.equal(base.git(['hash-object','-w','--stdin'],proposal.bytes),blobSha);
  const nativeEntries=base.baseEntries.map(e=>e.path===planned.changedPath?{...e,sha:blobSha}:e);
  base.git(['read-tree','--empty']);base.git(['update-index','--index-info'],nativeEntries.map(e=>e.mode+' '+e.sha+'\t'+e.path+'\n').join(''));
  assert.equal(base.git(['write-tree']),planned.treeSha);
  assert.equal(base.git(['diff-tree','--no-commit-id','--name-only','-r',planned.baseTreeSha,planned.treeSha]),planned.changedPath);
  const ref=planSimulatedGitRef({operationId,objects,currentBaseCommit:base.snapshot.baseCommit,simulatedCommitSha:planned.commitSha,observation:{ref:'refs/heads/vet24-sim-'+createHash('sha256').update('vet24:sim-ref:v1\0'+operationId).digest('hex'),status:'complete',entries:[]}});
  assert.equal(ref.status,'planned');if(ref.status!=='planned')return;
  const pr=planSimulatedDraftPr({refPlanInput:{operationId,objects,currentBaseCommit:base.snapshot.baseCommit,simulatedCommitSha:planned.commitSha,observation:{ref:ref.ref,status:'complete',entries:[]}},
   refConfirmation:{status:'complete',repository:'Gunz-cop/Vet24-cr',ref:ref.ref,sha:ref.commitSha},
   observation:{status:'complete',repository:'Gunz-cop/Vet24-cr',headRef:ref.ref,scope:'all',baseRef:'refs/heads/main',baseSha:base.snapshot.baseCommit,entries:[]}});
  assert.equal(pr.status,'planned');if(pr.status!=='planned')return;
  assert.equal(pr.draft,true);
  assert.equal(pr.title,'Simulated link-only change');
  assert.equal(pr.body,'Synthetic draft for editorial review. Not authorized for publication.');
 });
});

test('H31.3 nothing, only private approvals, a revocation, stale sources and no-ops never project a change',async()=>{
 const {store,id,queue}=await setup();
 await withGit(async base=>{
  assert.deepEqual(await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now),{status:'nothing_approved'});
  // Private-only approvals stay private.
  await approve(store,id,byField(await queue(),'telefono1').candidateId);
  await approve(store,id,byField(await queue(),'provincia').candidateId);
  assert.deepEqual(await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now),{status:'blocked',reason:'only_private_fields_approved',privateOnlyApproved:2});
  // Approve then revoke a link.
  const web=byField(await queue(),'web').candidateId;
  await approve(store,id,web);await approve(store,id,web,'reject');
  assert.equal((await proposeLinkChange(store,editor,id,base.snapshot,clinicBytes,now)).status,'blocked');
  await approve(store,id,web);
  // The committed source moved on: the exact blob no longer matches.
  const moved=new TextEncoder().encode(clinicText.replace('Cuerpo público','Cuerpo cambiado'));
  assert.deepEqual(await proposeLinkChange(store,editor,id,base.snapshot,moved,now),{status:'blocked',reason:'source_mismatch',privateOnlyApproved:2});
  // A snapshot for another sede fails closed.
  assert.equal((await proposeLinkChange(store,editor,id,{...base.snapshot,slug:'otra'},clinicBytes,now)).status,'blocked');
  // Approving what the record already says is a no-op, never an empty change.
  const same=clinicText.replace('"https://old.example.org/"','"https://sede.example.org/"');
  const sameBytes=new TextEncoder().encode(same);
  const snapshot={...base.snapshot,blobSha:base.hash(sameBytes)};
  assert.deepEqual(await proposeLinkChange(store,editor,id,snapshot,sameBytes,now),{status:'blocked',reason:'snapshot_mismatch',privateOnlyApproved:2});
  const noOp=await createStore();
  const noOpId=await noOp.open(editor,'sede',now,90,snapshot);
  await noOp.ingest(engine,noOpId,'sede',snapshot,[{kind:'candidate',field:'web',value:'https://sede.example.org/',sourceRef:'s1',sources:[{id:'s1',provenanceId:'p1'}]}],false,now,
   {source:sameBytes,baseline:{web:{current:'https://sede.example.org/',protected:false,retired:[]}}});
  await approve(noOp,noOpId,byField(await editorQueue(noOp,editor,noOpId,now),'web').candidateId);
  assert.deepEqual(await proposeLinkChange(noOp,editor,noOpId,snapshot,sameBytes,now),{status:'blocked',reason:'no_change',privateOnlyApproved:0});
  // Roles: only an editor builds a proposal.
  for(const actor of [engine,viewer])assert.equal(await code(async()=>await proposeLinkChange(store,actor,id,base.snapshot,clinicBytes,now)),'not_permitted');
 });
});

test('H31.3 hostile engine output is dropped before storage: query strings, shorteners and credentials never enter the dossier',async()=>{
 const store=await createStore();
 const id=await store.open(editor,'sede',now);
 const base=await engineResult();
 const hostile={...base,socialReviews:{facebook:{...base.socialReviews.facebook!,candidates:['https://facebook.com/x?ref=PRIVATE_MARKER_QUERY_TOKEN']},
  instagram:{...base.socialReviews.instagram!,candidates:['https://bit.ly/abc','https://user:PRIVATE_MARKER_CREDENTIAL@instagram.com/x']}},
  websiteReview:{...base.websiteReview!,candidates:['https://sede.example.org/#PRIVATE_MARKER_HASH']}};
 const summary=await ingestEngineCandidates(store,engine,id,hostile as typeof base,now);
 assert.equal(summary.skippedNotAllowed,4);
 const stored=JSON.stringify(await store.read(editor,id,now));
 assert.equal(/PRIVATE_MARKER|bit\.ly/.test(stored),false);
 assert.deepEqual((await store.read(editor,id,now)).entries.map(e=>e.kind==='candidate'?e.field:e.kind),['telefono1','whatsapp','provincia','ubicacion']);
});
