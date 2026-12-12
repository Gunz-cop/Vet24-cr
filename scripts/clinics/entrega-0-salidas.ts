// Entrega 0 del plan del motor de fichas: registra, SIN cambiar nada, lo que el
// sistema actual muestra por ficha en instantes fijos de Costa Rica.
// Usa el mismo lector (parseScheduleToRules / parseLegacySchedule) y el mismo
// resolver (evaluateScheduleAttr) que ClinicaCard, FiltrosDashboard y la ficha.
// Las reglas del filtro y del SOS se copian de FiltrosDashboard.astro (citadas abajo).
// Uso: node scripts/clinics/entrega-0-salidas.ts [--md]   (Node 22+, tras npm ci)
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseFrontmatter } from '@astrojs/internal-helpers/frontmatter';
import { clinicSchema } from '../../src/lib/clinic-schema.ts';
import { parseLegacySchedule, parseScheduleToRules } from '../../src/lib/schedule.ts';
import { evaluateScheduleAttr } from '../../src/lib/schedule-attr.ts';

// Instantes fijos, hora de Costa Rica (UTC-6, sin horario de verano).
// Semana sin feriados: viernes 11, sábado 12 y domingo 13 de diciembre de 2026.
export const INSTANTS = [
  { id: 'vie-10:00', label: 'Viernes 11 dic 2026, 10:00', iso: '2026-12-11T10:00:00-06:00' },
  { id: 'vie-12:30', label: 'Viernes 11 dic 2026, 12:30 (pausa de mediodía)', iso: '2026-12-11T12:30:00-06:00' },
  { id: 'vie-14:00', label: 'Viernes 11 dic 2026, 14:00 (tras la pausa)', iso: '2026-12-11T14:00:00-06:00' },
  { id: 'vie-18:00', label: 'Viernes 11 dic 2026, 18:00', iso: '2026-12-11T18:00:00-06:00' },
  { id: 'vie-21:01', label: 'Viernes 11 dic 2026, 21:01', iso: '2026-12-11T21:01:00-06:00' },
  { id: 'sab-00:00', label: 'Sábado 12 dic 2026, 00:00 (medianoche)', iso: '2026-12-12T00:00:00-06:00' },
  { id: 'sab-02:00', label: 'Sábado 12 dic 2026, 02:00', iso: '2026-12-12T02:00:00-06:00' },
  { id: 'dom-10:00', label: 'Domingo 13 dic 2026, 10:00', iso: '2026-12-13T10:00:00-06:00' },
];

const crTime = (iso: string) => {
  const shifted = new Date(new Date(iso).getTime() - 6 * 3600_000);
  return { day: shifted.getUTCDay(), hour: shifted.getUTCHours() + shifted.getUTCMinutes() / 60 };
};

const dir = 'src/content/clinicas';
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const files = readdirSync(dir).filter(f => /^[^_].*\.mdx?$/.test(f)).sort();

export const clinics = files.map(file => {
  const raw = readFileSync(`${dir}/${file}`, 'utf8');
  const { frontmatter } = parseFrontmatter(raw, { frontmatter: 'empty-with-spaces' });
  const data = clinicSchema.parse(frontmatter); // mismos valores por defecto que la colección de Astro
  const legacy = parseLegacySchedule(data.horarioTexto);
  const attr = parseScheduleToRules(data.horarioTexto);
  return { file, data, legacy, attr };
});

function evaluate(c: (typeof clinics)[number], iso: string) {
  const d = c.data;
  const { state, reason } = evaluateScheduleAttr(c.attr, crTime(iso));
  const isOpen = state === 'OPEN';
  const confidence = d.confidence_score || 'medium';
  const status = d.record_status || 'PARTIAL';
  // FiltrosDashboard.astro applyAllFilters (rama filterOnlyOpen) + "if (filterOnlyOpen && !isOpen)".
  const hiddenByTrust = confidence === 'low' || status === 'REVIEW_REQUIRED';
  const hidden247 = d.emergencias24h && !d.emergency_verified;
  const inOpenFilter = isOpen && !hiddenByTrust && !hidden247;
  // SOS (triggerSOSEmergency): activa filterOnlyOpen y busca la abierta visible más cercana con coordenadas.
  const hasCoords = (d.latitude ?? 0) !== 0 && (d.longitude ?? 0) !== 0;
  const sosEligible = inOpenFilter && hasCoords;
  const tier = d.emergency_tier || 'Tier C';
  let motivo = '';
  if (state === 'OPEN') motivo = inOpenFilter ? (sosEligible ? 'abierta' : 'abierta, sin coordenadas para SOS')
    : hiddenByTrust ? `abierta, oculta en filtro por ${confidence === 'low' ? 'confianza baja' : 'revisión'}` : 'abierta, oculta en filtro por 24/7 sin verificar';
  else if (state === 'CLOSED') motivo = 'cerrada según horario';
  else if (c.legacy.status === 'invalid') motivo = `lector descarta el horario (${[...new Set(c.legacy.diagnostics.map(x => x.code))].join(', ')})`;
  else if (c.legacy.status === 'unconfirmed' && /cita/.test(d.horarioTexto.toLowerCase())) motivo = 'solo con cita';
  else if (c.legacy.status === 'unconfirmed') motivo = 'sin horario publicado';
  else {
    // Lectura correcta, pero el atributo data-schedule pierde información: ese día no tiene intervalos.
    const kind = c.legacy.status === 'parsed' ? c.legacy.schedule.days[crTime(iso).day].kind : 'unknown';
    motivo = kind === 'appointment' ? 'solo con cita ese día' : kind === 'closed' ? 'cerrado declarado, se muestra por confirmar (atributo con pérdida)' : 'día sin horario declarado';
  }
  if (state !== 'OPEN' && d.emergencias24h) motivo += '; marca 24/7 ignorada';
  return { state, reason, isOpen, inOpenFilter, sosEligible, sosPreferred: sosEligible && (tier === 'Tier A' || tier === 'Tier B'), motivo };
}

export const results = clinics.map(c => ({
  slug: c.data.slug, file: c.file, nombre: c.data.nombre, provincia: c.data.provincia,
  horarioTexto: c.data.horarioTexto, lectura: c.legacy.status,
  diagnosticos: c.legacy.status === 'invalid' ? c.legacy.diagnostics : [], dataSchedule: c.attr,
  emergencias24h: c.data.emergencias24h, emergency_verified: c.data.emergency_verified, emergency_tier: c.data.emergency_tier,
  categoriaHorario: c.data.categoriaHorario, confidence_score: c.data.confidence_score, record_status: c.data.record_status,
  instantes: Object.fromEntries(INSTANTS.map(i => [i.id, evaluate(c, i.iso)])),
}));

export const totals = INSTANTS.map(i => {
  const rows = results.map(r => r.instantes[i.id]);
  const count = (f: (x: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  return {
    instante: i.id, label: i.label, iso: i.iso,
    inicioAbiertas: count(x => x.state === 'OPEN'), cerradas: count(x => x.state === 'CLOSED'), porConfirmar: count(x => x.state === 'UNCONFIRMED'),
    filtroAbiertoAhora: count(x => x.inOpenFilter), sosElegibles: count(x => x.sosEligible), sosTierAB: count(x => x.sosPreferred),
    abiertasOcultasEnFiltro: count(x => x.isOpen && !x.inOpenFilter),
    marca247: results.filter(r => r.emergencias24h).length,
    marca247Abiertas: results.filter(r => r.emergencias24h && r.instantes[i.id].isOpen).length,
    marca247EnFiltro: results.filter(r => r.emergencias24h && r.instantes[i.id].inOpenFilter).length,
  };
});

if (import.meta.main ?? process.argv[1]?.endsWith('entrega-0-salidas.ts')) {
  const out = { schemaVersion: 1, commit, generatedFrom: 'src/content/clinicas (árbol de trabajo en ese commit)', zonaHoraria: 'America/Costa_Rica (UTC-6)', clinicCount: results.length,
    lectura: { parsed: results.filter(r => r.lectura === 'parsed').length, unconfirmed: results.filter(r => r.lectura === 'unconfirmed').length, invalid: results.filter(r => r.lectura === 'invalid').length },
    instantes: INSTANTS, totales: totals, fichas: results };
  if (process.argv.includes('--csv')) {
    const q = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ['slug', 'lectura', 'emergencias24h', 'emergency_tier', ...INSTANTS.flatMap(i => [`${i.id} inicio`, `${i.id} filtro`, `${i.id} sos`, `${i.id} motivo`])];
    const rows = results.map(r => [r.slug, r.lectura, r.emergencias24h, r.emergency_tier, ...INSTANTS.flatMap(i => {
      const x = r.instantes[i.id]; return [x.state, x.inOpenFilter ? 'sí' : 'no', x.sosEligible ? 'sí' : 'no', x.motivo];
    })]);
    console.log([head, ...rows].map(row => row.map(q).join(',')).join('\n'));
  } else console.log(JSON.stringify(out, null, 2));
}
