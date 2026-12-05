import type {BranchAnchor} from './branch-identity.ts';
import type {BatchClinic} from './simulate-clinic-batch.ts';
import {runIntegralRehearsal,summarizeRehearsal,type Behavior,type RehearsalPlan,type RehearsalOptions} from './integral-rehearsal.ts';

/** H30.2 — deterministic synthetic scenarios at and beyond the batch limits.
 * Every identifier is synthetic (`scale-NNN`, `gK.example.org`); no real clinic,
 * host or number. Four branches share each host group and each branch has two
 * sources, so every group sits exactly at the eight-request group budget. */
export const SCALE_NOW=new Date('2026-11-29T12:00:00Z');
const pad=(i:number,n=3)=>String(i).padStart(n,'0');
export type ScaleOptions={clinics?:number;requestsPerClinic?:number;branchesPerGroup?:number;faults?:boolean};

export function buildScaleScenario(options:ScaleOptions={}):RehearsalPlan{
 const n=options.clinics??112,perClinic=options.requestsPerClinic??2,perGroup=options.branchesPerGroup??4,faults=options.faults??true;
 const catalog:BranchAnchor[]=[],inputs:BatchClinic[]=[],behaviors=new Map<string,Behavior>();
 for(let i=0;i<n;i++){
  const host='g'+pad(Math.floor(i/perGroup))+'.example.org';
  const main='https://'+host+'/sede-'+pad(i);
  const anchor:BranchAnchor={slug:'scale-'+pad(i),name:'Escala '+pad(i),zone:'Zona '+(i%14),address:'Calle '+pad(i),phones:['2'+pad(i,7)],branchUrls:[main]};
  catalog.push(anchor);
  const urls=[main,...Array.from({length:perClinic-1},(_,k)=>'https://'+host+'/horario-'+pad(i)+'-'+k)];
  const requests=urls.map((url,k)=>({id:'s'+(k+1),url,provenanceId:'p'+(k+1),reuse:'public_fact' as const}));
  inputs.push({target:anchor.slug,now:SCALE_NOW,requests,allowedUrls:new Set(urls),currentPhone:{current:anchor.phones[0]},
   currentWeb:{current:main,candidateSourceIds:['s1']},currentSocials:{facebook:{current:''},instagram:{current:''}},
   currentIdentity:{nombre:{current:anchor.name},zona:{current:anchor.zone},direccion:{current:anchor.address},provincia:{current:''}}});
  const entity={'@type':'VeterinaryCare',name:anchor.name,address:{addressLocality:anchor.zone,streetAddress:anchor.address,addressRegion:'Heredia'},
   telephone:anchor.phones[0],url:main,sameAs:['https://facebook.com/'+anchor.slug,'https://instagram.com/'+anchor.slug]};
  // Deterministic fault mix, independent of any random source.
  let first:Behavior={kind:'ok',body:entity};
  if(faults){
   if(i%13===5)first={kind:'status',status:429,retryAfter:'120'};
   else if(i%17===7)first={kind:'status',status:500};
   else if(i%19===9)first={kind:'redirect'};
   else if(i%23===11)first={kind:'oversized'};
   else if(i%29===13)first={kind:'invalid_document'};
   else if(i%31===15)first={kind:'ok',body:{...entity,name:'Otra Sede',address:{addressLocality:'Zona X',streetAddress:'Calle Otra'},url:'https://other.example.org/x'}};
  }
  urls.forEach((url,k)=>behaviors.set(url,k===0?first:{kind:'ok',body:entity}));
 }
 return {catalog,inputs,behaviors};
}

export async function runSyntheticScale(options:ScaleOptions&RehearsalOptions={}){
 const plan=buildScaleScenario(options);
 const result=await runIntegralRehearsal(plan,options);
 return {plan,result,report:summarizeRehearsal(result)};
}

/** Oracle for the default 112-clinic fixture. Every check is used by the CLI. */
export function verifySyntheticScale({plan,result,report}:Awaited<ReturnType<typeof runSyntheticScale>>){
 const {batch,ledger,consolidated}=report;
 const expectedCodes:Record<string,number>={available:140,rate_limited:46,temporary_failure:24,redirect:5,oversized:4,identity_unresolved:3,invalid_document:2};
 const codes=new Map<string,number>();
 for(const clinic of batch.clinics)for(const code of clinic.codes)codes.set(code,(codes.get(code)??0)+1);
 const plannedUrls=new Set(plan.inputs.flatMap(c=>c.requests.map(r=>r.url)));
 const checks={
  scope:plan.catalog.length===112&&plan.inputs.length===112&&plan.inputs.every(c=>c.requests.length===2)&&
   batch.clinicCount===112&&batch.clinics.length===112&&consolidated.clinicCount===112&&report.pilot==='not_authorized',
  transport:ledger.planned===224&&plannedUrls.size===224&&ledger.reachedTransport===167&&ledger.admitted===167&&
   ledger.executed===163&&ledger.notSent===57&&Object.keys(ledger.refused).length===1&&ledger.refused.oversized===4&&
   result.dialedUrls.length===ledger.admitted&&new Set(result.dialedUrls).size===ledger.admitted&&
   result.dialedUrls.every(u=>plannedUrls.has(u)&&new URL(u).hostname.endsWith('.example.org')),
  pacing:report.limits.maxClinics===112&&report.limits.maxRequests===256&&report.limits.maxRequestsPerClinic===8&&
   report.limits.maxRequestsPerHostGroup===8&&report.limits.hostSpacingMs===1000&&report.maxCallsPerHostGroup===8&&
   report.minGapPerHostGroupMs===1120&&ledger.paceWaits===139&&ledger.virtualWaitMs===139000&&ledger.virtualDurationMs===159040,
  sourceOutcomes:codes.size===Object.keys(expectedCodes).length&&Object.entries(expectedCodes).every(([code,count])=>codes.get(code)===count),
  acceptance:batch.runStatus===null&&consolidated.runStatus===null&&batch.clinics.every(c=>c.phoneAction!=='propose')&&
   Object.values(consolidated.fields).every(f=>f.proposals===0&&f.missingDecision===0)&&
   consolidated.verifiedFacts==='not_evaluated'&&consolidated.realPrecision==='not_evaluated'&&report.realPrecision==='not_evaluated'
 };
 return {pass:Object.values(checks).every(Boolean),checks};
}
