// H42.1 · mutación dirigida SOLO a las líneas nuevas o cambiadas por H42.1, más BK-04 y CN-03.
// No repite la campaña H40.1 (269). Es evidencia del implementador, no revisión independiente.
//
// Uso, desde la raíz de una COPIA desechable del repositorio con dependencias instaladas:
//   node docs/admin/auditorias/h42/mutacion.mjs SALIDA.json [PARTE TOTAL]
//
// Cada mutante es una sustitución literal que debe aplicar exactamente una vez. El control ejecuta
// la misma selección sin mutar; solo cuenta como muerto por fallos nuevos respecto del control.
import {readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const GR = 'scripts/clinics/dossier/git-reconciliation.ts', CT = 'scripts/clinics/dossier/continuity.ts',
  LO = 'scripts/clinics/git-fixtures/local.ts';
const OPEN = `      if (!opened) {
        try { await journal.advance(row, 'reconcile_required', 'outcome_unknown', row.observation, false); } catch {}
`;
const CLAIM = '      if (!await git.claimDispatch(row.operation_id)) throw new Consumed();\n';
const CONSUME = '      if (!await witness.consumeDispatch(row.fixture_id, row.operation_id)) throw new Consumed();\n';
// [id, archivo, original, mutado, testigos]
const mutants = [
  ['MA-01', LO, "operationId, {flag: 'wx'})", "operationId, {flag: 'w'})", 'R04|R05'],
  ['MA-02', LO, "=== 'EEXIST') return false;", "=== 'EEXIST') return true;", 'R04|R05'],
  ['MA-03', LO, 'dispatchMark)); return true; }', 'dispatchMark)); return false; }', 'R01|R02'],
  ['MA-04', LO, "if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;\n        throw new GitFixtureFault('unavailable');", 'return false;', 'R07'],
  ['MA-05', LO, "return false;\n        throw new GitFixtureFault('outcome_unknown');\n      }\n    },\n    async observe", "return false;\n        return true;\n      }\n    },\n    async observe", 'R07'],
  ['MA-06', GR, '        if (claimed) throw new Consumed();\n', '', 'R01|R02'],
  ['MA-07', GR, "      if (claimed && row.state === 'prepared') throw new Consumed();\n", '', 'R05'],
  ['MA-08', GR, "claimed && row.state === 'prepared'", 'claimed', 'R10'],
  ['MA-09', GR, CLAIM, CLAIM.replace('if (!await', 'await').replace(')) throw new Consumed()', ')'), 'R05|R06'],
  ['MA-10', GR, CLAIM, '', 'R01|R04'],
  ['MA-11', GR, CONSUME + CLAIM, CLAIM + CONSUME, 'R04'],
  ['MA-12', GR, CONSUME, CONSUME.replace('if (!await', 'await').replace(')) throw new Consumed()', ')'), 'R06'],
  ['FA-01', GR, 'const observer = row.ref_attempted ?', 'const observer = everVerified ?', 'R09'],
  ['FA-02', GR, 'const observer = row.ref_attempted ?', 'const observer = !everVerified ?', 'R08'],
  ['FA-03', GR, 'if (!opened) {', 'if (false) {', 'R11|R12'],
  ['FA-04', GR, 'observer); } catch {}\n      if (!opened)', 'observer); } catch { opened = true; }\n      if (!opened)', 'R12'],
  ['FA-05', GR, OPEN, '      if (!opened) {\n', 'R11'],
  ['FA-06', GR, "error.kind === 'conflict' || error.kind === 'integrity'\n", "error.kind === 'integrity'\n", 'R08|R09'],
  ['FA-07', GR, "error.kind === 'conflict' || error.kind === 'integrity'\n", "error.kind === 'conflict'\n", 'R09'],
  ['FA-08', GR, ": reason === 'dossier_or_registry_changed';", ': false;', 'R09'],
  ['FA-09', GR, 'if (observer && !adverse) try', 'if (observer) try', 'R08|R09'],
  ['FA-10', GR, '    if (observer && !adverse) try { await witness.endObservation(row.fixture_id, observer); } catch {}\n', '', 'R10'],
  ['FA-11', CT, 'if(f.observing||f.negative)return false;', 'if(f.negative)return false;', 'R11'],
  ['FA-12', CT, 'if(f.observing||f.negative)return false;', 'if(f.observing)return false;', 'R11'],
  ['FA-13', CT, "if(f.observer!==observer||f.negative)throw", 'if(f.negative)throw', 'R11'],
  ['FA-14', CT, "if(f.observer!==observer||f.negative)throw", 'if(f.observer!==observer)throw', 'R11'],
  ['FA-15', CT, 'f.operationId!==operationId||f.observer!==observer||f.negative', 'f.operationId!==operationId||f.negative', 'R11'],
  ['FA-16', CT, 'f.operationId!==operationId||f.observer!==observer||f.negative', 'f.operationId!==operationId||f.observer!==observer', 'R11'],
  ['FA-17', CT, 'f.everVerified=true;f.observing=false;f.observer=null;', 'f.everVerified=true;', 'R08'],
  ['FA-18', CT, '   f.observing=false;f.observer=null;\n  },\n  async markVerified', '  },\n  async markVerified', 'R10'],
  ['RA-01', CT, "raw:async()=>{throw new DossierError('continuity_required');}", 'raw:async(o?:{columnNames?:boolean})=>{await gate.verify();return real.raw(o as never);}', 'R13'],
  ['BK-04', CT, 'env.keyId!==integrity.keyId||', '', 'R14'],
  ['CN-03', CT, 'if(s.components.dossier_documental_restore.length||s.components.dossier_cas_guard.length||s.components.dossier_continuity_guard.length)', 'if(false)', 'R15'],
];

const [out, part = '0', total = '1'] = process.argv.slice(2);
if (!out) { console.error('uso: mutacion.mjs SALIDA.json [PARTE TOTAL]'); process.exit(2); }
function failures(selection) {
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=H42 (' + selection + ')',
    'tests/unit/h42-correctivo.test.ts'], {encoding: 'utf8', timeout: 600_000, maxBuffer: 64 * 1024 * 1024});
  const names = [...r.stdout.matchAll(/^(not )?ok \d+ - (H42 R\d+)/gm)];
  if (!names.length) return {ran: 0, failed: ['sin resultados']};
  return {ran: names.length, failed: names.filter(m => m[1]).map(m => m[2])};
}
const controls = new Map(), results = [];
for (const [id, file, from, to, selection] of mutants.filter((_, i) => i % Number(total) === Number(part))) {
  const bytes = readFileSync(file), text = bytes.toString('utf8'), eol = text.includes('\r\n') ? '\r\n' : '\n';
  const a = from.replaceAll('\n', eol), b = to.replaceAll('\n', eol);
  if (text.split(a).length !== 2) throw Error(id + ': la sustitución aplica ' + (text.split(a).length - 1) + ' veces');
  if (!controls.has(selection)) controls.set(selection, failures(selection));
  const control = controls.get(selection);
  let mutated;
  try { writeFileSync(file, text.split(a).join(b)); mutated = failures(selection); } finally { writeFileSync(file, bytes); }
  const killers = mutated.failed.filter(name => !control.failed.includes(name));
  results.push({id, file, from, to, selection, control, status: killers.length ? 'killed' : 'survived', killers});
  console.log(id, results.at(-1).status, killers.join(','));
  writeFileSync(out, JSON.stringify({platform: process.platform, node: process.version, results}, null, 1) + '\n');
}
