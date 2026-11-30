import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/* Real Git history. The gate code is copied INTO the temporary repository, as in a
 * CI checkout, so a PR that edits the validator really runs its edited copy.
 * Every assertion checks the exact error list (audit H-04). */
const root = fileURLToPath(new URL('../../', import.meta.url));
const clinic = (p: { slug?: string; id?: number; web?: string; lat?: number; lng?: number } = {}) => ['---', `id: ${p.id ?? 1}`, 'nombre: Prueba',
  'provincia: San José', 'zona: Centro', 'direccion: Calle', 'horarioTexto: Por confirmar', 'categoriaHorario: Horario normal',
  'emergencias24h: false', 'atiendeExoticos: false', 'cirugiaEmergencia: false', `slug: ${p.slug ?? 'sede'}`, 'estado: pendiente',
  'copyDiferenciador: Texto', `latitude: ${p.lat ?? 9.93}`, `longitude: ${p.lng ?? -84.08}`, `web: ${p.web ?? 'example.com'}`, '---', 'Texto', ''].join('\n');
const LEDGER = 'docs/admin/data-debt.json', TERRITORY = 'docs/admin/territory-reviews.json';
const CODEOWNERS = '/docs/admin/data-debt.json @reviewer\n/docs/admin/territory-reviews.json @reviewer\n/scripts/clinics/ @reviewer\n';
const second = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

function repo(opts: { validatorInBase?: boolean; codeowners?: boolean } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'vet-debt-git-'));
  const git = (...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (p: string, c: string) => { mkdirSync(join(cwd, p, '..'), { recursive: true }); writeFileSync(join(cwd, p), c); };
  const read = (p: string) => readFileSync(join(cwd, p), 'utf8');
  const commit = (m: string) => { git('add', '-A'); git('commit', '-q', '-m', m); return git('rev-parse', 'HEAD'); };
  const node = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [join(cwd, script), ...args], { cwd, encoding: 'utf8' });
    return { status: r.status, stderr: r.stderr, out: (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() };
  };
  const gate = (base = 'main') => node('scripts/clinics/validate-debt.ts', base, 'HEAD');
  const trusted = (base = 'main', head = 'HEAD', runner = cwd) => {
    const r = spawnSync(process.execPath, [join(runner, 'scripts/clinics/trusted-debt-gate.ts'), base, head], { cwd: runner, encoding: 'utf8' });
    return { status: r.status, stderr: r.stderr, out: (() => { try { return JSON.parse(r.stdout); } catch { return r.stdout; } })() };
  };
  const installGate = () => {
    cpSync(join(root, 'scripts'), join(cwd, 'scripts'), { recursive: true });
    cpSync(join(root, 'src/lib'), join(cwd, 'src/lib'), { recursive: true });
  };
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false'); git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(cwd, '.gitignore'), 'node_modules\n');
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'dir');
  cpSync(join(root, 'package.json'), join(cwd, 'package.json'));
  cpSync(join(root, 'package-lock.json'), join(cwd, 'package-lock.json'));
  if (opts.validatorInBase !== false) installGate();
  if (opts.codeowners !== false) write('.github/CODEOWNERS', CODEOWNERS);
  write('src/content/clinicas/sede.md', clinic());
  const initial = commit('legacy');
  const draft = (ref = 'HEAD', createdAt = second(Date.now() - 3_600_000), expiresAt = second(Date.now() + 20 * 86_400_000)) => {
    const r = spawnSync(process.execPath, [join(cwd, 'scripts/clinics/debt-bootstrap-draft.ts'), '--ref', ref, '--owner', 'reviewer',
      '--created-at', createdAt, '--expires-at', expiresAt, '--reason', 'Formato URL heredado pendiente de I03',
      '--review-ref', 'https://github.com/Gunz-cop/Vet24-cr/issues/28'], { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  return { cwd, git, write, read, commit, gate, trusted, draft, installGate, initial, done: () => rmSync(cwd, { recursive: true, force: true }) };
}
const K = 'sede:legacy_url:web';

test('ciclo real: sin ledger falla; bootstrap verificable; deuda intacta; abuso falla; resolución pasa', () => {
  const r = repo();
  try {
    assert.deepEqual(r.gate().out.errors, ['missing_baseline']);
    // Bootstrap PR: only the ledger, exactly the inventory of the merge-base.
    r.git('switch', '-q', '-c', 'bootstrap');
    r.write(LEDGER, r.draft('main')); r.commit('bootstrap');
    const boot = r.gate();
    assert.deepEqual({ status: boot.status, mode: boot.out.mode, errors: boot.out.errors, waived: boot.out.waived }, { status: 0, mode: 'bootstrap', errors: [], waived: [K] });
    // The same bootstrap that also edits a record is refused.
    r.write('README.md', 'x'); r.commit('extra');
    assert.deepEqual(r.gate().out.errors, ['bootstrap_scope:README.md']);
    r.git('reset', '-q', '--hard', 'HEAD~1');
    r.git('switch', '-q', 'main'); r.git('merge', '-q', '--ff-only', 'bootstrap');

    r.git('switch', '-q', '-c', 'pr');
    r.write('README.md', 'x'); r.commit('unrelated');
    assert.deepEqual([r.gate().status, r.gate().out.mode, r.gate().out.errors], [0, 'steady', []]);
    // CRLF: same LF hash, different blob.
    r.write('src/content/clinicas/sede.md', clinic().replace(/\n/g, '\r\n')); r.commit('crlf');
    assert.deepEqual(r.gate().out.errors, ['changed_or_missing_record:' + K, 'unwaived:' + K]);
    r.git('reset', '-q', '--hard', 'HEAD~1');
    // Extension of an existing entry.
    const ledger = JSON.parse(r.read(LEDGER));
    ledger.entries[0].expiresAt = second(Date.parse(ledger.entries[0].expiresAt) + 1000);
    r.write(LEDGER, JSON.stringify(ledger, null, 2) + '\n'); r.commit('prórroga');
    assert.deepEqual(r.gate().out.errors, ['new_or_changed_debt:' + K, 'unwaived:' + K]);
    r.git('reset', '-q', '--hard', 'HEAD~1');
    // Duplicate key hidden from the reviewer.
    r.write(LEDGER, r.read(LEDGER).replace('"expiresAt":', '"expiresAt": "2026-01-01T00:00:00Z",\n      "expiresAt":')); r.commit('dup');
    assert.deepEqual(r.gate().out.errors, ['head_ledger:non_canonical_json']);
    r.git('reset', '-q', '--hard', 'HEAD~1');
    // Deleting the ledger.
    r.git('rm', '-q', LEDGER); r.commit('rm');
    assert.deepEqual(r.gate().out.errors, ['deleted_baseline']);
    r.git('reset', '-q', '--hard', 'HEAD~1');
    // Resolution: fix the record and remove the entry in the same PR.
    r.write('src/content/clinicas/sede.md', clinic({ web: 'https://example.com' }));
    r.write(LEDGER, JSON.stringify({ ...JSON.parse(r.read(LEDGER)), entries: [] }, null, 2) + '\n'); r.commit('resolve');
    assert.deepEqual([r.gate().status, r.gate().out.errors], [0, []]);
  } finally { r.done(); }
});

test('bootstrap único: borrar el ledger en main y recrearlo no reinicia el plazo', () => {
  const r = repo();
  try {
    r.write(LEDGER, r.draft()); r.commit('bootstrap');
    r.git('rm', '-q', LEDGER); r.commit('borrado fuera del gate');
    r.git('switch', '-q', '-c', 'pr');
    r.write(LEDGER, r.draft('main')); r.commit('recrear');
    assert.deepEqual(r.gate().out.errors, ['bootstrap_already_used']);
  } finally { r.done(); }
});

test('bootstrap sin CODEOWNERS en la base o con un inventario incompleto falla', () => {
  const r = repo({ codeowners: false });
  try {
    r.git('switch', '-q', '-c', 'pr');
    r.write(LEDGER, r.draft('main')); r.commit('bootstrap');
    assert.deepEqual(r.gate().out.errors, ['bootstrap_requires_codeowners']);
  } finally { r.done(); }
  const s = repo();
  try {
    s.write('src/content/clinicas/otra.md', clinic({ slug: 'otra', id: 2 })); s.commit('otra');
    s.git('switch', '-q', '-c', 'pr');
    const partial = JSON.parse(s.draft('main'));
    partial.entries = partial.entries.filter((e: { slug: string }) => e.slug === 'sede');
    s.write(LEDGER, JSON.stringify(partial, null, 2) + '\n'); s.commit('parcial');
    assert.deepEqual(s.gate().out.errors, ['bootstrap_missing_entry:otra:legacy_url:web', 'unwaived:otra:legacy_url:web']);
  } finally { s.done(); }
});

test('H-01: una PR que edita el validador pasa con su propia copia, pero no con el ejecutor de confianza', () => {
  const r = repo();
  try {
    r.write(LEDGER, r.draft()); r.commit('bootstrap');
    r.git('switch', '-q', '-c', 'pr');
    const p = 'scripts/clinics/data-debt.ts';
    r.write(p, r.read(p).replace("return done(mode);\n}", "return { mode, errors: [], waived, reviewed };\n}"));
    r.write(LEDGER, JSON.stringify({ ...JSON.parse(r.read(LEDGER)), entries: [] }, null, 2) + '\n'); r.commit('bypass');
    assert.deepEqual([r.gate().status, r.gate().out.errors], [0, []]); // the PR's own copy is not trustworthy
    const t = r.trusted();
    assert.equal(t.status, 1);
    assert.deepEqual(t.out.errors, ['unwaived:' + K]);
    assert.deepEqual(t.out.protectedPathsChanged, ['docs/admin/data-debt.json', 'scripts/clinics/data-debt.ts']);
    assert.equal(t.out.codeownerReviewRequired, true);
    assert.equal(t.out.validatorCommit, r.git('rev-parse', 'main'));
  } finally { r.done(); }
});

test('H-01: sin validador en la base el ejecutor de confianza falla cerrado', () => {
  const r = repo({ validatorInBase: false });
  try {
    r.git('switch', '-q', '-c', 'pr'); r.installGate(); r.commit('introduce gate');
    const t = r.trusted();
    assert.deepEqual([t.status, t.out.errors], [1, ['trusted_validator_missing']]);
  } finally { r.done(); }
});

test('clon superficial: diagnóstico estructurado, no excepción', () => {
  const r = repo();
  const shallow = mkdtempSync(join(tmpdir(), 'vet-shallow-'));
  try {
    execFileSync('git', ['clone', '-q', '--depth', '1', 'file://' + r.cwd, shallow]);
    symlinkSync(join(root, 'node_modules'), join(shallow, 'node_modules'), 'dir');
    const g = spawnSync(process.execPath, [join(shallow, 'scripts/clinics/validate-debt.ts'), 'origin/main', 'HEAD'], { cwd: shallow, encoding: 'utf8' });
    assert.equal(g.status, 1);
    assert.deepEqual(JSON.parse(g.stdout).errors, ['gate_exception:shallow_repository: usar checkout con fetch-depth: 0']);
  } finally { r.done(); rmSync(shallow, { recursive: true, force: true }); }
});

test('H-05: una sede insular queda bloqueada hasta una revisión territorial de CODEOWNER, sin deuda', () => {
  const r = repo();
  try {
    r.write(LEDGER, r.draft()); r.commit('bootstrap');
    r.git('switch', '-q', '-c', 'pr');
    r.write('src/content/clinicas/coco.md', clinic({ slug: 'coco', id: 2, lat: 5.53, lng: -87.05, web: 'https://example.org' })); r.commit('alta insular');
    assert.deepEqual(r.gate().out.errors, ['territory_unreviewed:coco:territory_review:coordinates']);
    const review = { schemaVersion: 1, entries: [{ slug: 'coco', latitude: 5.53, longitude: -87.05, decision: 'verified_outside_reference_box',
      reason: 'Ubicación insular confirmada con fuente oficial', owner: 'reviewer', reviewedAt: second(Date.now() - 60_000),
      reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/issues/28' }] };
    r.write(TERRITORY, JSON.stringify(review, null, 2) + '\n'); r.commit('revisión territorial');
    const ok = r.gate();
    assert.deepEqual([ok.status, ok.out.errors, ok.out.reviewed], [0, [], ['coco:territory_review:coordinates']]);
    r.write('src/content/clinicas/coco.md', clinic({ slug: 'coco', id: 2, lat: 5.6, lng: -87.05, web: 'https://example.org' })); r.commit('mueve el pin');
    assert.deepEqual(r.gate().out.errors, ['stale_territory_review:coco', 'territory_unreviewed:coco:territory_review:coordinates']);
  } finally { r.done(); }
});

test('el catálogo real produce exactamente los ids de regla que el contrato espera', () => {
  const r = repo();
  try {
    r.write('src/content/clinicas/peligro.md', clinic({ slug: 'peligro', id: 2, web: '"javascript:alert(1)"' }));
    r.write('src/content/clinicas/doble.md', clinic({ slug: 'doble', id: 1, web: 'https://example.net' })); r.commit('casos');
    const c = spawnSync(process.execPath, [join(r.cwd, 'scripts/clinics/debt-candidates.ts'), 'HEAD'], { cwd: r.cwd, encoding: 'utf8' });
    const out = JSON.parse(c.stdout);
    assert.deepEqual(out.candidates.map((x: { slug: string; ruleId: string }) => x.slug + ':' + x.ruleId), ['sede:legacy_url:web']);
    assert.deepEqual(out.blocking.map((x: { slug: string; ruleId: string }) => x.slug + ':' + x.ruleId).sort(),
      ['doble:duplicate_id:id', 'peligro:unsafe_or_invalid_url:web', 'sede:duplicate_id:id']);
  } finally { r.done(); }
});

test('H-09: el simulador distingue la forma canónica (cambia el href) de la que conserva la página', () => {
  const r = repo();
  try {
    r.write('src/linkzip-cache.json', '{}\n');
    r.write('src/content/clinicas/redes.md', clinic({ slug: 'redes', id: 2, web: '"https://example.org"' }).replace('web: "https://example.org"', 'web: "https://example.org"\ninstagram: "@vet_cr"'));
    r.commit('casos');
    const plan = (...a: string[]) => JSON.parse(execFileSync(process.execPath, [join(r.cwd, 'scripts/clinics/plan-url-normalization.ts'), 'HEAD', ...a], { cwd: r.cwd, encoding: 'utf8' }));
    const canonical = plan(), page = plan('--page-preserving');
    r.write('src/linkzip-cache.json', '{"https://example.com":"https://short.example/x"}\n');
    assert.equal(plan('--page-preserving').linkzipHits,page.linkzipHits,'cache de trabajo no cambia plan comprometido');
    r.write('src/linkzip-cache.json', '{}\n');
    const pick = (p: { changes: { slug: string; field: string; after: string; pageHrefUnchanged: boolean }[] }) => p.changes.map(c => [c.slug, c.field, c.after, c.pageHrefUnchanged]);
    assert.deepEqual(pick(canonical), [['redes', 'instagram', 'https://instagram.com/vet_cr', true], ['sede', 'web', 'https://example.com/', false]]);
    assert.deepEqual(pick(page), [['redes', 'instagram', 'https://instagram.com/vet_cr', true], ['sede', 'web', 'https://example.com', true]]);
    assert.deepEqual([page.blocked, canonical.blocked], [0, 0]);
    assert.equal(page.displayTextChanged,0);
    assert.equal(r.git('status', '--porcelain'), '', 'la simulación no escribe archivos');
  } finally { r.done(); }
});

// ---------------------------------------------------------------- endurecimiento previo a la aprobación de #57
const hasHiddenLock = existsSync(join(root, 'node_modules/.package-lock.json'));

test('ejecutor desde la merge-base con SHA fijados: éxito ligado a head, validador y runner', { skip: !hasHiddenLock && 'sin node_modules/.package-lock.json' }, async () => {
  const { decideStatus } = await import('../../scripts/clinics/debt-gate-status.ts');
  const r = repo();
  try {
    r.write(LEDGER, r.draft()); r.commit('bootstrap');
    r.git('switch', '-q', '-c', 'pr'); r.write('README.md', 'x'); const head = r.commit('pr');
    const mb = r.git('rev-parse', 'main');
    r.git('checkout', '-q', '--detach', mb); // como el workflow: el runner es la merge-base
    const t = r.trusted(mb, head);
    assert.deepEqual([t.status, t.out.errors, t.out.headSha, t.out.baseSha, t.out.validatorCommit, t.out.runnerCommit], [0, [], head, mb, mb, mb]);
    assert.deepEqual(decideStatus(t.out, { headSha: head, mergeBase: mb }).state, 'success');
    assert.deepEqual(decideStatus(t.out, { headSha: mb, mergeBase: mb }).state, 'failure');
    // A full 40-hex that is not a commit is refused, never treated as a ref.
    assert.match(r.trusted(mb, 'f'.repeat(40)).out.errors[0], /^gate_exception:/);
    // An annotated tag object is 40-hex but peels to another commit: a pin must name the commit itself.
    r.git('tag', '-a', 'pin', '-m', 'pin', head);
    const tagObject = r.git('rev-parse', 'pin');
    assert.notEqual(tagObject, head);
    assert.deepEqual(r.trusted(mb, tagObject).out.errors, ['gate_exception:pinned_sha_mismatch:' + tagObject]);
  } finally { r.done(); }
});

test('runner en la PR: dependencias que no son las de la merge-base fallan cerrado', { skip: !hasHiddenLock && 'sin node_modules/.package-lock.json' }, () => {
  const r = repo();
  try {
    r.write(LEDGER, r.draft()); r.commit('bootstrap');
    r.git('switch', '-q', '-c', 'pr');
    r.write('package-lock.json', r.read('package-lock.json').replace(/\n$/, '\n\n')); r.commit('lock distinto');
    const t = r.trusted();
    assert.deepEqual([t.status, t.out.errors], [1, ['dependency_manifest_mismatch:package-lock.json']]);
    assert.notEqual(t.out.runnerCommit, t.out.validatorCommit);
  } finally { r.done(); }
});

test('código de salida del validador de confianza: salida no cero, señal o incoherencia fallan', { skip: !hasHiddenLock && 'sin node_modules/.package-lock.json' }, () => {
  const cases: [string, string[]][] = [
    ['console.log(JSON.stringify({head:process.argv[3],errors:[]}));process.exit(3);', ['trusted_validator_exit:3']],
    ['process.kill(process.pid,"SIGKILL");', ['trusted_validator_crashed:null', 'trusted_validator_signal:SIGKILL']],
    ['console.log(JSON.stringify({head:process.argv[3],errors:["x"]}));', ['trusted_validator_inconsistent_exit', 'x']],
  ];
  for (const [body, expected] of cases) {
    const r = repo();
    try {
      // The merge-base carries a deliberately broken validator; the runner must not trust its silence.
      r.write('scripts/clinics/validate-debt.ts', body); r.commit('validador roto en la base');
      r.git('switch', '-q', '-c', 'pr'); r.write('README.md', 'x'); r.commit('pr');
      const t = r.trusted();
      assert.equal(t.status, 1, body);
      assert.deepEqual(t.out.errors, expected, body);
    } finally { r.done(); }
  }
});

test('expiringSoon se propaga del validador al ejecutor de confianza', { skip: !hasHiddenLock && 'sin node_modules/.package-lock.json' }, () => {
  const r = repo();
  try {
    const expires = second(Date.now() + 3 * 86_400_000);
    r.write(LEDGER, r.draft('HEAD', undefined, expires)); r.commit('bootstrap');
    r.git('switch', '-q', '-c', 'pr'); r.write('README.md', 'x'); r.commit('pr');
    const g = r.gate(), t = r.trusted();
    assert.deepEqual(g.out.expiringSoon, [K + '@' + expires]);
    assert.deepEqual([t.status, t.out.errors, t.out.expiringSoon], [0, [], [K + '@' + expires]]);
  } finally { r.done(); }
});

test('committed URL verification rejects tampering, cache drift and unplanned clinic edits',()=>{
 const r=repo();
 try{
  r.write('src/linkzip-cache.json','{}\n');
  r.write('src/content/clinicas/veterinaria-gocha-santo-domingo.md',clinic({slug:'veterinaria-gocha-santo-domingo',id:2,web:'veterinariagocha.com'}));
  const base=r.commit('baseline');
  const path='src/content/clinicas/sede.md';
  const changed=r.read(path).replace('web: example.com','web: "https://example.com"');
  r.write(path,changed);const head=r.commit('URL normalized only');
  const verify=(ref:string)=>JSON.parse(execFileSync(process.execPath,[join(r.cwd,'scripts/clinics/verify-url-normalization.ts'),base,ref],{cwd:r.cwd,encoding:'utf8'}));
  const good=verify(head);assert.deepEqual(good.errors,[]);assert.equal(good.plannedUrls,1);assert.equal(good.remainingErrors,1);
  const bad=(ref:string)=>JSON.parse(spawnSync(process.execPath,[join(r.cwd,'scripts/clinics/verify-url-normalization.ts'),base,ref],{cwd:r.cwd,encoding:'utf8'}).stdout).errors;
  r.write(path,changed.replace('direccion: Calle','direccion: Otra calle'));assert.ok(bad(r.commit('tamper')).includes('planned_bytes_mismatch:'+path));
  r.write(path,changed);
  const gocha='src/content/clinicas/veterinaria-gocha-santo-domingo.md';
  r.write(gocha,r.read(gocha).replace('web: veterinariagocha.com','web: "https://veterinariagocha.com"'));
  assert.ok(bad(r.commit('unplanned')).includes('unplanned_record_change:'+gocha));
  r.write('src/linkzip-cache.json','{"https://example.com":"https://short.example/a"}\n');
  assert.ok(bad(r.commit('cache drift')).includes('linkzip_cache_changed'));
 }finally{r.done();}
});
