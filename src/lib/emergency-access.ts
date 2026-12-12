/**
 * Entrega 4 · resolver único de urgencias (#39, SDD aprobado de la retirada de categorías públicas, en docs/).
 *
 * `resolveEmergencyAccess` decide la modalidad y el estado público de urgencias de una sede a
 * partir de su horario de urgencias, sus capacidades, la evidencia y el reloj. No lee la
 * categoría histórica ni el booleano `emergencias24h`: ninguno de los dos prueba nada.
 * Su salida se codifica para el HTML con `toEmergencyAttr` y la lee la proyección de
 * `availability.ts`, la misma en todas las superficies.
 */
import { z } from 'zod';
import type { ScheduleV1 } from './clinic-schema.ts';
import { costaRicaDate, type EmergencyCode } from './availability.ts';

export const EMERGENCY_MODES = ['onsite_247', 'after_hours_call', 'mobile_after_hours', 'limited_window', 'regular_hours', 'unknown'] as const;
export type EmergencyMode = typeof EMERGENCY_MODES[number];
export type EmergencyAccessStatus = 'confirmed' | 'reported' | 'unknown';
export const EVIDENCE_STATUSES = ['new', 'under_review', 'reported', 'confirmed', 'expired', 'conflicted', 'rejected'] as const;
export type EvidenceStatus = typeof EVIDENCE_STATUSES[number];

const isoDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const evidenceSourceSchema = z.strictObject({
  /** Cómo se obtuvo: confirmación directa de la sede o una fuente pública. */
  kind: z.enum(['direct_confirmation', 'official_site', 'official_social', 'directory', 'user_report', 'legacy_record']),
  /** Referencia pública citable (URL o descripción sin datos privados). */
  reference: z.string().trim().min(1).max(500),
  observedAt: isoDate.optional(),
  /** Descartada o superada: se conserva la trazabilidad, no cuenta para decidir. */
  discarded: z.enum(['superseded', 'rejected']).optional(),
  /** Qué afirma la fuente sobre la modalidad. */
  claims: z.enum(EMERGENCY_MODES).optional(),
});
export type EvidenceSource = z.output<typeof evidenceSourceSchema>;

export const evidenceConflictSchema = z.strictObject({
  field: z.string().trim().min(1).max(80),
  note: z.string().trim().min(1).max(500),
  resolved: z.boolean().default(false),
});
export type EvidenceConflict = z.output<typeof evidenceConflictSchema>;

export const evidenceRecordSchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  proposedMode: z.enum(EMERGENCY_MODES),
  status: z.enum(EVIDENCE_STATUSES),
  sources: z.array(evidenceSourceSchema).max(20),
  reviewedAt: isoDate.nullable(),
  expiresAt: z.iso.date().nullable(),
  evidenceRefs: z.array(z.string().trim().min(1).max(200)).max(20),
  conflicts: z.array(evidenceConflictSchema).max(20).default([]),
  reviewer: z.string().trim().max(80).nullable(),
  decision: z.string().trim().max(1000).nullable(),
  /** Capacidades con respaldo propio. `null` = sin confirmar (nunca «no»). */
  capabilities: z.strictObject({
    overnightDoctor: z.boolean().nullable(),
    walkIns: z.boolean().nullable(),
    channel: z.enum(['call', 'walk_in']).nullable(),
  }),
});
export type EvidenceRecord = z.output<typeof evidenceRecordSchema>;

export const evidenceRegistrySchema = z.strictObject({
  schemaVersion: z.literal(1),
  records: z.array(evidenceRecordSchema),
}).superRefine(({ records }, ctx) => {
  const seen = new Set<string>();
  for (const [i, r] of records.entries()) {
    if (seen.has(r.slug)) ctx.addIssue({ code: 'custom', message: `Sede duplicada: ${r.slug}`, path: ['records', i, 'slug'] });
    seen.add(r.slug);
  }
});
export type EvidenceRegistry = z.output<typeof evidenceRegistrySchema>;

export interface EmergencyAccess {
  mode: EmergencyMode;
  status: EmergencyAccessStatus;
  label: string;
  instruction: string | null;
  source: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  evidenceRefs: string[];
}

export interface ResolveInput {
  /** Horario aplicable a urgencias, si se conoce por separado del de consulta. */
  schedule: ScheduleV1 | null;
  /** La sede anuncia urgencias en su ficha (texto heredado). Solo decide si hay algo que rotular. */
  declared: boolean;
  evidence: EvidenceRecord | null;
  now: Date;
}

const LABELS: Record<EmergencyMode, string> = {
  onsite_247: 'Urgencias 24/7 en el lugar',
  after_hours_call: 'Urgencias 24/7 por llamada',
  mobile_after_hours: 'Atención móvil fuera de horario',
  limited_window: 'Urgencias en horario limitado',
  regular_hours: 'Urgencias en horario de consulta',
  unknown: 'Disponibilidad de urgencias por confirmar',
};

const allDay = (s: ScheduleV1 | null) => !!s && s.days.every(d => d.kind === 'open' && d.intervals.length === 1 && d.intervals[0].start === 0 && d.intervals[0].end === 1440)
  && s.exceptions.every(e => e.day.kind === 'open' && e.day.intervals.length === 1 && e.day.intervals[0].start === 0 && e.day.intervals[0].end === 1440);

function out(mode: EmergencyMode, status: EmergencyAccessStatus, evidence: EvidenceRecord | null, source: EvidenceSource | null): EmergencyAccess {
  const effective = status === 'unknown' ? 'unknown' : mode;
  return {
    mode: effective,
    status,
    label: status === 'reported' ? 'Urgencias reportadas; confirma por teléfono' : LABELS[effective],
    instruction: effective === 'onsite_247' && status === 'confirmed' ? null : 'Llama antes de ir',
    source: source?.reference ?? null,
    reviewedAt: evidence?.reviewedAt ?? null,
    expiresAt: evidence?.expiresAt ?? null,
    evidenceRefs: evidence?.evidenceRefs ?? [],
  };
}

/** Requisitos de cada modalidad para poder darla por confirmada. */
function meetsMode(mode: EmergencyMode, evidence: EvidenceRecord, schedule: ScheduleV1 | null, direct: boolean): boolean {
  const c = evidence.capabilities;
  switch (mode) {
    case 'onsite_247':
      return direct && c.overnightDoctor === true && c.walkIns === true && c.channel !== null && (schedule === null || allDay(schedule));
    case 'after_hours_call':
      return direct && c.channel === 'call';
    case 'mobile_after_hours':
    case 'limited_window':
      return direct && c.channel !== null;
    case 'regular_hours':
      return true;
    default:
      return false;
  }
}

export function resolveEmergencyAccess({ schedule, declared, evidence, now }: ResolveInput): EmergencyAccess {
  if (!evidence) return declared ? out('unknown', 'unknown', null, null) : { ...out('unknown', 'unknown', null, null), label: '', instruction: null };
  // 1. Fuentes descartadas o superadas no cuentan; su reaparición no es conflicto.
  const applicable = evidence.sources.filter(s => !s.discarded);
  const direct = applicable.find(s => s.kind === 'direct_confirmation') ?? null;
  const publicSource = applicable.find(s => s.kind !== 'direct_confirmation' && s.kind !== 'legacy_record') ?? direct;
  const today = costaRicaDate(now);
  const reviewedOk = evidence.reviewedAt !== null && !Number.isNaN(Date.parse(evidence.reviewedAt));
  const expired = evidence.expiresAt !== null && today > evidence.expiresAt;
  // 2. Conflicto real, rechazo, vencimiento o datos inválidos: por confirmar.
  if (['expired', 'conflicted', 'rejected'].includes(evidence.status) || expired || evidence.conflicts.some(c => !c.resolved)) {
    return out('unknown', 'unknown', evidence, null);
  }
  // 3. Afirmación pública con respaldo insuficiente: reportada.
  const reported = () => publicSource ? out(evidence.proposedMode, 'reported', evidence, publicSource) : out('unknown', 'unknown', evidence, null);
  if (evidence.status !== 'confirmed') return reported();
  // 4. Confirmada solo si cumple todos los requisitos de su modalidad.
  if (!reviewedOk || evidence.expiresAt === null || evidence.evidenceRefs.length === 0) return reported();
  if (!meetsMode(evidence.proposedMode, evidence, schedule, direct !== null)) return reported();
  return out(evidence.proposedMode, 'confirmed', evidence, direct ?? publicSource);
}

/** Código compacto para `data-emergency` (ver `availability.ts`). */
export function toEmergencyCode(access: EmergencyAccess, declared: boolean): EmergencyCode {
  if (access.status === 'confirmed' && access.expiresAt) {
    const mode = access.mode === 'onsite_247' ? 'onsite' : access.mode === 'after_hours_call' ? 'call'
      : access.mode === 'mobile_after_hours' ? 'mobile' : access.mode === 'limited_window' ? 'window' : null;
    if (mode) return { kind: 'confirmed', mode, until: access.expiresAt };
  }
  if (access.status === 'reported') return { kind: 'reported' };
  return declared || access.evidenceRefs.length ? { kind: 'unknown' } : { kind: 'none' };
}
