import {projectReviewedLinkPatch,type SourceSnapshot} from './project-reviewed-link-patch.ts';
import {candidateFields,candidateStates,findingReasons,publishableFields,sameSourceSnapshot,DossierError,type CandidateField,type DossierActor,type DossierStore,type FindingReason,type NewEntry} from './private-dossier.ts';
import type {SimulationResult} from './simulate-clinic.ts';

/** H31.3 — simulated editorial flow: engine candidates → private dossier →
 * editor decisions → an exact, link-only patch for web/facebook/instagram.
 *
 * Everything here is in memory. There is no publication authorization, no
 * Git/D1/network effect and no writer: the last step only reports that a byte
 * projection exists and states `authorization: 'not_granted'`. Phones, social
 * contacts other than web/facebook/instagram, identity, province, location and
 * schedules can be recorded and decided privately, but they can never leave the
 * dossier through this flow. The engine never decides; an editor does. */
export type {SourceSnapshot} from './project-reviewed-link-patch.ts';
export type IngestSummary={appended:number;skippedNotAllowed:number;skippedNoCandidate:number;interrupted:boolean};
/** `invalidated`: an approval made stale by later negative evidence (H33-02b); it needs a new human decision. */
export type QueueItem={candidateId:string;field:CandidateField;value:string;publishable:boolean;state:'pending'|'approved'|'rejected'|'invalidated'};
/** H34 (H33-02a): negative evidence without a candidate, visible to the editor. Values stay private. */
export type FindingItem={findingId:string;field:CandidateField;reason:FindingReason;values:string[]};
export type LinkProposal=
 |{status:'nothing_approved'}
 |{status:'blocked';reason:string;privateOnlyApproved:number}
 |{status:'ready_for_authorization';path:string;bytes:Uint8Array;sha256:string;changedFields:string[];privateOnlyApproved:number;authorization:'not_granted'};

type Decision={action:string;reason:string;candidates:readonly unknown[]};
// Reasons whose candidates are worth an editor's time; 'agrees' repeats the current value.
const queueable=(d:Decision|undefined)=>d!==undefined&&d.candidates.length>0&&d.reason!=='agrees';
const negative=(d:Decision|undefined):d is Decision&{reason:FindingReason}=>d!==undefined&&(findingReasons as readonly string[]).includes(d.reason);
/** Values a negative finding is about: the retired current value, or the editorially retired values. */
function findingValues(result:SimulationResult,field:CandidateField,reason:FindingReason):string[]{
 const b=result.baseline?.[field];
 if(!b)return [];
 const values=reason==='retired_value'?b.retired:b.current?[b.current]:[];
 return [...new Set(values.filter(v=>typeof v==='string'&&v.length>0&&v.length<=2048))].slice(0,8);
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
export function ingestEngineCandidates(store:DossierStore,engine:DossierActor,dossierId:string,result:SimulationResult,now:Date,source?:Uint8Array):IngestSummary{
 const interrupted=Boolean(result.runStatus);
 let skippedNoCandidate=0;
 const entries:NewEntry[]=[];
 if(!interrupted){
  const available=result.sources.filter(s=>s.code==='available');

  for(const field of candidateFields){
   const d=decisionFor(result,field);
   // H34 (H33-02a/b): a retirement found by the run reaches the dossier as a typed finding,
   // even with no candidate; it makes earlier approvals of that value stale.
   if(negative(d))entries.push({kind:'finding',field,reason:d.reason,values:findingValues(result,field,d.reason)});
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
 return {...store.ingest(engine,dossierId,result.slug,result.editorialSnapshot,entries,interrupted,now,verification),skippedNoCandidate,interrupted};
}

/** Editor-only view. Informant contacts, raw evidence and free-text notes are
 * never part of the queue; only candidates and their decision state. */
export function editorQueue(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):QueueItem[]{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 const dossier=store.read(editor,dossierId,now);
 const latest=candidateStates(dossier.entries);
 const label={approve:'approved',reject:'rejected',invalidated:'invalidated'} as const;
 return dossier.entries.flatMap(e=>e.kind==='candidate'?[{candidateId:e.id,field:e.field,value:e.value,
  publishable:(publishableFields as readonly string[]).includes(e.field),
  state:(latest.has(e.id)?label[latest.get(e.id)!]:'pending') as QueueItem['state']}]:[]);
}

/** Editor-only view of the negative findings recorded by engine runs, oldest first. */
export function editorFindings(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):FindingItem[]{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 return store.read(editor,dossierId,now).entries.flatMap(e=>e.kind==='finding'?[{findingId:e.id,field:e.field,reason:e.reason,values:[...e.values]}]:[]);
}

/** Builds the link-only byte projection from exactly the approved values.
 * It is not a publication: an independent authorization step, which does not
 * exist yet, must still approve this exact artifact. */
export function proposeLinkChange(store:DossierStore,editor:DossierActor,dossierId:string,snapshot:SourceSnapshot,source:Uint8Array,now:Date):LinkProposal{
 const patch=store.approvedLinkPatch(editor,dossierId,now);
 const dossier=store.read(editor,dossierId,now);
 const approvedAnyField=editorQueue(store,editor,dossierId,now).filter(i=>i.state==='approved');
 const privateOnlyApproved=approvedAnyField.filter(i=>!i.publishable).length;
 const invalidated=editorQueue(store,editor,dossierId,now).some(i=>i.publishable&&i.state==='invalidated');
 if(!Object.keys(patch).length)return approvedAnyField.length?{status:'blocked',reason:'only_private_fields_approved',privateOnlyApproved}:
  invalidated?{status:'blocked',reason:'approval_invalidated',privateOnlyApproved}:{status:'nothing_approved'};
 if(!dossier.snapshot||!sameSourceSnapshot(dossier.snapshot,snapshot))return {status:'blocked',reason:'snapshot_mismatch',privateOnlyApproved};
 const projected=projectReviewedLinkPatch(dossier.snapshot,source,patch);
 if(projected.status!=='projected')return {status:'blocked',reason:projected.reason,privateOnlyApproved};
 return {status:'ready_for_authorization',path:projected.path,bytes:projected.bytes,sha256:projected.sha256,changedFields:projected.changedFields,privateOnlyApproved,authorization:'not_granted'};
}
