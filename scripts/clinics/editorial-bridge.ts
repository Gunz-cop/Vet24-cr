import {projectReviewedLinkPatch} from './project-reviewed-link-patch.ts';
import {candidateFields,publishableFields,type CandidateField,type DossierActor,type DossierStore,type NewEntry} from './private-dossier.ts';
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
export type SourceSnapshot={slug:string;baseCommit:string;blobSha:string};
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

/** Appends every candidate offered by the engine. Values a link field may not
 * carry (query strings, shorteners, credentials) are counted and dropped, never
 * stored. The engine role cannot read the dossier back, so ingestion is not
 * idempotent: call it once per run (a second call appends the candidates again).
 * An interrupted run (`runStatus` set) appends nothing. */
export function ingestEngineCandidates(store:DossierStore,engine:DossierActor,dossierId:string,result:SimulationResult,now:Date):IngestSummary{
 const summary:IngestSummary={appended:0,skippedNotAllowed:0,skippedNoCandidate:0,interrupted:false};
 // An interrupted run keeps the current values: candidates built on partial data are not offered.
 if(result.runStatus){summary.interrupted=true;return summary;}
 const available=result.sources.filter(s=>s.code==='available').map(s=>s.id.toLowerCase());
 const sourceRef=available.length===1&&/^[a-z0-9][a-z0-9_-]{0,31}$/.test(available[0])?available[0]:'multi';
 for(const field of candidateFields){
  const d=decisionFor(result,field);
  if(!queueable(d)){summary.skippedNoCandidate++;continue;}
  for(const value of valuesOf(field,d!)){
   const entry:NewEntry={kind:'candidate',field,value,sourceRef};
   try{store.append(engine,dossierId,entry,now);summary.appended++;}
   catch(error){
    if((error as {code?:string}).code==='value_not_allowed')summary.skippedNotAllowed++;
    else throw error;
   }
  }
 }
 return summary;
}

/** Editor-only view. Informant contacts, raw evidence and free-text notes are
 * never part of the queue; only candidates and their decision state. */
export function editorQueue(store:DossierStore,editor:DossierActor,dossierId:string,now:Date):QueueItem[]{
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
 const approvedAnyField=editorQueue(store,editor,dossierId,now).filter(i=>i.state==='approved');
 const privateOnlyApproved=approvedAnyField.filter(i=>!i.publishable).length;
 if(!Object.keys(patch).length)return approvedAnyField.length?{status:'blocked',reason:'only_private_fields_approved',privateOnlyApproved}:{status:'nothing_approved'};
 const projected=projectReviewedLinkPatch(snapshot,source,patch);
 if(projected.status!=='projected')return {status:'blocked',reason:projected.reason,privateOnlyApproved};
 return {status:'ready_for_authorization',path:projected.path,bytes:projected.bytes,sha256:projected.sha256,changedFields:projected.changedFields,privateOnlyApproved,authorization:'not_granted'};
}
