/**
 * Entrega 4 · migración del legado de urgencias al registro de evidencia (#41, #43).
 *
 *   node scripts/clinics/emergency-migration.ts --policy estricta|llamadas [--check]
 *
 * Escribe, de forma reproducible e idempotente:
 *   research/emergency-access-evidence.json   registro canónico de evidencia (una entrada por sede que anuncia urgencias)
 *   research/emergency-access-migration.json  inventario de migración con huellas SHA-256 de ficha y evidencia
 * Con --check no escribe: falla si los archivos no coinciden con lo que generaría (ficha o evidencia cambiada).
 *
 * Políticas (decisión pendiente del dueño, ver docs/coordinacion/DECISIONES.md):
 *   estricta  ninguna evidencia heredada confirma; todo lo anterior al piloto queda reportado o por confirmar.
 *   llamadas  una llamada o confirmación directa registrada en la ficha confirma «24/7 por llamada»
 *             (Llama antes de ir) durante 365 días desde la fecha registrada. Falta confirmar la
 *             admisión sin cita, así que nada se migra como presencial.
 * La categoría histórica nunca decide: solo se copia al inventario como contexto administrativo.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseFrontmatter } from 'astro/markdown';
import { evidenceRegistrySchema, type EvidenceRecord, type EvidenceSource } from '../../src/lib/emergency-access.ts';
import { declaresEmergency } from '../../src/lib/emergency-registry.ts';

const CLINICS_DIR = 'src/content/clinicas';
export const EVIDENCE_PATH = 'research/emergency-access-evidence.json';
export const MIGRATION_PATH = 'research/emergency-access-migration.json';
export type Policy = 'estricta' | 'llamadas';

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const DIRECT = /llamada|auditor[ií]a telef[oó]nica|confirmaci[oó]n directa/i;
// Los teléfonos viven en la ficha, no en el registro de evidencia (gate check:no-google-content).
const cleanRef = (raw: string) => raw.replace(/(?:\+?506[\s-]?)?\b\d{4}[\s-]?\d{4}\b/g, '[teléfono de la ficha]').slice(0, 500);

/** Fuentes que la ficha registra, sin copiar datos privados. Solo las URL son citables como públicas. */
function sourcesFor(data: Record<string, any>): EvidenceSource[] {
  const raw = String(data.verification_source ?? '').trim();
  const observedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(data.last_verified ?? '')) ? String(data.last_verified) : undefined;
  const sources: EvidenceSource[] = [];
  if (!raw) return sources;
  const url = /(https?:\/\/[^\s)]+|[a-z0-9.-]+\.(?:com|cr|net|org)\/[^\s)]*)/i.exec(raw)?.[1];
  if (DIRECT.test(raw)) sources.push({ kind: 'direct_confirmation', reference: cleanRef(raw), ...(observedAt ? { observedAt } : {}) });
  else if (url) sources.push({ kind: /facebook|instagram/i.test(url) ? 'official_social' : /voofla|directorio/i.test(url) ? 'directory' : 'official_site', reference: url, ...(observedAt ? { observedAt } : {}) });
  else sources.push({ kind: 'legacy_record', reference: cleanRef(raw), ...(observedAt ? { observedAt } : {}) });
  return sources;
}

/** Hechos históricos conocidos que no deben volver a decidir (casos de regresión del plan). */
const SUPERSEDED: Record<string, EvidenceSource[]> = {
  'hospital-vet-medical-care-heredia': [{
    kind: 'directory', reference: 'Fuentes públicas antiguas con L-D 9am-9pm, anteriores a la confirmación del hospital del 1 sep 2026',
    discarded: 'superseded', claims: 'regular_hours',
  }],
};

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function buildRecord(slug: string, data: Record<string, any>, policy: Policy): EvidenceRecord {
  const sources = [...sourcesFor(data), ...(SUPERSEDED[slug] ?? [])];
  const direct = sources.find(s => s.kind === 'direct_confirmation' && !s.discarded);
  const reviewedAt = direct?.observedAt ?? null;
  const confirmable = policy === 'llamadas' && direct !== undefined && reviewedAt !== null && data.emergencias24h === true;
  return {
    slug,
    proposedMode: confirmable || data.emergencias24h === true ? 'after_hours_call' : 'unknown',
    status: confirmable ? 'confirmed' : sources.some(s => !s.discarded && s.kind !== 'legacy_record') ? 'reported' : 'new',
    sources,
    reviewedAt,
    expiresAt: confirmable && reviewedAt ? addDays(reviewedAt, 365) : null,
    evidenceRefs: [`src/content/clinicas/${slug}.md#verification_source`],
    conflicts: [],
    reviewer: 'migración entrega 4',
    decision: confirmable
      ? `Política «llamadas»: confirmación directa registrada el ${reviewedAt}; 24/7 por llamada hasta confirmar admisión sin cita en el piloto.`
      : `Política «${policy}»: sin confirmación vigente; pendiente del piloto de 42.`,
    capabilities: { overnightDoctor: null, walkIns: null, channel: confirmable ? 'call' : null },
  };
}

export function buildAll(policy: Policy) {
  const files = readdirSync(CLINICS_DIR).filter(f => f.endsWith('.md')).sort();
  const records: EvidenceRecord[] = [];
  const entries: Record<string, unknown>[] = [];
  for (const file of files) {
    const bytes = readFileSync(`${CLINICS_DIR}/${file}`);
    const data = parseFrontmatter(bytes.toString('utf8')).frontmatter as Record<string, any>;
    const slug = String(data.slug ?? file.replace(/\.md$/, ''));
    if (!declaresEmergency({ slug, horarioTexto: String(data.horarioTexto ?? ''), emergencias24h: data.emergencias24h === true })) continue;
    const record = buildRecord(slug, data, policy);
    records.push(record);
    entries.push({
      slug, legacyTier: data.emergency_tier ?? null, proposedMode: record.proposedMode, status: record.status,
      evidenceRefs: record.evidenceRefs, reviewedAt: record.reviewedAt, reviewer: record.reviewer, decision: record.decision,
      sourceHashMarkdown: sha256(bytes), sourceHashEvidence: sha256(JSON.stringify(record)), evidenceVersion: 1, hashAlgorithm: 'SHA-256',
    });
  }
  const registry = evidenceRegistrySchema.parse({ schemaVersion: 1, records });
  return {
    evidence: `${JSON.stringify(registry, null, 2)}\n`,
    migration: `${JSON.stringify({ schemaVersion: 1, policy, entries }, null, 2)}\n`,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const policy = args[args.indexOf('--policy') + 1] as Policy;
  if (!args.includes('--policy') || !['estricta', 'llamadas'].includes(policy)) {
    console.error('Uso: node scripts/clinics/emergency-migration.ts --policy estricta|llamadas [--check]');
    process.exit(2);
  }
  const out = buildAll(policy);
  if (args.includes('--check')) {
    const stale = [[EVIDENCE_PATH, out.evidence], [MIGRATION_PATH, out.migration]].filter(([p, c]) => {
      try { return readFileSync(p, 'utf8') !== c; } catch { return true; }
    });
    if (stale.length) { console.error(`Migración desactualizada: ${stale.map(s => s[0]).join(', ')}. Una ficha o su evidencia cambió: revisar y regenerar.`); process.exit(1); }
    console.log('Migración de urgencias al día.');
  } else {
    writeFileSync(EVIDENCE_PATH, out.evidence);
    writeFileSync(MIGRATION_PATH, out.migration);
    console.log(`Escritos ${EVIDENCE_PATH} y ${MIGRATION_PATH} (política «${policy}»).`);
  }
}
