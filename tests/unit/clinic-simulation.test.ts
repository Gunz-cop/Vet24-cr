import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticSimulation, evaluateSyntheticCase, scenarios, summarizeSyntheticSimulation } from '../../scripts/clinics/synthetic-simulation.ts';
test('twelve synthetic acquisition/identity/reconciliation scenarios are deterministic',async()=>{
  const a=await runSyntheticSimulation(),b=await runSyntheticSimulation();
  assert.deepEqual(a,b);assert.equal(a.caseCount,12);assert.equal(a.passed,12);
  assert.ok(!JSON.stringify(a).includes('PRIVATE_SYNTHETIC_MARKER'));
  assert.equal(a.cases.find(c=>c.name==='inaccessible')?.calls,1);
  assert.equal(a.cases.find(c=>c.name==='other_branch')?.result.socialCandidates.length,0);
  assert.equal(a.cases.find(c=>c.name==='branch_contact')?.result.socialCandidates[0]?.status,'unverified');
});

test('H27.1 metrics distinguish accepted targets, wrong branches and abstentions',async()=>{
 const r=await runSyntheticSimulation();
 assert.deepEqual(r.metrics,{requestedSources:13,acceptedTarget:6,falseMatch:0,acceptedUnknown:0,withheldTarget:2,withheldOtherBranch:1,withheldUnknown:4,
  transportCalls:12,unexpectedCalls:0,phone:{keep:8,propose:2,review:2},noUsableEvidence:7});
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
 assert.equal(report.schemaVersion,2);
 const text=JSON.stringify(report);
 assert.doesNotMatch(text,/https?:|2222-|PRIVATE_SYNTHETIC_MARKER|sourceId|retryAt|fixture-a/);
 assert.equal(report.cases.length,12);
 assert.ok(report.cases.every(c=>c.pass&&Object.values(c.checks).every(Boolean)));
});
