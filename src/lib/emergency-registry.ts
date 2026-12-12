/**
 * Entrega 4 · lectura del registro canónico de evidencia de urgencias
 * (`research/emergency-access-evidence.json`, #43) para las superficies públicas.
 *
 * Solo el servidor lo usa (build de Astro). El navegador recibe el código compacto de
 * `data-emergency` y decide con `availability.ts`.
 */
import registryJson from '../../research/emergency-access-evidence.json' with { type: 'json' };
import { evidenceRegistrySchema, resolveEmergencyAccess, toEmergencyCode, type EmergencyAccess, type EvidenceRecord, type EvidenceRegistry } from './emergency-access.ts';
import { encodeEmergency } from './availability.ts';
import { parseLegacySchedule } from './schedule.ts';

let cached: Map<string, EvidenceRecord> | null = null;

export function loadRegistry(raw: unknown = registryJson): Map<string, EvidenceRecord> {
  const parsed: EvidenceRegistry = evidenceRegistrySchema.parse(raw);
  return new Map(parsed.records.map(r => [r.slug, r]));
}

function registry(): Map<string, EvidenceRecord> {
  return cached ??= loadRegistry();
}

export interface ClinicEmergencyInput {
  slug: string;
  horarioTexto: string;
  /** Marca heredada de la ficha: solo indica que la sede anuncia urgencias, nunca las confirma. */
  emergencias24h: boolean;
}

/** La ficha anuncia urgencias o guardia: hay algo que rotular, aunque esté por confirmar. */
export function declaresEmergency(clinic: ClinicEmergencyInput): boolean {
  const parsed = parseLegacySchedule(clinic.horarioTexto ?? '');
  return clinic.emergencias24h === true || (parsed.status !== 'invalid' && parsed.claims.length > 0);
}

export function emergencyAccessFor(clinic: ClinicEmergencyInput, now = new Date(), records = registry()): EmergencyAccess {
  return resolveEmergencyAccess({ schedule: null, declared: declaresEmergency(clinic), evidence: records.get(clinic.slug) ?? null, now });
}

/** Valor de `data-emergency` para el HTML. */
export function emergencyAttrFor(clinic: ClinicEmergencyInput, now = new Date(), records = registry()): string {
  return encodeEmergency(toEmergencyCode(emergencyAccessFor(clinic, now, records), declaresEmergency(clinic)));
}
