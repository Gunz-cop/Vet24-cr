import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateClinicLink, type LinkReview, type LinkReviewInput } from '../../src/lib/clinic-link-review.ts';

const href='https://clinic.example.org/contacto',now=new Date('2026-11-29T12:00:00Z');
const reviewed:LinkReview={slug:'sede-a',field:'web',href,finalHref:href,finding:'matched_branch',
 authority:'editor_reviewed',observedAt:'2026-11-29T00:00:00Z',expiresAt:'2026-12-01T00:00:00Z',reviewRef:'review-synthetic'};
const base:LinkReviewInput={slug:'sede-a',field:'web',proposedHref:href,currentHref:null,review:reviewed};
const decide=(patch:Partial<LinkReviewInput>={},r:Partial<LinkReview>={})=>evaluateClinicLink({...base,...patch,review:{...reviewed,...r}},now);
test('empty link omitted; syntax or discovery alone never clears publication review',()=>{
 assert.deepEqual(decide({proposedHref:''}),{action:'omit',reason:'no_link'});
 assert.equal(decide({}, {authority:'automated_candidate'}).reason,'review_required');
 for(const proposedHref of ['javascript:alert(1)','https://127.0.0.1/','https://a.local/','https://user@clinic.example.org/','https://clinic.example.org/?secret=x'])assert.equal(decide({proposedHref}).reason,'invalid_link');
 assert.equal(decide().action,'ready_for_editor');
});
test('review bound to exact URL, field and branch; no reuse of old approval',()=>{
 for(const patch of [{slug:'sede-b'},{href:href+'/'},{field:'instagram' as const}])assert.equal(decide({},patch).reason,'review_required');
 assert.equal(decide({proposedHref:href+'/'}).reason,'review_required');
 for(const patch of [{observedAt:'2026-11-30T00:00:00Z'},{expiresAt:'2026-11-29T12:00:00Z'},{expiresAt:'2027-01-01T00:00:00Z'},{observedAt:'2026-11-31T00:00:00Z'}])assert.equal(decide({},patch).reason,'review_stale');
});
test('legitimate-looking redirects are not automatically approved',()=>{
 for(const finalHref of ['https://clinic.example.org/new','https://other.example.org/'])assert.deepEqual(decide({}, {finalHref}),{action:'hold',reason:'redirect_review'});
 assert.equal(decide({}, {finding:'redirect'}).reason,'redirect_review');
});
test('unrelated and expired domains block new publication; reviewed existing link produces removal proposal',()=>{
 for(const finding of ['unrelated_content','expired_domain','wrong_branch'] as const){
   assert.deepEqual(decide({}, {finding}),{action:'hold',reason:finding});
   assert.deepEqual(decide({currentHref:href}, {finding}),{action:'propose_remove',reason:finding});
   assert.deepEqual(decide({currentHref:href}, {finding,authority:'automated_candidate'}),{action:'hold',reason:finding});
 }
 for(const finding of ['unavailable','ambiguous'] as const)assert.deepEqual(decide({currentHref:href},{finding}),{action:'hold',reason:finding});
});
test('reviewed retirement wins over rediscovery and domain www alias; no leaked raw data in diagnostic',()=>{
 assert.equal(decide({retiredHrefs:[href]}).reason,'retired_link');
 assert.equal(decide({currentHref:href,retiredHosts:['www.clinic.example.org']}).action,'propose_remove');
 const r=decide({proposedHref:'https://clinic.example.org/?PRIVATE_SYNTHETIC_MARKER'});
 assert.ok(!JSON.stringify(r).includes('PRIVATE_SYNTHETIC_MARKER'));
});

test('H26.4-04 known shorteners cannot be ordinary matched destinations',()=>{
 for(const proposedHref of ['https://linkzip.uk/abc','https://WWW.LINKZIP.UK/abc','https://sub.linkzip.uk/x','https://linkzip.uk./abc','https://bit.ly/x','https://tinyurl.com/x']){
  assert.deepEqual(decide({proposedHref},{href:proposedHref,finalHref:proposedHref}),{action:'hold',reason:'shortener_review_required'});
 }
 const direct='https://linkzip.uk.clinic.example.org/';
 assert.equal(decide({proposedHref:direct},{href:direct,finalHref:direct}).action,'ready_for_editor');
});
