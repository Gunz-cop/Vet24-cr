import {resolveBranchIdentity,type IdentityContext} from './branch-identity.ts';
import {canonicalFieldValue,fieldComparisonKey,fieldRetirementKey} from './field-values.ts';
import {planFieldReview,type FieldReview,type FieldReviewInput} from './field-review.ts';

export const socialFields=['facebook','instagram'] as const;
export type SocialField=typeof socialFields[number];
export type SocialCandidate={sourceId:string;field:SocialField;value:string;status:'unverified'};
export type SocialReview=Omit<FieldReview,'action'|'reason'>&{
 action:'keep'|'review';
 reason:FieldReview['reason']|'profile_review_required';
 scope:'candidate_only';
};
export type SocialReviewInput=Omit<FieldReviewInput,'observations'>;

/** Reconcile discovery candidates, not independently verified profiles.
 * Even a single plausible new profile must go to an editor. Agreement is
 * preservation only; it does not certify ownership, branch or availability.
 * No network, persistence, facts or authorization receipts are produced. */
export function reconcileSocialCandidates(field:SocialField,target:string,input:SocialReviewInput,
 candidates:readonly SocialCandidate[],identity:IdentityContext):SocialReview{
 const canon=(value:FieldReviewInput['current'])=>canonicalFieldValue(field,value)??value;
 const observations=[];
 for(const candidate of candidates){
  if(candidate.field!==field||candidate.status!=='unverified')continue;
  const value=canonicalFieldValue(field,candidate.value);
  if(value===null)continue;
  const observed=identity.bySource.get(candidate.sourceId);
  // The source's asserted branch URL is not a second independent anchor
  // for link reconciliation. Every contributing record must stand on its own.
  const independent=observed?{...observed,branchUrl:undefined}:null;
  if(!independent||resolveBranchIdentity(target,identity.catalog,independent).status!=='matched')
   return {action:'review',reason:'identity_unresolved',current:input.current,candidates:[],scope:'candidate_only'};
  observations.push({value,scope:'branch' as const,state:'reported' as const,sourceId:candidate.sourceId});
 }
 const key=(value:FieldReviewInput['current'])=>fieldComparisonKey(field,value)??value;
 const decision=planFieldReview({...input,current:canon(input.current),
  retiredValues:input.retiredValues?.map(canon),observations},key,
  // Retirement is wider than agreement: tracking parameters never restore a retired profile.
  value=>fieldRetirementKey(field,value)??value);
 return {current:input.current,candidates:decision.candidates,scope:'candidate_only',
  action:decision.action==='propose'?'review':decision.action,
  reason:decision.action==='propose'?'profile_review_required':decision.reason};
}
