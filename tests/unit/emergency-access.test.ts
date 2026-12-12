import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { parseFrontmatter } from 'astro/markdown';
import { resolveEmergencyAccess, toEmergencyCode, evidenceRegistrySchema, type EvidenceRecord } from '../../src/lib/emergency-access.ts';
import { compareSos, encodeEmergency, parseEmergencyAttr, projectAvailability, CALL_FIRST, EMERGENCY_UNKNOWN } from '../../src/lib/availability.ts';
import { declaresEmergency, emergencyAttrFor, loadRegistry } from '../../src/lib/emergency-registry.ts';

// Instantes en hora de Costa Rica (UTC-6). 2026-12-11 es viernes.
const FRI_22 = new Date('2026-12-12T04:00:00Z');
const SAT_02 = new Date('2026-12-12T08:00:00Z');
const FRI_10 = new Date('2026-12-11T16:00:00Z');
const SUN_03 = new Date('2026-12-13T09:00:00Z');

function record(over: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    slug: 'sede-prueba', proposedMode: 'after_hours_call', status: 'confirmed',
    sources: [{ kind: 'direct_confirmation', reference: 'Llamada a recepción', observedAt: '2026-11-01' }],
    reviewedAt: '2026-11-01', expiresAt: '2027-11-01', evidenceRefs: ['research/clinics/sede-prueba.json#urgencias'],
    conflicts: [], reviewer: 'prueba', decision: 'prueba',
    capabilities: { overnightDoctor: null, walkIns: null, channel: 'call' }, ...over,
  };
}
const attrOf = (evidence: EvidenceRecord | null, now = FRI_22, declared = true) =>
  encodeEmergency(toEmergencyCode(resolveEmergencyAccess({ schedule: null, declared, evidence, now }), declared));

test('Gocha: puerta cerrada de noche y guardia telefónica confirmada coexisten', () => {
  const door = '1-6:8.5-18.5'; // L-S 8:30-18:30, domingo sin regla
  const emergency = attrOf(record({ slug: 'veterinaria-gocha-santo-domingo' }));
  assert.equal(emergency, 'c:call@2027-11-01');
  for (const now of [FRI_22, SAT_02, SUN_03]) {
    const a = projectAvailability({ schedule: door, emergency, now });
    assert.equal(a.state, 'OPEN');
    assert.equal(a.via, 'emergency');
    assert.equal(a.instruction, CALL_FIRST);
    assert.equal(a.emergencyLabel, 'Urgencias 24/7 por llamada');
    assert.equal(a.sosOption, true);
  }
  // De día abre por la puerta y la indicación de llamar se conserva.
  const day = projectAvailability({ schedule: door, emergency, now: FRI_10 });
  assert.deepEqual([day.state, day.via, day.instruction], ['OPEN', 'door', CALL_FIRST]);
  // Sin confirmación, el mismo anuncio nunca abre: de noche queda por confirmar y solo como último recurso.
  const reported = projectAvailability({ schedule: `~${door}`, emergency: 'r', now: FRI_22 });
  assert.deepEqual([reported.state, reported.sosOption, reported.sosFallback], ['UNCONFIRMED', false, true]);
});

test('Medical Care: una fuente vieja que reaparece no degrada la confirmación directa vigente', () => {
  const old = { kind: 'directory' as const, reference: 'Horario viejo L-D 9am-9pm', discarded: 'superseded' as const, claims: 'regular_hours' as const };
  const access = resolveEmergencyAccess({ schedule: null, declared: true, evidence: record({ sources: [...record().sources, old] }), now: FRI_22 });
  assert.equal(access.status, 'confirmed');
  assert.equal(access.mode, 'after_hours_call');
  assert.equal(access.source, 'Llamada a recepción');
  // Sin descartarla, la misma fuente es un conflicto real si así se registra: por confirmar, no «cerrada».
  const conflicted = resolveEmergencyAccess({ schedule: null, declared: true, evidence: record({ conflicts: [{ field: 'horario', note: '9-21 vs 24/7', resolved: false }] }), now: FRI_22 });
  assert.deepEqual([conflicted.status, conflicted.label], ['unknown', EMERGENCY_UNKNOWN]);
});

test('presencial 24/7 exige médico nocturno, admisión sin cita, canal y confirmación directa', () => {
  const onsite = (caps: EvidenceRecord['capabilities'], sources = record().sources) =>
    resolveEmergencyAccess({ schedule: null, declared: true, evidence: record({ proposedMode: 'onsite_247', capabilities: caps, sources }), now: FRI_22 });
  assert.equal(onsite({ overnightDoctor: true, walkIns: true, channel: 'walk_in' }).status, 'confirmed');
  assert.equal(onsite({ overnightDoctor: true, walkIns: true, channel: 'walk_in' }).instruction, null);
  assert.equal(onsite({ overnightDoctor: true, walkIns: null, channel: 'walk_in' }).status, 'reported');
  assert.equal(onsite({ overnightDoctor: null, walkIns: true, channel: 'walk_in' }).status, 'reported');
  assert.equal(onsite({ overnightDoctor: true, walkIns: true, channel: 'walk_in' }, [{ kind: 'official_site', reference: 'https://ejemplo.cr/urgencias' }]).status, 'reported');
});

test('estados internos se proyectan a los tres estados públicos (SDD)', () => {
  const status = (over: Partial<EvidenceRecord>) => resolveEmergencyAccess({ schedule: null, declared: true, evidence: record(over), now: FRI_22 }).status;
  for (const s of ['expired', 'conflicted', 'rejected'] as const) assert.equal(status({ status: s }), 'unknown', s);
  for (const s of ['new', 'under_review', 'reported'] as const) assert.equal(status({ status: s }), 'reported', s);
  assert.equal(status({ status: 'reported', sources: [{ kind: 'legacy_record', reference: 'Búsqueda web' }] }), 'unknown');
  assert.equal(status({ expiresAt: '2026-12-10' }), 'unknown');
  assert.equal(status({ reviewedAt: 'ayer' }), 'reported');
  assert.equal(status({ evidenceRefs: [] }), 'reported');
  assert.equal(status({ capabilities: { overnightDoctor: null, walkIns: null, channel: null } }), 'reported');
});

test('matriz de composición: reportado y por confirmar nunca abren ni se promueven', () => {
  const door24 = '24h', doorDay = '0-6:8-20';
  // confirmado + puerta abierta / sin confirmar / cierre temporal
  assert.equal(projectAvailability({ schedule: doorDay, emergency: 'c:call@2027-01-01', now: FRI_10 }).state, 'OPEN');
  assert.equal(projectAvailability({ schedule: '', emergency: 'c:call@2027-01-01', now: FRI_22 }).state, 'OPEN');
  const closed = projectAvailability({ schedule: door24, emergency: 'c:call@2027-01-01', now: FRI_22, temporarilyClosed: true });
  assert.deepEqual([closed.state, closed.sosOption, closed.sosFallback], ['CLOSED', false, false]);
  // reportado
  const rOpen = projectAvailability({ schedule: doorDay, emergency: 'r', now: FRI_10 });
  assert.deepEqual([rOpen.state, rOpen.access, rOpen.instruction], ['OPEN', 'reported', CALL_FIRST]);
  assert.equal(projectAvailability({ schedule: `~${doorDay}`, emergency: 'r', now: FRI_22 }).state, 'UNCONFIRMED');
  assert.equal(projectAvailability({ schedule: doorDay, emergency: 'r', now: FRI_22 }).state, 'CLOSED');
  // por confirmar: un horario de puerta 24 h abre por horario, sin sello de urgencia confirmada
  const u24 = projectAvailability({ schedule: door24, emergency: 'u', now: SAT_02 });
  assert.deepEqual([u24.state, u24.via, u24.access, u24.emergencyLabel], ['OPEN', 'door', 'declared', EMERGENCY_UNKNOWN]);
  const uNight = projectAvailability({ schedule: `~${doorDay}`, emergency: 'u', now: SAT_02 });
  assert.deepEqual([uNight.state, uNight.sosOption, uNight.sosFallback], ['UNCONFIRMED', false, true]);
  // Una confirmación vencida se lee como por confirmar, también en el navegador.
  const stale = projectAvailability({ schedule: `~${doorDay}`, emergency: 'c:call@2026-12-10', now: FRI_22 });
  assert.deepEqual([stale.state, stale.access], ['UNCONFIRMED', 'declared']);
  // Un código ilegible nunca abre.
  assert.equal(parseEmergencyAttr('c:call@mañana'), null);
  assert.equal(projectAvailability({ schedule: '', emergency: 'c:call@mañana', now: FRI_22 }).state, 'UNCONFIRMED');
});

test('SOS: gana la opción actual más cercana; sin opción, el último recurso rotulado', () => {
  const cand = (schedule: string, emergency: string, distanceKm: number, now = FRI_22) => ({ availability: projectAvailability({ schedule, emergency, now }), distanceKm, hasPhone: true });
  const near247 = cand('', 'c:call@2027-01-01', 5);
  const nearDeclared = cand('~0-6:8-20', 'u', 1);
  const farDoor = cand('24h', '', 9);
  const sorted = [farDoor, nearDeclared, near247].sort(compareSos);
  assert.deepEqual(sorted.map(c => c.distanceKm), [5, 9, 1]);
  // De día, una clínica abierta por horario más cercana gana a un 24/7 lejano: no hay preferencia por categoría.
  const day = [cand('', 'c:call@2027-01-01', 4, FRI_10), cand('0-6:8-20', '', 1, FRI_10)].sort(compareSos);
  assert.equal(day[0].distanceKm, 1);
});

test('registro canónico versionado: válido y una entrada por cada sede que anuncia urgencias', () => {
  const raw = JSON.parse(readFileSync('research/emergency-access-evidence.json', 'utf8'));
  const registry = loadRegistry(evidenceRegistrySchema.parse(raw));
  const dir = 'src/content/clinicas';
  for (const file of readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const d = parseFrontmatter(readFileSync(`${dir}/${file}`, 'utf8')).frontmatter as Record<string, any>;
    const clinic = { slug: String(d.slug), horarioTexto: String(d.horarioTexto ?? ''), emergencias24h: d.emergencias24h === true };
    if (declaresEmergency(clinic)) assert.ok(registry.has(clinic.slug), `${clinic.slug} sin entrada en el registro`);
    // Ninguna entrada se resuelve leyendo la categoría histórica: el resolver no la recibe.
    assert.match(emergencyAttrFor(clinic, FRI_22, registry), /^(|u|r|c:(onsite|call|mobile|window)@\d{4}-\d{2}-\d{2})$/);
  }
});
