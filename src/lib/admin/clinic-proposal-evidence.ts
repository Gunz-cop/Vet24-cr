import { clinicSchema } from '../clinic-schema.ts';
import { evidenceV2Schema, isCurrentConfirmed, parseEvidence, type Evidence, type EvidenceV2 } from '../clinic-evidence.ts';

const REVIEW_FIELDS = ['web', 'facebook', 'instagram', 'horarioTexto', 'schedule_v1', 'telefono1', 'telefono2', 'whatsapp'] as const;
const PHONE_FIELDS = new Set(['telefono1', 'telefono2', 'whatsapp']);
const ALIASES: Record<string, string> = { horario: 'horarioTexto', address: 'direccion' };
const CANONICAL_EMERGENCY_FIELDS = new Set(['emergencyAccess', 'emergency_access', 'emergency_tier', 'emergency_verified', 'emergencias24h']);
const PRIVATE_FIELD = /^(?:reporter|informante|reportante|personal|private|privado|attachment|adjunto|email|correo|contactName|contactPhone)/i;
const EMAIL = /[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i;
const PHONE = /(?<![\d.])(?:\+?506[\s-]?)?[245678]\d{3}[\s.-]?\d{4}(?![\d.])/;
const COMMERCIAL_NUMBER = /^(?:[245678]\d{3}-?\d{4}|800-\d{3}-\d{4})$/;
const PRIVATE_LABEL = /(?:reporter|informante|reportante|contacto privado)\s*[:=]/i;

export function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameValue(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

export function toEvidenceV2(evidence: Evidence | null, slug: string, observedAt: string): EvidenceV2 {
  if (evidence?.schemaVersion === 2) return structuredClone(evidence);
  const legacy = evidence?.schemaVersion === 1 ? evidence : null;
  const legacyDate = legacy?.observedAt ? new Date(legacy.observedAt).toISOString() : observedAt;
  const sources: EvidenceV2['sources'] = (legacy?.fuentes ?? []).map((source, index) => ({
    id: `v1-${index}`, kind: 'legacy', url: source.url, method: 'motor',
    consultedAt: source.consultedAt ? new Date(source.consultedAt).toISOString() : legacyDate,
    ...(source.publishedAt && { publishedAt: new Date(source.publishedAt).toISOString() }),
    capturedBy: 'operator', reuse: 'link_only',
  }));
  function refs(references: number[]) {
    if (references.length) return references.map((index) => `v1-${index}`);
    if (!sources.some(({ id }) => id === 'v1-unattributed')) {
      sources.push({ id: 'v1-unattributed', kind: 'legacy', method: 'motor', consultedAt: legacyDate, capturedBy: 'operator', reuse: 'private_reference' });
    }
    return ['v1-unattributed'];
  }
  const facts: EvidenceV2['facts'] = (legacy?.facts ?? []).map((fact) => ({
    field: ALIASES[fact.field] ?? fact.field, value: fact.value, status: 'under_review',
    confidence: fact.confidence, sources: refs(fact.references), observedAt: legacyDate, reviewBy: legacyDate.slice(0, 10),
  }));
  const conflicts: EvidenceV2['conflicts'] = (legacy?.conflicts ?? []).map((conflict) => ({
    field: ALIASES[conflict.field] ?? conflict.field, values: conflict.values, sources: refs(conflict.references),
    status: 'open', ...(conflict.resolution.trim() && { resolution: conflict.resolution }),
  }));
  return { schemaVersion: 2, slug, observedAt, identity: {}, sources, facts, conflicts, checks: [], pending: [] };
}

export function applyPublicObservation(evidence: EvidenceV2, url: string, fields: Array<{ field: string; value: unknown }>, now: string) {
  let source = evidence.sources.find((item) => item.url === url && item.kind === 'operator_observation' && item.consultedAt === now);
  if (!source) {
    let index = evidence.sources.length;
    while (evidence.sources.some(({ id }) => id === `obs-${index}`)) index += 1;
    source = { id: `obs-${index}`, kind: 'operator_observation', url, method: 'navegador_dueno', consultedAt: now, capturedBy: 'operator', reuse: 'link_only' };
    evidence.sources.push(source);
  }
  evidence.observedAt = now;
  for (const fact of fields) evidence.facts.push({
    ...fact, status: 'reported', confidence: 'medium', sources: [source.id],
    scope: { service: fact.field === 'schedule_v1' ? 'consulta' : 'general' },
    observedAt: now, validFrom: now, reviewBy: now.slice(0, 10),
  });
  return source.id;
}

export function proposalEvidence(raw: unknown, slug: string, now: string) {
  const parsed = parseEvidence(raw, slug);
  if (!parsed.success) return null;
  const evidence = evidenceV2Schema.safeParse(toEvidenceV2(parsed.data, slug, now));
  return evidence.success ? evidence.data : null;
}

export function clinicChanges(before: Record<string, unknown>, after: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => !sameValue(before[key], value)));
}

/** Require support for the exact proposed value, for this branch and operating period. */
export function fieldsRequiringReview(changes: Record<string, unknown>, evidence: EvidenceV2, now: Date) {
  const fields = REVIEW_FIELDS.filter((field) => Object.hasOwn(changes, field) && changes[field] !== ''
    && !(field === 'horarioTexto' && Object.hasOwn(changes, 'schedule_v1')));
  const sources = new Map(evidence.sources.map((source) => [source.id, source]));
  return fields.filter((field) => {
    if (evidence.conflicts.some((conflict) => conflict.status === 'open' && (conflict.field === field || conflict.field.startsWith(`${field}.`)))) return true;
    if (evidence.facts.some((fact) => fact.status === 'conflicted' && (fact.field === field || fact.field.startsWith(`${field}.`)))) return true;
    return !evidence.facts.some((fact) => fact.field === field
      && !fact.scope?.species?.length
      && (field !== 'schedule_v1' && field !== 'horarioTexto' || !fact.scope?.service || fact.scope.service === 'consulta')
      && sameValue(fact.value, changes[field]) && isCurrentConfirmed(fact, now)
      && fact.sources.some((id) => {
        const source = sources.get(id);
        const original = source?.originId ? sources.get(source.originId) : source;
        return original?.reuse === 'public_fact' && !!original.method
          && ['official_site', 'official_social', 'direct_confirmation'].includes(original.kind);
      }));
  });
}

function safeText(value: unknown, allowCommercial = false): boolean {
  if (typeof value === 'string') {
    let decoded: string;
    try { decoded = decodeURIComponent(value); } catch { decoded = value; }
    return !EMAIL.test(decoded) && !PRIVATE_LABEL.test(decoded)
      && (!PHONE.test(decoded) || (allowCommercial && COMMERCIAL_NUMBER.test(decoded)));
  }
  if (Array.isArray(value)) return value.every((item) => safeText(item, allowCommercial));
  if (value && typeof value === 'object') return Object.entries(value).every(([key, item]) =>
    !PRIVATE_FIELD.test(key) && safeText(item));
  return true;
}

/** Private reports are never read by this pipeline; only structured public observations go to Git. */
export function canWriteProposal(changes: Record<string, unknown>, evidence: EvidenceV2, body?: string) {
  if (!Object.entries(changes).every(([field, value]) =>
    Object.hasOwn(clinicSchema.shape, field) && safeText(value, PHONE_FIELDS.has(field)))) return false;
  if (body !== undefined && !safeText(body)) return false;
  const { facts, conflicts, ...metadata } = evidence;
  const safeField = (field: string) => !PRIVATE_FIELD.test(field)
    && !CANONICAL_EMERGENCY_FIELDS.has(field.split('.')[0])
    && (field === 'location' || Object.hasOwn(clinicSchema.shape, field.split('.')[0]));
  return safeText(metadata) && facts.every(({ field, value, ...rest }) =>
    safeField(field) && safeText(rest) && safeText(value, PHONE_FIELDS.has(field)))
    && conflicts.every(({ field, values, ...rest }) =>
      safeField(field) && safeText(rest) && safeText(values, PHONE_FIELDS.has(field)));
}
