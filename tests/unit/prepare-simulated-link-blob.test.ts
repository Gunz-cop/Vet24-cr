import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {appendLinkReview} from '../../src/lib/admin/link-review-store.ts';
import {checkProposalLinkAuthorization} from '../../src/lib/admin/proposal-link-authorization.ts';
import {enqueueApprovedLinkIntent,claimLinkPublicationIntent} from '../../src/lib/admin/link-publication-outbox.ts';
import {inspectClinicDocument} from '../../scripts/clinics/clinic-frontmatter.ts';
import {projectReviewedLinkPatch} from '../../scripts/clinics/project-reviewed-link-patch.ts';
import {simulateJournaledLinkBlob} from '../../scripts/clinics/simulate-journaled-link-blob.ts';
import {prepareSimulatedLinkBlob} from '../../scripts/clinics/prepare-simulated-link-blob.ts';
const clock=()=>new Date('2026-11-29T12:00:00Z'),t=clock().getTime()/1000;
const registry=[{sub:'publisher',actorRef:'actor-publisher',roles:['publish_links']}];
const publisher={sub:'publisher'},href='https://clinic.example.org/';
const sourceBytes=new TextEncoder().encode(['---','id: 1','nombre: Clínica de prueba','provincia: San José','zona: Centro','direccion: Calle de prueba',
 'horarioTexto: Por confirmar','categoriaHorario: Horario normal','emergencias24h: false','atiendeExoticos: false','cirugiaEmergencia: false',
 'slug: sede','estado: pendiente','copyDiferenciador: Texto público','latitude: 9.93','longitude: -84.08','web: ""','facebook: ""','instagram: ""','---','Cuerpo público',''].join('\n'));
const blob=(b:Uint8Array)=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const snapshot={slug:'sede',baseCommit:'a'.repeat(40),blobSha:blob(sourceBytes)},sourcePath='src/content/clinicas/sede.md';
const patch={web:href},approvalRef='approval-synthetic',verified={baseHead:snapshot.baseCommit,sourcePath,sourceBytes,linkzip:{},publisher,registry,approvalRef};
const review={snapshot,field:'web',href,expectedRevision:0,finding:'matched_branch',reviewRef:'review-synthetic',provenanceRef:'src-synthetic',actorRef:'actor-reviewer',observedAt:t-10,expiresAt:t+3600};
async function withDb(fn:(db:D1Database)=>Promise<void>){
 const mf=new Miniflare(convertV4MiniflareOptions({name:'simulate-publication-blob',script:"export default { fetch(){return new Response('ok')} }",modules:true,d1Databases:['DB']}));
 try{const db=await mf.getD1Database('DB');
 for(const name of ['0003_private_link_reviews.sql','0004_link_publication_outbox.sql','0005_link_blob_simulation.sql']){
  const sql=readFileSync(new URL('../../migrations/'+name,import.meta.url),'utf8');
  for(const q of sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(q).run();
 }
 await fn(db);}finally{await mf.dispose();}
}
async function seed(db:D1Database,overrides:Record<string,unknown>={}){
 assert.equal((await appendLinkReview(db,review,clock())).status,'recorded');
 const current=inspectClinicDocument(sourcePath,sourceBytes).clinic;assert.ok(current);
 const receipt=await checkProposalLinkAuthorization(db,{snapshot,current,linkzip:{}},patch,clock());
 if(receipt.status!=='ready_for_editor')return assert.fail(receipt.status);
 const projected=projectReviewedLinkPatch(snapshot,sourceBytes,patch);if(projected.status!=='projected')return assert.fail(projected.reason);
 const queued=await enqueueApprovedLinkIntent(db,publisher,registry,{snapshot,patch,approvalRef,receiptDigest:receipt.receipt.digest,
 projectedSha256:projected.sha256,projectedBlobSha:blob(projected.bytes),policyVersion:1,expiresAt:t+3600,...overrides},clock());
 if(queued.status!=='recorded')return assert.fail(queued.status);
 const claim=await claimLinkPublicationIntent(db,queued.operationId,0,clock());if(claim.status!=='claimed')return assert.fail(claim.status);
 return {operationId:queued.operationId,owner:claim.owner,version:claim.version};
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
 const results=await Promise.all([simulateJournaledLinkBlob(db,lease,verified,clock),simulateJournaledLinkBlob(db,lease,verified,clock)]);
 assert.deepEqual(results.map(x=>x.status).sort(),['hold','simulated_verified']);
 const rows=await db.prepare('SELECT * FROM admin_link_blob_simulations').all();
 assert.equal(rows.results.length,1);assert.equal(rows.results[0].status,'simulated_verified');
 assert.ok(!JSON.stringify(rows.results).includes(href));
 assert.equal((await db.prepare('SELECT status FROM admin_link_publication_state').first())?.status,'leased');
 assert.equal((await simulateJournaledLinkBlob(db,lease,verified,clock)).status,'hold');
}));
for(const outcome of ['lost_response','wrong_blob'] as const)test('simulation quarantines '+outcome+' without blind replay',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.deepEqual(await simulateJournaledLinkBlob(db,lease,verified,clock,outcome),{status:'reconcile_required',reason:'uncertain_effect'});
 assert.equal((await db.prepare('SELECT status FROM admin_link_blob_simulations').first())?.status,'reconcile_required');
 assert.equal((await simulateJournaledLinkBlob(db,lease,verified,clock)).status,'hold');
}));
test('revoked authorization cannot reserve a simulated blob effect',async()=>withDb(async db=>{
 const lease=await seed(db);
 assert.equal((await appendLinkReview(db,{...review,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked'},clock())).status,'recorded');
 assert.deepEqual(await simulateJournaledLinkBlob(db,lease,verified,clock),{status:'hold',reason:'preflight'});
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_blob_simulations').first())?.n,0);
}));
