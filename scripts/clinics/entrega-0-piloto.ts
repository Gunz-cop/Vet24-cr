// Entrega 0: propuesta reproducible del piloto de 42 sedes (plan, «Entrega 5 · Muestra
// propuesta de 42 sedes») y ficha de referencia por sede (fuentes actuales y campos vacíos).
// La selección final la confirma el editor. Empates y orden: SHA-256(SEMILLA + slug), ascendente.
// Uso: node scripts/clinics/entrega-0-piloto.ts   (Node 22+, tras npm ci)
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { clinics } from './entrega-0-salidas.ts';

export const SEED = 'vet24-entrega-0-2026-12-12';
const HOLDOUT_SEED = 'vet24-entrega-0-congelados-2026-12-12';
const rank = (seed: string, slug: string) => createHash('sha256').update(`${seed}:${slug}`).digest('hex');
const bySeed = (seed: string) => (a: { data: { slug: string } }, b: { data: { slug: string } }) => rank(seed, a.data.slug) < rank(seed, b.data.slug) ? -1 : 1;

// Provincia compuesta: una sola sede, un solo identificador. Belén (San Antonio) pertenece a Heredia.
const PROVINCIA_RESUELTA: Record<string, string> = { 'pets-plus-san-antonio-belen': 'Heredia' };
const provincia = (c: (typeof clinics)[number]) => PROVINCIA_RESUELTA[c.data.slug] ?? c.data.provincia;
const conWebORedes = (c: (typeof clinics)[number]) => Boolean(c.data.web || c.data.facebook || c.data.instagram);
// Horario complejo o en conflicto: el lector lo descarta, o declara turno partido, cita, cruce de medianoche o un día explícito.
const horarioComplejo = (c: (typeof clinics)[number]) => c.legacy.status === 'invalid'
  || (c.legacy.status === 'parsed' && c.legacy.schedule.days.some(d => (d.kind === 'open' && (d.intervals.length > 1 || d.intervals.some(i => i.start === 0 && i.end < 1440))) || d.kind === 'appointment'));

// Casos de control que el plan nombra.
export const CONTROLES: Record<string, string> = {
  'pets-plus-san-antonio-belen': 'Primera prueba de la entrega 2: perfiles del hospital frente a los de Gravilias (plan, introducción y pruebas).',
  'pets-plus-gravilias-desamparados': 'Pareja de PETS+ San Antonio: cero mezcla de sedes.',
  'hospital-vet-medical-care-heredia': 'Regresión con hechos históricos: una web vieja de 09:00–21:00 no debe reponerse sobre el 24/7 corregido.',
  'veterinaria-gocha-santo-domingo': 'Regresión con hechos históricos: puertas cerradas de noche y teléfono nocturno coexisten.',
};

const grupoA = clinics.filter(c => c.data.emergencias24h).sort(bySeed(SEED));
const resto = clinics.filter(c => !c.data.emergencias24h);
const tierB = resto.filter(c => c.data.emergency_tier === 'Tier B').sort(bySeed(SEED));
const cd = resto.filter(c => c.data.emergency_tier === 'Tier C' || c.data.emergency_tier === 'Tier D');
const provincias = [...new Set(cd.map(provincia))].sort((a, b) => a.localeCompare(b, 'es'));
const porProvincia = provincias.flatMap(p => {
  const pool = cd.filter(c => provincia(c) === p).sort(bySeed(SEED));
  const con = pool.find(conWebORedes), sin = pool.find(c => !conWebORedes(c));
  if (!con || !sin) throw new Error(`Provincia sin estrato completo: ${p}`);
  return [{ c: con, estrato: `C/D ${p}, con web o redes` }, { c: sin, estrato: `C/D ${p}, sin web ni redes` }];
});
const usados = new Set([...grupoA, ...tierB, ...porProvincia.map(x => x.c)].map(c => c.data.slug));
const complejos = cd.filter(c => !usados.has(c.data.slug) && horarioComplejo(c)).sort(bySeed(SEED)).slice(0, 2);

const seleccion = [
  ...grupoA.map(c => ({ c, grupo: 'riesgo', estrato: 'Bandera histórica de urgencias 24 h' })),
  ...tierB.map(c => ({ c, grupo: 'control', estrato: 'Categoría histórica B fuera del primer grupo' })),
  ...porProvincia.map(x => ({ c: x.c, grupo: 'control', estrato: x.estrato })),
  ...complejos.map(c => ({ c, grupo: 'control', estrato: 'Horario complejo o en conflicto' })),
];
if (seleccion.length !== 42 || new Set(seleccion.map(s => s.c.data.slug)).size !== 42) throw new Error(`Piloto con ${seleccion.length} sedes`);

// Al menos 14 casos congelados para evaluar después del ajuste: 7 por grupo, sin los controles nombrados.
const elegibles = (g: string) => seleccion.filter(s => s.grupo === g && !CONTROLES[s.c.data.slug]).sort((a, b) => bySeed(HOLDOUT_SEED)(a.c, b.c)).slice(0, 7);
const congelados = new Set([...elegibles('riesgo'), ...elegibles('control')].map(s => s.c.data.slug));

const sede = (c: (typeof clinics)[number]) => {
  const d = c.data;
  const vacios = ['telefono1', 'telefono2', 'whatsapp', 'web', 'facebook', 'instagram', 'waze_url', 'maps_url', 'last_verified', 'verification_source']
    .filter(k => !String((d as Record<string, unknown>)[k] ?? '').trim());
  if (!d.latitude || !d.longitude) vacios.push('coordenadas');
  return { slug: d.slug, nombre: d.nombre, provincia: d.provincia, provinciaParaMuestreo: provincia(c),
    fuentes: { web: d.web || null, facebook: d.facebook || null, instagram: d.instagram || null, verification_source: d.verification_source || null, last_verified: d.last_verified || null },
    camposVacios: vacios, horarioTexto: d.horarioTexto, lecturaHorario: c.legacy.status, emergencias24h: d.emergencias24h, emergency_tier: d.emergency_tier,
    categoriaHorario: d.categoriaHorario, record_status: d.record_status, confidence_score: d.confidence_score,
    verificado: { telefono: d.phone_verified, horario: d.schedule_verified, direccion: d.address_verified, urgencias: d.emergency_verified, oficial: d.officially_confirmed } };
};

const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const out = {
  schemaVersion: 1, commit, estado: 'Propuesta reproducible; la confirma el editor antes de ajustar reglas.', semilla: SEED, semillaCongelados: HOLDOUT_SEED,
  criterio: 'Plan, entrega 5: 21 sedes con bandera de urgencias 24 h + 21 controles (5 de categoría B fuera del primer grupo, 2 C/D por provincia —una con web o redes y otra sin ellas— y 2 de horario complejo o conflicto). Orden y empates por SHA-256(semilla:slug).',
  conteos: { total: clinics.length, riesgo: grupoA.length, controles: seleccion.length - grupoA.length, pendientes: clinics.length - seleccion.length, congelados: congelados.size, provincias },
  controlesNombrados: Object.entries(CONTROLES).map(([slug, motivo]) => ({ slug, motivo, enPiloto: seleccion.some(s => s.c.data.slug === slug) })),
  piloto: seleccion.map(s => ({ ...sede(s.c), grupo: s.grupo, estrato: s.estrato, congelado: congelados.has(s.c.data.slug), control: CONTROLES[s.c.data.slug] ?? null })),
  pendientes: clinics.filter(c => !seleccion.some(s => s.c.data.slug === c.data.slug)).map(sede),
};
console.log(JSON.stringify(out, null, 2));
