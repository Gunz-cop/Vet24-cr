import {resolveBranchIdentity,type IdentityContext,type SourceIdentity} from './branch-identity.ts';
import {canonicalFieldValue,fieldComparisonKey,fieldRetirementKey} from './field-values.ts';
import {planFieldReview,type FieldReview,type FieldReviewInput} from './field-review.ts';

export const identityCandidateFields=['nombre','zona','direccion','provincia'] as const;
export type IdentityCandidateField=typeof identityCandidateFields[number];
export const identityAnchorKey={nombre:'name',zona:'zone',direccion:'address',provincia:'region'} as const satisfies Record<IdentityCandidateField,keyof SourceIdentity>;
export type IdentityCandidate={sourceId:string;field:IdentityCandidateField;value:string};
// Only an explicit in-memory caller may opt into bounded candidate capture.
// Ordinary acquisition results and diagnostics do not include these texts.
export type IdentityCandidateCapture={fields:readonly IdentityCandidateField[];accept:(candidate:IdentityCandidate)=>void};
export type IdentityBaseline=Omit<FieldReviewInput,'observations'>;
export type IdentityCandidateReview=Omit<FieldReview,'action'>&{action:'keep'|'review';scope:'candidate_only'};

/** Identity fields are always protected. The value being evaluated cannot
 * act as an anchor. Every contributing source must independently resolve
 * the branch; duplicate provenance never bypasses this check. */
export function reconcileIdentityCandidate(field:IdentityCandidateField,target:string,input:IdentityBaseline,
 candidates:readonly IdentityCandidate[],identity:IdentityContext):IdentityCandidateReview{
 const canon=(value:FieldReviewInput['current'])=>canonicalFieldValue(field,value)??value;
 const observations=[];
 for(const candidate of candidates){
  if(candidate.field!==field)continue;
  const value=canonicalFieldValue(field,candidate.value);
  if(value===null)continue;
  const observed=identity.bySource.get(candidate.sourceId);
  const independent=observed?{...observed,[identityAnchorKey[field]]:undefined}:null;
  if(!independent||resolveBranchIdentity(target,identity.catalog,independent).status!=='matched')
   return {current:input.current,action:'review',reason:'identity_unresolved',candidates:[],scope:'candidate_only'};
  observations.push({value,scope:'branch' as const,state:'reported' as const,sourceId:candidate.sourceId});
 }
 const key=(value:FieldReviewInput['current'])=>fieldComparisonKey(field,value)??value;
 const decision=planFieldReview({...input,current:canon(input.current),retiredValues:input.retiredValues?.map(canon),
  protectedDecision:true,observations},key,value=>fieldRetirementKey(field,value)??value);
 return {current:input.current,action:decision.action==='propose'?'review':decision.action,
  reason:decision.action==='propose'?'protected_decision':decision.reason,candidates:decision.candidates,scope:'candidate_only'};
}
