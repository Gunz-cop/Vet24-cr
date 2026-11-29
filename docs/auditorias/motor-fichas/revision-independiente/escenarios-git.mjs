// Escenarios del gate de deuda contra un repositorio Git real temporal.
// node docs/auditorias/motor-fichas/revision-independiente/escenarios-git.mjs
// El código del gate se copia DENTRO del repositorio temporal, como ocurre en CI
// (el checkout de la PR contiene el propio validador).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(new URL('../../../../', import.meta.url).pathname);
const fixture = ['---', 'id: 1', 'nombre: Prueba', 'provincia: San José', 'zona: Centro', 'direccion: Calle', 'horarioTexto: Por confirmar',
  'categoriaHorario: Horario normal', 'emergencias24h: false', 'atiendeExoticos: false', 'cirugiaEmergencia: false', 'slug: sede',
  'estado: pendiente', 'copyDiferenciador: Texto', 'latitude: 9.93', 'longitude: -84.08', 'web: example.com', '---', 'Texto', ''].join('\n');
const sha = s => createHash('sha256').update(s).digest('hex');
const day = 86_400_000, iso = t => new Date(t).toISOString(), T0 = Date.now();
const results = [];
function scenario(name, fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'vet-debt-audit-'));
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = m => { git('add', '-A'); git('commit', '-q', '-m', m); return git('rev-parse', 'HEAD'); };
  const gate = (base = 'main', head = 'HEAD', dir = cwd) => {
    const r = spawnSync(process.execPath, [join(dir, 'scripts/clinics/validate-debt.ts'), base, head], { cwd: dir, encoding: 'utf8' });
    let errors; try { errors = JSON.parse(r.stdout).errors; } catch { errors = ['CRASH: ' + (r.stderr.split('\n').filter(l => /fatal|^Error/.test(l)).join(' | ') || r.stderr.slice(0, 160))]; }
    return { status: r.status, errors };
  };
  const w = (p, c) => { mkdirSync(join(cwd, p, '..'), { recursive: true }); writeFileSync(join(cwd, p), c); };
  try {
    git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'core.autocrlf', 'false'); git('config', 'commit.gpgsign', 'false');
    cpSync(join(root, 'scripts'), join(cwd, 'scripts'), { recursive: true });
    cpSync(join(root, 'src/lib'), join(cwd, 'src/lib'), { recursive: true });
    cpSync(join(root, 'package.json'), join(cwd, 'package.json'));
    symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
    writeFileSync(join(cwd, '.gitignore'), 'node_modules\n');
    w('src/content/clinicas/sede.md', fixture);
    const initial = commit('legacy');
    const entry = (p = {}) => ({ slug: 'sede', ruleId: 'legacy_url:web', recordSha256: sha(fixture), reason: 'Legado', owner: 'reviewer',
      createdAt: iso(T0 - day), expiresAt: iso(T0 + day), reviewRef: 'https://github.com/Gunz-cop/Vet24-cr/issues/28', ...p });
    const ledger = (entries, p = {}) => JSON.stringify({ schemaVersion: 1, baselineCommit: initial, generatedAt: iso(T0 - day), entries, ...p });
    results.push({ escenario: name, ...fn({ cwd, git, commit, gate, w, entry, ledger, initial }) });
  } catch (e) { results.push({ escenario: name, excepcion: String(e).slice(0, 200) }); }
  finally { rmSync(cwd, { recursive: true, force: true }); }
}
const onMain = (t, entries, p) => { t.w('docs/admin/data-debt.json', t.ledger(entries, p)); t.commit('baseline'); t.git('switch', '-q', '-c', 'pr'); };

scenario('G1 bootstrap: main sin ledger, PR dedicada lo añade', t => { t.git('switch', '-q', '-c', 'pr'); t.w('docs/admin/data-debt.json', t.ledger([t.entry()])); t.commit('bootstrap'); return t.gate(); });
scenario('G2 ampliación: nueva entrada para otra sede', t => { onMain(t, [t.entry()]); t.w('src/content/clinicas/otra.md', t.git('show', 'HEAD:src/content/clinicas/sede.md').replace(/slug: sede/, 'slug: otra').replace('id: 1', 'id: 2') + '\n'); t.w('docs/admin/data-debt.json', t.ledger([t.entry({ slug: 'otra' }), t.entry()])); t.commit('amplía'); return t.gate(); });
scenario('G3a prórroga: mismo createdAt, expiresAt más tarde', t => { onMain(t, [t.entry()]); t.w('docs/admin/data-debt.json', t.ledger([t.entry({ expiresAt: iso(T0 + 2 * day) })])); t.commit('prórroga'); return t.gate(); });
scenario('G3b prórroga: recrear con createdAt nuevo y generatedAt nuevo', t => { onMain(t, [t.entry()]); t.w('docs/admin/data-debt.json', t.ledger([t.entry({ createdAt: iso(T0), expiresAt: iso(T0 + 29 * day) })], { generatedAt: iso(T0) })); t.commit('prórroga'); return t.gate(); });
scenario('G4 borrar el ledger', t => { onMain(t, [t.entry()]); t.git('rm', '-q', 'docs/admin/data-debt.json'); t.commit('rm'); return t.gate(); });
scenario('G5 deuda vencida bloquea una PR ajena (solo README)', t => { onMain(t, [t.entry({ createdAt: iso(Date.now() - 40 * day), expiresAt: iso(Date.now() - 11 * day) })], { generatedAt: iso(Date.now() - 40 * day) }); t.w('README.md', 'x'); t.commit('readme'); return t.gate(); });
scenario('G6 PR que edita el validador y retira la deuda sin corregir', t => {
  onMain(t, [t.entry()]);
  const p = join(t.cwd, 'scripts/clinics/data-debt.ts');
  writeFileSync(p, readFileSync(p, 'utf8').replace("return {errors:errors.sort(),waived:waived.sort()};", "return {errors:[],waived};"));
  t.w('docs/admin/data-debt.json', t.ledger([])); t.commit('bypass'); return t.gate();
});
scenario('G7 PR que relaja el parser (URL) y retira la deuda sin corregir la ficha', t => {
  onMain(t, [t.entry()]);
  const p = join(t.cwd, 'scripts/clinics/clinic-frontmatter.ts');
  writeFileSync(p, readFileSync(p, 'utf8').replace("if (!normalized || !safeUrl(value)) add('invalid_or_legacy_url', field);", "void normalized;"));
  t.w('docs/admin/data-debt.json', t.ledger([])); t.commit('relaja parser'); return t.gate();
});
scenario('G8 clon superficial (fetch-depth 1)', t => {
  onMain(t, [t.entry()]); t.w('README.md', 'x'); t.commit('readme');
  const shallow = mkdtempSync(join(tmpdir(), 'vet-shallow-'));
  execFileSync('git', ['clone', '-q', '--depth', '1', '--branch', 'pr', 'file://' + t.cwd, shallow]);
  symlinkSync(join(root, 'node_modules'), join(shallow, 'node_modules'));
  try { return t.gate('origin/main', 'HEAD', shallow); } finally { rmSync(shallow, { recursive: true, force: true }); }
});
scenario('G9 CRLF: qué errores concretos produce', t => { onMain(t, [t.entry()]); t.w('src/content/clinicas/sede.md', readFileSync(join(t.cwd, 'src/content/clinicas/sede.md'), 'utf8').replace(/\n/g, '\r\n')); t.commit('crlf'); return t.gate(); });
scenario('G10 corrección concurrente en main y PR antigua sin tocar la ficha', t => {
  onMain(t, [t.entry()]); t.w('README.md', 'x'); t.commit('pr antigua');
  t.git('switch', '-q', 'main'); t.w('src/content/clinicas/sede.md', readFileSync(join(t.cwd, 'src/content/clinicas/sede.md'), 'utf8').replace('web: example.com', 'web: https://example.com')); t.w('docs/admin/data-debt.json', t.ledger([])); t.commit('fix en main');
  t.git('switch', '-q', 'pr'); return t.gate();
});
console.log(JSON.stringify(results, null, 2));
