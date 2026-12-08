// H40.1 — campaña de mutación de la continuidad integral (ADR-F4-004) sobre la campaña H38 (199).
//
// Uso (en un worktree aislado, desacoplado, con dependencias instaladas):
//   node docs/admin/auditorias/h40/mutacion.mjs --plan                       clasificación, sin ejecutar
//   node docs/admin/auditorias/h40/mutacion.mjs WORKTREE PART TOTAL OUT.jsonl [ids,...]
//   node docs/admin/auditorias/h40/mutacion.mjs --summary OUT_DIR RESULT.json
//
// Reglas (las de H36–H38, sin cambios): cada mutante es una sustitución literal que debe aplicar
// EXACTAMENTE una vez; el archivo se restaura siempre. Novedades H40.1:
// - control por selección: la misma selección (archivos, patrón, almacén) se ejecuta SIN mutar en el
//   mismo worktree y el mutante solo muere por fallos NUEVOS respecto de ese control. Así un fallo
//   propio de la plataforma (Windows: symlinks, separadores de ruta) nunca cuenta como muerte;
// - resultados parciales en JSONL, una línea por mutante: una ejecución interrumpida se reanuda con
//   el mismo comando y salta lo ya concluido (killed / equivalent);
// - la evidencia H38 (h38-mutacion-resultado.json) no se modifica: se reutiliza lo no afectado por
//   el diff H39→H40 y se reejecuta lo afectado con sus testigos archivados como primera selección.
// Ningún recurso remoto: solo Miniflare local y repositorios Git temporales.
import {appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const auditorias = resolve(here, '..');
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const H37_RESULT = join(auditorias, 'h37-mutacion-resultado.json');
const H38_RESULT = join(auditorias, 'h38-mutacion-resultado.json');
const H38_SCRIPT = join(auditorias, 'h38-mutacion.mjs');

// ---------------------------------------------------------------- the archived campaign
const {mutants: h37} = await import(pathToFileURL(join(auditorias, 'h37-mutacion.mjs')).href);
// h38-mutacion.mjs does not export its campaign; load an unmodified copy that only adds the export.
const h38Source = readFileSync(H38_SCRIPT, 'utf8')
  .replace("'./h37-mutacion.mjs'", JSON.stringify(pathToFileURL(join(auditorias, 'h37-mutacion.mjs')).href))
  .replace("new URL('./h37-mutacion-resultado.json', import.meta.url)", "new URL(" + JSON.stringify(pathToFileURL(H37_RESULT).href) + ")")
  + '\nexport {campaign as __campaign, probes as __probes};\n';
const h38Module = join(tmpdir(), 'vet24-h40-h38-campaign-' + createHash('sha256').update(h38Source).digest('hex').slice(0, 12) + '.mjs');
writeFileSync(h38Module, h38Source);
const {__campaign: h38Campaign, __probes: h38Probes} = await import(pathToFileURL(h38Module).href);
const h37Archive = new Map(JSON.parse(readFileSync(H37_RESULT, 'utf8')).results.map(r => [r.id, r]));
const h38Archive = new Map(JSON.parse(readFileSync(H38_RESULT, 'utf8')).results.map(r => [r.id, r]));

// ---------------------------------------------------------------- what H40 changed (0a2107b..0650e0d)
const CO = 'scripts/clinics/dossier/core.ts', D1 = 'scripts/clinics/dossier/d1.ts', SV = 'scripts/clinics/dossier/service.ts',
  SM = 'scripts/clinics/dossier/simulated.ts', GR = 'scripts/clinics/dossier/git-reconciliation.ts',
  CT = 'scripts/clinics/dossier/continuity.ts', GJ = 'scripts/clinics/dossier/git-journal.ts',
  LO = 'scripts/clinics/git-fixtures/local.ts';
const H40_CHANGED_CODE = new Set([CO, D1, SV, SM, GR]);
const H40_CHANGED_TESTS = new Set(['h32-identidad', 'h34-correcciones', 'h38-git-reconciliation']);
// Code that did not change but whose behaviour now runs through the continuity database or the
// changed coordinator, and the editorial modules that call the changed core directly.
const H40_THROUGH = new Set([GJ, LO, 'scripts/clinics/editorial-bridge.ts', 'scripts/clinics/editorial-baseline.ts',
  'scripts/clinics/link-semantic-gate.ts', 'scripts/clinics/field-values.ts', 'scripts/clinics/plan-simulated-git-objects.ts',
  'scripts/clinics/dossier/migrations/0009_private_dossier.sql']);

// Every one of the 199 H38 mutants, with its current definition and archived evidence.
const all = new Map();
for (const m of h38Campaign) all.set(m.id, {...m, origin: m.archived ? 'h37' : 'h38'});
for (const [id, , file, find, replace, tests, equivalent] of h37) {
  if (!all.has(id) && h38Archive.has(id)) all.set(id, {id, file, find, replace, tests, equivalent, origin: 'h37', reusedInH38: true});
}
for (const id of h38Archive.keys()) if (!all.has(id)) throw Error('h38 mutant without definition: ' + id);

// H40 rewrote these lines; the mutant keeps its id and intent (same rule as H38 for X07/X08).
const h40Updated = new Map([
  ['R38-06', ["      if (await git.observeObjects(plan) !== 'verified') {\n        if (everVerified) await negative(row, 'objects_lost');\n        throw new GitFixtureFault('integrity');\n      }\n", '']],
]);

function affected(m) {
  if (H40_CHANGED_CODE.has(m.file) || H40_THROUGH.has(m.file)) return 'code';
  if ((m.tests ?? []).some(t => H40_CHANGED_TESTS.has(t)) || m.origin === 'h38') return 'witness_tests';
  return null;
}

// ---------------------------------------------------------------- new H40 mutants
// [id, family, file, find, replace, witnesses (test-name prefixes in h40-continuidad), equivalence?]
const W = (...names) => names;
export const h40 = [
  // continuity: witness, gate, protocol
  ['CN-01', 'continuidad', CT, "if(s.sequence<point.sequence)throw new DossierError('rollback_detected');", '', W('H40 C02-C03', 'H40 E01')],
  ['CN-02', 'continuidad', CT, "if(s.sequence!==point.sequence||s.digest!==point.digest)throw new DossierError('continuity_mismatch');",
    "if(s.sequence!==point.sequence)throw new DossierError('continuity_mismatch');", W('H40 C04')],
  ['CN-03', 'continuidad', CT, 'if(s.components.dossier_documental_restore.length||s.components.dossier_cas_guard.length||s.components.dossier_continuity_guard.length)',
    'if(false)', W('H40 C04', 'H40 C05'),
    'equivalente: cualquiera de esas filas solo puede existir por una escritura no coordinada, que cambia el resumen del punto y ya da continuity_mismatch en la comparación anterior; es defensa en profundidad'],
  ['CN-04', 'continuidad', CT, 'const raced=s.storeId===storeId&&s.sequence!==null&&s.sequence>point.sequence;', 'const raced=false;', W('H40 C09-C10')],
  ['CN-05', 'continuidad', CT, 'if(!w.pending)return w.point!;', 'return w.point!;', W('H40 C01', 'H40 C08')],
  ['CN-06', 'continuidad', CT, 'if(!s||s.pending||!same(s.point,expected))return null;', 'if(!s||!same(s.point,expected))return null;', W('H40 C09-C10', 'H40 C08')],
  ['CN-07', 'continuidad', CT, 'next.sequence<=(s.pending!.expected?.sequence??0)||', '', W('H40 W01')],
  ['CN-08', 'continuidad', CT, "if(s.pending!.purpose==='genesis')throw new DossierError('reconcile_required');", '', W('H40 W01')],
  ['CN-09', 'continuidad', CT, "WHEN (SELECT sequence FROM dossier_continuity WHERE id=1 AND store_id=?)=? THEN 1", "WHEN (SELECT sequence FROM dossier_continuity WHERE id=1 AND store_id=?)=? OR 1 THEN 1",
    W('H40 K01', 'H40 C08', 'H40 C04', 'H40 C09-C10')],
  ['CN-10', 'continuidad', CT, 'if(s.sequence===expected.sequence&&s.digest===expected.digest){', 'if(false){', W('H40 C08')],
  ['CN-11', 'continuidad', CT, 'if(s.sequence===point.sequence&&s.digest===point.digest)await witness.abort(token);', '', W('H40 E02-E03', 'H40 C08', 'H40 W01')],
  ['CN-12', 'continuidad', CT, 'if(stmts.some(s=>WRITE.test(s.sql)))return gate.transition(stmts.map(s=>s.real)) as never;', '', W('H40 C08', 'H40 R01')],
  ['CN-13', 'continuidad', CT, "if(after.storeId!==storeId||after.sequence!==point.sequence+1)throw new DossierError('reconcile_required');", '', W('H40 K01', 'H40 C08', 'H40 W01')],
  ['CN-14', 'continuidad', CT, "if(CONTINUITY_GUARD.test(message))throw new DossierError('continuity_mismatch');\n   if(DEFINITIVE", 'if(DEFINITIVE', W('H40 K01', 'H40 C04', 'H40 C08', 'H40 W01')],
  // identity
  ['ID-01', 'identidad', CT, "if(stores.has(storeId))throw new DossierError('identity_mismatch');", '', W('H40 C01')],
  ['ID-02', 'identidad', CT, "if(s.storeId!==storeId)throw new DossierError('identity_mismatch');", '', W('H40 K01', 'H40 C01', 'H40 C02-C03')],
  ['ID-03', 'identidad', CT, "if(env.storeId!==options.storeId)throw new DossierError('identity_mismatch');", '', W('H40 C02-C03')],
  ['ID-04', 'identidad', CT, "if(!STORE_ID.test(options.storeId))throw new DossierError('identity_mismatch');", '', W('H40 C01', 'H40 W01')],
  ['ID-05', 'identidad', CT, 'raw.prepare(\'INSERT INTO dossier_continuity (id,store_id,sequence) VALUES (1,?,1)\').bind(options.storeId),',
    'raw.prepare(\'INSERT INTO dossier_continuity (id,store_id,sequence) VALUES (1,?,1)\').bind(options.storeId.replace(/^./,\'0\')),', W('H40 C01')],
  // integral backup and restore
  ['BK-01', 'respaldo', CT, "if(!after?.point||after.pending||after.point.sequence!==point.sequence||after.point.digest!==point.digest)throw new DossierError('reconcile_required');", '',
    W('H40 K01', 'H40 W01')],
  ['BK-02', 'respaldo', CT, "if(!plain(env.components)||!COMPONENT_NAMES.every(n=>Object.hasOwn(env.components as object,n)))throw new DossierError('partial_restore');", '', W('H40 C02-C03')],
  ['BK-03', 'respaldo', CT, '||canonicalJson(manifestOf(components as Components))!==canonicalJson(env.manifest))', ')', W('H40 C02-C03', 'H40 W01')],
  ['BK-04', 'respaldo', CT, "env.keyId!==integrity.keyId||", '', W('H40 C02-C03', 'H40 W01'),
    'equivalente: la verificación del MAC usa la clave del puerto; un keyId ajeno con MAC de otra clave falla en integrity.verify con el mismo código invalid_snapshot'],
  ['RS-01', 'restauracion', CT, "if(env.sequence<w.point.sequence)throw new DossierError('rollback_detected');", '', W('H40 E01', 'H40 C02-C03')],
  ['RS-02', 'restauracion', CT, 'if(env.sequence!==w.point.sequence||env.digest!==w.point.digest)throw', 'if(env.sequence!==w.point.sequence)throw', W('H40 C02-C03', 'H40 W01')],
  ['RS-03', 'restauracion', CT, "if(w.pending)throw new DossierError('reconcile_required');", '', W('H40 C02-C03', 'H40 W01'),
    'equivalente: con una transición pendiente, witness.prepare (contrato del testigo: una pendiente como máximo, CN-06) devuelve null y restoreContinuityStore lanza el mismo reconcile_required antes de escribir nada'],
  ['RS-04', 'restauracion', CT, "raw.prepare('UPDATE dossier_git_fixture_operations SET generation=generation+1,version=version+1,lease_until=0'),",
    "raw.prepare('UPDATE dossier_git_fixture_operations SET version=version+1'),", W('H40 C09-C10', 'H40 C05', 'H40 C06')],
  ['RS-05', 'restauracion', CT, 'raw.batch([emptyGuard(raw),...inserts,', 'raw.batch([...inserts,', W('H40 C02-C03', 'H40 W01')],
  ['RS-06', 'restauracion', CT, "if((components.dossier_continuity as Row[]).length!==1||cont.store_id!==options.storeId||cont.sequence!==env.sequence)throw new DossierError('invalid_snapshot');", '',
    W('H40 C02-C03', 'H40 W01'),
    'equivalente: el resumen firmado se recalcula con options.storeId y env.sequence sobre los componentes; una fila de continuidad distinta da otro resumen o, tras el lote, una secuencia distinta de env.sequence+1 (reconcile_required) sin confirmar el testigo'],
  ['DM-01', 'respaldo', D1, "db.prepare(`INSERT INTO dossier_documental_restore (id,restored_at) VALUES (1,${NOW_MS})`),", '', W('H40 C05', 'H40 W01')],
  ['DM-02', 'respaldo', SV, "if(documental)throw new DossierError('continuity_required');", '', W('H40 E01')],
  ['DM-03', 'respaldo', SM, 'const store=await build(head,dossiers,options,true);', 'const store=await build(head,dossiers,options,false);', W('H40 W01')],
  ['DM-04', 'respaldo', D1, 'return d1DossierService(db,{...options,documental:await documentalMark(db)},integrity);', 'return d1DossierService(db,{...options,documental:false},integrity);', W('H40 W01')],
  // one-time dispatch
  ['DC-01', 'despacho', GR, 'if (!await witness.consumeDispatch(row.fixture_id, row.operation_id)) throw new Consumed();', 'await witness.consumeDispatch(row.fixture_id, row.operation_id);', W('H40 K02', 'H40 C05', 'H40 C06')],
  ['DC-02', 'despacho', GR, 'if (!await witness.consumeDispatch(row.fixture_id, row.operation_id)) throw new Consumed();', '', W('H40 K02', 'H40 C05', 'H40 C06')],
  ['DC-03', 'despacho', CT, 'if(f.operationId!==operationId||f.dispatchConsumed||f.negative)return false;', 'if(f.operationId!==operationId||f.negative)return false;', W('H40 K02', 'H40 C05', 'H40 C06')],
  ['DC-04', 'despacho', GR, "if (binding) return result('reconcile_required', 'integrity');", '', W('H40 C05')],
  ['DC-05', 'despacho', CT, "if(f)return f.storeId===b.storeId&&f.operationId===b.operationId&&f.intentDigest===b.intentDigest?'same':'conflict';", "if(f)return 'same';", W('H40 W01', 'H40 C05')],
  ['DC-06', 'despacho', GR, "if (bound === 'conflict') return result('reconcile_required', 'integrity', row.observation);", '', W('H40 C05'),
    'equivalente: tras un conflicto se relee la asociación existente, que no coincide con la fila (almacén, operación o resumen de intención), y la comprobación siguiente devuelve el mismo reconcile_required/integrity'],
  ['DC-07', 'despacho', GR, 'binding.intentDigest !== intentDigest(row)) return', 'false) return', W('H40 K02', 'H40 C05', 'H40 W01')],
  ['DC-08', 'despacho', GR, '      await continuity.gate.verify();\n', '', W('H40 C04', 'H40 C05'),
    'equivalente: la primera lectura del diario (journal.get) pasa por continuityDatabase, que verifica la continuidad en el mismo lote antes de devolver nada'],
  // quarantine (sticky negative evidence)
  ['QU-01', 'cuarentena', GR, "if (binding.negative) return result('reconcile_required', negativeReason[binding.negative], row.observation);", '', W('H40 G01', 'H40 G01', 'H40 G02-G03')],
  ['QU-02', 'cuarentena', GR, '    if (flags.negative) {', '    if (false) {', W('H40 K03', 'H40 G01', 'H40 G02-G03')],
  ['QU-03', 'cuarentena', GR, "if (everVerified && observation !== 'matching') {", 'if (false) {', W('H40 G02-G03')],
  ['QU-04', 'cuarentena', GR, "        await negative(row, 'base_diverged');\n        throw new GitFixtureFault('conflict');\n      }\n      let checked;",
    "        throw new GitFixtureFault('conflict');\n      }\n      let checked;", W('H40 G02-G03', 'H40 G01')],
  ['QU-05', 'cuarentena', GR, 'try { await witness.markVerified(row.fixture_id, row.operation_id); }', 'try { }', W('H40 G02-G03', 'H40 G01')],
  ['QU-06', 'cuarentena', CT, "if(f.operationId!==operationId||f.negative)throw new DossierError('reconcile_required');", '', W('H40 G01', 'H40 W01')],
  ['QU-07', 'cuarentena', CT, 'f.negative??=reason;', 'f.negative=reason;', W('H40 W01')],
  ['QU-08', 'cuarentena', GR, "if (everVerified) await negative(row, 'objects_lost');", '', W('H40 G02-G03')],
  ['QU-09', 'cuarentena', GR, "      await negative(row, row.reason === 'dossier_or_registry_changed' ? 'dossier_or_registry_changed' : 'ref_diverged');\n", '', W('H40 K03', 'H40 G01')],
  ['QU-10', 'cuarentena', GR, "if (observation === 'diverged' || (row.ref_attempted && observation === 'receipt_only')) {", 'if (false) {', W('H40 K03', 'H40 G01', 'H40 G02-G03')],
  ['QU-11', 'cuarentena', GR, 'if (everVerified) await witness.beginObservation(row.fixture_id);', '', W('H40 G02-G03', 'H40 G02-G03', 'H40 P01')],
  // supersedes (H39-01)
  ['SU-01', 'supersedes', CO, "for(const replaced of e.supersedes??[])if(state.get(replaced)==='approve')state.set(replaced,'invalidated');", '', W('H40 E01')],
  ['SU-02', 'supersedes', CO, 'if(supersedes.length)clean.supersedes=supersedes;', '', W('H40 E01')],
  ['SU-03', 'supersedes', CO, ' const approved=approvedFieldOf(d.entries,registry);\n assertSingleApproval(approved);', ' const approved=approvedFieldOf(d.entries,registry);', W('H40 E02-E03')],
  ['SU-04', 'supersedes', CO, "if(decision.supersedes)return createHash('sha256')", "if(false)return createHash('sha256')", W('H40 E02-E03', 'H40 E02-E03', 'H40 E01')],
  ['SU-05', 'supersedes', CO, '(competing.some(id=>!replaced.includes(id))||replaced.some(id=>own.get(id)!==target.field))', '(competing.some(id=>!replaced.includes(id)))', W('H40 E02-E03', 'H40 E02-E03')],
  ['SU-06', 'supersedes', CO, "||(clean.outcome!=='approve'&&replaced.length))throw bad();", '))throw bad();', W('H40 E02-E03'),
    'equivalente: validateEntry ya rechaza una decisión con supersedes cuyo resultado no es approve antes de esta comprobación del replay'],
  ['SU-07', 'supersedes', CO, "raw.supersedes.length>dossierLimits.maxEntries||raw.outcome!=='approve'||", 'raw.supersedes.length>dossierLimits.maxEntries||', W('H40 E02-E03'),
    'equivalente: el replay de validateExportBody rechaza supersedes en una decisión que no es approve (comprobación independiente)'],
  ['SU-08', 'supersedes', CO, 'x===raw.candidateId||', '', W('H40 E02-E03', 'H40 E02-E03', 'H40 W01')],
  ['SU-09', 'supersedes', CO, '   const effective=approvedFieldOf(d.entries,i.registry);\n   assertSingleApproval(effective);', '   const effective=approvedFieldOf(d.entries,i.registry);', W('H40 E02-E03', 'H40 W01'),
    'equivalente: una historia con dos aprobaciones efectivas del mismo campo ya contiene un competidor del objetivo y planAppend la rechaza con conflicting_approval antes de añadir nada; la escritura queda cerrada igual'],
  // registry CAS (H39-06)
  ['RC-01', 'cas_registro', D1, 'db.prepare(`INSERT INTO dossier_cas_guard (ok) SELECT CASE WHEN ${REGISTRY_REVISION}=? THEN 1 ELSE NULL END`).bind(slug,slug,revision),', '', W('H40 R01')],
  ['RC-02', 'cas_registro', D1, 'if(CAS_GUARD.test(message))continue;', 'if(false)continue;', W('H40 R01')],
  ['RC-03', 'cas_registro', D1, 'if(applied===1)return;', 'if(applied===1)continue;', W('H40 R02')],
  ['RC-04', 'cas_registro', D1, "db.prepare('INSERT INTO dossier_registry_transitions (transition_id,slug,revision_before) VALUES (?,?,?)').bind(transition,slug,revision),", '', W('H40 R02')],
  // D15 reclassified (H39-07) and the commit log
  ['D15-R', 'd15', D1, '||Number(headUpdate?.meta?.changes)!==1)', '){}else if(false)', W('H40 M01')],
  ['D15-I', 'd15', D1, 'const headUpdate=results[headIndex];', 'const headUpdate=results[0];', W('H40 M01')],
  ['FC-01', 'd15', D1, 'if(!options.fullCommitLog)stmts.push(', 'stmts.push(', W('H40 C07')],
  // the commit error mapping (H40 integration finding)
  ['SV-01', 'continuidad', SV, '     if(error instanceof DossierError)throw error;\n', '', W('H40 C08')],
  ['SV-02', 'continuidad', D1, 'throw error instanceof StorageFault||error instanceof DossierError?error:new StorageFault', 'throw error instanceof StorageFault?error:new StorageFault', W('H40 C04', 'H40 C08')],
];
for (const row of h40) if (all.has(row[0])) throw Error('duplicate id ' + row[0]);

// ---------------------------------------------------------------- campaign
function campaign() {
  const list = [];
  for (const m of all.values()) {
    const why = affected(m);
    const updated = h40Updated.get(m.id);
    const archived = h38Archive.get(m.id);
    list.push({id: m.id, origin: m.origin, file: m.file, find: updated?.[0] ?? m.find, replace: updated?.[1] ?? m.replace,
      tests: m.tests, name: m.name, equivalent: m.equivalent, archived, rerun: why, h37: h37Archive.get(m.id)});
  }
  for (const [id, family, file, find, replace, witnesses, equivalent] of h40)
    list.push({id, origin: 'h40', family, file, find, replace, witnesses, equivalent: equivalent ?? undefined, rerun: 'new'});
  return list;
}

// ---------------------------------------------------------------- runner
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LABEL = /^\[(?:simulated|d1)\] /;
const SKIP_D1 = 'un expediente lleno sigue registrando|sin espacio, una corrida registra|limits: dossiers per store';
const PARITY = ['h31-expediente-privado', 'h31-flujo-editorial', 'h31-frontera-marcadores', 'h32-identidad', 'h34-correcciones', 'h36-f4-0',
  'auditoria-regresiones', 'h37-f4-1-paridad'];
const STORE_PATH = new Set([CO, SV, SM, D1, 'scripts/clinics/editorial-bridge.ts', 'scripts/clinics/editorial-baseline.ts',
  'scripts/clinics/link-semantic-gate.ts', 'scripts/clinics/field-values.ts', 'scripts/clinics/dossier/migrations/0009_private_dossier.sql']);

function spawn(root, files, pattern, backend) {
  const args = ['--test', '--test-concurrency=2', '--test-timeout=240000', '--test-reporter=tap'];
  if (pattern) args.push('--test-name-pattern=' + pattern);
  else if (backend === 'd1') args.push('--test-skip-pattern=' + SKIP_D1);
  const t = spawnSync(process.execPath, [...args, ...files.map(n => 'tests/unit/' + n + '.test.ts')], {
    cwd: root, encoding: 'utf8', timeout: 1_500_000, maxBuffer: 64 << 20,
    env: {...process.env, ...(backend === 'd1' ? {VET24_DOSSIER_BACKEND: 'd1'} : {VET24_DOSSIER_BACKEND: ''})},
  });
  const out = t.stdout ?? '';
  const failures = [...new Set([...out.matchAll(/^\s*not ok \d+ - (.+?)(?: # .*)?$/gm)].map(m => m[1]))];
  const tests = Number(out.match(/^# tests (\d+)/m)?.[1] ?? 0) - Number(out.match(/^# skipped (\d+)/m)?.[1] ?? 0);
  const infrastructure = !!t.error || t.status === null || /ERR_MODULE_NOT_FOUND|ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX/.test(out) || tests === 0;
  const timeout = /testTimeoutFailure|cancelledByParent/.test(out);
  return {status: t.status, failures, tests, infrastructure, timeout, tail: infrastructure ? out.slice(-1500) + (t.stderr ?? '').slice(-800) : undefined};
}
// The control of a selection is the same selection without the mutant, in the same worktree.
let pristine = (fn) => fn();
function controller(root, cacheFile) {
  const cache = new Map();
  if (existsSync(cacheFile)) for (const line of readFileSync(cacheFile, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line); cache.set(r.key, r);
  }
  return (files, pattern, backend) => {
    const key = JSON.stringify([files, pattern, backend]);
    if (!cache.has(key)) {
      // The control ALWAYS runs on the pristine tree: the mutant is taken out while it runs.
      const r = pristine(() => spawn(root, files, pattern, backend));
      const row = {key, failures: r.failures, tests: r.tests, infrastructure: r.infrastructure};
      cache.set(key, row);
      appendFileSync(cacheFile, JSON.stringify(row) + '\n');
    }
    return cache.get(key);
  };
}
function trial(root, control, files, pattern, backend) {
  const base = control(files, pattern, backend);
  if (base.infrastructure) return {outcome: 'invalid_control', files, pattern, backend};
  const r = spawn(root, files, pattern, backend);
  const fresh = r.failures.filter(f => !base.failures.includes(f) && !/^tests[\\/]unit[\\/]/.test(f));
  const fileLevel = r.failures.filter(f => /^tests[\\/]unit[\\/]/.test(f) && !base.failures.includes(f));
  if (r.infrastructure && !fresh.length) return {outcome: 'invalid_run', files, pattern, backend, diagnostic: r.tail};
  const outcome = fresh.length || fileLevel.length ? 'killed' : 'survived';
  return {outcome, files, pattern, backend, failures: fresh.slice(0, 4), ...(fileLevel.length ? {fileLevel} : {}),
    ...(r.timeout ? {timeout: true} : {}), ...(base.failures.length ? {controlFailures: base.failures.length} : {})};
}
const testFile = (root, name) => readdirSync(join(root, 'tests/unit')).filter(f => f.endsWith('.test.ts'))
  .filter(f => readFileSync(join(root, 'tests/unit', f), 'utf8').includes(name.replace(LABEL, ''))).map(f => f.slice(0, -8));
function witnessesOf(m) {
  if (m.origin === 'h40') return m.witnesses.map(name => ({name, backend: 'sim', files: ['h40-continuidad']}));
  const list = [];
  const a = m.archived;
  const probe = h38Probes[m.id];
  if (m.origin === 'h38') for (const name of a?.real?.failures ?? []) list.push({name, backend: 'sim', files: ['h38-git-reconciliation']});
  else {
    for (const name of probe ?? a?.sim?.failures ?? m.h37?.killedBy ?? []) list.push({name, backend: 'sim'});
    for (const name of probe ?? a?.real?.failures ?? m.h37?.d1KilledBy ?? []) list.push({name, backend: 'd1'});
  }
  return list;
}
function fullSelections(m) {
  if (m.origin === 'h40') return [{files: ['h40-continuidad', 'h38-git-reconciliation'], backend: 'sim'}];
  if (m.origin === 'h38') return [{files: ['h38-git-reconciliation', 'h40-continuidad'], backend: 'sim'}];
  const out = [{files: [...new Set([...(m.tests ?? []), 'h40-continuidad'])], backend: 'sim'}];
  if (STORE_PATH.has(m.file)) out.push({files: [...new Set([...PARITY, 'h37-f4-1-d1'])], backend: 'd1'});
  return out;
}
function execute(root, control, m) {
  const runs = [];
  const seen = new Set();
  for (const w of witnessesOf(m)) {
    const name = w.name.replace(LABEL, w.backend === 'd1' ? '[d1] ' : '[simulated] ');
    const files = w.files ?? testFile(root, w.name);
    if (!files.length) { runs.push({outcome: 'witness_not_found', name: w.name}); continue; }
    const pattern = '^' + escape(LABEL.test(w.name) ? name : w.name.replace(LABEL, ''));
    const key = JSON.stringify([files, pattern, w.backend]);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = trial(root, control, files, pattern, w.backend);
    runs.push(r);
    if (r.outcome === 'killed') return {verdict: 'killed', scope: 'witness', runs};
  }
  for (const s of fullSelections(m)) {
    const r = trial(root, control, s.files, null, s.backend);
    runs.push(r);
    if (r.outcome === 'killed') return {verdict: 'killed', scope: 'targeted_full', runs};
  }
  if (runs.some(r => r.outcome === 'invalid_run' || r.outcome === 'invalid_control')) return {verdict: 'invalid_run', runs};
  return {verdict: m.equivalent ? 'equivalent' : 'survived', runs};
}

// A Windows checkout has CRLF; the archived definitions are LF. The substitution keeps the file's EOL.
const eol = (text, original) => original.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text;

// ---------------------------------------------------------------- entry points
const args = process.argv.slice(2);
if (import.meta.main && args[0] === '--plan') {
  const list = campaign();
  const by = {};
  for (const m of list) { const k = m.rerun ? 'rerun:' + m.rerun : 'reuse_h38'; by[k] = (by[k] ?? 0) + 1; }
  console.log(JSON.stringify({total: list.length, by,
    reuse: list.filter(m => !m.rerun).map(m => m.id + ':' + m.file)}, null, 1));
  if (args[1]) {
    const root = resolve(args[1]);
    const bad = list.filter(m => m.rerun).map(m => {
      const text = readFileSync(join(root, m.file), 'utf8');
      return {id: m.id, n: text.split(eol(m.find, text)).length - 1};
    }).filter(x => x.n !== 1);
    console.log('not applying exactly once:', JSON.stringify(bad));
  }
} else if (import.meta.main && args[0] === '--summary') {
  const [, dir, out] = args;
  const rows = new Map();
  for (const f of readdirSync(dir).filter(f => f.endsWith('.jsonl') && !f.startsWith('control'))) for (const line of readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line);
    const prev = rows.get(r.id);
    if (!prev || ['killed', 'equivalent'].includes(r.verdict) || !['killed', 'equivalent'].includes(prev.verdict)) rows.set(r.id, r);
  }
  const list = campaign();
  const results = list.map(m => m.rerun ? (rows.get(m.id) ?? {id: m.id, verdict: 'missing'}) :
    {id: m.id, file: m.file, origin: m.origin, verdict: m.archived.verdict, source: 'h38_reused',
      reason: 'archivo y pruebas testigo sin cambios entre 0a2107b y el candidato H40', ...(m.archived.equivalence ? {equivalence: m.archived.equivalence} : {})});
  const count = (pred) => results.filter(pred).length;
  const summary = {
    total: results.length, h38Total: all.size, h38Reused: count(r => r.source === 'h38_reused'),
    h38Reexecuted: count(r => r.source === 'h40_reexecuted'), h40New: count(r => r.source === 'h40_new'),
    killed: count(r => r.verdict === 'killed'),
    equivalent: results.filter(r => r.verdict === 'equivalent').map(r => r.id),
    nonEquivalentSurvivors: results.filter(r => r.verdict === 'survived').map(r => r.id),
    notApplied: results.filter(r => r.verdict === 'not_applied').map(r => r.id),
    invalid: results.filter(r => r.verdict === 'invalid_run').map(r => r.id),
    missing: results.filter(r => r.verdict === 'missing').map(r => r.id),
  };
  const doc = {node: process.version, git: spawnSync('git', ['--version'], {encoding: 'utf8'}).stdout.trim(), platform: process.platform,
    code: process.env.H40_CODE_SHA ?? null,
    archived: {h37: {file: 'docs/admin/auditorias/h37-mutacion-resultado.json', sha256: sha256(H37_RESULT)},
      h38: {file: 'docs/admin/auditorias/h38-mutacion-resultado.json', sha256: sha256(H38_RESULT)}},
    summary, results};
  writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
  console.log(JSON.stringify(summary, null, 1));
  if (summary.nonEquivalentSurvivors.length || summary.notApplied.length || summary.invalid.length || summary.missing.length) process.exitCode = 1;
} else if (import.meta.main) {
  const [worktree, part, total, outfile, only] = args;
  if (!worktree || !outfile || !Number.isInteger(+part) || !Number.isInteger(+total) || +part < 0 || +part >= +total)
    throw Error('usage: mutacion.mjs WORKTREE PART TOTAL OUT.jsonl [ID,...]');
  const root = resolve(worktree);
  const dirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], {cwd: root, encoding: 'utf8'}).stdout.trim();
  if (dirty) throw Error('the mutation worktree must start clean: ' + dirty);
  const ids = only?.split(',');
  const selected = campaign().filter(m => m.rerun).filter(m => !ids || ids.includes(m.id)).filter((_, i) => ids || i % +total === +part);
  mkdirSync(dirname(resolve(outfile)), {recursive: true});
  const done = new Set();
  if (existsSync(outfile)) for (const line of readFileSync(outfile, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line); if (['killed', 'equivalent'].includes(r.verdict)) done.add(r.id);
  }
  const control = controller(root, join(dirname(resolve(outfile)), 'control-' + part + '.jsonl'));
  for (const m of selected) {
    if (done.has(m.id)) continue;
    const path = join(root, m.file);
    const original = readFileSync(path, 'utf8');
    const find = eol(m.find, original), replace = eol(m.replace, original);
    const matches = original.split(find).length - 1;
    let data = {id: m.id, origin: m.origin, ...(m.family ? {family: m.family} : {}), file: m.file, verdict: 'not_applied', matches,
      source: m.origin === 'h40' ? 'h40_new' : 'h40_reexecuted', ...(m.rerun !== 'new' ? {affectedBy: m.rerun} : {})};
    if (matches === 1 && find !== replace) {
      const mutated = original.replace(find, () => replace);
      writeFileSync(path, mutated);
      pristine = (fn) => { writeFileSync(path, original); try { return fn(); } finally { writeFileSync(path, mutated); } };
      const started = Date.now();
      try {
        const r = execute(root, control, m);
        data = {...data, ...r, seconds: Math.round((Date.now() - started) / 1000), ...(r.verdict === 'equivalent' ? {equivalence: m.equivalent} : {})};
      } finally { writeFileSync(path, original); pristine = (fn) => fn(); }
    }
    appendFileSync(outfile, JSON.stringify(data) + '\n');
    console.log(m.id, data.verdict, data.scope ?? '', data.seconds ?? '');
  }
}
