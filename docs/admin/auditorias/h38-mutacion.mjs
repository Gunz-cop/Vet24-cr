// Run on a dedicated detached worktree with installed dependencies.
// node docs/admin/auditorias/h38-mutacion.mjs WORKTREE PART TOTAL OUTPUT.jsonl
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {mutants as h37} from './h37-mutacion.mjs';

const old = JSON.parse(readFileSync(new URL('./h37-mutacion-resultado.json', import.meta.url)));
const history = new Map(old.results.map(row => [row.id, row]));
const core = 'scripts/clinics/dossier/core.ts';
const bridge = 'scripts/clinics/editorial-bridge.ts';
const d1 = 'scripts/clinics/dossier/d1.ts';
const journal = 'scripts/clinics/dossier/git-journal.ts';
const service = 'scripts/clinics/dossier/git-reconciliation.ts';
const local = 'scripts/clinics/git-fixtures/local.ts';
const planner = 'scripts/clinics/plan-simulated-git-objects.ts';
const changed = new Set([core, bridge, d1]);
const h38 = [
  ['G38-01', local, "'verify ' + baseRef + ' ' + plan.baseCommit + '\\n' +", "'' +", 'native CAS detects a base move'],
  ['G38-02', local, "'create ' + plan.ref + ' ' + plan.objects.commitSha", "'update ' + plan.ref + ' ' + plan.objects.commitSha", 'native CAS preserves a concurrently created target'],
  ['G38-03', local, "'create ' + receiptRef(plan.ref) + ' ' + plan.objects.commitSha + '\\n' +", "'' +", 'parity and privacy'],
  ['G38-04', local, "privateMarker.test(Buffer.from(o.bytes).toString('utf8'))", 'false', 'injected canary'],
  ['G38-05', local, 'hash(o.kind, o.bytes) !== o.sha', 'false', 'prevalidates hashes before invoking Git'],
  ['G38-06', local, 'if (!verifyCommittedClinic({...base, snapshot: base}))', 'if (false)', 'rejects a noncanonical base tree'],
  ['G38-07', planner, 'objects?.set(sha,bytes);', '', 'parity and privacy'],
  ['G38-08', local, "if (result.status === 0) throw new GitFixtureFault('conflict');", 'if (result.status === 0) continue;', 'dangling symbolic destination'],
  ['G38-09', local, 'initial.tip || initial.receipt || initial.namespaceConflict', 'initial.tip || initial.receipt', 'descendant of the planned reference'],
  ['G38-10', local, 'bytes: Buffer.from(plan.blob.bytes)', 'bytes: plan.blob.bytes', 'mutating a projected buffer while a guard waits'],
  ['R38-01', service, "if (observation !== 'matching') throw new GitFixtureFault('outcome_unknown');",
    "if (observation === 'absent') throw new GitFixtureFault('outcome_unknown');", 'matching tip without atomic receipt'],
  ['R38-02', service, 'await git.stageObjects(plan, () => preflight(writing))', 'await git.stageObjects(plan, async () => {})', 'revalidates a retirement before each Git object'],
  ['R38-03', service, "if (row.state !== 'prepared') return await settle(row, request, row.ref_attempted ? 'outcome_unknown' : 'interrupted_objects');",
    "if (row.state === 'ref_pending' || (row.state === 'reconcile_required' && row.ref_attempted)) await git.stageRef((await checkedPlan(row, request)).plan);\n      if (row.state !== 'prepared') return await settle(row, request, row.ref_attempted ? 'outcome_unknown' : 'interrupted_objects');",
    'lost reply before Git effect'],
  ['R38-04', service, 'Object.entries(prepared.intent).some(([key, value]) => row[key as keyof Intent] !== value)', 'false', 'recovery binds the full reprojected plan'],
  ['R38-05', service, "if (row.observation === 'receipt_only' || row.observation === 'diverged' || row.reason === 'dossier_or_registry_changed')",
    'if (false)', 'later foreign update or deletion'],
  ['R38-06', service, "if (await git.observeObjects(plan) !== 'verified') throw new GitFixtureFault('integrity');",
    '', 'recovery rejects lost or corrupt object evidence'],
  ['R38-07', journal, 'AND lease_until<=\${NOW_MS}', '', 'concurrent executors'],
  ['R38-08', service, "if (observation !== 'matching' || final.base !== row.base_commit)", "if (false)", 'reference changes during final observation'],
  ['D38-01', journal, 'AND generation=? AND lease_until>\${NOW_MS} AND', 'AND generation=? AND', 'expired generation guard remains effective before takeover'],
  ['D38-02', journal, "requireLive ? 'AND ' + guard : ''", "false ? 'AND ' + guard : ''", 'final D1 SQL CAS'],
  ['D38-03', journal, 'WHERE dossier_id=? AND slug=? AND revision=?', 'WHERE dossier_id=? AND slug=? AND (? IS NOT NULL)', 'journal guards enforce the dossier revision'],
  ['D38-04', journal, "if (!next[row.state].includes(state)) throw new Error('journal_transition');", '', 'journal guards enforce the dossier revision'],
  ['D38-05', journal, 'WHERE fixture_id=? AND changes()=1', 'WHERE fixture_id=?', 'journal guards enforce the dossier revision'],
  ['P38-01', core, "return [...retired].some(mark=>mark.startsWith('href0003:'));", 'return false;', 'exact 0003 retirement'],
  ['P38-02', core, 'd.capacityBlocked===true||', '', 'oversized negative evidence'],
  ['P38-03', core, 'storedBytes(touched(d,[...pending,finding]))>maxActiveBytes', 'false', 'oversized negative evidence'],
  ['P38-04', core, '...(item.capacityBlocked===true?{capacityBlocked:true as const}:{})', '', 'oversized negative evidence'],
  ['P38-05', core, 'd.capacityBlocked===true||storedBytes(d)>maxActiveBytes', 'd.capacityBlocked===true', 'authentic legacy D1 row'],
];

const h37Updated = new Map([
  ['X07', ['const capacity=dossierLimits.maxEntries+(negative?dossierLimits.findingReserve:0);',
    'const capacity=dossierLimits.maxEntries;']],
  ['X08', ['d.entries.length+pending.length>=dossierLimits.maxEntries+dossierLimits.findingReserve||',
    'd.entries.length+pending.length>=dossierLimits.maxEntries||']],
]);
// Re-run changed subjects and the effects that rely directly on the changed core/bridge/D1
// contracts (the editorial baseline, shared service and simulated adapter). Keep the H37 JSON intact.
const support = new Set(['scripts/clinics/dossier/service.ts', 'scripts/clinics/dossier/simulated.ts',
  'scripts/clinics/editorial-baseline.ts', 'scripts/clinics/dossier/migrations/0009_private_dossier.sql',
  'scripts/clinics/link-semantic-gate.ts']);
const campaign = [
  ...h37.filter(row => changed.has(row[2]) || support.has(row[2])).map(([id, , file, find, replace, tests, equivalent]) => {
    const archived = history.get(id);
    return {id, file, find: h37Updated.get(id)?.[0] ?? find, replace: h37Updated.get(id)?.[1] ?? replace,
      tests, equivalent, archived};
  }),
  ...h38.map(([id, file, find, replace, name]) => ({id, file, find, replace, name})),
];
export const reused = h37.filter(m => !campaign.some(x => x.id === m[0])).map(m => m[0]);

const probes = {
  'C37-02': ['H37 registro persistente: los retiros de 0003'],
  N04: ['H37 2.6 integridad estructural: borrar una fila auténtica'],
  B08: ['H33-01 la derivación exige', 'H33-01 (invertido) una línea base obsoleta o vacía'],
  K02: ['H35-02 irreversibilidad conservada'],
  D02: ['H37 2.1/2.2 CAS en el puerto'],
  D15: ['H37 2.1/2.2 CAS en el puerto'],
};

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function run(root, files, names, useD1) {
  const args = ['--test', '--test-timeout=120000', '--test-reporter=tap'];
  const label = /^\[(?:simulated|d1)\] /;
  const witnessNames = names?.map(name => name.replace(label, useD1 ? '[d1] ' : '[simulated] '));
  const pattern = witnessNames?.length ? new RegExp(witnessNames.map(escape).join('|')) : null;
  const paths = files.map(n => 'tests/unit/' + n + '.test.ts');
  // Prefer the archived killing witnesses. If a name is dynamic or shared,
  // keep the original list so the test can still be discovered.
  const byName = (name) => paths.filter(file => readFileSync(join(root, file), 'utf8').includes(name.replace(label, '')));
  const candidates = pattern ? witnessNames.map(byName) : [];
  const selectedFiles = candidates.length && candidates.every(matches => matches.length)
    ? [...new Set(candidates.flat())] : paths;
  if (pattern) args.push('--test-name-pattern=' + pattern.source);
  else if (useD1) args.push('--test-skip-pattern=un expediente lleno sigue registrando|sin espacio, una corrida registra|limits: dossiers per store');
  const test = spawnSync(process.execPath, [...args, ...selectedFiles], {
    cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 16 << 20,
    env: {...process.env, ...(useD1 ? {VET24_DOSSIER_BACKEND: 'd1'} : {})},
  });
  const output = test.stdout ?? '';
  const failures = [...output.matchAll(/^not ok \d+ - (.+)$/gm)].map(m => m[1]);
  const selected = pattern
    ? [...output.matchAll(/^# Subtest: (.+)$/gm)].filter(match => pattern.test(match[1])).length
    : Number(output.match(/^# tests (\d+)/m)?.[1] ?? 0) - Number(output.match(/^# skipped (\d+)/m)?.[1] ?? 0);
  const infrastructure = test.error || test.status === null || /hookFailed|ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|SyntaxError:|testTimeoutFailure/.test(output) ||
    failures.some(name => name.startsWith('tests/unit/')) || selected === 0;
  return {outcome: infrastructure || (test.status !== 0 && failures.length === 0) ? 'invalid_run' : test.status === 0 ? 'survived' : 'killed',
    failures, ...(infrastructure ? {diagnostic: output.slice(-1800)} : {})};
}

function replay(root, files, names, useD1, wasKilled) {
  if (!names?.length || !wasKilled) return run(root, files, names, useD1);
  const slow = (name) => /fallo en CUALQUIER sentencia|sin espacio, los candidatos|un expediente lleno/.test(name);
  const ordered = [...names].sort((a, b) => Number(slow(a)) - Number(slow(b)));
  for (const witness of ordered) {
    const trial = run(root, files, [witness], useD1);
    if (trial.outcome === 'killed') return trial;
  }
  return run(root, files, undefined, useD1);
}

if (import.meta.main) {
  const [worktree, part, total, outfile] = process.argv.slice(2);
  if (!worktree || !outfile || !Number.isInteger(+part) || +part < 0 || !Number.isInteger(+total) || +part >= +total) {
    throw Error('usage: h38-mutacion.mjs WORKTREE PART TOTAL OUTPUT.jsonl');
  }
  const root = resolve(worktree);
  const family = process.argv[6];
  if (family && !['h37', 'h38'].includes(family)) throw Error('unknown mutation family');
  const selected = campaign.filter((m) => !family || Boolean(m.archived) === (family === 'h37'))
    .filter((_, index) => index % +total === +part);
  const completed = new Map();
  try { for (const line of readFileSync(outfile, 'utf8').trim().split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (['killed', 'equivalent'].includes(row.verdict)) completed.set(row.id, row);
  } } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const m of selected) {
    if (completed.has(m.id)) continue;
    const path = join(root, m.file);
    const original = readFileSync(path, 'utf8');
    const matches = original.split(m.find).length - 1;
    let data = {id: m.id, file: m.file, verdict: 'not_applied', matches};
    if (matches === 1 && m.find !== m.replace) {
      writeFileSync(path, original.replace(m.find, () => m.replace));
      try {
        const simulatedNames = m.archived?.killedBy?.length ? m.archived.killedBy : m.archived?.d1KilledBy;
        const sim = m.name ? null : replay(root, m.tests, probes[m.id] ?? simulatedNames,
          false, m.archived.simulated === 'killed');
        let real = m.name ? run(root, ['h38-git-reconciliation'], [m.name], false) : null;
        if (m.archived?.d1 !== undefined && m.archived.d1 !== 'not_run' &&
          (m.archived.d1 === 'killed' || sim.outcome !== 'killed')) {
          const files = [...new Set([...m.tests, 'h37-f4-1-d1'])];
          const names = probes[m.id] ??
            (m.archived.d1KilledBy?.length ? m.archived.d1KilledBy : m.archived.killedBy);
          real = replay(root, files, names, true, m.archived.d1 === 'killed');
        }
        const outcomes = [sim?.outcome, real?.outcome];
        const verdict = outcomes.includes('invalid_run') ? 'invalid_run' : outcomes.includes('killed') ? 'killed' : m.equivalent ? 'equivalent' : 'survived';
        data = {...data, verdict, sim, real, ...(m.equivalent ? {equivalence: m.equivalent} : {})};
      } finally { writeFileSync(path, original); }
    }
    appendFileSync(outfile, JSON.stringify(data) + '\n');
    completed.set(m.id, data);
    console.log(m.id, data.verdict);
  }
  if (selected.some(m => !['killed', 'equivalent'].includes(completed.get(m.id)?.verdict))) process.exitCode = 1;
}
