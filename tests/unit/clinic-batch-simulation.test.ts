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


test('A27-05: standard www alias shares the same active Retry-After deadline',async()=>{
 const [a,b]=batchCatalog;
 const old=b.branchUrls[0],alias=old.replace('://','://www.');
 const inputs=[batchInputs[0],{...batchInputs[1],allowedUrls:new Set([alias]),
  requests:[{...batchInputs[1].requests[0],url:alias}]}];
 const result=await simulateClinicBatch([a,{...b,branchUrls:[alias]}],inputs,async(url)=>{
  assert.equal(url,a.branchUrls[0]);
  return {status:429,finalUrl:url,contentType:'text/plain',body:Buffer.alloc(0),retryAfter:'120'};
 });
 assert.equal(result.transportCalls,1);
 assert.deepEqual(result.clinics.map(c=>c.result.sources[0].code),['rate_limited','rate_limited']);
});

test('A27-06: over-budget host groups and duplicate resources fail before transport',async()=>{
 const [a,b]=batchInputs;
 const make=(source:typeof a,index:number)=>Array.from({length:batchLimits.maxRequestsPerHost},(_,i)=>({
  ...source.requests[0],id:'s'+i,url:'https://'+(index?'www.':'')+'shared.example.org/'+index+'/'+i,
 }));
 let calls=0;
 const transport=async()=>{calls++;throw Error('unexpected');};
 const plans=[
  [{...a,requests:make(a,0),currentWeb:undefined},{...b,requests:make(b,1),currentWeb:undefined}],
  [a,{...b,requests:[{...b.requests[0],url:a.requests[0].url}]}],
 ];
 for(const plan of plans)await assert.rejects(simulateClinicBatch(batchCatalog,plan,transport),/invalid_batch_plan/);
 assert.equal(calls,0);
});

test('A27-07: a transport that never settles cannot start another clinic request',async(t)=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const [a,,c]=batchInputs;
 let calls=0;
 const pending=simulateClinicBatch(batchCatalog,[a,c],()=>{calls++;return new Promise(()=>{});});
 await Promise.resolve();
 assert.equal(calls,1);
 const {limits}=await import('../../scripts/clinics/acquire-source.ts');
 t.mock.timers.tick(limits.timeoutMs);
 // Let the aborted race schedule the bounded drain timer.
 for(let i=0;i<8;i++)await Promise.resolve();
 t.mock.timers.tick(limits.abortDrainMs);
 const result=await pending;
 assert.equal(calls,1);
 assert.deepEqual(result.clinics.map(c=>c.result.sources[0].code),['transport_stalled','transport_stalled']);
});

test('A27-09: cross-branch social baseline flags review without certifying ownership',async()=>{
 const [a,,c]=batchCatalog;
 const [left,,right]=batchInputs;
 const profile='https://facebook.com/clinic-batch-profile';
 const instagram='https://instagram.com/fixture-shared';
 const inputs=[{...left,currentWeb:{current:'',candidateSourceIds:['s1']}},
  {...right,currentWeb:{current:left.requests[0].url,candidateSourceIds:[]},
   currentSocials:{facebook:{current:profile},instagram:{current:''}}}];
 const batch=await simulateClinicBatch(batchCatalog,inputs,async(url,options)=>{
  const anchor=options.scope?.target===a.slug?a:c;
  const doc={'@type':'VeterinaryCare',name:anchor.name,url,
   telephone:anchor.phones[0],address:{addressLocality:anchor.zone,streetAddress:anchor.address},sameAs:[profile,instagram]};
  return {status:200,finalUrl:url,contentType:'application/ld+json',body:Buffer.from(JSON.stringify(doc))};
 });
 assert.deepEqual(batch.clinics.map(r=>r.linkWarnings),[
  {web:'cross_branch_candidate',facebook:'cross_branch_candidate',instagram:'cross_branch_candidate'},
  {facebook:'cross_branch_candidate',instagram:'cross_branch_candidate'},
 ]);
 assert.deepEqual(batch.clinics.map(r=>r.result.socialReviews.facebook?.action),['review','keep']);
 assert.equal(batch.clinics[1].result.socialReviews.facebook?.reason,'agrees');
});
