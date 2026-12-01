import test from 'node:test';
import assert from 'node:assert/strict';
import {simulateClinicBatch,measureFieldCoverage,batchLimits} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {runSyntheticBatch,summarizeSyntheticBatch,batchCatalog,batchInputs,batchExpectedCoverage} from '../../scripts/clinics/synthetic-batch.ts';

test('H27.5 sequential six-branch batch shares host cooldown, preserves isolation and resumes only at expiry',async()=>{
 const first=await runSyntheticBatch(),second=await runSyntheticBatch();
 assert.deepEqual(first,second);
 assert.equal(first.pass,true);
 assert.ok(Object.values(first.checks).every(Boolean));
 assert.equal(first.result.transportCalls,4);
 assert.deepEqual(first.result.clinics.map(c=>c.calls),[1,0,1,1,1,0]);
 assert.deepEqual(first.result.coverage,batchExpectedCoverage);
});
test('H27.5 coverage includes absent baselines, abstentions and missing decisions in denominators',async()=>{
 const batch=await runSyntheticBatch(),results=batch.result.clinics.map(c=>c.result);
 for(const row of Object.values(batch.result.coverage)){
  assert.equal(row.planned+row.notPlanned,6);
  assert.equal(row.withCandidates+row.withoutCandidates+row.missingDecision,row.planned);
  assert.equal(row.keep+row.review+row.propose+row.missingDecision,row.planned);
 }
 const altered=results.map((r,i)=>i===2?{...r,websiteReview:undefined}:r);
 const coverage=measureFieldCoverage(batchInputs,altered);
 assert.equal(coverage.web.missingDecision,1);
 assert.equal(coverage.web.planned,5);
 assert.equal(coverage.web.withCandidates,1);
 assert.throws(()=>measureFieldCoverage(batchInputs,[...results].reverse()),/batch_result_mismatch/);
 assert.throws(()=>measureFieldCoverage(batchInputs,results.map((r,i)=>i===5?{...r,websiteReview:results[2].websiteReview}:r)),/unplanned_field_decision/);
});
test('H27.5 invalid batch plans and regressed clocks fail before any transport call',async()=>{
 let calls=0;
 const transport=async()=>{calls++;throw Error('unexpected');};
 const run=(inputs:typeof batchInputs,catalog=batchCatalog)=>simulateClinicBatch(catalog,inputs,transport);
 for(const inputs of [[],[batchInputs[0],batchInputs[0]],[{...batchInputs[0],target:'absent'}],
  [batchInputs[0],{...batchInputs[1],requests:[...batchInputs[1].requests,...batchInputs[1].requests]}],
  [batchInputs[0],{...batchInputs[1],currentWeb:{current:'',candidateSourceIds:['absent']}}]]){
  await assert.rejects(run(inputs),/invalid_batch_plan/);
 }
 await assert.rejects(run(batchInputs,[...batchCatalog,batchCatalog[0]]),/invalid_batch_plan/);
 await assert.rejects(run([batchInputs[4],batchInputs[0]]),/invalid_batch_clock/);
 await assert.rejects(run([{...batchInputs[0],now:new Date(NaN)}]),/invalid_batch_clock/);
 assert.equal(calls,0);
});
test('H27.5 total request budget is checked before executing the first clinic',async()=>{
 const count=Math.floor(batchLimits.maxRequests/8)+1;
 const catalog=Array.from({length:count},(_,i)=>({...batchCatalog[0],slug:'fixture-'+i}));
 const inputs=catalog.map(a=>({...batchInputs[0],target:a.slug,
  requests:Array.from({length:8},(_,i)=>({...batchInputs[0].requests[0],id:'s'+i})),
  currentWeb:undefined}));
 let calls=0;
 await assert.rejects(simulateClinicBatch(catalog,inputs,async()=>{calls++;throw Error('unexpected');}),/invalid_batch_plan/);
 assert.equal(calls,0);
});
test('H27.5 public batch report contains counts and closed codes, no raw values',async()=>{
 const batch=await runSyntheticBatch(),report=summarizeSyntheticBatch(batch);
 assert.equal(report.pass,true);
 assert.equal(report.clinics.length,6);
 assert.doesNotMatch(JSON.stringify(report),/https?:|2222-|PRIVATE_SYNTHETIC_MARKER|sourceId|retryAt|batch-[a-f]|Calle [a-f]|Zona [a-f]/);
});
