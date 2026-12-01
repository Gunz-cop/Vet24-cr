import test from 'node:test';
import assert from 'node:assert/strict';
import {runSyntheticSimulation,summarizeSyntheticSimulation} from '../../scripts/clinics/synthetic-simulation.ts';
import {runSyntheticBatch,summarizeSyntheticBatch} from '../../scripts/clinics/synthetic-batch.ts';
import {evaluateSyntheticP1,requiredCases} from '../../scripts/clinics/synthetic-p1-acceptance.ts';

async function fixture(){
 return {individual:summarizeSyntheticSimulation(await runSyntheticSimulation()),batch:summarizeSyntheticBatch(await runSyntheticBatch())};
}
test('H27.6 frozen synthetic P1 criteria pass but real pilot remains unauthorized',async()=>{
 const {individual,batch}=await fixture();
 const report=evaluateSyntheticP1(individual,batch);
 assert.equal(report.status,'passed');
 assert.deepEqual(report.issues,[]);
 assert.equal(Object.values(requiredCases).flat().length,26);
 assert.equal(report.syntheticCoverage.requiredCases,26);
 assert.equal(report.syntheticCoverage.requiredFields,7);
 for(const group of Object.values(report.syntheticCoverage.groups))assert.equal(group.passed,group.required);
 assert.equal(report.realPilot.status,'not_authorized');
 assert.equal(report.realPilot.recoveryRate,null);
 assert.equal(report.realPilot.validDecisionPreservationRate,null);
 assert.equal(report.publication.status,'not_authorized');
 assert.equal(report.fieldScope.whatsapp,'not_evaluated');
 assert.equal(report.fieldScope.schedule_v1,'not_evaluated');
 assert.equal(report.fieldScope.emergency_access,'blocked_separate_contract');
});
test('H27.6 all-green reduced or substituted case inventory fails the frozen gate',async()=>{
 const {individual,batch}=await fixture();
 const fewer={...individual,caseCount:25,passed:25,cases:individual.cases.slice(1)};
 assert.ok(evaluateSyntheticP1(fewer,batch).issues.includes('case_inventory_changed'));
 const duplicated={...individual,cases:[individual.cases[1],...individual.cases.slice(1)]};
 assert.ok(evaluateSyntheticP1(duplicated,batch).issues.includes('case_inventory_changed'));
 const altered={...individual,cases:individual.cases.map((c,i)=>i===0?{...c,name:'substitute'}:c)};
 assert.ok(evaluateSyntheticP1(altered,batch).issues.includes('case_inventory_changed'));
});
test('H27.6 a positive summary cannot mask individual or batch oracle failure',async()=>{
 const {individual,batch}=await fixture();
 const altered={...individual,cases:individual.cases.map((c,i)=>i===0?{...c,checks:{...c.checks,identity:false}}:c)};
 assert.ok(evaluateSyntheticP1(altered,batch).issues.includes('individual_oracle_failed'));
 const omitted=structuredClone(individual);
 Reflect.deleteProperty(omitted.cases[0].checks,'transport');
 assert.ok(evaluateSyntheticP1(omitted,batch).issues.includes('individual_oracle_failed'));
 assert.ok(evaluateSyntheticP1(individual,{...batch,checks:{...batch.checks,isolatedContacts:false}}).issues.includes('batch_oracle_failed'));
});
test('H27.6 false matches, unexpected requests and missing field decisions cannot be counted as success',async()=>{
 const {individual,batch}=await fixture();
 for(const patch of [{falseMatch:1},{acceptedUnknown:1},{unexpectedCalls:1},{requestedSources:28}]){
  assert.ok(evaluateSyntheticP1({...individual,metrics:{...individual.metrics,...patch}},batch).issues.includes('acquisition_regression'));
 }
 const missing=structuredClone(batch);
 missing.coverage.web.missingDecision=1;
 assert.ok(evaluateSyntheticP1(individual,missing).issues.includes('field_coverage_regression'));
 const unplanned=structuredClone(batch);
 unplanned.coverage.web.planned=4;unplanned.coverage.web.notPlanned=2;
 assert.ok(evaluateSyntheticP1(individual,unplanned).issues.includes('field_coverage_regression'));
 const proposed=structuredClone(batch);
 proposed.coverage.facebook.review--;proposed.coverage.facebook.propose++;
 assert.ok(evaluateSyntheticP1(individual,proposed).issues.includes('field_coverage_regression'));
});
test('H27.6 minimized acceptance report does not export input case names or candidate values',async()=>{
 const {individual,batch}=await fixture();
 individual.cases[0].name='PRIVATE_SYNTHETIC_MARKER';
 const report=evaluateSyntheticP1(individual,batch);
 assert.equal(report.status,'failed');
 assert.equal(report.realPilot.status,'not_authorized');
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE_SYNTHETIC_MARKER|https?:|2222-|fixture-a|batch-a/);
});
