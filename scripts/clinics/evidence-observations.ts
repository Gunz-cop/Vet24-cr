import { type Evidence, type EvidenceFact } from '../../src/lib/clinic-evidence.ts';
import type { Observation, FieldValue } from './field-review.ts';

/** This intentionally does not derive verification flags or urgency status.
 * Old v2 sources without scope/reuse/access are not promoted. A sidecar is
 * data, not authority to assert direct review or permission to publish. */
export function candidateObservations(evidence: Evidence | null, field: string, now: Date): Observation[] {
  if (!evidence || evidence.schemaVersion !== 2 || !Number.isFinite(now.getTime())) return [];
  // Public emergency decisions belong to the separate canonical #46 contract.
  if (!['web','facebook','instagram','telefono1','telefono2','whatsapp','nombre','direccion','zona','provincia'].includes(field)) return [];
  const byId = new Map(evidence.sources.map(s => [s.id,s]));
  const current = now.getTime();
  const today = new Date(current-6*3600_000).toISOString().slice(0,10);
  const valid = (f: EvidenceFact) => f.field===field &&
    (f.status==='reported' || f.status==='confirmed' || f.status==='under_review' || f.status==='new') &&
    Date.parse(f.observedAt)<=current && f.reviewBy>=today &&
    (!f.effectiveFrom || Date.parse(f.effectiveFrom)<=current) &&
    (!f.effectiveUntil || Date.parse(f.effectiveUntil)>current);
  const observations: Observation[]=[];
  for(const fact of evidence.facts.filter(valid)) {
    // Only typed scalar candidates in this increment, never arbitrary objects.
    if (typeof fact.value!=='string' || !fact.value.trim()) continue;
    for(const id of fact.sources) {
      const s=byId.get(id);
      if(!s || s.kind==='legacy' || s.scope!=='branch' || s.branchSlug!==evidence.slug ||
        s.reuse!=='public_fact' || s.access!=='available' || !s.provenanceId ||
        Date.parse(s.consultedAt)>current || (s.publishedAt && Date.parse(s.publishedAt)>current)) continue;
      observations.push({value:fact.value as FieldValue,scope:'branch',state:'reported',sourceId:s.provenanceId});
    }
  }
  // Syndicated copies of the same value/provenance are one observation.
  return observations.filter((o,i)=>observations.findIndex(x=>x.sourceId===o.sourceId && x.value===o.value)===i);
}
