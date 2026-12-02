import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { decideStatus } from '../../scripts/clinics/debt-gate-status.ts';
import { checkDependencies, interpretChild } from '../../scripts/clinics/trusted-debt-gate.ts';

/* Regression tests for the proposed (inactive) workflow. Steps are executed from the
 * YAML itself with stubbed `node`, `git` and `gh`, so a later edit that drops pipefail,
 * the SHA pin or the failure fallback breaks a test. Nothing reaches GitHub. */
const wf = parse(readFileSync(new URL('../../docs/admin/deuda/propuesta-workflow-debt-gate.yml', import.meta.url), 'utf8'));
const steps: { name?: string; run?: string; uses?: string; with?: Record<string, string>; shell?: string; if?: string }[] = wf.jobs.trusted.steps;
const step = (prefix: string) => { const s = steps.find(x => x.name?.startsWith(prefix)); assert.ok(s?.run, prefix); return s!; };
const H = 'a'.repeat(40), M = 'b'.repeat(40);

function sandbox(stubs: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'vet-wf-'));
  for (const [name, body] of Object.entries(stubs)) { writeFileSync(join(dir, name), '#!/bin/bash\n' + body); chmodSync(join(dir, name), 0o755); }
  const run = (script: string, env: Record<string, string> = {}, shell = ['-e']) => spawnSync('bash', [...shell, '-c', script], {
    cwd: dir, encoding: 'utf8', env: { PATH: dir + ':/usr/bin:/bin', HOME: dir, GITHUB_ENV: join(dir, 'env'), GITHUB_STEP_SUMMARY: join(dir, 'summary'), ...env } as unknown as NodeJS.ProcessEnv,
  });
  return { dir, run, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('permisos mínimos, disparadores y ningún checkout de código de la PR', () => {
  assert.deepEqual(wf.permissions, { contents: 'read', statuses: 'write' });
  assert.deepEqual(Object.keys(wf.on).sort(), ['pull_request_target', 'push', 'schedule']);
  assert.equal(wf.on.pull_request, undefined);
  const checkouts = steps.filter(s => s.uses?.startsWith('actions/checkout'));
  assert.deepEqual(checkouts.map(s => [s.with?.ref, String(s.with?.['fetch-depth']), String(s.with?.['persist-credentials'])]), [['${{ env.BASE_SHA }}', '0', 'false']]);
  for (const s of steps) assert.doesNotMatch(JSON.stringify(s), /head\.ref|github\.head_ref|pull_request\.head\.repo/, String(s.name));
  assert.match(wf.jobs.trusted.env.HEAD_SHA, /github\.event\.pull_request\.head\.sha/);
  assert.match(wf.jobs.trusted.env.BASE_SHA, /github\.event\.pull_request\.base\.sha/);
  assert.match(step('Gate').run!, /trusted-debt-gate\.ts "\$BASE_SHA" "\$HEAD_SHA"/);
  assert.match(step('Publicar').run!, /statuses\/\$\{HEAD_SHA\}/);
  assert.match(step('Dependencias').run!, /npm ci --ignore-scripts/);
});

test('todo bloque run usa bash con set -euo pipefail', () => {
  for (const s of steps.filter(x => x.run)) {
    assert.equal(s.shell, 'bash', String(s.name));
    assert.equal(s.run!.split('\n')[0], 'set -euo pipefail', String(s.name));
  }
});

test('pipefail: el código de salida del validador sobrevive a tee (también con el bash -e por defecto)', () => {
  const sb = sandbox({ node: 'echo \'{"errors":["unwaived:x"]}\'\nexit 1' });
  try {
    const gate = step('Gate').run!;
    const r = sb.run(gate, { BASE_SHA: M, HEAD_SHA: H });
    assert.equal(r.status, 1);
    assert.deepEqual(JSON.parse(readFileSync(join(sb.dir, 'debt-gate.json'), 'utf8')).errors, ['unwaived:x']);
    // Control: without the pipefail line tee would hide the failure, so the test is sensitive.
    assert.equal(sb.run(gate.replace('set -euo pipefail\n', '')).status, 0);
  } finally { sb.done(); }
});

test('SHA fijado: si la PR avanzó desde el evento, el run se descarta', () => {
  const git = (moved: string) => `case "$1" in fetch) exit 0;; cat-file) exit 0;; rev-parse) echo ${moved};; esac`;
  const fetchStep = step('Traer la PR').run!;
  for (const [fetched, expected] of [[H, 0], ['c'.repeat(40), 1]] as const) {
    const sb = sandbox({ git: git(fetched) });
    try { assert.equal(sb.run(fetchStep, { HEAD_SHA: H, PR_NUMBER: '7' }).status, expected, fetched); } finally { sb.done(); }
  }
  const sb = sandbox({ git: 'case "$1" in fetch) exit 0;; cat-file) exit 128;; esac' });
  try { assert.equal(sb.run(fetchStep, { HEAD_SHA: H, PR_NUMBER: '7' }).status, 128); } finally { sb.done(); }
});

test('merge-base ambigua o única', () => {
  const mbStep = step('Checkout de la merge-base').run!;
  const sb = sandbox({ git: `case "$1" in merge-base) printf '%s\\n%s\\n' ${M} ${H};; esac` });
  try { assert.equal(sb.run(mbStep, { BASE_SHA: M, HEAD_SHA: H }).status, 1); } finally { sb.done(); }
  const ok = sandbox({ git: `case "$1" in merge-base) echo ${M};; checkout) echo "$@" > checkout;; esac` });
  try {
    assert.equal(ok.run(mbStep, { BASE_SHA: M, HEAD_SHA: H }).status, 0);
    assert.equal(readFileSync(join(ok.dir, 'env'), 'utf8'), `MERGE_BASE=${M}\n`);
    assert.equal(readFileSync(join(ok.dir, 'checkout'), 'utf8').trim(), `checkout --quiet --detach ${M}`);
  } finally { ok.done(); }
});

test('publicación: solo un "success" válido publica éxito; ausente o corrupto publica failure', () => {
  const publish = step('Publicar').run!;
  const env = { HEAD_SHA: H, GITHUB_REPOSITORY: 'o/r', RUN_URL: 'https://example.invalid/run', GATE_OUTCOME: 'success' };
  const cases: [string | null, string, number][] = [
    [JSON.stringify({ state: 'success', description: 'steady: 0 eximidas' }), 'state=success', 0],
    [JSON.stringify({ state: 'failure', description: '1 error(es): unwaived:x' }), 'state=failure', 1],
    [JSON.stringify({ state: 'SUCCESS' }), 'state=failure', 1],
    ['{corrupto', 'state=failure', 1],
    ['', 'state=failure', 1],
    [null, 'state=failure', 1],
  ];
  for (const [file, state, status] of cases) {
    const sb = sandbox({ gh: 'printf "%s\\n" "$@" > gh-args', node: 'exec ' + process.execPath + ' "$@"' });
    try {
      if (file !== null) writeFileSync(join(sb.dir, 'debt-gate-status.json'), file);
      const r = sb.run(publish, env);
      assert.equal(r.status, status, String(file) + r.stderr);
      const args = readFileSync(join(sb.dir, 'gh-args'), 'utf8').split('\n');
      assert.ok(args.includes(state), String(file));
      assert.ok(args.includes(`repos/o/r/statuses/${H}`));
      assert.ok(args.includes('context=debt-gate/trusted'));
    } finally { sb.done(); }
  }
});

test('decideStatus liga el éxito a los SHA del evento y a la merge-base', () => {
  const ok = { headSha: H, validatorCommit: M, runnerCommit: M, mode: 'steady', errors: [], waived: ['s:legacy_url:web'], expiringSoon: ['s:legacy_url:web@2026-12-01T00:00:00Z'], protectedPathsChanged: [] };
  const d = decideStatus(ok, { headSha: H, mergeBase: M });
  assert.deepEqual([d.state, d.description], ['success', 'steady: 1 eximidas · 1 vencen en ≤7 días']);
  assert.match(d.summary, /Vencen en ≤7 días[\s\S]*s:legacy_url:web@2026-12-01T00:00:00Z/);
  const fail = (p: object, exp = { headSha: H, mergeBase: M }) => decideStatus({ ...ok, ...p }, exp);
  assert.deepEqual([fail({ headSha: 'c'.repeat(40) }).state, fail({ headSha: 'c'.repeat(40) }).description], ['failure', '1 error(es): head_sha_mismatch · 1 vencen en ≤7 días']);
  assert.match(fail({ validatorCommit: H }).description, /validator_not_merge_base/);
  assert.match(fail({ runnerCommit: H }).description, /runner_not_merge_base/);
  assert.match(fail({ errors: ['unwaived:x'] }).description, /unwaived:x/);
  assert.match(fail({ errors: 'nada' }).description, /malformed_errors/);
  assert.equal(decideStatus(null, { headSha: H, mergeBase: M }).state, 'failure');
  assert.match(decideStatus(ok, { headSha: H, mergeBase: '' }).description, /expected_sha_invalid/);
  assert.ok(fail({ errors: Array(50).fill('x'.repeat(80)) }).description.length <= 140);
});

test('interpretChild: el código de salida del hijo cuenta', () => {
  const r = (p: object) => interpretChild({ status: 0, signal: null, stdout: JSON.stringify({ head: H, mode: 'steady', errors: [], expiringSoon: ['k@t'] }), stderr: '', error: undefined, ...p }, H);
  assert.deepEqual([r({}).errors, r({}).expiringSoon], [[], ['k@t']]);
  assert.deepEqual(r({ status: 3 }).errors, ['trusted_validator_exit:3']);
  assert.deepEqual(r({ status: null, signal: 'SIGKILL' }).errors, ['trusted_validator_signal:SIGKILL']);
  assert.deepEqual(r({ stdout: JSON.stringify({ head: H, errors: ['e'] }) }).errors, ['e', 'trusted_validator_inconsistent_exit']);
  assert.deepEqual(r({ status: 1, stdout: 'nope', stderr: 'boom\n' }).errors, ['trusted_validator_crashed:boom']);
  assert.deepEqual(r({ stdout: JSON.stringify({ head: 'c'.repeat(40), errors: [] }) }).errors, ['trusted_validator_head_mismatch']);
  assert.deepEqual(r({ stdout: JSON.stringify({ mode: 'steady', errors: [] }) }).errors, ['trusted_validator_head_mismatch']);
  assert.deepEqual(r({ stdout: JSON.stringify({ head: H }), status: 0 }).errors, ['trusted_validator_no_result', 'trusted_validator_inconsistent_exit'].sort());
  assert.deepEqual(r({ error: Object.assign(new Error('x'), { code: 'ENOENT' }), status: null, stdout: '' }).errors.sort(),
    ['trusted_validator_crashed:null', 'trusted_validator_spawn:ENOENT'].sort());
});

test('checkDependencies: manifiestos de la revisión del validador y lockfile oculto de npm ci', () => {
  const lock = JSON.stringify({ packages: { '': {}, 'node_modules/a': { version: '1.0.0', integrity: 'sha512-a' }, 'node_modules/o': { version: '1.0.0', optional: true } } });
  const hidden = JSON.stringify({ packages: { 'node_modules/a': { version: '1.0.0', integrity: 'sha512-a' } } });
  const ok = { validatorPackage: '{}', validatorLock: lock, checkoutPackage: '{}', checkoutLock: lock, hiddenLock: hidden };
  assert.deepEqual(checkDependencies(ok), []);
  assert.deepEqual(checkDependencies({ ...ok, checkoutLock: lock + ' ' }), ['dependency_manifest_mismatch:package-lock.json']);
  assert.deepEqual(checkDependencies({ ...ok, checkoutPackage: '{"x":1}' }), ['dependency_manifest_mismatch:package.json']);
  assert.deepEqual(checkDependencies({ ...ok, hiddenLock: null }), ['dependencies_not_installed']);
  assert.deepEqual(checkDependencies({ ...ok, validatorLock: null }), ['dependency_manifest_missing']);
  assert.deepEqual(checkDependencies({ ...ok, hiddenLock: hidden.replace('1.0.0', '1.0.1') }), ['dependency_drift:node_modules/a']);
  assert.deepEqual(checkDependencies({ ...ok, hiddenLock: JSON.stringify({ packages: {} }) }), ['dependency_missing:node_modules/a']);
  assert.deepEqual(checkDependencies({ ...ok, hiddenLock: JSON.stringify({ packages: { ...JSON.parse(hidden).packages, 'node_modules/z': { version: '9' } } }) }), ['dependency_extraneous:node_modules/z']);
  assert.deepEqual(checkDependencies({ ...ok, hiddenLock: '{' }), ['dependency_lock_unreadable']);
});

test('el árbol real instalado coincide con el lockfile del repositorio', () => {
  const root = new URL('../../', import.meta.url);
  const read = (p: string) => existsSync(new URL(p, root)) ? readFileSync(new URL(p, root), 'utf8') : null;
  const hidden = read('node_modules/.package-lock.json');
  if (hidden === null) return; // dependencies installed without a hidden lockfile: nothing to compare
  assert.deepEqual(checkDependencies({ validatorPackage: read('package.json'), validatorLock: read('package-lock.json'),
    checkoutPackage: read('package.json'), checkoutLock: read('package-lock.json'), hiddenLock: hidden }), []);
});

test('a success JSON cannot override a failed, skipped or cancelled gate step',()=>{
 const sb=sandbox({gh:'printf "%s\\n" "$@" > gh-args',node:'exec '+process.execPath+' "$@"'});
 try{
  writeFileSync(join(sb.dir,'debt-gate-status.json'),JSON.stringify({state:'success',description:'steady: 0 eximidas'}));
  for(const GATE_OUTCOME of ['failure','skipped','cancelled','']){
    const result=sb.run(step('Publicar').run!,{HEAD_SHA:H,GITHUB_REPOSITORY:'o/r',RUN_URL:'https://example.invalid/run',GATE_OUTCOME});
    assert.equal(result.status,1);
    assert.ok(readFileSync(join(sb.dir,'gh-args'),'utf8').split('\n').includes('state=failure'));
  }
 }finally{sb.done();}
});

test('hoisted children of omitted optional packages do not mask a missing installed dependency',()=>{
 const core={version:'1.0.0',integrity:'sha512-core'};
 const wasm={version:'1.0.0',integrity:'sha512-wasm',optional:true,dependencies:{core:'1.0.0'}};
 const app={version:'1.0.0',integrity:'sha512-app',dependencies:{}};
 const base={'':{dependencies:{app:'1.0.0'},optionalDependencies:{wasm:'1.0.0'}},
   'node_modules/app':app,'node_modules/wasm':wasm,'node_modules/core':core};
 const check=(packages:object,installed:object)=>{
   const lock=JSON.stringify({packages});
   return checkDependencies({validatorPackage:'{}',validatorLock:lock,checkoutPackage:'{}',checkoutLock:lock,hiddenLock:JSON.stringify({packages:installed})});
 };
 assert.deepEqual(check(base,{'node_modules/app':app}),[]);
 assert.deepEqual(check(base,{'node_modules/app':app,'node_modules/wasm':wasm}),['dependency_missing:node_modules/core']);
 assert.deepEqual(check({...base,'node_modules/app':{...app,dependencies:{core:'1.0.0'}}},{'node_modules/app':app}),['dependency_missing:node_modules/core']);
 assert.deepEqual(check(base,{}),['dependency_missing:node_modules/app']);
 assert.deepEqual(check({...base,'node_modules/app':{...app,dependencies:{missing:'1.0.0'}}},{'node_modules/app':app}),['dependency_edge_unresolved:node_modules/app:missing']);
});
