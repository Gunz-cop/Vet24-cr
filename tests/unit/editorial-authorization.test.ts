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


for(const finding of ['wrong_branch','unrelated_content','expired_domain'] as const)test('H26.4-03 expired '+finding+' cannot authorize a new receipt preserving the link',async()=>withDb(async db=>{
 const b={...base,current:{...base.current,web:href}};
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,finding,expiresAt:t+10},now)).status,'recorded');
 const fb='https://facebook.com/sede';
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,field:'facebook',href:fb,reviewRef:'review-facebook'},now)).status,'recorded');
 const patch={facebook:fb};
 const active=await checkProposalLinkAuthorization(db,b,patch,now);
 assert.equal(active.status,'hold');assert.equal(active.diagnostics[0].reason,finding);
 const later=new Date((t+10)*1000);
 const expired=await checkProposalLinkAuthorization(db,b,patch,later);
 assert.equal(expired.status,'hold');assert.equal(expired.diagnostics[0].reason,'unresolved_negative_review');
 assert.equal(expired.diagnostics[0].disposition,'hold');
 assert.equal((await checkProposalLinkAuthorization(db,b,{...patch,web:''},later)).status,'ready_for_editor');
 const replacement='https://other.example.org/contacto';
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,href:replacement,reviewRef:'review-newdestination'},later)).status,'recorded');
 assert.equal((await checkProposalLinkAuthorization(db,b,{...patch,web:replacement},later)).status,'ready_for_editor');
}));

test('H26.4-03 only a current positive successor resolves adverse history; expiry and revocation fail closed',async()=>withDb(async db=>{
 const b={...base,current:{...base.current,web:href}};
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,finding:'wrong_branch',expiresAt:t+10},now)).status,'recorded');
 const later=new Date((t+10)*1000);
 for(const [revision,finding,reviewRef] of [[1,'revoked','review-negativewithdrawn'],[2,'ambiguous','review-inconclusive']] as const){
  assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,expectedRevision:revision,finding,reviewRef},later)).status,'recorded');
  assert.equal((await checkProposalLinkAuthorization(db,b,{},later)).status,'hold');
 }
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,expectedRevision:3,reviewRef:'review-resolved',expiresAt:t+20},later)).status,'recorded');
 const positive=await checkProposalLinkAuthorization(db,b,{},later);
 assert.equal(positive.status,'ready_for_editor');if(positive.status!=='ready_for_editor')return;
 const expired=new Date((t+20)*1000);
 assert.equal((await checkProposalLinkAuthorization(db,b,{},expired)).status,'hold');
 assert.equal((await revalidateProposalLinks(db,b,{},positive.receipt,expired)).status,'hold');
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,expectedRevision:4,finding:'revoked',reviewRef:'review-resolutionrevoked'},expired)).status,'recorded');
 assert.equal((await checkProposalLinkAuthorization(db,b,{},expired)).status,'hold');
}));

test('H26.4-03 prior negative history is scoped to exact snapshot and field; retirement remains permanent',async()=>withDb(async db=>{
 const b={...base,current:{...base.current,web:href}};
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...observation,finding:'wrong_branch',expiresAt:t+10},now)).status,'recorded');
 const next={...b,snapshot:{...snapshot,baseCommit:'c'.repeat(40)}};
 const later=new Date((t+10)*1000);
 assert.equal((await checkProposalLinkAuthorization(db,next,{},later)).status,'ready_for_editor');
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'retire',{slug:snapshot.slug,field:'web',href,scope:'href',reason:'wrong_branch',reviewRef:'review-retiredhistory',provenanceRef:'src-synthetic'},later)).status,'recorded');
 assert.equal((await checkProposalLinkAuthorization(db,next,{},later)).status,'hold');
}));

test('H26.4-04 ordinary positive review cannot authorize a direct shortener, even from legacy storage',async()=>withDb(async db=>{
 const alias='https://linkzip.uk/abc',o={...observation,href:alias};
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',o,now)).status,'invalid');
 assert.equal((await recordEditorialLinkDecision(db,identity,config,'review',{...o,finding:'redirect'},now)).status,'recorded');
 // Simulate pre-policy persisted ordinary approval, not a supported writer.
 assert.ok((await db.prepare("UPDATE admin_link_review_events SET finding='matched_branch'").run()).success);
 const result=await checkProposalLinkAuthorization(db,base,{web:alias},now);
 assert.equal(result.status,'hold');assert.equal(result.diagnostics[0].reason,'shortener_review_required');
 const old={...base,current:{...base.current,web:alias}};
 assert.equal((await checkProposalLinkAuthorization(db,old,{},now)).status,'hold');
 assert.equal((await checkProposalLinkAuthorization(db,old,{web:''},now)).status,'ready_for_editor');
}));
