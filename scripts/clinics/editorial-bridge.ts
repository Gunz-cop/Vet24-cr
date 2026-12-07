import {projectReviewedLinkPatch,type SourceSnapshot} from './project-reviewed-link-patch.ts';
import {candidateFields,dossierLimits,findingReasons,publishableFields,sameSourceSnapshot,DossierError,type CandidateField,type DossierActor,type DossierStore,type FindingReason,type NewEntry} from './private-dossier.ts';
import type {SimulationResult} from './simulate-clinic.ts';

/** H31.3 — simulated editorial flow: engine candidates → private dossier →
 * editor decisions → an exact, link-only patch for web/facebook/instagram.
 *
 * Everything here is in memory. There is no publication authorization, no
 * Git/D1/network effect and no writer: the last step only reports that a byte
 * projection exists and states `authorization: 'not_granted'`. Phones, social
 * contacts other than web/facebook/instagram, identity, province, location and
 * schedules can be recorded and decided privately, but they can never leave the
 * dossier through this flow. The engine never decides; an editor does.
 *
 * H36 (F4.0): asynchronous, over the `DossierStore` contract. Every editor view is ONE
 * consistent read (`editorialView`) and a proposal carries the dossier revision it was built
 * from, so a later authorization step can require that nothing changed in between. */
export type {SourceSnapshot} from './project-reviewed-link-patch.ts';
export type IngestSummary={appended:number;skippedNotAllowed:number;skippedCapacity:number;skippedNoCandidate:number;interrupted:boolean};
/** `invalidated`: an approval made stale by later negative evidence (H33-02b); it needs a new human decision. */
export type QueueItem={candidateId:string;field:CandidateField;value:string;publishable:boolean;state:'pending'|'approved'|'rejected'|'invalidated'};
/** H34 (H33-02a): negative evidence without a candidate, visible to the editor. Values stay private. */
export type FindingItem={findingId:string;field:CandidateField;reason:FindingReason;values:string[];complete:boolean};
export type LinkProposal=
 |{status:'nothing_approved'}
 |{status:'blocked';reason:string;privateOnlyApproved:number}
 |{status:'ready_for_authorization';path:string;bytes:Uint8Array;sha256:string;changedFields:string[];privateOnlyApproved:number;dossierRevision:number;registryRevision?:string;authorization:'not_granted'};

type Decision={action:string;reason:string;candidates:readonly unknown[]};
// Reasons whose candidates are worth an editor's time; 'agrees' repeats the current value.
const queueable=(d:Decision|undefined)=>d!==undefined&&d.candidates.length>0&&d.reason!=='agrees';
const negative=(d:Decision|undefined):d is Decision&{reason:FindingReason}=>d!==undefined&&(findingReasons as readonly string[]).includes(d.reason);
/** Values a negative finding is about: the retired current value, or the editorially retired values.
 * H36 (H35-03): nothing is truncated before the dossier compares them. Every valid value is kept;
 * if any value cannot be represented (too many, too long, not text), the finding is marked
 * `complete:false` and then covers the WHOLE field, so the approval it contradicts never survives. */
export function findingValues(result:SimulationResult,field:CandidateField,reason:FindingReason):{values:string[];complete:boolean}{
 const b=result.baseline?.[field];
 if(!b)return {values:[],complete:reason!=='retired_value'};
 const raw:unknown[]=reason==='retired_value'?(Array.isArray(b.retired)?b.retired:[]):b.current?[b.current]:[];
 const valid=[...new Set(raw.filter((v):v is string=>typeof v==='string'&&v.length>0&&v.length<=dossierLimits.maxValueChars&&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)))].sort();
 const complete=valid.length===new Set(raw).size&&valid.length<=dossierLimits.maxFindingValues&&!(reason==='retired_value'&&valid.length===0);
 return {values:valid.slice(0,dossierLimits.maxFindingValues),complete};
}
function valuesOf(field:CandidateField,d:Decision):string[]{
 const out:string[]=[];
 for(const c of d.candidates){
  if(typeof c==='string')out.push(c);
  else if(field==='ubicacion'&&c&&typeof c==='object'&&typeof (c as {lat?:unknown}).lat==='number'&&typeof (c as {lng?:unknown}).lng==='number')
   out.push((c as {lat:number}).lat+','+(c as {lng:number}).lng);
 }
 return out;
}
function decisionFor(result:SimulationResult,field:CandidateField):Decision|undefined{
 switch(field){
  case 'telefono1':return result.phone;
  case 'telefono2':case 'whatsapp':return result.additionalContactReviews?.[field];
  case 'web':return result.websiteReview;
  case 'facebook':case 'instagram':return result.socialReviews[field];
  case 'ubicacion':return result.locationReview;
  default:return result.identityReviews[field];
 }
}

/** Offers a complete run in one transaction. Exact repeats of the same
 * field, value and source context reuse the existing candidate and decision.
 * Source record IDs and provenance IDs trace exact observed values. */
export async function ingestEngineCandidates(store:DossierStore,engine:DossierActor,dossierId:string,result:SimulationResult,now:Date,source?:Uint8Array):Promise<IngestSummary>{
 if(!result||typeof result!=='object')throw new DossierError('invalid_entry');
 const interrupted=Boolean(result.runStatus);
 let skippedNoCandidate=0;
 const entries:NewEntry[]=[];
 if(!interrupted){
  const available=result.sources.filter(s=>s.code==='available');

  for(const field of candidateFields){
   const d=decisionFor(result,field);
   // H34 (H33-02a/b): a retirement found by the run reaches the dossier as a typed finding,
   // even with no candidate; it makes earlier approvals of that value stale.
   if(negative(d))entries.push({kind:'finding',field,reason:d.reason,...findingValues(result,field,d.reason)});
   if(!queueable(d)){skippedNoCandidate++;continue;}
   for(const value of valuesOf(field,d!)){
    const sources=available.filter(s=>result.candidateClaims?.some(c=>c.sourceId===s.id&&c.field===field&&c.value===value))
     .map(s=>({id:s.id,provenanceId:s.provenanceId!}));
    const sourceRef=sources.length===1&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(sources[0].id)?sources[0].id:'multi';
    entries.push({kind:'candidate',field,value,sourceRef,sources});
   }
  }
 }
 // A dossier bound to a snapshot verifies the run's baseline against these bytes (H33-01).
 // Without bytes a bound dossier refuses the run (`baseline_unverified`).
 const verification=result.baseline?{source:source??new Uint8Array(),baseline:result.baseline}:undefined;
 return {...await store.ingest(engine,dossierId,result.slug,result.editorialSnapshot,entries,interrupted,now,verification),skippedNoCandidate,interrupted};
}

/** Editor-only view. Informant contacts, raw evidence and free-text notes are
 * never part of the queue; only candidates and their decision state. */
export async function editorQueue(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):Promise<QueueItem[]>{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 return queueOf(await store.editorialView(editor,dossierId,now));
}
type View=Awaited<ReturnType<DossierStore['editorialView']>>;
function queueOf(view:View):QueueItem[]{
 const label={approve:'approved',reject:'rejected',invalidated:'invalidated'} as const;
 return view.dossier.entries.flatMap(e=>e.kind==='candidate'?[{candidateId:e.id,field:e.field,value:e.value,
  publishable:(publishableFields as readonly string[]).includes(e.field),
  state:(view.states.has(e.id)?label[view.states.get(e.id)!]:'pending') as QueueItem['state']}]:[]);
}

/** Editor-only view of the negative findings recorded by engine runs, oldest first. */
export async function editorFindings(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):Promise<FindingItem[]>{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 return (await store.editorialView(editor,dossierId,now)).dossier.entries.flatMap(e=>e.kind==='finding'?
  [{findingId:e.id,field:e.field,reason:e.reason,values:[...e.values],complete:e.complete}]:[]);
}

/** Builds the link-only byte projection from exactly the approved values, from ONE consistent
 * view of the dossier. It is not a publication: an independent authorization step, which does
 * not exist yet, must still approve this exact artifact at this exact `dossierRevision`. */
export async function proposeLinkChange(store:DossierStore,editor:DossierActor,dossierId:string,snapshot:SourceSnapshot,source:Uint8Array,now:Date):Promise<LinkProposal>{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 const view=await store.editorialView(editor,dossierId,now);
 const {dossier,approvedPatch:patch}=view;
 const queue=queueOf(view);
 const approvedAnyField=queue.filter(i=>i.state==='approved');
 const privateOnlyApproved=approvedAnyField.filter(i=>!i.publishable).length;
 if(view.saturated)return {status:'blocked',reason:'dossier_saturated',privateOnlyApproved};
 const invalidated=queue.some(i=>i.publishable&&i.state==='invalidated');
 if(!Object.keys(patch).length)return approvedAnyField.length?{status:'blocked',reason:'only_private_fields_approved',privateOnlyApproved}:
  invalidated?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:{status:'nothing_approved'};
 if(!dossier.snapshot||!sameSourceSnapshot(dossier.snapshot,snapshot))return {status:'blocked',reason:'snapshot_mismatch',privateOnlyApproved};
 const projected=projectReviewedLinkPatch(dossier.snapshot,source,patch);
 if(projected.status!=='projected')return {status:'blocked',reason:projected.reason,privateOnlyApproved};
 return {status:'ready_for_authorization',path:projected.path,bytes:projected.bytes,sha256:projected.sha256,changedFields:projected.changedFields,privateOnlyApproved,
  dossierRevision:dossier.revision,registryRevision:view.registryRevision,authorization:'not_granted'};
}
