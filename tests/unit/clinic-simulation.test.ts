import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticSimulation } from '../../scripts/clinics/synthetic-simulation.ts';
test('six synthetic acquisition/identity/reconciliation scenarios are deterministic',async()=>{
  const a=await runSyntheticSimulation(),b=await runSyntheticSimulation();
  assert.deepEqual(a,b);assert.equal(a.caseCount,6);assert.equal(a.passed,6);
  assert.ok(!JSON.stringify(a).includes('PRIVATE_SYNTHETIC_MARKER'));
  assert.equal(a.cases.find(c=>c.name==='inaccessible')?.calls,1);
  assert.equal(a.cases.find(c=>c.name==='other_branch')?.result.socialCandidates.length,0);
  assert.equal(a.cases.find(c=>c.name==='branch_contact')?.result.socialCandidates[0]?.status,'unverified');
});
