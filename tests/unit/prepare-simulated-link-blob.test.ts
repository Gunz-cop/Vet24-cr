import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {withFixtureSqlClock} from '../helpers/fixture-sql-clock.ts';
import {appendLinkReview,recordLinkRetirement} from '../../src/lib/admin/link-review-store.ts';
import {checkProposalLinkAuthorization} from '../../src/lib/admin/proposal-link-authorization.ts';
import {enqueueApprovedLinkIntent,claimLinkPublicationIntent,readLinkPublicationIntent,linkPublicationIntentFingerprint} from '../../src/lib/admin/link-publication-outbox.ts';
import {inspectClinicDocument} from '../../scripts/clinics/clinic-frontmatter.ts';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
import {simulateJournaledLinkBlob} from '../../scripts/clinics/simulate-journaled-link-blob.ts';
import {inspectSimulatedLinkJournal} from '../../scripts/clinics/inspect-simulated-link-journal.ts';
import {simulateJournaledLinkStage} from '../../scripts/clinics/simulate-journaled-link-stage.ts';
import {recordExactLinkApproval,checkExactLinkApproval,revokeExactLinkApproval} from '../../src/lib/admin/link-publication-approval.ts';
import {prepareProvenancedSimulatedLinkBlob,prepareApprovedProvenancedSimulatedLinkBlob} from '../../scripts/clinics/prepare-provenanced-simulated-link-blob.ts';
import {prepareSimulatedLinkBlob} from '../../scripts/clinics/prepare-simulated-link-blob.ts';
const clock=()=>new Date('2026-11-29T12:00:00Z'),t=clock().getTime()/1000;
const registry=[{sub:'publisher',actorRef:'actor-publisher',roles:['publish_links']}];
const publisher={sub:'publisher'},href='https://clinic.example.org/';
const sourceBytes=new TextEncoder().encode(['---','id: 1','nombre: Clínica de prueba','provincia: San José','zona: Centro','direccion: Calle de prueba',
 'horarioTexto: Por confirmar','categoriaHorario: Horario normal','emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false',
 'slug: sede','estado: pendiente','copyDiferenciador: Texto público','latitude: 9.93','longitude: -84.08','web: ""','facebook: ""','instagram: ""','---','Cuerpo público',''].join('\n'));
const blob=(b:Uint8Array)=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const sourcePath='src/content/clinicas/sede.md';
const gitHash=(type:string,b:Uint8Array)=>createHash('sha1').update(type+' '+b.length+'\0').update(b).digest('hex');
const singleTree=(name:string,mode:string,sha:string)=>gitHash('tree',Buffer.concat([Buffer.from(mode+' '+name+'\0'),Buffer.from(sha,'hex')]));
const cacheBytes=Buffer.from('{}\n'),cachePath='src/linkzip-cache.json';
const contentTree=singleTree('clinicas','40000',singleTree('sede.md','100644',blob(sourceBytes)));
const srcTree=gitHash('tree',Buffer.concat([Buffer.from('40000 content\0'),Buffer.from(contentTree,'hex'),
 Buffer.from('100644 linkzip-cache.json\0'),Buffer.from(blob(cacheBytes),'hex')]));
const root=singleTree('src','40000',srcTree);
const baseCommitBytes=Buffer.from('tree '+root+'\nauthor Fixture <fixture@example.invalid> 0 +0000\ncommitter Fixture <fixture@example.invalid> 0 +0000\n\nFixture\n');
const snapshot={slug:'sede',baseCommit:gitHash('commit',baseCommitBytes),blobSha:blob(sourceBytes)};
const manifest={baseCommitBytes,baseEntries:[{path:sourcePath,mode:'100644' as const,sha:snapshot.blobSha},{path:cachePath,mode:'100644' as const,sha:blob(cacheBytes)}]};
const patch={web:href},approvalRef='approval-synthetic',verified={baseHead:snapshot.baseCommit,sourcePath,sourceBytes,linkzip:{},publisher,registry,approvalRef};
const review={snapshot,field:'web',href,expectedRevision:0,finding:'matched_branch',reviewRef:'review-synthetic',provenanceRef:'src-synthetic',actorRef:'actor-reviewer',observedAt:t-10,expiresAt:t+3600};
async function withDb(fn:(db:D1Database)=>Promise<void>){
 const mf=new Miniflare(convertV4MiniflareOptions({name:'simulate-publication-blob',script:"export default { fetch(){return new Response('ok')} }",modules:true,d1Databases:['DB']}));
 try{const db=await mf.getD1Database('DB');
 for(const name of ['0003_private_link_reviews.sql','0004_link_publication_outbox.sql','0005_link_blob_simulation.sql','0006_link_stage_simulation.sql','0007_link_publication_approval.sql','0008_bind_simulation_approval.sql']){
  const sql=readFileSync(new URL('../../migrations/'+name,import.meta.url),'utf8');
  for(const q of sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(q).run();
 }
 await fn(withFixtureSqlClock(db,()=>t));}finally{await mf.dispose();}
}
async function seedReady(db:D1Database,overrides:Record<string,unknown>={},reviewExpiry=review.expiresAt){
 assert.equal((await appendLinkReview(db,{...review,expiresAt:reviewExpiry},clock())).status,'recorded');
 const current=inspectClinicDocument(sourcePath,sourceBytes).clinic;assert.ok(current);
 const receipt=await checkProposalLinkAuthorization(db,{snapshot,current,linkzip:{}},patch,clock());
 if(receipt.status!=='ready_for_editor')return assert.fail(receipt.status);
 const projected=projectReviewedLinkPatch(snapshot,sourceBytes,patch);if(projected.status!=='projected')return assert.fail(projected.reason);
 const queued=await enqueueApprovedLinkIntent(db,publisher,registry,{snapshot,patch,approvalRef,receiptDigest:receipt.receipt.digest,
 projectedSha256:projected.sha256,projectedBlobSha:blob(projected.bytes),policyVersion:1,expiresAt:t+3600,...overrides},clock());
 if(queued.status!=='recorded')return assert.fail(queued.status);
 return queued.operationId;
}
async function claim(db:D1Database,operationId:string){
 const claimed=await claimLinkPublicationIntent(withFixtureSqlClock(db,()=>t),operationId,0,clock());if(claimed.status!=='claimed')return assert.fail(claimed.status);
 return {operationId,owner:claimed.owner,version:claimed.version};
}
async function seed(db:D1Database,overrides:Record<string,unknown>={},reviewExpiry=review.expiresAt){
 const operationId=await seedReady(db,overrides,reviewExpiry);
 const read=await readLinkPublicationIntent(db,operationId);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await recordExactLinkApproval(db,publisher,registry,operationId,await linkPublicationIntentFingerprint(read.intent),clock())).status,'recorded');
 return claim(db,operationId);
}
test('pre-effect simulation reprojects exact committed bytes and exposes no private envelope',async()=>withDb(async db=>{
 const lease=await seed(db),r=await prepareSimulatedLinkBlob(db,lease,verified,clock);
 assert.equal(r.status,'ready_for_simulated_blob',r.status==='ready_for_simulated_blob'?'expected blob':r.reason);if(r.status!=='ready_for_simulated_blob')return;
 assert.equal(r.blobSha,blob(r.bytes));assert.equal(r.sha256,createHash('sha256').update(r.bytes).digest('hex'));
 assert.equal(new TextDecoder().decode(r.bytes),new TextDecoder().decode(sourceBytes).replace('web: ""','web: "'+href+'"'));
 assert.deepEqual(Object.keys(r).sort(),['blobSha','bytes','path','sha256','status']);
 assert.equal((await db.prepare('SELECT status FROM admin_link_publication_state').first())?.status,'leased');
}));
test('base, publisher role, approval, lease and changed source fail closed',async()=>withDb(async db=>{
 const lease=await seed(db);
 for(const input of [{...verified,baseHead:'b'.repeat(40)},{...verified,registry:[]},{...verified,approvalRef:'approval-otherxx'},
  {...verified,sourceBytes:new TextEncoder().encode('PRIVATE_MARKER')},{...verified,sourcePath:'research/clinics/sede.json'},
  {...verified,linkzip:{[href]:'https://short.example.org/alias'}}]){
  const r=await prepareSimulatedLinkBlob(db,lease,input,clock);assert.equal(r.status,'hold');assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
 assert.equal((await prepareSimulatedLinkBlob(db,{...lease,version:lease.version+1},verified,clock)).status,'hold');
 assert.equal((await prepareSimulatedLinkBlob(db,lease,verified,()=>new Date((t+120)*1000))).status,'hold');
}));
test('fresh revocation blocks a previously authorized blob',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked'},clock())).status,'recorded');
 assert.deepEqual(await prepareSimulatedLinkBlob(db,lease,verified,clock),{status:'hold',reason:'receipt'});
}));
test('a fabricated projected digest cannot authorize any blob',async()=>withDb(async db=>{
 const lease=await seed(db,{projectedSha256:'f'.repeat(64)});
 assert.deepEqual(await prepareSimulatedLinkBlob(db,lease,verified,clock),{status:'hold',reason:'projection'});
}));

test('simulation journal reserves exactly once under concurrent attempts',async()=>withDb(async db=>{
 const lease=await seed(db);
 const results=await Promise.all([simulateJournaledLinkBlob(db,lease,committedSource,authority,clock),simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)]);
 assert.deepEqual(results.map(x=>x.status).sort(),['hold','simulated_verified']);
 const rows=await db.prepare('SELECT * FROM admin_link_blob_simulations').all();
 assert.equal(rows.results.length,1);assert.equal(rows.results[0].status,'simulated_verified');
 assert.ok(!JSON.stringify(rows.results).includes(href));
 assert.equal((await db.prepare('SELECT status FROM admin_link_publication_state').first())?.status,'leased');
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'hold');
}));
for(const outcome of ['lost_response','wrong_blob'] as const)test('simulation quarantines '+outcome+' without blind replay',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.deepEqual(await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock,outcome),{status:'reconcile_required',reason:'uncertain_effect'});
 assert.equal((await db.prepare('SELECT status FROM admin_link_blob_simulations').first())?.status,'reconcile_required');
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'hold');
}));
test('revoked authorization cannot reserve a simulated blob effect',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked'},clock())).status,'recorded');
 assert.deepEqual(await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock),{status:'hold',reason:'preflight'});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_blob_simulations').first())?.n,0);
}));

test('journaled continuation requires confirmed blob and strict order, then verifies every stage exactly once',async()=>withDb(async db=>{
 const lease=await seed(db);
 const run=(stage:Parameters<typeof simulateJournaledLinkStage>[5])=>simulateJournaledLinkStage(db,lease,committedSource,authority,clock,stage);
 assert.equal((await run('tree')).status,'hold');
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 assert.equal((await run('commit')).status,'hold');
 const concurrent=await Promise.all([run('tree'),run('tree')]);
 assert.deepEqual(concurrent.map(r=>r.status).sort(),['hold','simulated_verified']);
 for(const stage of ['commit','ref','pr'] as const)assert.deepEqual(await run(stage),{status:'simulated_verified',stage});
 assert.equal((await run('pr')).status,'hold');
 const rows=await db.prepare('SELECT * FROM admin_link_stage_simulations ORDER BY stage').all();
 assert.deepEqual(rows.results.map(r=>r.status),Array(4).fill('simulated_verified'));
 assert.equal(new Set(rows.results.map(r=>r.effect_digest)).size,4);
 assert.ok(!JSON.stringify(rows.results).includes(href));
 assert.equal((await db.prepare('SELECT status FROM admin_link_publication_state').first())?.status,'leased');
}));
test('lost or wrong synthetic response quarantines stage and blocks following stages',async()=>withDb(async db=>{
 const lease=await seed(db);assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'simulated_verified');
 assert.deepEqual(await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'commit','lost_response'),{status:'reconcile_required',reason:'uncertain_effect'});
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'commit')).status,'hold');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'ref')).status,'hold');
 assert.deepEqual((await db.prepare('SELECT status FROM admin_link_stage_simulations ORDER BY stage').all()).results.map(r=>r.status),['simulated_verified','reconcile_required']);
}));
test('revocation between stages or altered manifest blocks subsequent journal reservation',async()=>withDb(async db=>{
 const lease=await seed(db);assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'simulated_verified');
 assert.equal((await simulateJournaledLinkStage(db,lease,{...committedSource,baseEntries:[]},authority,clock,'commit')).status,'hold');
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked'},clock())).status,'recorded');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'commit')).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_stage_simulations').first())?.n,1);
}));

const committedSource={...manifest,sourceBytes,cacheBytes,
 observation:{status:'complete' as const,repository:'Gunz-cop/Vet24-cr',ref:'refs/heads/main',headSha:snapshot.baseCommit}};
const authority={publisher,registry,approvalRef};
test('provenance preflight uses the committed source and cache and returns the exact approved projection',async()=>withDb(async db=>{
 const lease=await seed(db),r=await prepareProvenancedSimulatedLinkBlob(db,lease,committedSource,authority,clock);
 assert.deepEqual(r,await prepareSimulatedLinkBlob(db,lease,verified,clock));
 assert.equal(r.status,'ready_for_simulated_blob');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_blob_simulations').first())?.n,0);
}));
test('provenance rejects fabricated source, cache, manifest, ref and repository without exposing private bytes',async()=>withDb(async db=>{
 const lease=await seed(db);
 for(const source of [{...committedSource,cacheBytes:Buffer.from('{"PRIVATE_MARKER":"https://other.example/"}')},
  {...committedSource,sourceBytes:Buffer.from('PRIVATE_MARKER')},
  {...committedSource,baseEntries:manifest.baseEntries.slice(0,1)},
  {...committedSource,baseCommitBytes:Buffer.from('PRIVATE_MARKER')},
  {...committedSource,observation:{...committedSource.observation,headSha:'0'.repeat(40)}},
  {...committedSource,observation:{...committedSource.observation,repository:'other/repo'}},
  {...committedSource,observation:{...committedSource.observation,status:'unavailable' as const}}]){
  const r=await prepareProvenancedSimulatedLinkBlob(db,lease,source,authority,clock);
  assert.equal(r.status,'hold');assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
}));
test('verified provenance cannot override revoked links, missing publisher authority or wrong approval reference',async()=>withDb(async db=>{
 const lease=await seed(db);
 for(const a of [{...authority,registry:[]},{...authority,approvalRef:'approval-otherxx'}])
  assert.equal((await prepareProvenancedSimulatedLinkBlob(db,lease,committedSource,a,clock)).status,'hold');
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked'},clock())).status,'recorded');
 assert.deepEqual(await prepareProvenancedSimulatedLinkBlob(db,lease,committedSource,authority,clock),{status:'hold',reason:'receipt'});
}));

async function approvalFixture(db:D1Database){
 const operationId=await seedReady(db);
 const read=await readLinkPublicationIntent(db,operationId);
 if(read.status!=='available')return assert.fail(read.status);
 return {operationId,digest:await linkPublicationIntentFingerprint(read.intent)};
}
test('exact approval requires an explicit matching decision, is unique, and binds the entire intent',async()=>withDb(async db=>{
 const {operationId,digest}=await approvalFixture(db);
 assert.deepEqual(await checkExactLinkApproval(db,publisher,registry,operationId,clock()),{status:'hold'});
 assert.equal((await recordExactLinkApproval(db,publisher,registry,operationId,'f'.repeat(64),clock())).status,'hold');
 assert.equal((await recordExactLinkApproval(db,publisher,[],operationId,digest,clock())).status,'denied');
 const attempts=await Promise.all([recordExactLinkApproval(db,publisher,registry,operationId,digest,clock()),recordExactLinkApproval(db,publisher,registry,operationId,digest,clock())]);
 assert.deepEqual(attempts.map(r=>r.status).sort(),['conflict','recorded']);
 assert.deepEqual(await checkExactLinkApproval(db,publisher,registry,operationId,clock()),{status:'approved',intentDigest:digest});
 const row=await db.prepare('SELECT * FROM admin_link_publication_approvals').first();
 assert.equal(row?.intent_digest,digest);assert.ok(!JSON.stringify(row).includes(href));
 const lease=await claim(db,operationId);
 assert.equal((await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,committedSource,authority,clock)).status,'ready_for_simulated_blob');
}));
test('approval absence, revocation, role change and expiration block the combined preflight',async()=>withDb(async db=>{
 const {operationId,digest}=await approvalFixture(db);
 assert.equal((await recordExactLinkApproval(db,publisher,registry,operationId,digest,clock())).status,'recorded');
 const lease=await claim(db,operationId);
 assert.equal((await checkExactLinkApproval(db,publisher,[],operationId,clock())).status,'denied');
 assert.equal((await checkExactLinkApproval(db,publisher,registry,operationId,new Date(NaN))).status,'hold');
 assert.equal((await checkExactLinkApproval(db,publisher,registry,operationId,new Date((t+3600)*1000))).status,'hold');
 assert.equal((await revokeExactLinkApproval(db,publisher,registry,operationId,clock())).status,'revoked');
 assert.deepEqual(await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,committedSource,authority,clock),{status:'hold',reason:'approval'});
 assert.equal((await revokeExactLinkApproval(db,publisher,registry,operationId,clock())).status,'conflict');
 assert.equal((await recordExactLinkApproval(db,publisher,registry,operationId,digest,clock())).status,'hold');
}));
// Recreate a pre-remediation leased row directly in an isolated fixture only.
async function legacyUnapprovedLease(db:D1Database){
 const operationId=await seedReady(db),owner=crypto.randomUUID();
 await db.prepare("UPDATE admin_link_publication_state SET status='leased',state_version=1,lease_owner=?,lease_until=? WHERE operation_id=?").bind(owner,t+120,operationId).run();
 return {operationId,owner,version:1};
}
test('an existing leased intent without a recorded approval is never promoted automatically',async()=>withDb(async db=>{
 const lease=await legacyUnapprovedLease(db);
 assert.deepEqual(await prepareApprovedProvenancedSimulatedLinkBlob(db,lease,committedSource,authority,clock),{status:'hold',reason:'approval'});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_publication_approvals').first())?.n,0);
}));

test('journal rejects a pre-remediation unapproved leased intent',async()=>withDb(async db=>{
 const lease=await legacyUnapprovedLease(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_blob_simulations').first())?.n,0);
}));
test('journal cannot use a legacy unbound blob even with a new exact approval',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 await db.prepare('UPDATE admin_link_blob_simulations SET approval_digest=NULL').run();
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_stage_simulations').first())?.n,0);
}));
test('journal blocks approval revocation and committed cache substitution between effects',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 assert.equal((await simulateJournaledLinkStage(db,lease,{...committedSource,cacheBytes:Buffer.from('{"PRIVATE_MARKER":"other"}')},authority,clock,'tree')).status,'hold');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'simulated_verified');
 assert.equal((await revokeExactLinkApproval(db,publisher,registry,lease.operationId,clock())).status,'revoked');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'commit')).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_stage_simulations').first())?.n,1);
}));
test('revocation immediately before journal confirmation defeats the SQL guard',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 let intercepted=false;
 const wrapped=interceptWrite(db,"UPDATE admin_link_stage_simulations SET status='simulated_verified'",async run=>{
  intercepted=true;
  assert.equal((await revokeExactLinkApproval(db,publisher,registry,lease.operationId,clock())).status,'revoked');
  return run();
 });
 assert.deepEqual(await simulateJournaledLinkStage(wrapped,lease,committedSource,authority,clock,'tree'),{status:'reconcile_required',reason:'journal'});
 assert.ok(intercepted);
 assert.equal((await db.prepare('SELECT status FROM admin_link_stage_simulations').first())?.status,'reconcile_required');
}));

test('entire earlier prefix must match; a corrupted tree cannot be hidden behind a verified commit',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 for(const stage of ['tree','commit'] as const)assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,stage)).status,'simulated_verified');
 await db.prepare("UPDATE admin_link_stage_simulations SET effect_digest=? WHERE stage=1").bind('f'.repeat(64)).run();
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'ref')).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_stage_simulations').first())?.n,2);
}));
test('diagnostic reports only recorded prefix and completion, never a permission to resume',async()=>withDb(async db=>{
 const lease=await seed(db),inspect=()=>inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock);
 assert.deepEqual(await inspect(),{status:'no_journal_observed'});
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 assert.deepEqual(await inspect(),{status:'synthetic_prefix_matched',verifiedStages:1});
 for(const stage of ['tree','commit','ref','pr'] as const)assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,stage)).status,'simulated_verified');
 assert.deepEqual(await inspect(),{status:'synthetic_complete_matched',verifiedStages:5});
 assert.equal((await revokeExactLinkApproval(db,publisher,registry,lease.operationId,clock())).status,'revoked');
 assert.deepEqual(await inspect(),{status:'reconcile_required',reason:'approval',stage:'pr'});
}));
test('diagnostic detects a journal gap and an expired lease without modifying state',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 for(const stage of ['tree','commit'] as const)assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,stage)).status,'simulated_verified');
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,()=>new Date((t+120)*1000)),{status:'reconcile_required',reason:'lease',stage:'ref'});
 await db.prepare('DELETE FROM admin_link_stage_simulations WHERE stage=1').run();
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'inconsistent',stage:'tree'});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_stage_simulations').first())?.n,1);
}));
function interceptWrite(db:D1Database,prefix:string,action:(run:()=>Promise<D1Result>)=>Promise<D1Result>):D1Database{
 return new Proxy(db,{get(target,key){
  if(key!=='prepare'){const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}
  return (query:string)=>{
   const statement=target.prepare(query);
   if(!query.startsWith(prefix))return statement;
   return new Proxy(statement,{get(stmt,k){
    if(k!=='bind'){const value=Reflect.get(stmt,k,stmt);return typeof value==='function'?value.bind(stmt):value;}
    return (...args:unknown[])=>{
     const bound=stmt.bind(...args);
     return new Proxy(bound,{get(b,prop){
      if(prop==='run')return ()=>action(()=>b.run());
      const value=Reflect.get(b,prop,b);return typeof value==='function'?value.bind(b):value;
     }});
    };
   }});
  };
 }});
}
function loseWriteResponse(db:D1Database,prefix:string):D1Database{
 return interceptWrite(db,prefix,async run=>{
  await run();
  throw new Error('synthetic lost write response');
 });
}
test('lost durable blob reservation response is uncertain and cannot be blindly replayed',async()=>withDb(async db=>{
 const lease=await seed(db),wrapped=loseWriteResponse(db,'INSERT INTO admin_link_blob_simulations');
 assert.deepEqual(await simulateJournaledLinkBlob(wrapped,lease,committedSource,authority,clock),{status:'reconcile_required',reason:'journal'});
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'prepared',stage:'blob'});
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'hold');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'hold');
}));
test('lost stage reservation response remains prepared and prevents subsequent stages',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 const wrapped=loseWriteResponse(db,'INSERT INTO admin_link_stage_simulations');
 assert.deepEqual(await simulateJournaledLinkStage(wrapped,lease,committedSource,authority,clock,'tree'),{status:'reconcile_required',reason:'journal'});
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'prepared',stage:'tree'});
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree')).status,'hold');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'commit')).status,'hold');
}));

test('inspector recomputes every effect digest, rejecting same-format corruption at any stage',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 const stages=['tree','commit','ref','pr'] as const;
 for(const stage of stages)assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,stage)).status,'simulated_verified');
 const inspect=()=>inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock);
 for(const [index,stage] of stages.entries()){
  const n=index+1;
  const original=await db.prepare('SELECT effect_digest FROM admin_link_stage_simulations WHERE stage=?').bind(n).first<{effect_digest:string}>();
  assert.ok(original);
  const corrupted=(original.effect_digest[0]==='a'?'b':'a')+original.effect_digest.slice(1);
  await db.prepare('UPDATE admin_link_stage_simulations SET effect_digest=? WHERE stage=?').bind(corrupted,n).run();
  assert.deepEqual(await inspect(),{status:'reconcile_required',reason:'digest_mismatch',stage});
  await db.prepare('UPDATE admin_link_stage_simulations SET effect_digest=? WHERE stage=?').bind(original.effect_digest,n).run();
 }
 assert.deepEqual(await inspect(),{status:'synthetic_complete_matched',verifiedStages:5});
}));
test('inspector cannot report a match from a substituted cache or lost role',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 for(const [source,a] of [[{...committedSource,cacheBytes:Buffer.from('{"PRIVATE_MARKER":"other"}')},authority],[committedSource,{...authority,registry:[]}]] as const){
  const r=await inspectSimulatedLinkJournal(db,lease.operationId,source,a,clock);
  assert.deepEqual(r,{status:'reconcile_required',reason:'verification',stage:'blob'});
  assert.ok(!JSON.stringify(r).includes('PRIVATE_MARKER'));
 }
}));
test('inspector distinguishes quarantine and lost confirmation from a prepared reservation',async()=>withDb(async db=>{
 const lease=await seed(db);
 const wrapped=loseWriteResponse(db,"UPDATE admin_link_blob_simulations SET status='simulated_verified'");
 assert.deepEqual(await simulateJournaledLinkBlob(wrapped,lease,committedSource,authority,clock),{status:'reconcile_required',reason:'journal'});
 // A persisted confirmation is not an acknowledgement that the caller saw it.
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'synthetic_prefix_matched',verifiedStages:1});
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'hold');
 assert.equal((await simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree','wrong_effect')).status,'reconcile_required');
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'quarantined',stage:'tree'});
}));
test('inspector reports absence as observation only, after reservation request fails before persistence',async()=>withDb(async db=>{
 const lease=await seed(db);
 const wrapped=new Proxy(db,{get(target,key){
  if(key==='prepare')return (query:string)=>{
   if(query.startsWith('INSERT INTO admin_link_blob_simulations'))throw new Error('synthetic reservation failure');
   return target.prepare(query);
  };
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
 }});
 assert.deepEqual(await simulateJournaledLinkBlob(wrapped,lease,committedSource,authority,clock),{status:'reconcile_required',reason:'journal'});
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'no_journal_observed'});
}));

// Intercept only the second joint journal+review observation. Ordinary
// receipt reads use smaller batches and never contain the journal query.
function beforeFinalInspectorBatch(db:D1Database,action:()=>Promise<void>):D1Database{
 let observations=0;
 return new Proxy(db,{get(target,key){
  if(key!=='withSession'){const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}
  return (...args:Parameters<D1Database['withSession']>)=>{
   const session=target.withSession(...args);
   let joint=false;
   return new Proxy(session,{get(s,k){
    if(k==='prepare')return (sql:string)=>{if(sql.startsWith('SELECT j.*'))joint=true;return s.prepare(sql);};
    if(k==='batch')return async(statements:D1PreparedStatement[])=>{
     if(joint&&++observations===2)await action();
     return s.batch(statements);
    };
    const v=Reflect.get(s,k,s);return typeof v==='function'?v.bind(s):v;
   }});
  };
 }});
}
test('inspector final primary batch detects a review revoked after plan validation',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 let fired=false;
 const wrapped=beforeFinalInspectorBatch(db,async()=>{
  fired=true;assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-finalrevoked',finding:'revoked'},clock())).status,'recorded');
 });
 assert.deepEqual(await inspectSimulatedLinkJournal(wrapped,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'receipt_changed',stage:'tree'});
 assert.ok(fired);
}));
test('inspector final observation detects a newly retired href',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 const wrapped=beforeFinalInspectorBatch(db,async()=>{
  assert.equal((await recordLinkRetirement(db,{slug:snapshot.slug,field:'web',href,scope:'href',reason:'wrong_branch',reviewRef:'review-finalretired',provenanceRef:'src-synthetic',actorRef:'actor-reviewer'},clock())).status,'recorded');
 });
 assert.deepEqual(await inspectSimulatedLinkJournal(wrapped,lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'receipt_changed',stage:'tree'});
}));
test('inspector rejects expiry during final observation without a review row change',async()=>withDb(async db=>{
 const lease=await seed(db,{},t+10);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 let seconds=t;
 const wrapped=beforeFinalInspectorBatch(db,async()=>{seconds=t+10;});
 assert.deepEqual(await inspectSimulatedLinkJournal(wrapped,lease.operationId,committedSource,authority,()=>new Date(seconds*1000)),{status:'reconcile_required',reason:'receipt_changed',stage:'tree'});
}));
test('inspector refuses verified journal timestamps before actual lease or decision',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 await db.prepare("UPDATE admin_link_publication_state SET updated_at=? WHERE operation_id=?").bind(t+1,lease.operationId).run();
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,()=>new Date((t+2)*1000)),{status:'reconcile_required',reason:'journal_window',stage:'blob'});
}));

function sqlClockAtWrite(db:D1Database,prefix:string,seconds:number):D1Database{
 return new Proxy(db,{get(target,key){
  if(key==='prepare')return (sql:string)=>withFixtureSqlClock(target,()=>sql.startsWith(prefix)?seconds:t).prepare(sql);
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;
 }});
}
test('journal reservation uses SQL clock and refuses expired lease despite stale preflight clock',async()=>withDb(async db=>{
 const lease=await seed(db);
 const expired=sqlClockAtWrite(db,'INSERT INTO admin_link_blob_simulations',t+120);
 assert.equal((await simulateJournaledLinkBlob(expired,lease,committedSource,authority,clock)).status,'hold');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_blob_simulations').first())?.n,0);
}));
test('journal confirmation uses SQL clock for blob and subsequent stages',async()=>withDb(async db=>{
 const lease=await seed(db);
 const expired=sqlClockAtWrite(db,"UPDATE admin_link_blob_simulations SET status='simulated_verified'",t+120);
 assert.equal((await simulateJournaledLinkBlob(expired,lease,committedSource,authority,clock)).status,'reconcile_required');
 assert.equal((await db.prepare('SELECT status FROM admin_link_blob_simulations').first())?.status,'reconcile_required');
}));
test('stage confirmation cannot commit after SQL expiry even with valid application clock',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await simulateJournaledLinkBlob(db,lease,committedSource,authority,clock)).status,'simulated_verified');
 const expired=sqlClockAtWrite(db,"UPDATE admin_link_stage_simulations SET status='simulated_verified'",t+120);
 assert.equal((await simulateJournaledLinkStage(expired,lease,committedSource,authority,clock,'tree')).status,'reconcile_required');
 assert.equal((await db.prepare('SELECT status FROM admin_link_stage_simulations').first())?.status,'reconcile_required');
}));

const blobJournal='admin_link_blob_simulations',stageJournal='admin_link_stage_simulations';
const confirmJournal=(table:string)=>"UPDATE "+table+" SET status='simulated_verified'";
const reserveJournal=(table:string)=>'INSERT INTO '+table;
const runBlob=(db:D1Database,lease:Awaited<ReturnType<typeof seed>>)=>
 simulateJournaledLinkBlob(db,lease,committedSource,authority,clock);
const runTree=(db:D1Database,lease:Awaited<ReturnType<typeof seed>>)=>
 simulateJournaledLinkStage(db,lease,committedSource,authority,clock,'tree');
const journalStatuses=async(db:D1Database,table:string)=>
 (await db.prepare('SELECT status FROM '+table).all()).results.map(row=>row.status);

async function replaceReview(db:D1Database,finding:'revoked'|'matched_branch'){
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-replacement',finding},clock())).status,'recorded');
}
async function retireReviewTarget(db:D1Database,scope:'href'|'host'){
 assert.equal((await recordLinkRetirement(db,{slug:snapshot.slug,field:'web',href,scope,reason:'wrong_branch',
  reviewRef:'review-retirement',provenanceRef:'src-synthetic',actorRef:'actor-reviewer'},clock())).status,'recorded');
}

for(const [table,run] of [[blobJournal,runBlob],[stageJournal,runTree]] as const){
 for(const [label,prefix,mutate,expected] of [
  ['revocation at reservation',reserveJournal(table),async (db:D1Database)=>replaceReview(db,'revoked'),[]],
  ['revocation at confirmation',confirmJournal(table),async (db:D1Database)=>replaceReview(db,'revoked'),['reconcile_required']],
  ['positive replacement at confirmation',confirmJournal(table),async (db:D1Database)=>replaceReview(db,'matched_branch'),['reconcile_required']],
  ['URL retirement at reservation',reserveJournal(table),async (db:D1Database)=>retireReviewTarget(db,'href'),[]],
  ['domain retirement at confirmation',confirmJournal(table),async (db:D1Database)=>retireReviewTarget(db,'host'),['reconcile_required']],
 ] as const)test(`H26-02 ${table}: ${label}`,async()=>withDb(async db=>{
  const lease=await seed(db);
  if(table===stageJournal)assert.equal((await runBlob(db,lease)).status,'simulated_verified');
  let applied=false;
  const wrapped=interceptWrite(db,prefix,async write=>{await mutate(db);applied=true;return write();});
  assert.equal((await run(wrapped,lease)).status,expected.length?'reconcile_required':'hold');
  assert.ok(applied);
  assert.deepEqual(await journalStatuses(db,table),expected);
  assert.equal((await db.prepare('SELECT status FROM admin_link_publication_state').first())?.status,'leased');
 }));
}

test('H26-02 review expires inside the SQL clock window with lease and approval still active',async()=>withDb(async db=>{
 const lease=await seed(db,{},t+10);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 const early=sqlClockAtWrite(db,reserveJournal(stageJournal),t+10);
 assert.equal((await runTree(early,lease)).status,'hold');
 assert.deepEqual(await journalStatuses(db,stageJournal),[]);
 const late=sqlClockAtWrite(db,confirmJournal(stageJournal),t+10);
 assert.equal((await runTree(late,lease)).status,'reconcile_required');
 assert.deepEqual(await journalStatuses(db,stageJournal),['reconcile_required']);
}));

test('H26-02 clock regression below D1 editorial observation blocks reservation within the lease',async()=>withDb(async db=>{
 const lease=await seed(db);
 const observed=withFixtureSqlClock(db,()=>t+20);
 // Change only the clock expression of the reservation, keeping its original bindings.
 const wrapped=new Proxy(observed,{get(target,key){
  if(key==='prepare')return (sql:string)=>withFixtureSqlClock(db,()=>sql.startsWith(reserveJournal(blobJournal))?t+19:t+20).prepare(sql);
  const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
 }});
 assert.equal((await runBlob(wrapped,lease)).status,'hold');
 assert.deepEqual(await journalStatuses(db,blobJournal),[]);
}));

for(const [label,mutation] of [
 ['review revision','UPDATE admin_link_review_events SET revision=2'],
 ['review provenance','UPDATE admin_link_review_events SET provenance_ref=\'src-corrupted\''],
 ['receipt fingerprint',"UPDATE admin_link_publication_intents SET receipt_digest='"+'f'.repeat(64)+"'"],
 ['lease version','UPDATE admin_link_publication_state SET state_version=state_version+1'],
 ['missing latest review','DELETE FROM admin_link_review_events'],
 ['unavailable review storage','DROP TABLE admin_link_review_events'],
] as const)test(`H26-02 fails closed on ${label} at confirmation`,async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 let applied=false;
 const wrapped=interceptWrite(db,confirmJournal(stageJournal),async run=>{
  assert.ok((await db.prepare(mutation).run()).success);
  applied=true;
  return run();
 });
 assert.equal((await runTree(wrapped,lease)).status,'reconcile_required');
 assert.ok(applied);
 assert.deepEqual(await journalStatuses(db,stageJournal),['reconcile_required']);
 assert.deepEqual(await journalStatuses(db,blobJournal),['simulated_verified']);
}));

test('H26-02 stage confirmation CAS admits one concurrent write and persists one result',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 const wrapped=interceptWrite(db,confirmJournal(stageJournal),async run=>{
  const writes=await Promise.all([run(),run()]);
  assert.deepEqual(writes.map(write=>write.meta.changes).sort(),[0,1]);
  return writes.find(write=>write.meta.changes===1)!;
 });
 assert.equal((await runTree(wrapped,lease)).status,'simulated_verified');
 assert.deepEqual(await journalStatuses(db,stageJournal),['simulated_verified']);
}));

test('H26-02 lost stage confirmation response leaves the persisted state for read-only reconciliation',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 assert.equal((await runTree(loseWriteResponse(db,confirmJournal(stageJournal)),lease)).status,'reconcile_required');
 assert.deepEqual(await journalStatuses(db,stageJournal),['simulated_verified']);
 assert.deepEqual(await inspectSimulatedLinkJournal(db,lease.operationId,committedSource,authority,clock),{status:'synthetic_prefix_matched',verifiedStages:2});
 assert.equal((await runTree(db,lease)).status,'hold');
}));

test('H26-02 older receipt format cannot authorize a new journal reservation',async()=>withDb(async db=>{
 const expiresAt=new Date(review.expiresAt*1000).toISOString().replace('.000Z','Z');
 const binding=[['web','',href,null,review.reviewRef,review.finding,expiresAt],
  ['facebook','','',null,null,null,null],['instagram','','',null,null,null,null]];
 const receiptDigest=createHash('sha256').update(JSON.stringify(['vet24:proposal-links:v1',snapshot.slug,snapshot.baseCommit,snapshot.blobSha,binding])).digest('hex');
 const lease=await seed(db,{receiptDigest});
 assert.equal((await runBlob(db,lease)).status,'hold');
 assert.deepEqual(await journalStatuses(db,blobJournal),[]);
}));


// H26.4-01: the SQL clock, not a frozen application clock, is the authority
// for a positive inspector observation. These tests never mutate the diary.
test('H26.4-01 inspector rejects SQL-expired lease with application time frozen',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 const before=await readLinkPublicationIntent(db,lease.operationId);
 assert.deepEqual(await inspectSimulatedLinkJournal(withFixtureSqlClock(db,()=>t+119),lease.operationId,committedSource,authority,clock),{status:'synthetic_prefix_matched',verifiedStages:1});
 assert.deepEqual(await inspectSimulatedLinkJournal(withFixtureSqlClock(db,()=>t+120),lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'lease',stage:'tree'});
 assert.deepEqual(await readLinkPublicationIntent(db,lease.operationId),before);
 assert.deepEqual(await journalStatuses(db,blobJournal),['simulated_verified']);
}));

// Only the final gate's statement sees a later SQL clock. The earlier
// preflights, primary observations and application clock remain unchanged.
function finalInspectorSqlClock(db:D1Database,at:number):D1Database{
 return new Proxy(db,{get(target,key){
  if(key!=='withSession'){const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v;}
  return (...args:Parameters<D1Database['withSession']>)=>{
   const session=target.withSession(...args);
   return new Proxy(session,{get(s,k){
    if(k==='prepare')return (sql:string)=>s.prepare(sql.startsWith('SELECT CASE WHEN s.status=')?sql.replaceAll("unixepoch('now')",String(at)):sql);
    const v=Reflect.get(s,k,s);return typeof v==='function'?v.bind(s):v;
   }});
  };
 }});
}
test('H26.4-01 inspector rejects lease expiry only at final SQL observation',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 assert.deepEqual(await inspectSimulatedLinkJournal(finalInspectorSqlClock(db,t+120),lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'lease',stage:'tree'});
 assert.deepEqual(await journalStatuses(db,blobJournal),['simulated_verified']);
}));
test('H26.4-01 inspector rejects approval expiry only at final SQL observation',async()=>withDb(async db=>{
 const lease=await seed(db,{expiresAt:t+10});
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 assert.deepEqual(await inspectSimulatedLinkJournal(finalInspectorSqlClock(db,t+10),lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'approval',stage:'tree'});
 assert.deepEqual(await journalStatuses(db,blobJournal),['simulated_verified']);
}));
test('H26.4-01 inspector rejects SQL clock regression below confirmed journal timestamps',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await runBlob(db,lease)).status,'simulated_verified');
 assert.deepEqual(await inspectSimulatedLinkJournal(finalInspectorSqlClock(db,t-1),lease.operationId,committedSource,authority,clock),{status:'reconcile_required',reason:'approval',stage:'tree'});
 assert.deepEqual(await journalStatuses(db,blobJournal),['simulated_verified']);
}));


test('H26.4-02 exact committed provenance cannot authorize a malformed cache',async()=>withDb(async db=>{
 const badCache=Buffer.from('{"a":"https://linkzip.uk/x","b":"https://linkzip.uk/x"}');
 const badSrcTree=gitHash('tree',Buffer.concat([Buffer.from('40000 content\0'),Buffer.from(contentTree,'hex'),
  Buffer.from('100644 linkzip-cache.json\0'),Buffer.from(blob(badCache),'hex')]));
 const badRoot=singleTree('src','40000',badSrcTree);
 const badCommitBytes=Buffer.from(baseCommitBytes.toString('utf8').replace(root,badRoot));
 const badSnapshot={...snapshot,baseCommit:gitHash('commit',badCommitBytes)};
 const badSource={...committedSource,cacheBytes:badCache,baseCommitBytes:badCommitBytes,
  baseEntries:[manifest.baseEntries[0],{path:cachePath,mode:'100644' as const,sha:blob(badCache)}],
  observation:{...committedSource.observation,headSha:badSnapshot.baseCommit}};
 // Seed a valid approval for exact malicious cache provenance using an empty
 // trusted map only in the fixture. The committed-byte gate must reject it.
 assert.equal((await appendLinkReview(db,{...review,snapshot:badSnapshot},clock())).status,'recorded');
 const current=inspectClinicDocument(sourcePath,sourceBytes).clinic;assert.ok(current);
 const receipt=await checkProposalLinkAuthorization(db,{snapshot:badSnapshot,current,linkzip:{}},patch,clock());
 if(receipt.status!=='ready_for_editor')return assert.fail(receipt.status);
 const projected=projectReviewedLinkPatch(badSnapshot,sourceBytes,patch);if(projected.status!=='projected')return assert.fail(projected.reason);
 const queued=await enqueueApprovedLinkIntent(db,publisher,registry,{snapshot:badSnapshot,patch,approvalRef,receiptDigest:receipt.receipt.digest,
  projectedSha256:projected.sha256,projectedBlobSha:blob(projected.bytes),policyVersion:1,expiresAt:t+3600},clock());
 if(queued.status!=='recorded')return assert.fail(queued.status);
 const read=await readLinkPublicationIntent(db,queued.operationId);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await recordExactLinkApproval(db,publisher,registry,queued.operationId,await linkPublicationIntentFingerprint(read.intent),clock())).status,'recorded');
 const lease=await claim(db,queued.operationId);
 assert.deepEqual(await prepareProvenancedSimulatedLinkBlob(db,lease,badSource,authority,clock),{status:'hold',reason:'cache'});
 assert.equal((await simulateJournaledLinkBlob(db,lease,badSource,authority,clock)).status,'hold');
 assert.deepEqual(await journalStatuses(db,blobJournal),[]);
 const badMap=JSON.parse(badCache.toString('utf8'));
 assert.equal((await checkProposalLinkAuthorization(db,{snapshot:badSnapshot,current,linkzip:badMap},patch,clock())).status,'invalid');
}));
