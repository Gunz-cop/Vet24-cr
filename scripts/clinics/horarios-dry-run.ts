/**
 * Entrega 2 · horarios en modo prueba (plan del motor de fichas, «Resolver el horario»).
 *
 *   node scripts/clinics/horarios-dry-run.ts [opciones]
 *
 * Lee `horarioTexto` de cada ficha y muestra, sin escribir nada en el repositorio:
 *   - actual: lo que el sitio publica hoy, con el lector de la revisión base (por defecto origin/main);
 *   - propuesto: la lectura del lector de esta revisión (días, anuncios de urgencias, notas);
 *   - por qué: cada patrón reconocido o cada motivo de rechazo;
 *   - el estado que vería la persona en instantes fijos de Costa Rica, antes y después.
 * Al final, los totales de «abiertas» (contador de Inicio y filtro «Abierto ahora») por instante.
 *
 * Los anuncios de urgencias o guardia nunca abren una sede: son candidatos para la Entrega 4 (#39).
 *
 * Opciones:
 *   --slug SLUG     solo esa ficha (repetible)
 *   --all           lista todas las fichas, no solo las que cambian o traen anuncios/notas
 *   --base REF      revisión publicada con la que comparar (por defecto origin/main, luego main)
 *   --no-base       no compara; solo la lectura propuesta
 *   --json          informe completo en JSON por stdout
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFrontmatter } from 'astro/markdown';
import { formatMinute, parseLegacySchedule, parseScheduleToRules, type EmergencyClaim, type LegacyScheduleResult } from '../../src/lib/schedule.ts';
import { evaluateScheduleAttr, type AttrState } from '../../src/lib/schedule-attr.ts';

const CLINICS_DIR = 'src/content/clinicas';
const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
/** Instantes del punto de comparación de la Entrega 0 (hora de Costa Rica, semana sin feriados). */
const INSTANTS = [
  { label: 'vie 10:00', day: 5, hour: 10 },
  { label: 'dom 10:00', day: 0, hour: 10 },
  { label: 'vie 22:00', day: 5, hour: 22 },
  { label: 'sáb 02:00', day: 6, hour: 2 },
] as const;
const STATE_TEXT: Record<AttrState, string> = { OPEN: 'abierta', CLOSED: 'cerrada', UNCONFIRMED: 'por confirmar' };
const CODE_TEXT: Record<string, string> = {
  contact_phone: 'teléfono anotado en el horario: se ignora (los teléfonos van en sus campos)',
  holidays_like_day: '«y feriados»: se lee el día; los feriados no se convierten en excepciones',
  tentative_hours_ignored: 'hora aproximada («posiblemente…»): conjetura descartada, horario por confirmar',
  daytime_label: '«Diurno»: etiqueta del horario ordinario',
  missing_days: 'frase sin días reconocibles',
  unparsed_or_invalid_interval: 'intervalo no reconocido',
  conflicting_day: 'el mismo día se declara dos veces',
  confirm_next_day: 'cruza medianoche hacia un día sin horario',
  unconfirmed: 'el texto no publica horario',
};

interface Args { slugs: Set<string>; all: boolean; base: string | null; json: boolean }
function parseArgs(argv: string[]): Args {
  const args: Args = { slugs: new Set(), all: false, base: 'origin/main', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--slug') args.slugs.add(argv[++i] ?? '');
    else if (a === '--all') args.all = true;
    else if (a === '--json') args.json = true;
    else if (a === '--no-base') args.base = null;
    else if (a === '--base') args.base = argv[++i] ?? '';
    else throw new Error(`Opción desconocida: ${a}`);
  }
  return args;
}

type Reader = { parseScheduleToRules: (t: string) => string; parseLegacySchedule: (t: string) => { status: string; diagnostics: { segment: string; code: string }[] } };
type Evaluate = (attr: string, time: { day: number; hour: number }) => { state: AttrState };

/** Carga el lector publicado desde Git en una carpeta temporal fuera del repositorio. */
async function loadBase(ref: string): Promise<{ ref: string; sha: string; reader: Reader; evaluate: Evaluate; cleanup: () => void } | null> {
  const candidates = ref === 'origin/main' ? ['origin/main', 'main'] : [ref];
  for (const candidate of candidates) {
    let sha: string;
    try { sha = execFileSync('git', ['rev-parse', '--verify', `${candidate}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { continue; }
    const dir = mkdtempSync(join(tmpdir(), 'vet24-horarios-base-'));
    const cleanup = () => rmSync(dir, { recursive: true, force: true });
    try {
      mkdirSync(join(dir, 'src/lib'), { recursive: true });
      for (const file of ['schedule.ts', 'schedule-attr.ts', 'clinic-schema.ts']) {
        writeFileSync(join(dir, 'src/lib', file), execFileSync('git', ['show', `${sha}:src/lib/${file}`], { maxBuffer: 16 << 20 }));
      }
      symlinkSync(resolve('node_modules'), join(dir, 'node_modules'), 'dir');
      const reader = await import(pathToFileURL(join(dir, 'src/lib/schedule.ts')).href) as Reader;
      const attr = await import(pathToFileURL(join(dir, 'src/lib/schedule-attr.ts')).href) as { evaluateScheduleAttr: Evaluate };
      return { ref: candidate, sha, reader, evaluate: attr.evaluateScheduleAttr, cleanup };
    } catch (error) {
      cleanup();
      throw error;
    }
  }
  return null;
}

interface Clinic { slug: string; nombre: string; horarioTexto: string; emergencias24h: boolean; emergencyVerified: boolean; confidence: string; recordStatus: string }
function readClinics(): Clinic[] {
  return readdirSync(CLINICS_DIR).filter(f => /\.mdx?$/.test(f) && !f.startsWith('_')).sort().map(file => {
    const data = parseFrontmatter(readFileSync(join(CLINICS_DIR, file), 'utf8')).frontmatter as Record<string, unknown>;
    return {
      slug: String(data.slug ?? file.replace(/\.mdx?$/, '')),
      nombre: String(data.nombre ?? ''),
      horarioTexto: String(data.horarioTexto ?? ''),
      emergencias24h: data.emergencias24h === true,
      emergencyVerified: data.emergency_verified === true,
      // Mismos valores por defecto que ClinicaCard.astro.
      confidence: String(data.confidence_score || 'medium'),
      recordStatus: String(data.record_status || 'PARTIAL'),
    };
  });
}

/** Regla del filtro «Abierto ahora» (FiltrosDashboard.astro, applyAllFilters). */
const inOpenFilter = (c: Clinic, state: AttrState) => state === 'OPEN' && c.confidence !== 'low' && c.recordStatus !== 'REVIEW_REQUIRED' && !(c.emergencias24h && !c.emergencyVerified);

function describeClaim(claim: EmergencyClaim): string {
  const scope = claim.scope.kind === 'always' ? '24/7' : claim.scope.kind === 'night' ? 'de noche'
    : claim.scope.kind === 'hours' ? `${claim.scope.days.map(d => DAYS[d]).join('/')} ${formatMinute(claim.scope.start)}-${formatMinute(claim.scope.end)}` : 'sin horario indicado';
  const channel = claim.channel === 'call' ? `por llamada${claim.phone ? ` (${claim.phone})` : ''}` : 'canal sin indicar';
  return `${scope}, ${channel}${claim.species ? `, ${claim.species}` : ''}`;
}

function describeWeek(result: LegacyScheduleResult): string {
  if (result.status === 'invalid') return 'inválido';
  const text = result.schedule.days.map(day => day.kind === 'open' ? day.intervals.map(i => `${formatMinute(i.start)}-${formatMinute(i.end)}`).join('+')
    : day.kind === 'closed' ? 'cerrado' : day.kind === 'appointment' ? 'cita' : '?');
  // Agrupa días consecutivos con el mismo valor, empezando el lunes.
  const order = [1, 2, 3, 4, 5, 6, 0];
  const parts: string[] = [];
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && text[order[j + 1]] === text[order[i]]) j++;
    parts.push(`${DAYS[order[i]]}${j > i ? `–${DAYS[order[j]]}` : ''} ${text[order[i]]}`);
    i = j + 1;
  }
  return parts.join(' · ');
}

function reasons(result: LegacyScheduleResult, attr: string): string[] {
  if (result.status === 'invalid') return result.diagnostics.map(d => `rechazado: ${CODE_TEXT[d.code] ?? d.code} («${d.segment.trim()}»)`);
  const out = result.notes.map(n => `${CODE_TEXT[n.code]} («${n.segment.trim()}»)`);
  for (const claim of result.claims) out.push(`anuncio de urgencias, no es horario de puerta: ${describeClaim(claim)} («${claim.segment}»). Lo decide la Entrega 4`);
  if (attr.startsWith('~')) out.push('fuera del horario ordinario queda «por confirmar», nunca «cerrada»');
  if (result.status === 'unconfirmed' && !result.notes.length && !result.claims.length) out.push(CODE_TEXT.unconfirmed);
  return out;
}

const args = parseArgs(process.argv.slice(2));
const base = args.base ? await loadBase(args.base) : null;
if (args.base && !base) process.stderr.write(`Aviso: no encontré la revisión ${args.base}; muestro solo la lectura propuesta.\n`);
try {
  const clinics = readClinics().filter(c => !args.slugs.size || args.slugs.has(c.slug));
  const missing = [...args.slugs].filter(s => !clinics.some(c => c.slug === s));
  if (missing.length) throw new Error(`No existe la ficha: ${missing.join(', ')}`);
  const rows = clinics.map(clinic => {
    const proposed = parseLegacySchedule(clinic.horarioTexto);
    const proposedAttr = parseScheduleToRules(clinic.horarioTexto);
    const current = base ? base.reader.parseLegacySchedule(clinic.horarioTexto) : null;
    const currentAttr = base ? base.reader.parseScheduleToRules(clinic.horarioTexto) : null;
    const states = INSTANTS.map(t => ({
      instant: t.label,
      current: base ? base.evaluate(currentAttr!, t).state : null,
      proposed: evaluateScheduleAttr(proposedAttr, t).state,
    }));
    return {
      slug: clinic.slug, nombre: clinic.nombre, horarioTexto: clinic.horarioTexto, emergencias24h: clinic.emergencias24h,
      current: current && { status: current.status, attr: currentAttr, diagnostics: current.diagnostics },
      proposed: proposed.status === 'invalid'
        ? { status: proposed.status, attr: proposedAttr, diagnostics: proposed.diagnostics }
        : { status: proposed.status, attr: proposedAttr, schedule: proposed.schedule, claims: proposed.claims, notes: proposed.notes },
      week: describeWeek(proposed),
      reasons: reasons(proposed, proposedAttr),
      changed: base ? currentAttr !== proposedAttr || current!.status !== proposed.status : null,
      states,
      clinic,
    };
  });
  const totals = INSTANTS.map((t, i) => {
    const count = (key: 'current' | 'proposed', filter: boolean) => base || key === 'proposed'
      ? rows.filter(r => r.states[i][key] === 'OPEN' && (!filter || inOpenFilter(r.clinic, r.states[i][key]!))).length : null;
    return { instant: t.label, inicio: { current: count('current', false), proposed: count('proposed', false) }, filtro: { current: count('current', true), proposed: count('proposed', true) } };
  });
  // Por defecto: lo que cambia frente a lo publicado, lo que sigue rechazado y lo que trae anuncios o notas.
  const listed = rows.filter(r => args.all || args.slugs.size > 0 || r.changed === true || r.proposed.status === 'invalid'
    || Boolean(r.proposed.claims?.length || r.proposed.notes?.length));

  if (args.json) {
    process.stdout.write(`${JSON.stringify({ mode: 'dry-run', base: base && { ref: base.ref, sha: base.sha }, totals, clinics: listed.map(({ clinic, ...r }) => r) }, null, 2)}\n`);
  } else {
    const out: string[] = [`Modo prueba: no se escribe nada. ${base ? `Actual = ${base.ref} (${base.sha.slice(0, 7)}).` : 'Sin comparación con lo publicado.'}`, ''];
    for (const r of listed) {
      out.push(`${r.slug} · ${r.nombre}${r.emergencias24h ? ' · marca 24/7' : ''}`);
      out.push(`  texto:     ${r.horarioTexto}`);
      if (r.current) out.push(`  actual:    ${r.current.status === 'invalid' ? `descartado (${r.current.diagnostics.map(d => d.code).join(', ')})` : r.current.status}${r.current.attr ? ` [${r.current.attr}]` : ''}`);
      out.push(`  propuesto: ${r.proposed.status} · ${r.week}${r.proposed.attr ? ` [${r.proposed.attr}]` : ''}`);
      for (const reason of r.reasons) out.push(`  por qué:   ${reason}`);
      out.push(`  estado:    ${r.states.map(s => `${s.instant} ${s.current && s.current !== s.proposed ? `${STATE_TEXT[s.current]} → ` : ''}${STATE_TEXT[s.proposed]}`).join(' · ')}`);
      out.push('');
    }
    out.push(`Fichas listadas: ${listed.length} de ${rows.length}${base ? ` · con cambio: ${rows.filter(r => r.changed).length}` : ''}`);
    out.push('', 'Abiertas (hora de Costa Rica)   Inicio' + (base ? ' actual → propuesto' : '') + '   Filtro «Abierto ahora»' + (base ? ' actual → propuesto' : ''));
    for (const t of totals) {
      const fmt = (v: { current: number | null; proposed: number | null }) => base ? `${v.current} → ${v.proposed}` : String(v.proposed);
      out.push(`  ${t.instant.padEnd(30)}${fmt(t.inicio).padEnd(30)}${fmt(t.filtro)}`);
    }
    process.stdout.write(`${out.join('\n')}\n`);
  }
} finally {
  base?.cleanup();
}
