import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {enqueueApprovedLinkIntent,readLinkPublicationIntent,claimLinkPublicationIntent,quarantineExpiredLinkLease,linkPublicationIntentFingerprint} from '../../src/lib/admin/link-publication-outbox.ts';
import {recordExactLinkApproval,revokeExactLinkApproval} from '../../src/lib/admin/link-publication-approval.ts';
const migration=['0004_link_publication_outbox.sql','0007_link_publication_approval.sql'].map(name=>readFileSync(new URL('../../migrations/'+name,import.meta.url),'utf8')).join('\n');
const now=new Date('2026-11-29T12:00:00Z'),t=Math.floor(now.getTime()/1000);
const registry=[{sub:'publisher',actorRef:'actor-publisher',roles:['publish_links']},{sub:'reviewer',actorRef:'actor-reviewer',roles:['review_links']}];
const approved={snapshot:{slug:'sede-a',baseCommit:'a'.repeat(40),blobSha:'b'.repeat(40)},patch:{web:'',instagram:'https://instagram.com/sedea'},approvalRef:'approval-synthetic',receiptDigest:'c'.repeat(64),projectedSha256:'d'.repeat(64),projectedBlobSha:'e'.repeat(40),policyVersion:1,expiresAt:t+3600};
const enqueue=(db:D1Database,value:unknown=approved)=>enqueueApprovedLinkIntent(db,{sub:'publisher'},registry,value,now);
async function withDb(fn:(db:D1Database)=>Promise<void>,migrate=true){
 const mf=new Miniflare(convertV4MiniflareOptions({name:'link-publication-outbox',script:"export default { fetch(){return new Response('ok')} }",modules:true,d1Databases:['DB']}));
 try{const db=await mf.getD1Database('DB');if(migrate)for(const s of migration.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(s).run();await fn(db);}finally{await mf.dispose();}
}
test('outbox separates roles, strict intent and immutable approval replay',async()=>withDb(async db=>{
 assert.equal((await enqueueApprovedLinkIntent(db,{sub:'reviewer'},registry,approved,now)).status,'denied');
 for(const value of [{...approved,actorRef:'actor-forgery'},{...approved,patch:{web:'',bodyMarkdown:'PRIVATE_MARKER'}},{...approved,evidence:'PRIVATE_MARKER'},{...approved,patch:{web:'https://clinic.example.org/?secret=PRIVATE_MARKER'}},{...approved,expiresAt:t+86401},{...approved,expiresAt:t},{...approved,projectedBlobSha:approved.snapshot.blobSha}])assert.equal((await enqueue(db,value)).status,'invalid');
 const created=await enqueue(db);assert.equal(created.status,'recorded');if(created.status!=='recorded')return;
 assert.equal((await enqueue(db)).status,'conflict');
 const read=await readLinkPublicationIntent(db,created.operationId);assert.equal(read.status,'available');if(read.status!=='available')return;
 assert.deepEqual(read.intent.patch,approved.patch);assert.equal(read.intent.actorRef,'actor-publisher');assert.equal(read.state.status,'ready');
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_publication_state').first())?.n,1);
 assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM admin_link_publication_intents').all()).includes('PRIVATE_MARKER'));
}));
test('outbox CAS takes a single lease and quarantines expiry without retry',async()=>withDb(async db=>{
 const created=await enqueue(db);if(created.status!=='recorded')return assert.fail(created.status);
 const id=created.operationId;
 const read=await readLinkPublicationIntent(db,id);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await recordExactLinkApproval(db,{sub:'publisher'},registry,id,await linkPublicationIntentFingerprint(read.intent),now)).status,'recorded');
 const results=await Promise.all([claimLinkPublicationIntent(db,id,0,now),claimLinkPublicationIntent(db,id,0,now)]);
 assert.deepEqual(results.map(r=>r.status).sort(),['claimed','conflict']);
 const claim=results.find(r=>r.status==='claimed');if(!claim||claim.status!=='claimed')return assert.fail('lease');
 assert.equal((await quarantineExpiredLinkLease(db,id,claim.version,claim.owner,now)).status,'conflict');
 assert.equal((await quarantineExpiredLinkLease(db,id,claim.version,claim.owner,new Date(claim.until*1000))).status,'reconcile_required');
 assert.equal((await claimLinkPublicationIntent(db,id,claim.version+1,new Date(claim.until*1000))).status,'conflict');
}));
test('outbox holds expired approval and detects altered immutable intent',async()=>withDb(async db=>{
 const a=await enqueue(db);if(a.status!=='recorded')return assert.fail(a.status);
 assert.equal((await claimLinkPublicationIntent(db,a.operationId,0,new Date(approved.expiresAt*1000))).status,'held');
 const b=await enqueue(db,{...approved,approvalRef:'approval-alternate'});if(b.status!=='recorded')return assert.fail(b.status);
 await db.prepare("UPDATE admin_link_publication_intents SET web='https://other.example.org/' WHERE operation_id=?").bind(b.operationId).run();
 assert.equal((await readLinkPublicationIntent(db,b.operationId)).status,'invalid');
 assert.equal((await claimLinkPublicationIntent(db,b.operationId,0,now)).status,'invalid');
}));
test('missing private schema fails closed',async()=>withDb(async db=>{
 assert.equal((await enqueue(db)).status,'unavailable');
},false));

test('claim before approval leaves ready and version unchanged; approved claim succeeds',async()=>withDb(async db=>{
 const created=await enqueue(db);if(created.status!=='recorded')return assert.fail(created.status);
 const id=created.operationId,read=await readLinkPublicationIntent(db,id);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await claimLinkPublicationIntent(db,id,0,now)).status,'conflict');
 const after=await readLinkPublicationIntent(db,id);assert.deepEqual(after,read);
 assert.equal((await recordExactLinkApproval(db,{sub:'publisher'},registry,id,await linkPublicationIntentFingerprint(read.intent),now)).status,'recorded');
 assert.equal((await claimLinkPublicationIntent(db,id,0,now)).status,'claimed');
}));
test('revoked or mismatched decision cannot acquire a lease',async()=>withDb(async db=>{
 const created=await enqueue(db);if(created.status!=='recorded')return assert.fail(created.status);
 const id=created.operationId,read=await readLinkPublicationIntent(db,id);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await recordExactLinkApproval(db,{sub:'publisher'},registry,id,await linkPublicationIntentFingerprint(read.intent),now)).status,'recorded');
 assert.equal((await revokeExactLinkApproval(db,{sub:'publisher'},registry,id,now)).status,'revoked');
 assert.equal((await claimLinkPublicationIntent(db,id,0,now)).status,'conflict');
 const after=await readLinkPublicationIntent(db,id);assert.deepEqual(after,read);
}));
test('revocation immediately before claim CAS prevents lease',async()=>withDb(async db=>{
 const created=await enqueue(db);if(created.status!=='recorded')return assert.fail(created.status);
 const id=created.operationId,read=await readLinkPublicationIntent(db,id);if(read.status!=='available')return assert.fail(read.status);
 assert.equal((await recordExactLinkApproval(db,{sub:'publisher'},registry,id,await linkPublicationIntentFingerprint(read.intent),now)).status,'recorded');
 let intercepted=false;
 const wrapped=new Proxy(db,{get(target,key){
  if(key!=='prepare'){const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}
  return (query:string)=>{
   const stmt=target.prepare(query);
   if(!query.startsWith('UPDATE admin_link_publication_state SET status=?'))return stmt;
   return new Proxy(stmt,{get(s,k){
    if(k!=='bind'){const v=Reflect.get(s,k,s);return typeof v==='function'?v.bind(s):v;}
    return (...args:unknown[])=>{
     const bound=s.bind(...args);
     return new Proxy(bound,{get(b,p){
      if(p==='run')return async()=>{intercepted=true;assert.equal((await revokeExactLinkApproval(db,{sub:'publisher'},registry,id,now)).status,'revoked');return b.run();};
      const v=Reflect.get(b,p,b);return typeof v==='function'?v.bind(b):v;
     }});
    };
   }});
  };
 }});
 assert.equal((await claimLinkPublicationIntent(wrapped,id,0,now)).status,'conflict');
 assert.ok(intercepted);
 assert.deepEqual(await readLinkPublicationIntent(db,id),read);
}));
