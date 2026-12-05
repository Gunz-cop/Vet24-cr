import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseProposalLinks, type LinkSnapshot, type TrustedLinkReviewContext } from '../../src/lib/admin/proposal-link-review.ts';
import type { LinkReview } from '../../src/lib/clinic-link-review.ts';
const snapshot:LinkSnapshot={slug:'sede-a',baseCommit:'a'.repeat(40),blobSha:'b'.repeat(40)};
const now=new Date('2026-11-29T12:00:00Z'),href='https://clinic.example.org/contacto';
const review:LinkReview={slug:snapshot.slug,field:'web',href,finalHref:href,finding:'matched_branch',authority:'editor_reviewed',observedAt:'2026-11-29T00:00:00Z',expiresAt:'2026-12-01T00:00:00Z',reviewRef:'review-synthetic'};
const ctx:TrustedLinkReviewContext={snapshot,reviews:[review],retiredHrefs:{},retiredHosts:{},linkzip:{}};
const current={web:'https://old.example.org/',facebook:'',instagram:''};
const run=(patch:Record<string,unknown>,context:TrustedLinkReviewContext|null=ctx,snap=snapshot,c=current)=>diagnoseProposalLinks(snap,c,patch,context,now);
test('client-supplied review metadata never authorizes a replacement',()=>{
 const r=run({web:href,review,authority:'editor_reviewed'},null);
 assert.equal(r.status,'hold');assert.deepEqual(r.diagnostics[0],{field:'web',change:'replace',disposition:'hold',reason:'review_required'});
 assert.equal(run({web:href}).status,'ready_for_editor');
 for(const s of [{...snapshot,slug:'sede-b'},{...snapshot,baseCommit:'c'.repeat(40)},{...snapshot,blobSha:'c'.repeat(40)}])
  assert.equal(run({web:href},ctx,s).status,'hold');
});
test('omission preserves fields, explicit empty removes, invalid types hold',()=>{
 assert.equal(run({telefono1:'2222-2222'},null).diagnostics[0].disposition,'preserve');
 assert.deepEqual(run({web:''},null).diagnostics[0],{field:'web',change:'remove',disposition:'allow_removal',reason:'explicit_removal'});
 for(const web of [null,undefined,123,'clinic.example.org','https://a.local/'])assert.equal(run({web}).status,'hold');
});
test('redirect, unrelated content, retired URL and ambiguous review block replacement',()=>{
 for(const finding of ['redirect','unrelated_content','expired_domain','wrong_branch','unavailable','ambiguous'] as const){
  const r=run({web:href},{...ctx,reviews:[{...review,finding}]});assert.equal(r.status,'hold');assert.ok(!JSON.stringify(r).includes(href));
 }
 assert.equal(run({web:href},{...ctx,retiredHosts:{web:['www.clinic.example.org']}}).diagnostics[0].reason,'retired_link');
 assert.equal(run({web:href},{...ctx,reviews:[review,review]}).diagnostics[0].reason,'ambiguous_review');
 assert.equal(run({web:href},{...ctx,linkzip:{[href]:'https://short.example.org/a'}}).diagnostics[0].reason,'shortener_review_required');
});
test('unchanged known retired URL is flagged, never silently erased; explicit review required for new records',()=>{
 const r=run({}, {...ctx,retiredHosts:{web:['old.example.org']}});
 assert.equal(r.diagnostics[0].reason,'retired_link');assert.equal(r.diagnostics[0].disposition,'preserve');
 const fresh={...snapshot,blobSha:null};
 assert.equal(diagnoseProposalLinks(fresh,null,{web:href},ctx,now).status,'hold');
 assert.equal(diagnoseProposalLinks(fresh,null,{web:href},{...ctx,snapshot:fresh},now).status,'ready_for_editor');
 assert.equal(diagnoseProposalLinks(fresh,current,{},ctx,now).status,'hold');
});

test('H26.4-04 direct alias held with or without cached mapping, including unchanged legacy values',()=>{
 const alias='https://linkzip.uk/abc';
 const context={...ctx,reviews:[{...review,href:alias,finalHref:alias}]};
 const caches:ReadonlyArray<Readonly<Record<string,string>>>=[{},{[href]:alias}];
 for(const linkzip of caches){
  const c={...context,linkzip};
  assert.equal(run({web:alias},c).diagnostics[0].reason,'shortener_review_required');
  assert.equal(run({web:alias},c).status,'hold');
  const old={...current,web:alias};
  assert.equal(run({},c,snapshot,old).status,'hold');
  assert.equal(run({web:''},c,snapshot,old).status,'ready_for_editor');
 }
});
