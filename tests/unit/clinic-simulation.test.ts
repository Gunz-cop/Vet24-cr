import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticSimulation, evaluateSyntheticCase, scenarios, summarizeSyntheticSimulation } from '../../scripts/clinics/synthetic-simulation.ts';
test('sixteen synthetic acquisition/identity/reconciliation scenarios are deterministic',async()=>{
  const a=await runSyntheticSimulation(),b=await runSyntheticSimulation();
  assert.deepEqual(a,b);assert.equal(a.caseCount,16);assert.equal(a.passed,16);
  assert.ok(!JSON.stringify(a).includes('PRIVATE_SYNTHETIC_MARKER'));
  assert.equal(a.cases.find(c=>c.name==='inaccessible')?.calls,1);
  assert.equal(a.cases.find(c=>c.name==='other_branch')?.result.socialCandidates.length,0);
  assert.equal(a.cases.find(c=>c.name==='branch_contact')?.result.socialCandidates[0]?.status,'unverified');
});

test('H27.1 metrics distinguish accepted targets, wrong branches and abstentions',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.metrics,{requestedSources:18,acceptedTarget:11,falseMatch:0,acceptedUnknown:0,withheldTarget:2,withheldOtherBranch:1,withheldUnknown:4,
  transportCalls:17,unexpectedCalls:0,phone:{keep:12,propose:2,review:2},noUsableEvidence:8,socialReviews:{keep:2,review:3}});
 assert.equal(r.cases.find(c=>c.name==='self_corroborating_phone')?.result.phone.reason,'identity_unresolved');
 assert.equal(r.cases.find(c=>c.name==='candidate_only')?.result.socialCandidates.length,0);
});
test('H27.1 oracle fails on otherwise correct decisions with wrong values, identity or requests',async()=>{
 const r=await runSyntheticSimulation(),s=scenarios[0],c=r.cases[0];
 assert.ok(Object.values(evaluateSyntheticCase(s,c.result,c.calls,0)).every(Boolean));
 assert.equal(evaluateSyntheticCase(s,c.result,c.calls,1).transport,false);
 assert.equal(evaluateSyntheticCase(s,c.result,c.calls+1,0).transport,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,phone:{...c.result.phone,candidates:['2222-9999']}},c.calls,0).reconciliation,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,sources:c.result.sources.map(x=>({...x,identity:'ambiguous'}))},c.calls,0).identity,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,sources:c.result.sources.map(x=>({...x,code:'inaccessible'}))},c.calls,0).acquisition,false);
 assert.equal(evaluateSyntheticCase(s,{...c.result,socialCandidates:[]},c.calls,0).social,false);
});
test('H27.1 public synthetic report exports only fixture codes and counts',async()=>{
 const report=summarizeSyntheticSimulation(await runSyntheticSimulation());
 assert.equal(report.schemaVersion,3);
 const text=JSON.stringify(report);
 assert.doesNotMatch(text,/https?:|2222-|PRIVATE_SYNTHETIC_MARKER|sourceId|retryAt|fixture-a/);
 assert.equal(report.cases.length,16);
 assert.ok(report.cases.every(c=>c.pass&&Object.values(c.checks).every(Boolean)));
});

test('H27.2 social profiles are reconciled only against explicit baselines and never proposed for publication',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.cases.find(c=>c.name==='branch_contact')?.result.socialReviews,{});
 const mixed=r.cases.find(c=>c.name==='social_agrees_and_new')!;
 assert.equal(mixed.result.socialReviews.facebook?.reason,'agrees');
 assert.equal(mixed.result.socialReviews.instagram?.reason,'profile_review_required');
 assert.equal(mixed.result.socialReviews.instagram?.action,'review');
 assert.equal(r.cases.find(c=>c.name==='social_conflict')?.result.socialReviews.facebook?.reason,'conflict');
 assert.equal(r.cases.find(c=>c.name==='social_retired')?.result.socialReviews.facebook?.reason,'retired_value');
 assert.equal(r.cases.find(c=>c.name==='social_insufficient_identity')?.result.socialReviews.facebook?.reason,'identity_unresolved');
 assert.ok(r.cases.flatMap(c=>Object.values(c.result.socialReviews)).every(x=>x.scope==='candidate_only'&&(x.action==='keep'||x.action==='review')));
 const index=r.cases.indexOf(mixed);
 assert.equal(evaluateSyntheticCase(scenarios[index],{...mixed.result,socialReviews:{}},mixed.calls,0).social,false);
});
