import {canonicalFieldValue,fieldRetirementKey} from './field-values.ts';
import {resolveBranchIdentity,type IdentityContext} from './branch-identity.ts';
import {planFieldReview,type FieldReview,type FieldReviewInput} from './field-review.ts';

export const additionalContactFields=['telefono2','whatsapp'] as const;
export type AdditionalContactField=typeof additionalContactFields[number];
export type AdditionalContact={field:AdditionalContactField;value:string};
export type AdditionalContactCandidate=AdditionalContact&{sourceId:string};
export type AdditionalContactCapture={fields:readonly AdditionalContactField[];accept:(candidate:AdditionalContactCandidate)=>void};
export type AdditionalContactBaseline=Omit<FieldReviewInput,'observations'>;
export type AdditionalContactReview=Omit<FieldReview,'action'|'reason'>&{
 action:'keep'|'review';reason:FieldReview['reason']|'contact_review_required';scope:'candidate_only';
};
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);

/** Only inline ContactPoint nodes with an explicit, closed role vocabulary.
 * No positional inference, links, remote @id resolution, emergency role,
 * message text or generic/mobile-number heuristics. */
export function extractAdditionalContacts(raw:unknown):AdditionalContact[]{
 const points=Array.isArray(raw)?raw:[raw];
 if(points.length>16)return [];
 const result:AdditionalContact[]=[];
 for(const p of points){
  if(!object(p)||!['ContactPoint','https://schema.org/ContactPoint','http://schema.org/ContactPoint'].includes(String(typeof p['@type']==='string'?p['@type']:''))||
   typeof p.contactType!=='string'||p.contactType.length>40||/[\u0000-\u001f\u007f]/.test(p.contactType))continue;
  const role=p.contactType.trim().normalize('NFC').toLowerCase();
  const field=role==='whatsapp'?'whatsapp': ['secondary telephone','teléfono secundario','telefono secundario'].includes(role)?'telefono2':null;
  if(!field)continue;
  const value=canonicalFieldValue(field,p.telephone);
  if(value!==null&&!result.some(c=>c.field===field&&c.value===value))result.push({field,value});
 }
 return result;
}

/** Candidates are never confirmed contacts. Require every contributing record
 * to match independently without any phone anchor, even for preservation. */
export function reconcileAdditionalContact(field:AdditionalContactField,target:string,baseline:AdditionalContactBaseline,
 candidates:readonly AdditionalContactCandidate[],identity:IdentityContext):AdditionalContactReview{
 const canon=(v:FieldReviewInput['current'])=>canonicalFieldValue(field,v)??v;
 const observations=[];
 for(const c of candidates){
  if(c.field!==field)continue;
  const value=canonicalFieldValue(field,c.value);
  if(value===null)continue;
  const observed=identity.bySource.get(c.sourceId);
  if(!observed||resolveBranchIdentity(target,identity.catalog,{...observed,phones:undefined}).status!=='matched')
   return {current:baseline.current,action:'review',reason:'identity_unresolved',candidates:[],scope:'candidate_only'};
  observations.push({value,scope:'branch' as const,state:'reported' as const,sourceId:c.sourceId});
 }
 const d=planFieldReview({...baseline,current:canon(baseline.current),retiredValues:baseline.retiredValues?.map(canon),observations},
  value=>value,value=>fieldRetirementKey(field,value)??value);
 return {current:baseline.current,action:d.action==='propose'?'review':d.action,reason:d.action==='propose'?'contact_review_required':d.reason,candidates:d.candidates,scope:'candidate_only'};
}
