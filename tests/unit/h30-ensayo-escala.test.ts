import test from 'node:test';
import assert from 'node:assert/strict';
import {limits} from '../../scripts/clinics/acquire-source.ts';
import {MAX_REQUESTS_PER_HOST,MIN_HOST_INTERVAL_MS} from '../../scripts/clinics/host-cooldowns.ts';
import {batchLimits} from '../../scripts/clinics/simulate-clinic-batch.ts';
import {rehearsalPlanIssues,runIntegralRehearsal,summarizeRehearsal,type Behavior,type RehearsalPlan} from '../../scripts/clinics/integral-rehearsal.ts';
import {buildScaleScenario,runSyntheticScale,verifySyntheticScale} from '../../scripts/clinics/synthetic-scale.ts';

// H30.1/H30.2 — integral rehearsal and scale to 112 clinics. All synthetic, injected, deterministic.
const urlsOf=(plan:RehearsalPlan)=>plan.inputs.flatMap(i=>i.requests.map(r=>r.url));

test('H30.2 the full 112-clinic plan sits exactly on the limits and runs through the real reviewed transport',async()=>{
 const {plan,result,report}=await runSyntheticScale();
 assert.equal(plan.inputs.length,batchLimits.maxClinics);
 assert.deepEqual(rehearsalPlanIssues(plan),[]);
 const l=report.ledger;
 const refused:Record<string,number>=l.refused;
 // Frozen, hand-checkable counts from the deterministic fault mix.
 assert.deepEqual([l.planned,l.reachedTransport,l.admitted,l.executed,l.notSent],[224,167,167,163,57]);
 assert.deepEqual(l.refused,{oversized:4});
 // Every request that reached the transport either returned or was refused; nothing vanishes.
 assert.equal(l.reachedTransport,l.executed+Object.values(l.refused).reduce((a,b)=>a+b,0));
 assert.equal(l.planned,l.reachedTransport+l.notSent);
 // The transport itself never had to refuse for spacing, budget or grant reasons: pacing and the plan were enough.
 for(const code of ['busy:host_spacing_required','busy:host_budget_exhausted','access_denied:grant_not_valid','busy'])assert.equal(refused[code],undefined,code);
 assert.equal(report.maxCallsPerHostGroup,MAX_REQUESTS_PER_HOST);
 assert.ok((report.minGapPerHostGroupMs??0)>=MIN_HOST_INTERVAL_MS,'one second between attempts of the same host group');
 assert.equal(l.paceWaits,139);
 assert.equal(l.virtualDurationMs,159040);
 assert.equal(report.batch.runStatus,null);
 assert.equal(report.batch.clinicCount,112);
 // Calls on any group are strictly ordered and spaced by the monotonic clock.
 for(const [group,starts] of result.callStarts)for(let i=1;i<starts.length;i++)assert.ok(starts[i]-starts[i-1]>=MIN_HOST_INTERVAL_MS,group);
});

test('H30.1 a partial-failure mix is reported per code and abstains, never invents values',async()=>{
 const {report}=await runSyntheticScale();
 const codes:Record<string,number>={};
 for(const c of report.batch.clinics)for(const code of c.codes)codes[code]=(codes[code]??0)+1;
 assert.deepEqual(codes,{available:140,rate_limited:46,redirect:5,oversized:4,invalid_document:2,identity_unresolved:3,temporary_failure:24});
 assert.equal(report.consolidated.clinicFieldTotals.missingDecision,0);
 assert.equal(report.consolidated.verifiedFacts,'not_evaluated');
 assert.equal(report.realPrecision,'not_evaluated');
 // A phone can be proposed only from a successful, resolved source; failures never produce a change.
 const proposals=report.batch.clinics.filter(c=>c.phoneAction==='propose').length;
 assert.equal(proposals,report.consolidated.fields.telefono1.proposals);
 for(const [field,row] of Object.entries(report.consolidated.fields))if(field!=='telefono1')assert.equal(row.proposals,0,field);
});

test('H30.1 the rehearsal is deterministic: same plan, byte-identical report; any behavior change changes the fingerprint',async()=>{
 const one=summarizeRehearsal((await runSyntheticScale()).result),two=summarizeRehearsal((await runSyntheticScale()).result);
 assert.equal(JSON.stringify(one),JSON.stringify(two));
 const plan=buildScaleScenario();
 const first=plan.inputs[0].requests[0].url;
 const changed=new Map(plan.behaviors);changed.set(first,{kind:'status',status:500});
 const three=summarizeRehearsal(await runIntegralRehearsal({...plan,behaviors:changed}));
 assert.notEqual(three.fingerprint,one.fingerprint);
 // The service time is part of the model: it changes duration, not decisions.
 const slow=summarizeRehearsal(await runIntegralRehearsal(buildScaleScenario(),{serviceTimeMs:400}));
 assert.notEqual(slow.ledger.virtualDurationMs,one.ledger.virtualDurationMs);
 assert.deepEqual(slow.batch,one.batch);
});

test('H30.1 no real I/O: fetch is never called and every dialed URL is a planned synthetic example.org resource, once',async t=>{
 const original=globalThis.fetch;
 let fetched=0;
 globalThis.fetch=(()=>{fetched++;throw Error('network_forbidden');}) as typeof fetch;
 t.after(()=>{globalThis.fetch=original;});
 const {plan,result,report}=await runSyntheticScale();
 assert.equal(fetched,0);
 const planned=new Set(urlsOf(plan));
 assert.equal(new Set(result.dialedUrls).size,result.dialedUrls.length,'no automatic retry: each URL dialed at most once');
 assert.equal(result.dialedUrls.every(u=>planned.has(u)&&new URL(u).hostname.endsWith('.example.org')),true);
 assert.equal(result.dialedUrls.length,report.ledger.admitted);
 // A redirect is surfaced as a code, never followed to its target.
 assert.equal(report.batch.clinics.some(c=>c.codes.includes('redirect')),true);
 assert.equal(report.limits.redirects,'never');
 assert.equal(report.limits.retries,'never');
});

test('H30.2 a rate limit on one host group pauses the rest of that group without a retry or a call',async()=>{
 const plan=buildScaleScenario({clinics:8,faults:false});
 const behaviors=new Map(plan.behaviors);
 const target=plan.inputs[0].requests[0].url;
 behaviors.set(target,{kind:'status',status:429,retryAfter:'120'});
 const result=await runIntegralRehearsal({...plan,behaviors});
 const group0=plan.inputs.slice(0,4).flatMap(i=>i.requests.map(r=>r.url)); // same host group g000
 // Only the first request of the group is dialed; the other seven wait for the cooldown, which never expires inside the instant.
 assert.deepEqual(result.dialedUrls.filter(u=>group0.includes(u)),[target]);
 assert.equal(result.ledger.notSent,7);
 const codes=result.batch.clinics.flatMap(c=>c.result.sources.map(s=>s.code));
 assert.equal(codes.filter(c=>c==='rate_limited').length,8);
 // The other group (clinics 4-7) is unaffected.
 assert.equal(result.dialedUrls.filter(u=>!group0.includes(u)).length,8);
});

test('H30.2 every plan limit is enforced at the boundary, with fixed codes and no call made',async()=>{
 const base=buildScaleScenario({branchesPerGroup:1}); // one host group per clinic: room to add sources
 assert.deepEqual(rehearsalPlanIssues(base),[]);
 const withExtra=(count:number):RehearsalPlan=>{
  const behaviors=new Map<string,Behavior>(base.behaviors);
  const inputs=base.inputs.map((input,i)=>{
   if(i>=count)return input;
   const u='https://g'+String(Math.floor(i/1)).padStart(3,'0')+'.example.org/extra-'+i;
   behaviors.set(u,{kind:'ok',body:{}});
   return {...input,requests:[...input.requests,{id:'s3',url:u,provenanceId:'p3',reuse:'public_fact' as const}],allowedUrls:new Set([...input.allowedUrls,u])};
  });
  return {...base,inputs,behaviors};
 };
 assert.deepEqual(rehearsalPlanIssues(withExtra(32)),[],'exactly 256 requests is admitted');
 assert.equal(urlsOf(withExtra(32)).length,batchLimits.maxRequests);
 assert.deepEqual(rehearsalPlanIssues(withExtra(33)),['request_limit']);
 await assert.rejects(runIntegralRehearsal(withExtra(33)),/invalid_rehearsal_plan:request_limit/);
 // 113 clinics
 const tooMany=buildScaleScenario({clinics:113,branchesPerGroup:1});
 assert.deepEqual(rehearsalPlanIssues(tooMany).includes('clinic_limit'),true);
 // 9 sources in one clinic
 const nine=buildScaleScenario({clinics:1,requestsPerClinic:9});
 assert.deepEqual(rehearsalPlanIssues(nine).includes('clinic_request_limit'),true);
 // 9 sources in one host group across clinics (5 branches x 2 sources in a single group)
 const group=buildScaleScenario({clinics:5,branchesPerGroup:5});
 assert.deepEqual(rehearsalPlanIssues(group),['source_host_budget_exceeded']);
 // The same URL planned twice (also the only way two branches could share a source) is a duplicate, never silently reused.
 const dup=buildScaleScenario({clinics:2});
 const shared=dup.inputs[0].requests[0].url;
 const dupPlan:RehearsalPlan={...dup,inputs:[dup.inputs[0],{...dup.inputs[1],requests:[{...dup.inputs[1].requests[0],url:shared}],allowedUrls:new Set([shared])}]};
 assert.deepEqual(rehearsalPlanIssues(dupPlan),['duplicate_source_url']);
 assert.deepEqual(rehearsalPlanIssues({...base,inputs:[]}),['empty_plan']);
 // Constants echo the contract.
 assert.deepEqual([batchLimits.maxClinics,batchLimits.maxRequests,limits.maxRequests,MAX_REQUESTS_PER_HOST,limits.maxBytes,limits.timeoutMs,limits.abortDrainMs,MIN_HOST_INTERVAL_MS],[112,256,8,8,262144,5000,250,1000]);
});

test('H30.2 a non-cooperative transport at scale closes the run: no later call, no phone proposal, status in the report',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const plan=buildScaleScenario({clinics:12,faults:false});
 const behaviors=new Map(plan.behaviors);
 behaviors.set(plan.inputs[3].requests[0].url,{kind:'stall'});
 let done=false;
 const pending=runIntegralRehearsal({...plan,behaviors}).finally(()=>{done=true;});
 // Drive the mocked timers until the run settles (each pass yields to the event loop first).
 for(let guard=0;!done&&guard<1000;guard++){
  await new Promise<void>(resolve=>setImmediate(resolve));
  t.mock.timers.tick(limits.timeoutMs);
  for(let n=0;n<8;n++)await Promise.resolve();
  t.mock.timers.tick(limits.abortDrainMs);
 }
 const result=await pending;
 assert.equal(result.batch.runStatus,'transport_stalled');
 // Calls stop at the stalled one: clinics 0-2 sent two sources each, clinic 3 sent its first (the stalled one), nothing after it.
 assert.equal(result.ledger.reachedTransport,7);
 assert.equal(result.dialedUrls.length,7);
 assert.equal(result.dialedUrls.at(-1),plan.inputs[3].requests[0].url);
 assert.equal(result.batch.clinics.every(c=>c.result.phone.action!=='propose'),true);
 const report=summarizeRehearsal(result);
 assert.equal(report.batch.runStatus,'transport_stalled');
 assert.equal(report.consolidated.runStatus,'transport_stalled');
 assert.equal(report.ledger.notSent,plan.inputs.reduce((n,x)=>n+x.requests.length,0)-7);
 assert.equal(report.consolidated.fields.telefono1.proposals,0);
});

test('H30.1 the public report holds counts and fixed codes only',async()=>{
 const {report}=await runSyntheticScale();
 const text=JSON.stringify(report);
 for(const forbidden of ['scale-','example.org','https://','Calle','2000000','Escala'])assert.equal(text.includes(forbidden),false,forbidden);
 assert.equal(report.scope,'synthetic-rehearsal-only');
 assert.equal(report.pilot,'not_authorized');
 assert.match(report.fingerprint,/^[a-f0-9]{64}$/);
});

test('H32 el gate del CLI rechaza deriva de ritmo, faltantes y propuestas falsas',async()=>{
 const scale=await runSyntheticScale();
 assert.equal(verifySyntheticScale(scale).pass,true);
 scale.report.ledger.paceWaits++;
 assert.equal(verifySyntheticScale(scale).checks.pacing,false);
 scale.report.consolidated.fields.telefono1.proposals++;
 assert.equal(verifySyntheticScale(scale).checks.acceptance,false);
 scale.report.consolidated.fields.web.missingDecision++;
 assert.equal(verifySyntheticScale(scale).pass,false);
});
