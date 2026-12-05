import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { appendLinkReview, recordLinkRetirement, loadLinkReviewContext } from '../../src/lib/admin/link-review-store.ts';
import { diagnoseProposalLinks } from '../../src/lib/admin/proposal-link-review.ts';
const migration=readFileSync(new URL('../../migrations/0003_private_link_reviews.sql',import.meta.url),'utf8');
const now=new Date('2026-11-29T12:00:00Z'),t=Math.floor(now.getTime()/1000);
const snapshot={slug:'sede-a',baseCommit:'a'.repeat(40),blobSha:'b'.repeat(40)};
const href='https://clinic.example.org/contacto';
const fixture={snapshot,field:'web',href,expectedRevision:0,finding:'matched_branch',reviewRef:'review-synthetic',provenanceRef:'src-synthetic',actorRef:'actor-synthetic',observedAt:t-60,expiresAt:t+3600};
const target=[{field:'web' as const,href}];
async function withDb(fn:(db:D1Database)=>Promise<void>,migrate=true){
 const mf=new Miniflare(convertV4MiniflareOptions({name:'private-link-review',script:"export default { fetch() { return new Response('ok') } }",modules:true,d1Databases:['DB']}));
 try{
  const db=await mf.getD1Database('DB');
  if(migrate)for(const sql of migration.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
  await fn(db);
 }finally{await mf.dispose();}
}
test('D1 stores only minimized metadata, exact revision and snapshot binding',async()=>{
 await withDb(async db=>{
  assert.deepEqual(await appendLinkReview(db,fixture,now),{status:'recorded',revision:1});
  const rows=await db.prepare('SELECT * FROM admin_link_review_events').all();
  assert.equal(rows.results.length,1);assert.ok(!JSON.stringify(rows.results).includes(href));
  assert.match(String(rows.results[0].href_sha256),/^[0-9a-f]{64}$/);
  const read=await loadLinkReviewContext(db,snapshot,target,{},now);
  assert.equal(read.status,'available');if(read.status!=='available')return;
  assert.equal(diagnoseProposalLinks(snapshot,{web:''},{web:href},read.context,now).status,'ready_for_editor');
  for(const next of [{...snapshot,slug:'sede-b'},{...snapshot,baseCommit:'c'.repeat(40)},{...snapshot,blobSha:'c'.repeat(40)}]){
   const r=await loadLinkReviewContext(db,next,target,{},now);assert.equal(r.status,'available');if(r.status==='available')assert.equal(r.context.reviews.length,0);
  }
  const other=await loadLinkReviewContext(db,snapshot,[{field:'web',href:href+'/'}],{},now);
  assert.equal(other.status,'available');if(other.status==='available')assert.equal(other.context.reviews.length,0);
 });
});
test('D1 CAS rejects competing writes; latest expired or revoked event never revives older approval',async()=>{
 await withDb(async db=>{
  const results=await Promise.all([appendLinkReview(db,fixture,now),appendLinkReview(db,{...fixture,reviewRef:'review-competing'},now)]);
  assert.deepEqual(results.map(r=>r.status).sort(),['conflict','recorded']);
  assert.deepEqual(await appendLinkReview(db,{...fixture,expectedRevision:1,reviewRef:'review-revoking',finding:'revoked',expiresAt:t+120},now),{status:'recorded',revision:2});
  for(const at of [now,new Date((t+120)*1000)]){
   const r=await loadLinkReviewContext(db,snapshot,target,{},at);assert.equal(r.status,'available');if(r.status==='available')assert.equal(r.context.reviews.length,0);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_review_events').first())?.n,2);
 });
});
test('D1 retirement survives new snapshots, blocks www alias and wins over later approval',async()=>{
 await withDb(async db=>{
  const retire={slug:snapshot.slug,field:'web',href:'https://www.clinic.example.org/old',scope:'host',reason:'expired_domain',
    reviewRef:'review-retiring',provenanceRef:'src-synthetic',actorRef:'actor-synthetic'};
  assert.equal((await recordLinkRetirement(db,retire,now)).status,'recorded');
  assert.equal((await recordLinkRetirement(db,{...retire,reviewRef:'review-repeated'},now)).status,'conflict');
  const next={...snapshot,baseCommit:'c'.repeat(40)};
  assert.equal((await appendLinkReview(db,{...fixture,snapshot:next},now)).status,'recorded');
  const r=await loadLinkReviewContext(db,next,target,{},now);assert.equal(r.status,'available');if(r.status!=='available')return;
  assert.equal(diagnoseProposalLinks(next,{web:''},{web:href},r.context,now).diagnostics[0].reason,'retired_link');
  assert.ok(!JSON.stringify((await db.prepare('SELECT * FROM admin_link_retirements').all()).results).includes('clinic.example.org'));
 });
});
test('invalid metadata, expiry and unavailable schema fail without raw diagnostics',async()=>{
 await withDb(async db=>{
  for(const patch of [{actorRef:'person@example.org'},{href:href+'?private=SECRET'},{expiresAt:t},{observedAt:t+1},{reviewRef:'review-12345678'},{extra:'SECRET'}]){
   assert.deepEqual(await appendLinkReview(db,{...fixture,...patch},now),{status:'invalid'});
  }
  assert.deepEqual(await loadLinkReviewContext(db,snapshot,[...target,...target],{},now),{status:'invalid'});
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM admin_link_review_events').first())?.n,0);
 });
 await withDb(async db=>{
  assert.deepEqual(await appendLinkReview(db,fixture,now),{status:'unavailable'});
  assert.deepEqual(await loadLinkReviewContext(db,snapshot,target,{},now),{status:'unavailable'});
 },false);
});

test('a later revision cannot regress the recorded or observed timestamp',async()=>{
 await withDb(async db=>{
  assert.equal((await appendLinkReview(db,fixture,now)).status,'recorded');
  const next={...fixture,expectedRevision:1,reviewRef:'review-regression'};
  assert.equal((await appendLinkReview(db,next,new Date(now.getTime()-1000))).status,'conflict');
  assert.equal((await appendLinkReview(db,{...next,observedAt:t-61},now)).status,'conflict');
  assert.equal((await appendLinkReview(db,next,now)).status,'recorded');
 });
});
