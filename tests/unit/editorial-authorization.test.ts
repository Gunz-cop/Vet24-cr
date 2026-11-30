import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {authorizeEditorialRole,recordEditorialLinkDecision} from '../../src/lib/admin/editorial-authorization.ts';
import {checkProposalLinkAuthorization,revalidateProposalLinks} from '../../src/lib/admin/proposal-link-authorization.ts';
const config=[{sub:'proposer',actorRef:'actor-proposer',roles:['propose']},{sub:'reviewer',actorRef:'actor-reviewer',roles:['review_links']}];
const identity={sub:'reviewer'},now=new Date('2026-11-29T12:00:00Z'),t=Math.floor(now.getTime()/1000);
const snapshot={slug:'sede-a',baseCommit:'a'.repeat(40),blobSha:'b'.repeat(40)};
const href='https://clinic.example.org/contacto',base={snapshot,current:{web:'',facebook:'',instagram:''},linkzip:{}};
const observation={snapshot,field:'web',href,expectedRevision:0,finding:'matched_branch',
 reviewRef:'review-synthetic',provenanceRef:'src-synthetic',observedAt:t-10,expiresAt:t+3600};
const migration=readFileSync(new URL('../../migrations/0003_private_link_reviews.sql',import.meta.url),'utf8');
async function withDb(fn:(db:D1Database)=>Promise<void>,migrate=true){
 const mf=new Miniflare(convertV4MiniflareOptions({name:'editorial-authorization',script:"export default { fetch() { return new Response('ok') } }",modules:true,d1Databases:['DB']}));
 try{const db=await mf.getD1Database('DB');
 if(migrate)for(const sql of migration.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();
 await fn(db);}finally{await mf.dispose();}
}
test('editorial roles are explicit, exact-subject only and fail closed on ambiguous configuration',()=>{
 assert.equal(authorizeEditorialRole({sub:'proposer'},config,'review_links').status,'denied');
 assert.equal(authorizeEditorialRole(identity,config,'review_links').status,'allowed');
 assert.equal(authorizeEditorialRole({sub:'stranger',email:'reviewer'},config,'review_links').status,'denied');
 assert.equal(authorizeEditorialRole(null,config,'review_links').status,'denied');
 for(const cfg of [null,[...config,config[0]],[...config,{...config[0],sub:'other'}],[{...config[0],roles:['propose','propose']}]])
  assert.equal(authorizeEditorialRole(identity,cfg,'review_links').status,'unavailable');
});
test('only reviewer role writes via the candidate seam; actor reference is server-derived',async()=>{
 await withDb(async db=>{
  assert.equal((await recordEditorialLinkDecision(db,{sub:'proposer'},config,'review',observation,now)).status,'denied');
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,actorRef:'actor-forgery'},now)).status,'invalid');
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',observation,now)).status,'recorded');
  assert.equal((await db.prepare('SELECT actor_ref FROM admin_link_review_events').first())?.actor_ref,'actor-reviewer');
 });
});
test('revocation between an initial check and a later check blocks the same receipt',async()=>{
 await withDb(async db=>{
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',observation,now)).status,'recorded');
  const patch={web:href};const first=await checkProposalLinkAuthorization(db,base,patch,now);
  assert.equal(first.status,'ready_for_editor');if(first.status!=='ready_for_editor')return;
  assert.equal((await revalidateProposalLinks(db,base,patch,first.receipt,now)).status,'ready_for_editor');
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,expectedRevision:1,finding:'revoked',reviewRef:'review-revoking'},now)).status,'recorded');
  assert.equal((await revalidateProposalLinks(db,base,patch,first.receipt,now)).status,'hold');
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,expectedRevision:2,reviewRef:'review-reissued'},now)).status,'recorded');
  assert.equal((await revalidateProposalLinks(db,base,patch,first.receipt,now)).status,'hold');
 });
});
test('expiry, changed link, base, cached alias or unavailable store invalidate prior receipt',async()=>{
 await withDb(async db=>{
  await recordEditorialLinkDecision(db,identity,config,'review',observation,now);
  const first=await checkProposalLinkAuthorization(db,base,{web:href},now);
  assert.equal(first.status,'ready_for_editor');if(first.status!=='ready_for_editor')return;
  for(const [b,patch,at] of [[base,{web:''},now],[base,{web:href+'/'},now],
   [{...base,snapshot:{...snapshot,baseCommit:'c'.repeat(40)}},{web:href},now],
   [{...base,linkzip:{[href]:'https://linkzip.uk/a'}},{web:href},now],
   [base,{web:href},new Date((t+3600)*1000)]] as const)
   assert.equal((await revalidateProposalLinks(db,b,patch,first.receipt,at)).status,'hold');
  // Invalid cache syntax is distinct from a valid mapping that changes authorization.
  assert.equal((await revalidateProposalLinks(db,{...base,linkzip:{[href]:'https://short.example.org/a'}},{web:href},first.receipt,now)).status,'invalid');
  await withDb(async unavailable=>assert.equal((await revalidateProposalLinks(unavailable,base,{web:href},first.receipt,now)).status,'unavailable'),false);
 });
});
test('known retired existing link requires explicit removal rather than silently carrying forward',async()=>{
 await withDb(async db=>{
  const b={...base,current:{...base.current,web:href}};
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'retire',{slug:snapshot.slug,field:'web',href,scope:'host',reason:'expired_domain',reviewRef:'review-retiring',provenanceRef:'src-synthetic'},now)).status,'recorded');
  assert.equal((await checkProposalLinkAuthorization(db,b,{},now)).status,'hold');
  assert.equal((await checkProposalLinkAuthorization(db,b,{web:''},now)).status,'ready_for_editor');
 });
});
