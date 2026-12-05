import {projectReviewedLinkPatch,type SourceSnapshot} from './project-reviewed-link-patch.ts';
import {candidateFields,publishableFields,sameSourceSnapshot,DossierError,type CandidateField,type DossierActor,type DossierStore,type NewEntry} from './private-dossier.ts';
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
export type QueueItem={candidateId:string;field:CandidateField;value:string;publishable:boolean;state:'pending'|'approved'|'rejected'};
export type LinkProposal=
 |{status:'nothing_approved'}
 |{status:'blocked';reason:string;privateOnlyApproved:number}
 |{status:'ready_for_authorization';path:string;bytes:Uint8Array;sha256:string;changedFields:string[];privateOnlyApproved:number;authorization:'not_granted'};

type Decision={action:string;reason:string;candidates:readonly unknown[]};
// Reasons whose candidates are worth an editor's time; 'agrees' repeats the current value.
const queueable=(d:Decision|undefined)=>d!==undefined&&d.candidates.length>0&&d.reason!=='agrees';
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
export function ingestEngineCandidates(store:DossierStore,engine:DossierActor,dossierId:string,result:SimulationResult,now:Date):IngestSummary{
 const interrupted=Boolean(result.runStatus);
 let skippedNoCandidate=0;
 const entries:NewEntry[]=[];
 if(!interrupted){
  const available=result.sources.filter(s=>s.code==='available');

  for(const field of candidateFields){
   const d=decisionFor(result,field);
   if(!queueable(d)){skippedNoCandidate++;continue;}
   for(const value of valuesOf(field,d!)){
    const sources=available.filter(s=>result.candidateClaims?.some(c=>c.sourceId===s.id&&c.field===field&&c.value===value))
     .map(s=>({id:s.id,provenanceId:s.provenanceId!}));
    const sourceRef=sources.length===1&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(sources[0].id)?sources[0].id:'multi';
    entries.push({kind:'candidate',field,value,sourceRef,sources});
   }
  }
 }
 return {...store.ingest(engine,dossierId,result.slug,result.editorialSnapshot,entries,interrupted,now),skippedNoCandidate,interrupted};
}

/** Editor-only view. Informant contacts, raw evidence and free-text notes are
 * never part of the queue; only candidates and their decision state. */
export function editorQueue(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):QueueItem[]{
 if(editor?.role!=='editor')throw new DossierError('not_permitted');
 const dossier=store.read(editor,dossierId,now);
 const latest=new Map<string,'approve'|'reject'>();
 for(const e of dossier.entries)if(e.kind==='decision')latest.set(e.candidateId,e.outcome);
 return dossier.entries.flatMap(e=>e.kind==='candidate'?[{candidateId:e.id,field:e.field,value:e.value,
  publishable:(publishableFields as readonly string[]).includes(e.field),
  state:(latest.get(e.id)==='approve'?'approved':latest.get(e.id)==='reject'?'rejected':'pending') as QueueItem['state']}]:[]);
}

/** Builds the link-only byte projection from exactly the approved values.
 * It is not a publication: an independent authorization step, which does not
 * exist yet, must still approve this exact artifact. */
export function proposeLinkChange(store:DossierStore,editor:DossierActor,dossierId:string,snapshot:SourceSnapshot,source:Uint8Array,now:Date):LinkProposal{
 const patch=store.approvedLinkPatch(editor,dossierId,now);
 const dossier=store.read(editor,dossierId,now);
 const approvedAnyField=editorQueue(store,editor,dossierId,now).filter(i=>i.state==='approved');
 const privateOnlyApproved=approvedAnyField.filter(i=>!i.publishable).length;
 if(!Object.keys(patch).length)return approvedAnyField.length?{status:'blocked',reason:'only_private_fields_approved',privateOnlyApproved}:{status:'nothing_approved'};
 if(!dossier.snapshot||!sameSourceSnapshot(dossier.snapshot,snapshot))return {status:'blocked',reason:'snapshot_mismatch',privateOnlyApproved};
 const projected=projectReviewedLinkPatch(dossier.snapshot,source,patch);
 if(projected.status!=='projected')return {status:'blocked',reason:projected.reason,privateOnlyApproved};
 return {status:'ready_for_authorization',path:projected.path,bytes:projected.bytes,sha256:projected.sha256,changedFields:projected.changedFields,privateOnlyApproved,authorization:'not_granted'};
}
