import { type Evidence, type EvidenceFact } from '../../src/lib/clinic-evidence.ts';
import { planFieldReview, type Observation, type FieldValue, type FieldReview, type FieldReviewInput } from './field-review.ts';
import { canonicalFieldValue, fieldComparisonKey, fieldRetirementKey, identityFields, isReviewableField, maxObservationDays } from './field-values.ts';
import { resolveBranchIdentity, type IdentityContext } from './branch-identity.ts';

/** Candidate extraction only; self-asserted branch scope is not independent identity proof.
 * Consumer must use reviewEvidenceField for all decisions. */
function collectObservations(evidence: Evidence | null, field: string, now: Date): Observation[] {
  if (!evidence || evidence.schemaVersion !== 2 || !Number.isFinite(now.getTime()) || !isReviewableField(field)) return [];
  const byId = new Map(evidence.sources.map(s => [s.id,s]));
  const current = now.getTime();
  const documentAt=Date.parse(evidence.observedAt);
  if (documentAt > current) return [];
  const today = new Date(current-6*3600_000).toISOString().slice(0,10);
  const maxAge = maxObservationDays(field)*86_400_000;
  const valid = (f: EvidenceFact) => f.field===field &&
    (f.status==='reported' || f.status==='confirmed' || f.status==='under_review' || f.status==='new') &&
    Date.parse(f.observedAt)<=documentAt && current-Date.parse(f.observedAt)<maxAge && f.reviewBy>=today &&
    (!f.effectiveFrom || Date.parse(f.effectiveFrom)<=current) &&
    (!f.effectiveUntil || Date.parse(f.effectiveUntil)>current);
  const observations: Observation[]=[];
  for(const fact of evidence.facts.filter(valid)) {
    const value=canonicalFieldValue(field,fact.value);
    if(value===null) continue;
    for(const id of fact.sources) {
      const s=byId.get(id);
      if(!s || s.kind==='legacy' || s.scope!=='branch' || s.branchSlug!==evidence.slug ||
        s.reuse!=='public_fact' || s.access!=='available' || !s.provenanceId) continue;
      const consulted=Date.parse(s.consultedAt);
      if(consulted>Date.parse(fact.observedAt) || current-consulted>=maxAge ||
        (s.publishedAt && Date.parse(s.publishedAt)>consulted)) continue;
      observations.push({value,scope:'branch',state:'reported',sourceId:s.provenanceId,sourceRecordId:s.id});
    }
  }
  return observations;
}
export function candidateObservations(evidence: Evidence | null, field: string, now: Date): Observation[] {
  const observations=collectObservations(evidence,field,now);
  return observations.filter((o,i)=>observations.findIndex(x=>x.sourceId===o.sourceId && x.value===o.value)===i);
}

/** No automatic identity changes or urgency decisions. Preserve original values in
 * the decision output, using canonical values only for equivalence and retirement. */
export function reviewEvidenceField(evidence: Evidence | null, field: string, now: Date,
  input: Omit<FieldReviewInput,'observations'>, identity?: IdentityContext): FieldReview {
  if(!isReviewableField(field)) return {action:'keep',current:input.current,candidates:[],reason:'no_usable_evidence'};
  const observations = collectObservations(evidence,field,now);
  const review = (reason: FieldReview['reason']): FieldReview => ({
    action:'review',current:input.current,candidates:[...new Set(observations.map(o=>o.value))],reason
  });
  const retired: FieldValue[] = [...(input.retiredValues??[])];
  if(evidence?.schemaVersion===1 && evidence.conflicts.some(c=>c.field===field)) return review('conflict');
  if(evidence?.schemaVersion===2) {
    if(evidence.conflicts.some(c=>c.field===field && c.status==='open') ||
      evidence.facts.some(f=>f.field===field && f.status==='conflicted')) return review('conflict');
    if(evidence.checks.some(c=>c.outcome==='closed_permanently'||c.outcome==='closed_temporarily')) return review('closure_reported');
    // Discrepancies without an explicit field are not silently ignored.
    if(evidence.checks.some(c=>c.outcome==='discrepancy')) return review('conflict');
    if(evidence.pending.some(p=>p.field===field || p.field.startsWith(field+'.') || field.startsWith(p.field+'.'))) return review('pending_review');
    for(const f of evidence.facts) if(f.field===field && (f.status==='rejected'||f.status==='expired')) {
      // A looser historical notation still retires the value; the retirement
      // key decides equivalence, so keep a bounded raw string when strict parsing fails.
      const v=canonicalFieldValue(field,f.value)??(typeof f.value==='string'&&f.value.length<=2048?f.value:null);
      if(v!==null) retired.push(v);
    }
  }
  const canon=(value: FieldValue): FieldValue=>canonicalFieldValue(field,value)??value;
  const key=(value:FieldValue)=>fieldComparisonKey(field,value)??value;
  const retirementKey=(value:FieldValue)=>fieldRetirementKey(field,value)??value;
  const decision=planFieldReview({...input,current:canon(input.current),
    retiredValues:retired.map(canon),protectedDecision:input.protectedDecision||identityFields.includes(field),observations},key,retirementKey);
  // Evidence cannot authorize itself. Check every contributing provenance ID
  // against independent caller-supplied observations before proposing a change.
  if(decision.action==='propose' && (!identity || !evidence || observations.some(o=>{
    const observed=o.sourceRecordId && identity.bySource.get(o.sourceRecordId);
    if (!observed) return true;
    // The field under review cannot serve as its own corroborating anchor.
    const independent={...observed};
    if(['telefono1','telefono2','whatsapp'].includes(field)) delete independent.phones;
    if(['web','facebook','instagram'].includes(field)) delete independent.branchUrl;
    return resolveBranchIdentity(evidence.slug,identity.catalog,independent).status!=='matched';
  }))) return {action:'review',current:input.current,candidates:[],reason:'identity_unresolved'};
  return {...decision,current:input.current};
}
