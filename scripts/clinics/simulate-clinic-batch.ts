import {simulateClinic,type SimulationInput,type SimulationResult} from './simulate-clinic.ts';
import {HostCooldowns,MAX_REQUESTS_PER_HOST,requestHostGroup} from './host-cooldowns.ts';
import {limits,type SourceTransport} from './acquire-source.ts';
import {fieldRetirementKey} from './field-values.ts';
import type {BranchAnchor} from './branch-identity.ts';

export const batchLimits={maxClinics:112,maxRequests:256,maxRequestsPerHost:MAX_REQUESTS_PER_HOST} as const;
export type BatchClinic=Omit<SimulationInput,'catalog'|'cooldowns'>;
export const coverageFields=['telefono1','web','facebook','instagram','nombre','zona','direccion'] as const;
type CoverageField=typeof coverageFields[number];
const linkFields=['web','facebook','instagram'] as const;
type LinkField=typeof linkFields[number];
type Decision={action:'keep'|'review'|'propose';reason:string;candidates:readonly unknown[]};
type Coverage={planned:number,notPlanned:number,missingDecision:number,withCandidates:number,withoutCandidates:number,
 keep:number,review:number,propose:number,noUsableEvidence:number,identityUnresolved:number};
export type BatchResult={clinicCount:number;requestedSources:number;transportCalls:number;
 clinics:{result:SimulationResult;calls:number;linkWarnings:Partial<Record<LinkField,'cross_branch_candidate'>>}[];coverage:Record<CoverageField,Coverage>};
const emptyCoverage=():Coverage=>({planned:0,notPlanned:0,missingDecision:0,withCandidates:0,withoutCandidates:0,keep:0,review:0,propose:0,noUsableEvidence:0,identityUnresolved:0});
function planned(input:BatchClinic,field:CoverageField):boolean{
 switch(field){
  case 'telefono1':return true;
  case 'web':return input.currentWeb!==undefined;
  case 'facebook':case 'instagram':return input.currentSocials?.[field]!==undefined;
  default:return input.currentIdentity?.[field]!==undefined;
 }
}
function decision(result:SimulationResult,field:CoverageField):Decision|undefined{
 switch(field){
  case 'telefono1':return result.phone;
  case 'web':return result.websiteReview;
  case 'facebook':case 'instagram':return result.socialReviews[field];
  default:return result.identityReviews[field];
 }
}
/** Count all planned fields, including abstentions and missing outputs.
 * Candidates are not verified facts; no accuracy claim is made. */
export function measureFieldCoverage(inputs:readonly BatchClinic[],results:readonly SimulationResult[]):BatchResult['coverage']{
 if(inputs.length!==results.length||inputs.some((x,i)=>x.target!==results[i].slug))throw Error('batch_result_mismatch');
 const coverage=Object.fromEntries(coverageFields.map(field=>[field,emptyCoverage()])) as BatchResult['coverage'];
 for(const [i,input] of inputs.entries())for(const field of coverageFields){
  const row=coverage[field],d=decision(results[i],field);
  if(!planned(input,field)){if(d)throw Error('unplanned_field_decision');row.notPlanned++;continue;}
  row.planned++;
  if(!d){row.missingDecision++;continue;}
  row[d.action]++;
  if(d.candidates.length)row.withCandidates++;else row.withoutCandidates++;
  if(d.reason==='no_usable_evidence')row.noUsableEvidence++;
  if(d.reason==='identity_unresolved')row.identityUnresolved++;
 }
 return coverage;
}

// Compare only links supplied as baselines or independently retained as
// candidates in this batch. A collision is a warning, not proof of ownership.
function flagCrossBranchLinks(inputs:readonly BatchClinic[],clinics:BatchResult['clinics']):void{
 const occurrences=new Map<string,Set<number>>();
 const key=(field:LinkField,value:unknown)=>{
  const href=fieldRetirementKey(field,value);
  return href===null?null:field+'\0'+href;
 };
 for(const [i,input] of inputs.entries())for(const field of linkFields){
  const baseline=field==='web'?input.currentWeb?.current:input.currentSocials?.[field]?.current;
  for(const value of [baseline,...(decision(clinics[i].result,field)?.candidates??[])]){
   const k=key(field,value);
   if(k===null)continue;
   const owners=occurrences.get(k)??new Set<number>();
   owners.add(i);occurrences.set(k,owners);
  }
 }
 for(const clinic of clinics)for(const field of linkFields){
  const d=decision(clinic.result,field);
  if(d?.candidates.some(value=>(occurrences.get(key(field,value)??'')?.size??0)>1))
   clinic.linkWarnings[field]='cross_branch_candidate';
 }
}

/** A single finite sequential, in-memory simulation with an explicit shared
 * catalog and clock per clinic. No scheduling, automatic retry or live transport. */
export async function simulateClinicBatch(catalog:readonly BranchAnchor[],inputs:readonly BatchClinic[],transport:SourceTransport):Promise<BatchResult>{
 const slugs=new Set(catalog.map(x=>x.slug));
 const requestedSources=inputs.reduce((n,x)=>n+x.requests.length,0);
 if(!inputs.length||inputs.length>batchLimits.maxClinics||catalog.length>batchLimits.maxClinics||
  slugs.size!==catalog.length||new Set(inputs.map(x=>x.target)).size!==inputs.length||requestedSources>batchLimits.maxRequests||
  inputs.some(x=>!slugs.has(x.target)||x.requests.length>limits.maxRequests||
   new Set(x.requests.map(r=>r.id)).size!==x.requests.length))
  throw Error('invalid_batch_plan');
 if(inputs.some((x,i)=>!Number.isFinite(x.now.getTime())||(i>0&&x.now.getTime()<inputs[i-1].now.getTime())))
  throw Error('invalid_batch_clock');
 for(const x of inputs){
  const ids=x.currentWeb?.candidateSourceIds;
  if(ids&&(ids.length>limits.maxRequests||new Set(ids).size!==ids.length||ids.some(id=>!x.requests.some(r=>r.id===id))))
   throw Error('invalid_batch_plan');
 }
 // Compare exact parsed request resources, not editorial link equivalence.
 // Fragments never reach the server; do not share a response across identities.
 const seen=new Set<string>(),hostCounts=new Map<string,number>();
 for(const input of inputs)for(const request of input.requests){
  let url:URL;
  try{url=new URL(request.url);}catch{throw Error('invalid_batch_plan');}
  url.hash='';
  url.hostname=url.hostname.replace(/\.$/,'');
  const host=requestHostGroup(url.href),count=(hostCounts.get(host)??0)+1;
  if(seen.has(url.href)||count>batchLimits.maxRequestsPerHost)throw Error('invalid_batch_plan');
  seen.add(url.href);hostCounts.set(host,count);
 }
 const run={transportStalled:false};
 const cooldowns=new HostCooldowns(),clinics:BatchResult['clinics']=[];
 let transportCalls=0;
 for(const input of inputs){
  let calls=0;
  const result=await simulateClinic({...input,catalog,cooldowns},async(url,options)=>{
   calls++;transportCalls++;
   return transport(url,options);
  },run);
  clinics.push({result,calls,linkWarnings:{}});
 }
 flagCrossBranchLinks(inputs,clinics);
 return {clinicCount:inputs.length,requestedSources,transportCalls,clinics,coverage:measureFieldCoverage(inputs,clinics.map(c=>c.result))};
}
