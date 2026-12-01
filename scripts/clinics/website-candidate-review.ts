import {resolveBranchIdentity,type BranchAnchor} from './branch-identity.ts';
import {evaluateClinicLink,type LinkReviewDecision} from '../../src/lib/clinic-link-review.ts';
import {clinicPageHref} from '../../src/lib/clinic-links.ts';
import {fieldRetirementKey} from './field-values.ts';
import {planFieldReview,type FieldReview} from './field-review.ts';
import type {AcquisitionResult,SourceRequest} from './acquire-source.ts';

export type WebsiteBaseline={
 current:string;protectedDecision?:boolean;
 retiredHrefs?:readonly string[];retiredHosts?:readonly string[];
 // Explicit designation by the trusted caller; a contact page used for
 // acquisition is not automatically the clinic's website.
 candidateSourceIds:readonly string[];
};
export type WebsiteReview={
 current:string;action:'keep'|'review';candidates:string[];scope:'candidate_only';
 reason:FieldReview['reason']|LinkReviewDecision['reason']|'website_review_required';
};

/** Reconcile only explicitly designated, exact retrieved URLs from the
 * bounded acquisition run. No new requests, approval or confirmed facts. */
export function reconcileWebsite(input:WebsiteBaseline,target:string,catalog:readonly BranchAnchor[],
 requests:readonly SourceRequest[],results:readonly AcquisitionResult[],now:Date):WebsiteReview{
 const out=(action:WebsiteReview['action'],reason:WebsiteReview['reason'],candidates:string[]=[]):WebsiteReview=>
  ({current:input.current,action,reason,candidates,scope:'candidate_only'});
 const ids=input.candidateSourceIds;
 if(ids.length>8||new Set(ids).size!==ids.length||ids.some(id=>requests.filter(r=>r.id===id).length!==1||results.filter(r=>r.id===id).length!==1))
  throw Error('invalid_website_candidate_selection');
 if(!Number.isFinite(now.getTime()))throw Error('invalid_clock');
 const oldHref=clinicPageHref('web',input.current);
 const assess=(href:string)=>evaluateClinicLink({slug:target,field:'web',proposedHref:href,currentHref:oldHref,
  retiredHrefs:input.retiredHrefs,retiredHosts:input.retiredHosts},now);
 const retirementKeys=new Set((input.retiredHrefs??[]).map(h=>fieldRetirementKey('web',h)).filter((v):v is string=>v!==null));
 const retiredEquivalent=(href:string)=>{const key=fieldRetirementKey('web',href);return key!==null&&retirementKeys.has(key);};
 const oldReason=oldHref?assess(oldHref).reason:null;
 // Known bad historical values require attention even with no usable source.
 if(oldReason==='retired_link'||oldReason==='shortener_review_required')return out('review',oldReason);
 if(oldHref&&retiredEquivalent(oldHref))return out('review','retired_link');
 const observations=[];
 let retired=false;
 for(const id of ids){
  const req=requests.find(r=>r.id===id)!,result=results.find(r=>r.id===id)!;
  if(req.reuse!=='public_fact'||result.code!=='available'||result.identity?.status!=='matched'||!result.observed)continue;
  const reason=assess(req.url).reason;
  if(reason==='retired_link'){retired=true;continue;}
  if(reason!=='review_required')return out('review',reason);
  if(retiredEquivalent(req.url)){retired=true;continue;}
  // Do not allow the very URL being evaluated to prove branch identity.
  const independent={...result.observed,branchUrl:undefined};
  if(resolveBranchIdentity(target,catalog,independent).status!=='matched')return out('review','identity_unresolved');
  observations.push({value:req.url,scope:'branch' as const,state:'reported' as const,sourceId:req.provenanceId});
 }
 if(!observations.length&&retired)return out('keep','retired_value');
 // Exact retrieved URL is preserved; no rewrite, inferred homepage or
 // automatic canonical-path selection. The legacy display href is comparison only.
 const decision=planFieldReview({current:oldHref??'',protectedDecision:input.protectedDecision,observations});
 return out(decision.action==='propose'?'review':decision.action,
  decision.action==='propose'?'website_review_required':decision.reason,decision.candidates as string[]);
}
