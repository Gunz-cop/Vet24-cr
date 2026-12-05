import {createHash} from 'node:crypto';
import {limits,type SourceTransport,type TransportResponse} from './acquire-source.ts';
import {AcquisitionFailure} from './acquisition-errors.ts';
import {MAX_REQUESTS_PER_HOST,MIN_HOST_INTERVAL_MS,requestHostGroup} from './host-cooldowns.ts';
import {sourcePlanIssues} from './request-plan.ts';
import {createReviewedTransport,type FetchGrant,type PinnedRequest} from './reviewed-transport.ts';
import {batchLimits,simulateClinicBatch,type BatchClinic,type BatchResult} from './simulate-clinic-batch.ts';
import {summarizeBatchResult} from './synthetic-batch.ts';
import {consolidateCoverage,type ConsolidatedCoverage} from './consolidated-coverage.ts';
import type {BranchAnchor} from './branch-identity.ts';

/** H30.1 — deterministic, fully injected rehearsal of the whole synthetic path:
 * plan validation → grants → the REAL reviewed transport (guards, per-group
 * budget and spacing) with an injected resolver, dialer and monotonic clock →
 * paced acquisition → reconcilers → consolidated coverage → public report.
 *
 * Nothing here touches the network, DNS, the wall clock or disk (the shared acquisition code arms a per-request abort timer that is always cleared): the
 * dialer serves in-memory behaviors, time is a virtual counter and "sleep" only
 * advances it. It is not a pilot: grants are synthetic `example.org` entries
 * created by the rehearsal itself, never approved by a reviewer, and cannot be
 * used with a real dialer. Redirects are never followed, nothing is crawled or
 * reused across branches, and no failed request is retried. */
export type Behavior=
 |{kind:'ok';body:unknown}
 |{kind:'status';status:number;retryAfter?:string}
 |{kind:'redirect'}
 |{kind:'oversized'}
 |{kind:'invalid_document'}
 |{kind:'stall'};
export type RehearsalPlan={catalog:readonly BranchAnchor[];inputs:readonly BatchClinic[];behaviors:ReadonlyMap<string,Behavior>};
export type RehearsalOptions={serviceTimeMs?:number;resolveTo?:readonly string[]};
export const REHEARSAL_RESOLVED_IP='93.184.216.34';

/** Virtual monotonic clock: starts at 0, only moves when told to. */
export function createVirtualClock(){
 let t=0;
 return {now:()=>t,advance:(ms:number)=>{if(!(ms>=0)||!Number.isFinite(ms))throw Error('invalid_advance');t+=ms;},
  sleep:async(ms:number)=>{if(!(ms>=0)||!Number.isFinite(ms))throw Error('invalid_sleep');t+=ms;}};
}
export type Ledger={
 /** Requests in the plan (what the operator asked for). */
 planned:number;
 /** Requests the engine actually handed to the transport. */
 reachedTransport:number;
 /** Requests the real transport admitted (grant, scope, budget, spacing, DNS all passed; the dialer was entered). */
 admitted:number;
 /** Requests that returned a response. */
 executed:number;
 /** Plan entries the engine never sent (cooldown, interruption, invalid request). */
 notSent:number;
 /** Transport refusals by fixed code. */
 refused:Record<string,number>;
 /** Pacing waits applied before a call so the transport's one-second spacing holds. */
 paceWaits:number;virtualWaitMs:number;virtualDurationMs:number;
};
export type RehearsalResult={batch:BatchResult;ledger:Ledger;coverage:ConsolidatedCoverage;
 /** Monotonic start time of each admitted call, per host group (diagnostics for tests; not in the public report). */
 callStarts:ReadonlyMap<string,readonly number[]>;
 dialedUrls:readonly string[];
 grantCount:number};

const csr=(body:unknown):TransportResponse=>({status:200,finalUrl:'',contentType:'application/ld+json',body:Buffer.from(JSON.stringify(body))});
function grantsFor(plan:RehearsalPlan,wall:Date):FetchGrant[]{
 const expiresAt=new Date(wall.getTime()+24*3600_000).toISOString();
 const grants:FetchGrant[]=[];
 let n=0;
 for(const input of plan.inputs)for(const r of input.requests)
  grants.push({url:r.url,target:input.target,provenanceId:r.provenanceId,expiresAt,reviewRef:'review-synthetic-'+(++n),access:'approved',reuse:r.reuse});
 return grants;
}

/** Plan-level admission, shared with the real batch: same limits, same code. */
export function rehearsalPlanIssues(plan:RehearsalPlan):string[]{
 const issues=new Set<string>();
 const total=plan.inputs.reduce((n,x)=>n+x.requests.length,0);
 if(!plan.inputs.length)issues.add('empty_plan');
 if(plan.inputs.length>batchLimits.maxClinics||plan.catalog.length>batchLimits.maxClinics)issues.add('clinic_limit');
 if(total>batchLimits.maxRequests)issues.add('request_limit');
 if(plan.inputs.some(x=>x.requests.length>limits.maxRequests))issues.add('clinic_request_limit');
 for(const code of sourcePlanIssues(plan.inputs.flatMap(x=>x.requests.map(r=>r.url))))issues.add(code);
 return [...issues].sort();
}

export async function runIntegralRehearsal(plan:RehearsalPlan,options:RehearsalOptions={}):Promise<RehearsalResult>{
 const issues=rehearsalPlanIssues(plan);
 if(issues.length)throw Error('invalid_rehearsal_plan:'+issues.join(','));
 const wall=plan.inputs[0].now;
 const clock=createVirtualClock();
 const serviceTimeMs=options.serviceTimeMs??120;
 const ledger:Ledger={planned:plan.inputs.reduce((n,x)=>n+x.requests.length,0),reachedTransport:0,admitted:0,executed:0,notSent:0,refused:{},paceWaits:0,virtualWaitMs:0,virtualDurationMs:0};
 const callStarts=new Map<string,number[]>(),dialedUrls:string[]=[];
 const dial=async(r:PinnedRequest):Promise<TransportResponse>=>{
  ledger.admitted++;
  const group=requestHostGroup(r.url.href);
  callStarts.set(group,[...(callStarts.get(group)??[]),clock.now()]);
  dialedUrls.push(r.url.href);
  const behavior=plan.behaviors.get(r.url.href);
  if(!behavior)throw Error('rehearsal_unplanned_url');
  clock.advance(serviceTimeMs);
  switch(behavior.kind){
   case 'ok':return {...csr(behavior.body),finalUrl:r.url.href};
   case 'status':return {status:behavior.status,finalUrl:r.url.href,contentType:'text/plain',body:Buffer.alloc(0),...(behavior.retryAfter?{retryAfter:behavior.retryAfter}:{})};
   case 'redirect':return {status:301,finalUrl:r.url.href,contentType:'text/plain',body:Buffer.alloc(0)};
   case 'oversized':throw new AcquisitionFailure('oversized');
   case 'invalid_document':return {status:200,finalUrl:r.url.href,contentType:'application/ld+json',body:Buffer.from('{not json')};
   case 'stall':return new Promise<TransportResponse>(()=>{/* never settles, ignores the signal */});
  }
 };
 const real=createReviewedTransport(grantsFor(plan,wall),()=>wall,async()=>options.resolveTo??[REHEARSAL_RESOLVED_IP],dial,clock.now);
 const readyAt=new Map<string,number>();
 const paced:SourceTransport=async(url,opts)=>{
  ledger.reachedTransport++;
  const group=requestHostGroup(url);
  const wait=Math.max(0,(readyAt.get(group)??-Infinity)-clock.now());
  if(wait>0){ledger.paceWaits++;ledger.virtualWaitMs+=wait;await clock.sleep(wait);}
  try{
   const response=await real(url,opts);
   ledger.executed++;
   return response;
  }catch(error){
   const code=error instanceof AcquisitionFailure?error.code+(error.message!==error.code?':'+error.message:''):'transport_error';
   ledger.refused[code]=(ledger.refused[code]??0)+1;
   throw error;
  }finally{
   readyAt.set(group,clock.now()+MIN_HOST_INTERVAL_MS);
  }
 };
 const batch=await simulateClinicBatch(plan.catalog,plan.inputs,paced);
 ledger.notSent=ledger.planned-ledger.reachedTransport;
 ledger.virtualDurationMs=clock.now();
 const coverage=consolidateCoverage(plan.inputs,batch.clinics.map(c=>c.result));
 return {batch,ledger,coverage,callStarts,dialedUrls,grantCount:plan.inputs.reduce((n,x)=>n+x.requests.length,0)};
}

/** Public report: fixed names, codes and integers; no slugs, URLs or values.
 * `fingerprint` is a SHA-256 over the canonical report, so two runs of the same
 * plan can be compared byte for byte. */
export function summarizeRehearsal(result:RehearsalResult){
 const body={
  schemaVersion:1 as const,scope:'synthetic-rehearsal-only' as const,
  limits:{maxClinics:batchLimits.maxClinics,maxRequests:batchLimits.maxRequests,maxRequestsPerClinic:limits.maxRequests,maxRequestsPerHostGroup:MAX_REQUESTS_PER_HOST,
   maxBytes:limits.maxBytes,timeoutMs:limits.timeoutMs,abortDrainMs:limits.abortDrainMs,hostSpacingMs:MIN_HOST_INTERVAL_MS,redirects:'never' as const,retries:'never' as const},
  ledger:{...result.ledger,refused:Object.fromEntries(Object.entries(result.ledger.refused).sort(([a],[b])=>a<b?-1:1))},
  maxCallsPerHostGroup:Math.max(0,...[...result.callStarts.values()].map(v=>v.length)),
  minGapPerHostGroupMs:minGap(result.callStarts),
  batch:summarizeBatchResult(result.batch),
  consolidated:result.coverage,
  realPrecision:'not_evaluated' as const,pilot:'not_authorized' as const
 };
 return {...body,fingerprint:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}
function minGap(starts:ReadonlyMap<string,readonly number[]>):number|null{
 let min:number|null=null;
 for(const list of starts.values())for(let i=1;i<list.length;i++){const gap=list[i]-list[i-1];if(min===null||gap<min)min=gap;}
 return min;
}
