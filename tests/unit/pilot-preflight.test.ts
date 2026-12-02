import test from 'node:test';
import assert from 'node:assert/strict';
import { pilotSlugs } from '../../scripts/clinics/prepare-p1.ts';
import { checkPilotPreflight,plannedGrants,privatePilotSchema } from '../../scripts/clinics/pilot-preflight.ts';
const sha='a'.repeat(40),h='b'.repeat(64),anchor='c'.repeat(64),now=new Date('2026-11-29T12:00:00Z');
const rev=(name:string)=>({reviewRef:'review-'+name,reviewedAt:'2026-11-29T00:00:00Z',expiresAt:'2026-12-01T00:00:00Z'});
const fixture=()=>({schemaVersion:1,scope:'private-p1-preflight',baselineCommit:sha,executionCommit:sha,catalogAnchorSha256:h,
 environment:{review:rev('environment'),egress:'reviewed_restricted',secrets:'absent',gitWrite:'disabled',output:'private_only',resume:'stop_on_restart'},
 cases:pilotSlugs.map((slug,i)=>({slug,recordSha256:h,identity:{review:rev('identity'+String.fromCharCode(97+i)),provenanceId:'src-independent',signals:['address','zone'],anchorSetSha256:anchor},
 disposition:i===0?'acquire':'abstain_no_permitted_source',
 sources:i===0?[{url:'https://clinic.example.org/contacto',provenanceId:'src-separate',review:rev('sourcealpha'),access:'approved',reuse:'candidate_only',robots:'reviewed_allowed',terms:'reviewed_allowed'}]:[]}))});
const snap={baselineCommit:sha,executionCommit:sha,catalogAnchorSha256:h,records:pilotSlugs.map(slug=>({slug,recordSha256:h,anchorSetSha256:anchor}))};
const check=(m:unknown,s=snap,t=now)=>checkPilotPreflight(m,s,t);
test('valid synthetic manifest is only ready for operator review; grants exact scope',()=>{
 const m=fixture();assert.deepEqual(check(m),{status:'ready_for_operator_review',issues:[]});
 const parsed=privatePilotSchema.parse(m);assert.deepEqual(plannedGrants(parsed,snap,now),[{url:'https://clinic.example.org/contacto',target:pilotSlugs[0],provenanceId:'src-separate',expiresAt:'2026-12-01T00:00:00Z',reviewRef:'review-sourcealpha',access:'approved',reuse:'candidate_only'}]);
});
test('snapshot, sample and independent identity checks fail closed',()=>{
 const m=fixture();m.cases[0].recordSha256='d'.repeat(64);assert.ok(check(m).issues.includes('record_or_anchor_changed'));
 const x=fixture();x.cases[0].identity.signals=['name','zone'];assert.ok(check(x).issues.includes('insufficient_identity_anchors'));
 const y=fixture();y.cases[0].sources[0].provenanceId='src-independent';assert.ok(check(y).issues.includes('circular_identity_provenance'));
 const v=fixture();v.cases[1].slug=v.cases[0].slug;assert.ok(check(v).issues.includes('invalid_sample'));
 assert.deepEqual(check(fixture(),{...snap,executionCommit:'d'.repeat(40)}).issues,['snapshot_mismatch']);
});
test('expired reviews, permissions, private output and abstention are explicit',()=>{
 assert.ok(check(fixture(),snap,new Date('2026-12-01T00:00:00Z')).issues.includes('source_review_invalid'));
 const m=fixture();m.cases[0].sources[0].review.expiresAt='2026-12-02T00:00:00Z';assert.ok(check(m).issues.includes('source_outlives_review'));
 const x=fixture();x.cases[0].sources=[];assert.ok(check(x).issues.includes('source_disposition_mismatch'));
 for(const patch of [{gitWrite:'enabled'},{output:'public'},{secrets:'present'},{egress:'unreviewed'}]){
  const f=fixture();assert.equal(check({...f,environment:{...f.environment,...patch}}).status,'blocked');
 }
});
test('invalid private values are not echoed in diagnostics',()=>{
 const m=fixture();m.cases[0].sources[0].url='https://clinic.example.org/?private=PRIVATE_SYNTHETIC_MARKER';
 assert.deepEqual(check(m),{status:'blocked',issues:['invalid_private_manifest']});
 const x=fixture();x.cases[0].sources[0].review.reviewRef='review-88888888';assert.equal(check(x).status,'blocked');
});

test('blocked preflight cannot produce candidate grants',()=>{
 const m=fixture();m.cases[0].sources[0].provenanceId='src-independent';assert.throws(()=>plannedGrants(m,snap,now),/preflight_blocked/);
});

function spreadSources(count:number){
 const m=fixture();
 const template=m.cases[0].sources[0];
 for(let n=0;n<count;n++){
  const i=n%2, label=String.fromCharCode(97+n);
  if(!n)m.cases[0].sources=[];
  m.cases[i].disposition='acquire';
  m.cases[i].sources.push({...template,review:rev('synthetic'+label),
   url:'https://'+(i?'www.':'')+'clinic.example.org/fixture-'+label});
 }
 return m;
}

test('H28.2f: eight calls across www/apex are allowed; nine block all grants',()=>{
 const exact=spreadSources(8);
 assert.deepEqual(check(exact),{status:'ready_for_operator_review',issues:[]});
 assert.equal(plannedGrants(exact,snap,now).length,8);
 const excessive=spreadSources(9);
 const issues=check(excessive);
 assert.deepEqual(issues,{status:'blocked',issues:['source_host_budget_exceeded']});
 assert.throws(()=>plannedGrants(excessive,snap,now),{message:'preflight_blocked'});
});

test('H28.2f: one URL assigned to two different branches blocks all grants',()=>{
 const m=spreadSources(2);
 m.cases[1].sources[0].url=m.cases[0].sources[0].url;
 const issues=check(m);
 assert.deepEqual(issues,{status:'blocked',issues:['duplicate_source_url']});
 assert.throws(()=>plannedGrants(m,snap,now),{message:'preflight_blocked'});
 // Also preserve rejection within one branch.
 m.cases[0].sources.push(...m.cases[1].sources);
 m.cases[1].sources=[];
 m.cases[1].disposition='abstain_no_permitted_source';
 assert.deepEqual(check(m),issues);
});
