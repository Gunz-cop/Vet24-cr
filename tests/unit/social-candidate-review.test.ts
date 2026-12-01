import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileSocialCandidates,type SocialCandidate} from '../../scripts/clinics/social-candidate-review.ts';
import type {BranchAnchor,SourceIdentity} from '../../scripts/clinics/branch-identity.ts';
const a:BranchAnchor={slug:'fixture-a',name:'A',zone:'Zona A',address:'Calle A',phones:['2222-1111'],branchUrls:['https://fixture.example/a']};
const b:BranchAnchor={slug:'fixture-b',name:'B',zone:'Zona B',address:'Calle B',phones:['2222-2222'],branchUrls:['https://fixture.example/b']};
const fb='https://facebook.com/fixture-a',ig='https://instagram.com/fixture.a';
const candidate:SocialCandidate={sourceId:'s1',field:'facebook',value:fb,status:'unverified'};
const context=(bySource:ReadonlyMap<string,SourceIdentity>=new Map([['s1',{name:a.name,address:a.address}]]))=>({catalog:[a,b],bySource});
test('H27.2 comparison preserves exact existing string and never verifies profile ownership',()=>{
 const current='HTTPS://FACEBOOK.COM/fixture-a';
 assert.deepEqual(reconcileSocialCandidates('facebook',a.slug,{current},[candidate],context()),{current,candidates:[fb],scope:'candidate_only',action:'keep',reason:'agrees'});
 assert.deepEqual(reconcileSocialCandidates('facebook',a.slug,{current:''},[candidate,candidate],context()),{current:'',candidates:[fb],scope:'candidate_only',action:'review',reason:'profile_review_required'});
});
test('H27.2 protected decisions and retired candidates remain field-specific',()=>{
 assert.equal(reconcileSocialCandidates('facebook',a.slug,{current:'',protectedDecision:true},[candidate],context()).reason,'protected_decision');
 assert.deepEqual(reconcileSocialCandidates('facebook',a.slug,{current:'',retiredValues:[fb]},[candidate],context()),{current:'',candidates:[],scope:'candidate_only',action:'keep',reason:'retired_value'});
 assert.equal(reconcileSocialCandidates('instagram',a.slug,{current:ig},[candidate],context()).reason,'no_usable_evidence');
});
test('H27.2 every candidate source needs independent identity, including duplicates',()=>{
 for(const observed of [undefined,{name:a.name,branchUrl:a.branchUrls[0]},{name:b.name,address:b.address}]){
  const map=new Map<string,SourceIdentity>([['s1',{name:a.name,address:a.address}]]);
  if(observed)map.set('s2',observed);
  const r=reconcileSocialCandidates('facebook',a.slug,{current:''},[candidate,{...candidate,sourceId:'s2'}],context(map));
  assert.deepEqual(r,{action:'review',reason:'identity_unresolved',current:'',candidates:[],scope:'candidate_only'});
 }
});
