import {reconcileSchedule,type DayDecision,type ScheduleBaseline,type ScheduleObservation,type ScheduleReview} from './schedule-candidate-review.ts';
import type {SourceSnapshot} from './project-reviewed-link-patch.ts';
import {locationValue,type RunBaseline,type RunBaselineEntry} from './editorial-baseline.ts';
import type { HostCooldowns } from './host-cooldowns.ts';
import { acquireBatch, type AcquisitionRun, type SourceRequest, type SourceTransport, type TargetPhoneConcern } from './acquire-source.ts';
import { parseEvidence, type EvidenceV2 } from '../../src/lib/clinic-evidence.ts';
import { reviewEvidenceField } from './evidence-observations.ts';
import type { BranchAnchor, SourceIdentity } from './branch-identity.ts';
import type { FieldReview, FieldReviewInput } from './field-review.ts';
import {reconcileSocialCandidates,socialFields,type SocialField,type SocialCandidate,type SocialReview,type SocialReviewInput} from './social-candidate-review.ts';

import {reconcileWebsite,type WebsiteBaseline,type WebsiteReview} from './website-candidate-review.ts';
import {identityCandidateFields,reconcileIdentityCandidate,type IdentityCandidate,type IdentityCandidateField,type IdentityCandidateReview,type IdentityBaseline} from './identity-candidate-review.ts';

import {reconcileLocation,type LocationBaseline,type LocationCandidate,type LocationReview} from './location-candidate-review.ts';
import {additionalContactFields,reconcileAdditionalContact,type AdditionalContactField,type AdditionalContactBaseline,type AdditionalContactCandidate,type AdditionalContactReview} from './additional-contact-review.ts';

export type SimulationInput={
  target:string; catalog:readonly BranchAnchor[];
  requests:readonly SourceRequest[]; allowedUrls:ReadonlySet<string>;
  // Supplied from the independently reviewed current record, never from retrieval.
  currentPhone:Omit<FieldReviewInput,'observations'>;
  currentAdditionalContacts?:Readonly<Partial<Record<AdditionalContactField,AdditionalContactBaseline>>>;
  // Omitted fields have no trusted baseline; never treat absence as an empty profile.
  currentSocials?:Readonly<Partial<Record<SocialField,SocialReviewInput>>>;
  currentWeb?:WebsiteBaseline;
  // H29.2: explicit coordinate baseline. Absent means not planned, not an empty location.
  currentLocation?:LocationBaseline;
  currentSchedule?:ScheduleBaseline;
  // Explicit baseline only; no implicit empty or automatic identity changes.
  currentIdentity?:Readonly<Partial<Record<IdentityCandidateField,IdentityBaseline>>>;
  editorialSnapshot?:SourceSnapshot;
  now:Date;
  // Shared across every sequential batch in one controlled run.
  cooldowns?:HostCooldowns;
};
export type SimulationRunStatus='transport_stalled';
export type SimulationResult={
  runStatus?:SimulationRunStatus;
  editorialSnapshot?:SourceSnapshot;
  /** H34 (H33-01): echo of the baseline this run compared against, checked by the dossier
   * against the snapshot bytes before anything is ingested. */
  baseline?:RunBaseline;
  /** Private source records for exact observed values. Reports omit them. */
  candidateClaims?:readonly {field:string;value:string;sourceId:string}[];
  slug:string; sources:{id:string;provenanceId?:string;code:string;retryAt:string|null;identity:string|null;targetPhoneConcern?:TargetPhoneConcern}[];
  phone:FieldReview; socialCandidates:SocialCandidate[];
  socialReviews:Partial<Record<SocialField,SocialReview>>;
  websiteReview?:WebsiteReview;
  additionalContactReviews?:Partial<Record<AdditionalContactField,AdditionalContactReview>>;
  locationReview?:LocationReview;
  scheduleReview?:ScheduleReview;
  identityReviews:Partial<Record<IdentityCandidateField,IdentityCandidateReview>>;
};
/** A stall is run-wide and irreversible. Retain diagnostics and established
 * keep/review decisions, but never emit a change from incomplete evidence. */
export function applyRunAbstention(result:SimulationResult,run:AcquisitionRun):SimulationResult{
 if(!run.transportStalled)return result;
 const phone:FieldReview=result.phone.action==='propose'
  ?{action:'keep',current:result.phone.current,candidates:[],reason:'run_interrupted'}:result.phone;
 const abstain=(d:DayDecision):DayDecision=>({action:'keep',reason:'run_interrupted',current:d.current,candidates:[]});
 const review=result.scheduleReview;
 return {...result,phone,runStatus:'transport_stalled',...(review?{scheduleReview:{...review,
  weekdays:review.weekdays.map(abstain),exceptions:review.exceptions.map(e=>({...e,decision:abstain(e.decision)}))}}:{})};
}

const baselineText=(v:unknown)=>v===null||v===undefined?'':String(v);
const fieldBaseline=(b:{current:unknown;protectedDecision?:boolean;retiredValues?:readonly unknown[]}):RunBaselineEntry=>
 ({current:baselineText(b.current),protected:b.protectedDecision===true,retired:(b.retiredValues??[]).map(baselineText)});
/** Exactly the current values, protections and retirements the caller supplied. */
export function runBaseline(input:SimulationInput):RunBaseline{
  const out:RunBaseline={telefono1:fieldBaseline(input.currentPhone)};
  for(const [field,b] of Object.entries(input.currentAdditionalContacts??{}))if(b)out[field as AdditionalContactField]=fieldBaseline(b);
  for(const [field,b] of Object.entries(input.currentSocials??{}))if(b)out[field as SocialField]=fieldBaseline(b);
  for(const [field,b] of Object.entries(input.currentIdentity??{}))if(b)out[field as IdentityCandidateField]=fieldBaseline(b);
  if(input.currentWeb)out.web={current:input.currentWeb.current,protected:input.currentWeb.protectedDecision===true,retired:[...input.currentWeb.retiredHrefs??[]]};
  if(input.currentLocation)out.ubicacion={current:locationValue(input.currentLocation.current?.lat,input.currentLocation.current?.lng),protected:false,
    retired:(input.currentLocation.retired??[]).map(p=>locationValue(p.lat,p.lng)).filter(Boolean)};
  return out;
}

/** In-memory simulation. Does not create sidecars, flags, proposals in Git or
 * confirmed facts. The caller is responsible for the private/public boundary. */
export async function simulateClinic(input:SimulationInput, transport:SourceTransport,run:AcquisitionRun={transportStalled:false}):Promise<SimulationResult>{
  if(!Number.isFinite(input.now.getTime()))throw new Error('invalid_clock');
  const identityCandidates:IdentityCandidate[]=[];
  const extraCandidates:AdditionalContactCandidate[]=[];
  const geoCandidates:LocationCandidate[]=[];
  const scheduleObservations:ScheduleObservation[]=[];
  const extraFields=additionalContactFields.filter(field=>input.currentAdditionalContacts?.[field]!==undefined);
  const captureFields=identityCandidateFields.filter(field=>input.currentIdentity?.[field]!==undefined);
  const results=await acquireBatch(input.requests,input.target,input.catalog,input.allowedUrls,transport,input.now,undefined,input.cooldowns,undefined,
    captureFields.length?{fields:captureFields,accept:candidate=>identityCandidates.push(candidate)}:undefined,
    extraFields.length?{fields:extraFields,accept:candidate=>extraCandidates.push(candidate)}:undefined,run,
    input.currentLocation?{accept:candidate=>geoCandidates.push(candidate)}:undefined,
    input.currentSchedule?observation=>scheduleObservations.push(observation):undefined);
  const observedAt=input.now.toISOString();
  const reviewBy=new Date(input.now.getTime()+30*86400000-6*3600000).toISOString().slice(0,10);
  const sources:EvidenceV2['sources']=[],facts:EvidenceV2['facts']=[];
  const bySource=new Map<string,SourceIdentity>();
  const socials:SimulationResult['socialCandidates']=[];
  const candidateClaims:NonNullable<SimulationResult['candidateClaims']>[number][]=[
    ...identityCandidates,...extraCandidates,
    ...geoCandidates.map(({lat,lng,sourceId})=>({field:'ubicacion',value:lat+','+lng,sourceId}))
  ];
  for(const r of results){
    if(r.code!=='available'||!r.observed)continue;
    const req=input.requests.find(x=>x.id===r.id)!;
    sources.push({id:r.id,kind:'official_site',url:req.url,consultedAt:observedAt,capturedBy:'engine',
      scope:'branch',branchSlug:input.target,provenanceId:req.provenanceId,reuse:'public_fact',access:'available'});
    bySource.set(r.id,r.observed);
    for(const c of r.contacts){
      facts.push({field:c.field,value:c.value,status:'reported',confidence:'low',sources:[r.id],observedAt,reviewBy});
      candidateClaims.push({...c,sourceId:r.id});
    }
    if(input.currentWeb?.candidateSourceIds.includes(r.id))candidateClaims.push({field:'web',value:req.url,sourceId:r.id});
    for(const c of r.socials)socials.push({sourceId:r.id,field:c.field,value:c.value,status:'unverified'});
  }
  const parsed=parseEvidence({schemaVersion:2,slug:input.target,observedAt,identity:{},sources,facts,conflicts:[],checks:[],pending:[]},input.target);
  if(!parsed.success||parsed.data.schemaVersion!==2)throw new Error('simulation_evidence_invalid');
  const socialReviews:SimulationResult['socialReviews']={};
  for(const field of socialFields){
    const current=input.currentSocials?.[field];
    if(current)socialReviews[field]=reconcileSocialCandidates(field,input.target,current,socials,{catalog:input.catalog,bySource});
  }
  const identityReviews:SimulationResult['identityReviews']={};
  for(const field of captureFields){
    const baseline=input.currentIdentity?.[field];
    if(baseline)identityReviews[field]=reconcileIdentityCandidate(field,input.target,baseline,identityCandidates,{catalog:input.catalog,bySource});
  }
  const extraReviews:NonNullable<SimulationResult['additionalContactReviews']>={};
  for(const field of extraFields){
    const baseline=input.currentAdditionalContacts?.[field];
    if(baseline)extraReviews[field]=reconcileAdditionalContact(field,input.target,baseline,extraCandidates,{catalog:input.catalog,bySource});
  }
  const plannedPhone=reviewEvidenceField(parsed.data,'telefono1',input.now,input.currentPhone,{catalog:input.catalog,bySource});
  // Only veto a proposed change; don't override existing protection, retirement
  // or an earlier review reason. A rejected claim is never a candidate.
  const concern=results.some(r=>r.targetPhoneConcern==='conflict')?'conflict':
    results.some(r=>r.targetPhoneConcern==='unresolved')?'identity_unresolved':null;
  const phone:FieldReview=plannedPhone.action==='propose'&&concern
    ?{...plannedPhone,action:'review',reason:concern,candidates:concern==='conflict'?plannedPhone.candidates:[]}
    :plannedPhone;
  return applyRunAbstention({slug:input.target,
    ...(input.editorialSnapshot?{editorialSnapshot:{...input.editorialSnapshot}}:{}),
    baseline:runBaseline(input),
    sources:results.map(r=>({id:r.id,provenanceId:input.requests.find(q=>q.id===r.id)?.provenanceId,code:r.code,retryAt:r.retryAt,identity:r.identity?.status??null,
    ...(r.targetPhoneConcern?{targetPhoneConcern:r.targetPhoneConcern}:{})})),
    phone,candidateClaims:[...candidateClaims,...socials],
    socialCandidates:socials,socialReviews,identityReviews,
    ...(extraFields.length?{additionalContactReviews:extraReviews}:{}),
    ...(input.currentSchedule?{scheduleReview:reconcileSchedule(input.target,input.currentSchedule,scheduleObservations,input.now)}:{}),
    ...(input.currentLocation?{locationReview:reconcileLocation(input.target,input.currentLocation,geoCandidates,{catalog:input.catalog,bySource})}:{}),
    ...(input.currentWeb?{websiteReview:reconcileWebsite(input.currentWeb,input.target,input.catalog,input.requests,results,input.now)}:{})},run);
}
