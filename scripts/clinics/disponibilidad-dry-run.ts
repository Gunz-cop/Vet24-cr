/**
 * Entrega 4 · comparador de «abiertas» por hora, en modo prueba (no escribe nada).
 *
 *   node scripts/clinics/disponibilidad-dry-run.ts [--policy estricta|llamadas|ambas] [--json]
 *
 * Para cada instante fijo de Costa Rica (vie 10:00, dom 10:00, vie 22:00, sáb 02:00) cuenta las
 * abiertas que vería la persona en Inicio y en el filtro «Abierto ahora»:
 *   - main: la regla publicada (solo horario de puerta, `data-schedule`);
 *   - E4: la proyección única (`availability.ts`) con el registro de evidencia que genera la política.
 * Explica cada ficha que cambia, y lista las que el SOS usaría como opción o como último recurso.
 *
 * El lector de horarios no cambia en esta entrega: el script falla si `schedule.ts` o
 * `schedule-attr.ts` difieren de origin/main, porque entonces «main» ya no sería main.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { parseFrontmatter } from 'astro/markdown';
import { parseScheduleToRules } from '../../src/lib/schedule.ts';
import { evaluateScheduleAttr, getCostaRicaTime, type AttrState } from '../../src/lib/schedule-attr.ts';
import { projectAvailability } from '../../src/lib/availability.ts';
import { emergencyAttrFor, loadRegistry } from '../../src/lib/emergency-registry.ts';
import { buildAll, type Policy } from './emergency-migration.ts';

const INSTANTS = [
  { label: 'vie 10:00', iso: '2026-12-11T16:00:00Z' },
  { label: 'dom 10:00', iso: '2026-12-13T16:00:00Z' },
  { label: 'vie 22:00', iso: '2026-12-12T04:00:00Z' },
  { label: 'sáb 02:00', iso: '2026-12-12T08:00:00Z' },
] as const;
const TEXT: Record<AttrState, string> = { OPEN: 'abierta', CLOSED: 'cerrada', UNCONFIRMED: 'por confirmar' };

const args = process.argv.slice(2);
const policyArg = args.includes('--policy') ? args[args.indexOf('--policy') + 1] : 'ambas';
const policies: Policy[] = policyArg === 'ambas' ? ['estricta', 'llamadas'] : [policyArg as Policy];
if (!policies.every(p => p === 'estricta' || p === 'llamadas')) { console.error('--policy estricta|llamadas|ambas'); process.exit(2); }

try {
  execFileSync('git', ['diff', '--quiet', 'origin/main', '--', 'src/lib/schedule.ts', 'src/lib/schedule-attr.ts'], { stdio: 'ignore' });
} catch {
  console.error('schedule.ts o schedule-attr.ts difieren de origin/main: la comparación con main no sería válida.');
  process.exit(1);
}

const clinics = readdirSync('src/content/clinicas').filter(f => f.endsWith('.md')).sort().map(f => {
  const d = parseFrontmatter(readFileSync(`src/content/clinicas/${f}`, 'utf8')).frontmatter as Record<string, any>;
  return { slug: String(d.slug), nombre: String(d.nombre), horarioTexto: String(d.horarioTexto ?? ''), emergencias24h: d.emergencias24h === true };
});

const report: Record<string, unknown> = {};
for (const policy of policies) {
  const records = loadRegistry(JSON.parse(buildAll(policy).evidence));
  const rows = INSTANTS.map(instant => {
    const now = new Date(instant.iso);
    let mainOpen = 0, e4Open = 0;
    const changes: { slug: string; antes: string; despues: string; porque: string }[] = [];
    const sos: { option: string[]; fallback: string[] } = { option: [], fallback: [] };
    for (const c of clinics) {
      const attr = parseScheduleToRules(c.horarioTexto);
      const before = evaluateScheduleAttr(attr, getCostaRicaTime(now)).state;
      const emergency = emergencyAttrFor(c, now, records);
      const after = projectAvailability({ schedule: attr, emergency, now });
      if (before === 'OPEN') mainOpen++;
      if (after.state === 'OPEN') e4Open++;
      if (after.sosOption) sos.option.push(c.slug); else if (after.sosFallback) sos.fallback.push(c.slug);
      if (before !== after.state) {
        const record = records.get(c.slug);
        changes.push({
          slug: c.slug, antes: TEXT[before], despues: TEXT[after.state],
          porque: after.via === 'emergency'
            ? `24/7 confirmado (${after.emergencyLabel}; ${after.instruction ?? 'sin indicación'}), evidencia hasta ${record?.expiresAt}: ${record?.decision}`
            : `horario de puerta ${attr || '(vacío)'}; evidencia ${record?.status ?? 'ninguna'}`,
        });
      }
    }
    return { instante: instant.label, main: mainOpen, e4: e4Open, cambios: changes, sos };
  });
  report[policy] = rows;
}

if (args.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const policy of policies) {
    console.log(`\n## Política «${policy}»`);
    console.log('| Instante | main | E4 |\n|---|---|---|');
    for (const r of report[policy] as any[]) console.log(`| ${r.instante} | ${r.main} | ${r.e4} |`);
    for (const r of report[policy] as any[]) {
      console.log(`\n### ${r.instante}: ${r.cambios.length} ficha(s) cambian; SOS: ${r.sos.option.length} opciones, ${r.sos.fallback.length} de último recurso`);
      for (const ch of r.cambios) console.log(`- ${ch.slug}: ${ch.antes} → ${ch.despues}. ${ch.porque}`);
    }
  }
}
