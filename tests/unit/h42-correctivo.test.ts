import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {faultyD1, freshD1} from '../helpers/dossier-backend.ts';
import {d1DatabaseClock} from '../../scripts/clinics/dossier/d1.ts';
import {createContinuityStore, exportContinuity, memoryContinuityWitness, readContinuity, restoreContinuityStore,
  type MemoryContinuityWitness} from '../../scripts/clinics/dossier/continuity.ts';
import {canonicalJson, INTEGRITY_DOMAINS} from '../../scripts/clinics/dossier/core.ts';
import {fixtureIntegrity} from '../../scripts/clinics/dossier/simulated.ts';
import {fixtureGitReconciliation} from '../../scripts/clinics/dossier/git-reconciliation.ts';
import {fixtureGitJournal} from '../../scripts/clinics/dossier/git-journal.ts';
import {createLocalGitFixture, reopenLocalGitFixture} from '../../scripts/clinics/git-fixtures/local.ts';
import {GitFixtureFault} from '../../scripts/clinics/git-fixtures/fault.ts';
import type {GitTarget} from '../../scripts/clinics/git-fixtures/ports.ts';
import {clinicBytes} from './h31-fixture.ts';

/** H42.1: regressions for the two P1 and the P2 of the partial independent review H41, written by the
 * implementer. They do not replace the independent probes of H42.2. Local only: Miniflare D1, a bare
 * Git fixture, an in-memory witness. Every coordinator answer keeps `authorization: 'not_granted'`. */

const editor = {role: 'editor', id: 'editor-h42-fixture'} as const;
const engine = {role: 'engine', id: 'engine-h42-fixture'} as const;
const journalSchema = readFileSync(new URL('../../scripts/clinics/dossier/migrations/0010_fixture_git_journal.sql', import.meta.url), 'utf8');
const noReply = () => new GitFixtureFault('outcome_unknown', 'ref_possible');
type Repo = ReturnType<typeof createLocalGitFixture>;

function repository(t: TestContext) {
  const repo = createLocalGitFixture('sede', clinicBytes);
  t.after(repo.dispose);
  const git = (...args: string[]) => execFileSync('git', args, {cwd: repo.directory}).toString();
  return {repo, git, refs: () => git('for-each-ref', '--format=%(refname) %(objectname)'), objects: () => git('count-objects')};
}

async function database() {
  const raw = await freshD1();
  for (const sql of journalSchema.split(';').map(s => s.trim()).filter(Boolean)) await raw.prepare(sql).run();
  return raw;
}
async function emptyStore(witness: MemoryContinuityWitness = memoryContinuityWitness()) {
  const raw = await database(), storeId = randomUUID();
  return {raw, witness, storeId, cs: await createContinuityStore(raw, {witness, storeId, clock: d1DatabaseClock(raw)})};
}

/** One complete private history (its own database, witness and store identity) over a Git fixture.
 * A second history over the same fixture is what is left after losing the database AND the witness. */
async function history(repo: Repo, witness: MemoryContinuityWitness = memoryContinuityWitness()) {
  const {raw, cs} = await emptyStore(witness);
  const {slug, baseCommit, blobSha} = await repo.target.readBase('sede');
  const snapshot = {slug, baseCommit, blobSha};
  const now = new Date();
  const dossierId = await cs.store.open(editor, slug, now, 90, snapshot);
  await cs.store.ingest(engine, dossierId, slug, snapshot, [{kind: 'candidate', field: 'web', value: 'https://sede-h42.example.org/',
    sourceRef: 's1', sources: [{id: 's1', provenanceId: 'p1'}]}], false, now,
    {source: clinicBytes, baseline: {web: {current: 'https://old.example.org/', protected: false, retired: []}}});
  const dossier = await cs.store.read(editor, dossierId, now);
  await cs.store.append(editor, dossierId, {kind: 'decision', candidateId: dossier.entries.find(e => e.kind === 'candidate')!.id,
    outcome: 'approve', reviewRef: 'review-h42-fixture'}, now, {expectedRevision: dossier.revision});
  const request = {operationId: randomUUID(), slug, dossierId};
  const run = (extra: Partial<Parameters<typeof fixtureGitReconciliation>[0]> = {}) =>
    fixtureGitReconciliation({continuity: cs, git: repo.target, editor, ...extra})(request);
  const revoke = async () => {
    const {entries, revision} = await cs.store.read(editor, dossierId, now);
    await cs.store.append(editor, dossierId, {kind: 'decision', candidateId: entries.find(e => e.kind === 'candidate')!.id,
      outcome: 'reject', reviewRef: 'review-h42-revocation'}, now, {expectedRevision: revision});
  };
  const row = () => fixtureGitJournal(cs.db).get(repo.target.fixtureId);
  const expire = () => cs.db.prepare('UPDATE dossier_git_fixture_operations SET lease_until=0').run();
  const flags = () => witness.inspect().fixtures[repo.target.fixtureId];
  const ref = 'refs/heads/vet24-sim-' + createHash('sha256').update('vet24:sim-ref:v1\0' + request.operationId).digest('hex');
  return {raw, witness, cs, request, run, revoke, row, expire, flags, ref, receipt: ref.replace('refs/heads/', 'refs/vet24-fixture-receipts/')};
}
const neverSends = (repo: Repo): GitTarget => ({...repo.target, async stageRef() { assert.fail('second dispatch'); }});
const spent = {status: 'reconcile_required', reason: 'dispatch', observation: 'unobserved', authorization: 'not_granted'};

// ------------------------------------------------------------------ C1 (H41 P1-A): the mark of the fixture
test('H42 R01 (P1-A): perdidas la base y el testigo, un UUID nuevo no vuelve a enviar ni escribe objetos', async t => {
  const {repo, refs, objects} = repository(t);
  const first = await history(repo);
  assert.equal((await first.run()).status, 'verified');
  const before = [refs(), objects()];
  const second = await history(repo);
  assert.notEqual(second.request.operationId, first.request.operationId);
  assert.deepEqual(await second.run({git: neverSends(repo)}), spent);
  assert.deepEqual([refs(), objects()], before, 'one ref, no new object');
  assert.deepEqual([await second.row(), second.flags()], [null, undefined], 'nothing reserved nor associated');
});

test('H42 R02 (P1-A): un envío que falló sin dejar ref también gasta la fixture', async t => {
  const {repo, refs} = repository(t);
  const before = refs();
  let sends = 0;
  const first = await history(repo);
  assert.equal((await first.run({git: {...repo.target, async stageRef() { sends++; throw noReply(); }}})).status, 'reconcile_required');
  assert.equal(refs(), before, 'no ref was left behind to stop a successor');
  assert.deepEqual(await (await history(repo)).run({git: neverSends(repo)}), spent);
  assert.equal(sends, 1);
});

test('H42 R03 (P1-A): una reclamación sin respuesta nunca envía, se aplicara o no', async t => {
  for (const applied of [true, false]) {
    const {repo, refs} = repository(t);
    const before = refs();
    const git: GitTarget = {...neverSends(repo), async claimDispatch(operationId) {
      if (applied) await repo.target.claimDispatch(operationId);
      throw noReply();
    }};
    const f = await history(repo);
    assert.equal((await f.run({git})).status, 'reconcile_required');
    assert.deepEqual([(await f.row())!.state, (await f.row())!.ref_attempted, f.flags().dispatchConsumed], ['objects_verified', 0, true]);
    await f.expire();
    assert.equal((await f.run({git: neverSends(repo)})).status, 'reconcile_required', 'the spent right is never retried');
    assert.equal(await repo.target.dispatchClaimed(), applied);
    assert.equal(refs(), before);
  }
});

test('H42 R04 (P1-A): la marca sobrevive a la reapertura, es única y precede al diario y al envío', async t => {
  const {repo} = repository(t);
  const first = await history(repo);
  const seen: unknown[] = [];
  const git: GitTarget = {...repo.target,
    async claimDispatch(operationId) {
      seen.push(['claim', first.flags().dispatchConsumed, await repo.target.dispatchClaimed(), (await first.row())!.state]);
      return repo.target.claimDispatch(operationId);
    },
    async stageRef(plan) {
      seen.push(['send', first.flags().dispatchConsumed, await repo.target.dispatchClaimed(), (await first.row())!.state]);
      return repo.target.stageRef(plan);
    }};
  assert.equal(await repo.target.dispatchClaimed(), false, 'a new fixture is unspent');
  assert.equal((await first.run({git})).status, 'verified');
  assert.deepEqual(seen, [['claim', true, false, 'objects_verified'], ['send', true, true, 'ref_pending']]);
  const reopened = reopenLocalGitFixture(repo.directory);
  assert.equal(await reopened.dispatchClaimed(), true);
  assert.equal(await reopened.claimDispatch(first.request.operationId), false, 'not even for the same operation');
  assert.deepEqual(await (await history(repo)).run({git: {...reopened, async stageRef() { assert.fail('second dispatch'); }}}), spent);
});

test('H42 R05 (P1-A): dos historias independientes sobre una fixture: una sola reclama; una reserva previa no escribe objetos después', async t => {
  const {repo, refs, objects} = repository(t);
  const [winner, racing, reserved] = [await history(repo), await history(repo), await history(repo)];
  await reserved.run({checkpoint: async step => { if (step === 'prepared') throw Error('exit'); }});
  assert.equal((await reserved.row())!.state, 'prepared');
  // `racing` saw an unspent fixture and already holds its own witness right when the other one claims.
  const git: GitTarget = {...neverSends(repo), async claimDispatch(operationId) {
    assert.equal((await winner.run()).status, 'verified');
    return repo.target.claimDispatch(operationId);
  }};
  assert.deepEqual(await racing.run({git}), spent);
  assert.equal(refs().split('\n').filter(line => line.includes('refs/heads/vet24-sim-')).length, 1);
  const before = objects();
  const writesNothing: GitTarget = {...neverSends(repo), async stageObjects() { assert.fail('object write on a spent fixture'); }};
  assert.deepEqual(await reserved.run({git: writesNothing}), spent);
  assert.equal(objects(), before);
});

test('H42 R06 (P1-A): el testigo y la marca impiden el segundo envío por separado', async t => {
  for (const blind of ['mark', 'witness'] as const) {
    const {repo} = repository(t);
    const f = await history(repo);
    let sends = 0;
    const git: GitTarget = {...repo.target, async stageRef() { sends++; throw noReply(); },
      ...(blind === 'mark' ? {async dispatchClaimed() { return false; }, async claimDispatch() { return true; }} : {async dispatchClaimed() { return false; }})};
    const continuity = blind === 'witness' ? {...f.cs, witness: {...f.witness, async consumeDispatch() { return true; }}} : f.cs;
    assert.equal((await f.run({git, continuity})).status, 'reconcile_required');
    await f.cs.db.prepare("UPDATE dossier_git_fixture_operations SET state='prepared',ref_attempted=0,objects_verified=0,lease_until=0,reason='intent',observation='unobserved'").run();
    const outcome = await f.run({git, continuity});
    assert.deepEqual([outcome.status, outcome.reason, sends], ['reconcile_required', 'dispatch', 1], blind);
  }
});

test('H42 R07 (P1-A): una marca ilegible no se interpreta como fixture sin usar', async t => {
  const {repo, refs} = repository(t);
  const before = refs();
  const f = await history(repo);
  const git: GitTarget = {...neverSends(repo), async dispatchClaimed() { throw new GitFixtureFault('unavailable'); }};
  assert.deepEqual([(await f.run({git})).status, await f.row(), refs()], ['reconcile_required', null, before]);
  // The real adapter: something that is not a readable mark occupies its name.
  mkdirSync(join(repo.directory, 'vet24-fixture-dispatch'));
  await assert.rejects(async () => repo.target.dispatchClaimed(), {kind: 'unavailable'});
  assert.deepEqual([(await f.run()).status, await f.row(), refs()], ['reconcile_required', null, before]);
  // And a claim that cannot even be written is unknown, never granted.
  repo.dispose();
  await assert.rejects(async () => repo.target.claimDispatch(f.request.operationId), {kind: 'outcome_unknown'});
});

// ------------------------------------------------------------------ C2 (H41 P1-B): the owned observation phase
/** The compensation of the journal and the negative of the witness both fail; everything else works. */
const silenced = () => {
  let down = false;
  const witness = memoryContinuityWitness({fault: op => down && op === 'markNegative'});
  return {witness, down: (value: boolean) => { down = value; }};
};
const losesCompensation = (db: D1Database) => faultyD1(db, {batch: sql => sql[0].includes('SET state=')
  ? {replace: 1, sql: 'INSERT INTO dossier_git_fixture_events (fixture_id) VALUES (NULL)'} : 'pass'});

test('H42 R08 (P1-B): tras verified, una divergencia sin negativo ni compensación confirmados no vuelve a confirmar cuando la ref reaparece', async t => {
  const {repo, git} = repository(t);
  const s = silenced();
  const f = await history(repo, s.witness);
  assert.equal((await f.run()).status, 'verified');
  assert.deepEqual([f.flags().observing, f.flags().observer], [false, null], 'a full verification closes its phase');
  const sha = (await f.row())!.commit_sha, base = (await f.row())!.base_commit;
  git('update-ref', f.ref, base, sha);
  s.down(true);
  assert.deepEqual([(await f.run({db: losesCompensation(f.cs.db)})).observation, f.flags().negative], ['receipt_only', null]);
  assert.deepEqual([(await f.row())!.state, (await f.row())!.observation], ['verified', 'matching'], 'the journal remembers nothing');
  s.down(false);
  git('update-ref', f.ref, sha, base);
  await f.expire();
  for (let i = 0; i < 2; i++) {
    assert.equal((await f.run()).status, 'reconcile_required', 'the open phase is the only memory left');
    await f.expire();
  }
  assert.equal(f.flags().observing, true);
});

test('H42 R09 (P1-B, variante): lo mismo en la primera observación tras el envío, antes de cualquier confirmación', async t => {
  for (const lost of ['tip', 'base', 'objects', 'dossier'] as const) {
    const {repo, git} = repository(t);
    const s = silenced();
    const f = await history(repo, s.witness);
    const moved = () => {
      const commit = git('cat-file', 'commit', 'refs/heads/fixture-base').replace('Public fixture base', 'External fixture base');
      return execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], {cwd: repo.directory, input: commit}).toString().trim();
    };
    let restore = () => {};
    const target: GitTarget = {...repo.target, async stageRef(plan) {
      await repo.target.stageRef(plan);
      if (lost === 'tip') {
        git('update-ref', plan.ref, plan.baseCommit);
        restore = () => { git('update-ref', plan.ref, plan.objects.commitSha); };
      } else if (lost === 'base') {
        git('update-ref', 'refs/heads/fixture-base', moved());
        restore = () => { git('update-ref', 'refs/heads/fixture-base', plan.baseCommit); };
      }
      if (lost === 'dossier') await f.revoke();
      s.down(true);
    }, async observeObjects(plan) {
      return lost === 'objects' && git('for-each-ref', f.receipt) ? 'incomplete' : repo.target.observeObjects(plan);
    }};
    // Only the compensation that follows the dispatch is lost.
    let advances = 0;
    const db = faultyD1(f.cs.db, {batch: sql => sql[0].includes('SET state=') && ++advances > 3
      ? {replace: 1, sql: 'INSERT INTO dossier_git_fixture_events (fixture_id) VALUES (NULL)'} : 'pass'});
    assert.equal((await f.run({git: target, db})).status, 'reconcile_required', lost);
    assert.deepEqual([(await f.row())!.state, f.flags().negative, f.flags().everVerified, f.flags().observing], ['ref_pending', null, false, true], lost);
    s.down(false);
    restore();
    await f.expire();
    assert.equal((await f.run()).status, 'reconcile_required', lost + ': the restored evidence does not confirm');
    assert.equal(f.flags().everVerified, false, lost);
  }
});

test('H42 R10 (P1-B): un resultado incierto sin evidencia adversa cierra su fase y la recuperación legítima verifica', async t => {
  const {repo} = repository(t);
  const f = await history(repo);
  await f.run({checkpoint: async step => { if (step === 'after_ref') throw Error('exit'); }});
  const offline: GitTarget = {...neverSends(repo), async observe() {
    assert.equal(f.flags().observing, true, 'opened before looking at Git');
    throw new GitFixtureFault('unavailable');
  }};
  for (let i = 0; i < 2; i++) {
    await f.expire();
    const outcome = await f.run({git: offline});
    assert.deepEqual([outcome.status, outcome.reason, outcome.observation], ['reconcile_required', 'unavailable', 'unavailable']);
    assert.deepEqual([f.flags().observing, f.flags().observer], [false, null]);
  }
  assert.equal((await f.run({git: neverSends(repo)})).status, 'verified');
  // The same after a confirmation, and with a D1 reply that never arrives.
  assert.equal((await f.run({git: offline})).status, 'reconcile_required');
  assert.equal((await f.run({git: neverSends(repo)})).status, 'verified');
  let advances = 0;
  const db = faultyD1(f.cs.db, {batch: sql => sql[0].includes('SET state=') && ++advances === 1 ? 'fail_before' : 'pass'});
  assert.equal((await f.run({db})).status, 'reconcile_required');
  assert.deepEqual([f.flags().observing, f.flags().negative], [false, null]);
  await f.expire();
  assert.equal((await f.run({git: neverSends(repo)})).status, 'verified');
});

test('H42 R11 (P1-B): una fase abierta por otra ejecución bloquea aunque Git coincida; solo su propietario la cierra', async t => {
  const {repo} = repository(t);
  const f = await history(repo);
  assert.equal((await f.run()).status, 'verified');
  const id = repo.target.fixtureId, {operationId} = f.request;
  // An execution that died while observing: nobody else may finish its work.
  assert.equal(await f.witness.beginObservation(id, 'otra-ejecucion'), true);
  const looks: GitTarget = {...neverSends(repo), async observe() { assert.fail('looked at Git under a foreign phase'); }};
  const outcome = await f.run({git: looks});
  assert.deepEqual([outcome.status, outcome.authorization], ['reconcile_required', 'not_granted']);
  assert.deepEqual([(await f.row())!.state, (await f.row())!.lease_until], ['reconcile_required', 0], 'the lease is not retained');
  assert.deepEqual([f.flags().observing, f.flags().observer], [true, 'otra-ejecucion']);
  // The witness on its own.
  const rejects = (fn: () => Promise<unknown>) => assert.rejects(fn, {code: 'reconcile_required'});
  assert.equal(await f.witness.beginObservation(id, 'mia'), false);
  await rejects(async () => f.witness.endObservation(id, 'mia'));
  await rejects(async () => f.witness.markVerified(id, operationId, 'mia'));
  assert.equal(f.flags().observer, 'otra-ejecucion');
  await f.witness.endObservation(id, 'otra-ejecucion');
  await rejects(async () => f.witness.endObservation(id, 'otra-ejecucion'));
  await rejects(async () => f.witness.markVerified(id, operationId, 'otra-ejecucion'));
  assert.equal(await f.witness.beginObservation(id, 'mia'), true);
  await f.witness.markNegative(id, 'receipt_lost');
  await rejects(async () => f.witness.endObservation(id, 'mia'));
  await rejects(async () => f.witness.markVerified(id, operationId, 'mia'));
  // Quarantined without an open phase: no phase is opened either.
  const quarantined = randomUUID();
  await f.witness.bindFixture(quarantined, {storeId: f.cs.storeId, operationId, intentDigest: 'c'.repeat(64)});
  await f.witness.markNegative(quarantined, 'base_diverged');
  assert.equal(await f.witness.beginObservation(quarantined, 'mia'), false);
  assert.equal(f.flags().observing, true, 'a negative never reopens the fixture');
});

test('H42 R12 (P1-B): si el testigo no abre, no cierra o no confirma la fase, no hay verified', async t => {
  for (const op of ['beginObservation', 'endObservation', 'markVerified'] as const) {
    let down = false;
    const {repo} = repository(t);
    const f = await history(repo, memoryContinuityWitness({fault: name => down && name === op}));
    await f.run({checkpoint: async step => { if (step === 'after_ref') throw Error('exit'); }});
    await f.expire();
    down = true;
    let looked = false;
    const git: GitTarget = {...neverSends(repo), async observe(ref) {
      looked = true;
      if (op === 'endObservation') throw new GitFixtureFault('unavailable');
      return repo.target.observe(ref);
    }};
    assert.equal((await f.run({git})).status, 'reconcile_required', op);
    assert.equal(looked, op !== 'beginObservation', op + ': Git is only observed inside a phase');
    down = false;
    await f.expire();
    // Nothing was observed without a phase, so that fixture recovers; an unclosed one never does.
    assert.equal((await f.run()).status, op === 'beginObservation' ? 'verified' : 'reconcile_required', op);
  }
});

// ------------------------------------------------------------------ C3 (H41 P2) and C4 (mutants BK-04 and CN-03)
test('H42 R13 (P2): la lectura raw() no devuelve filas fuera de la lectura atómica de continuidad', async () => {
  const {cs} = await emptyStore();
  const statement = cs.db.prepare('SELECT * FROM dossier_head');
  assert.equal((await statement.all()).results.length, 1, 'control');
  await assert.rejects(async () => statement.raw(), {code: 'continuity_required'});
  await assert.rejects(async () => statement.raw({columnNames: true}), {code: 'continuity_required'});
});

test('H42 R14 (BK-04): un sobre con MAC auténtico y otra etiqueta de clave se rechaza', async () => {
  const {cs, witness, storeId} = await emptyStore();
  const {mac: _, ...body} = JSON.parse(await exportContinuity(cs));
  const restore = async (keyId: string) => {
    const env = {...body, keyId};
    const mac = await fixtureIntegrity().seal(INTEGRITY_DOMAINS.continuity, canonicalJson(env));
    return restoreContinuityStore(await database(), JSON.stringify({...env, mac}), {witness, storeId});
  };
  await assert.rejects(async () => restore('fixture:otra-etiqueta'), {code: 'invalid_snapshot'});
  await restore(body.keyId);
});

test('H42 R15 (CN-03): una guarda residual bloquea aunque el testigo haya atestiguado ese punto', async () => {
  const {raw, cs, witness, storeId} = await emptyStore();
  // Written through the protocol: sequence and digest match the witness exactly.
  await cs.db.prepare('INSERT INTO dossier_cas_guard (ok) VALUES (1)').run();
  assert.equal((await witness.read(storeId))!.point!.digest, (await readContinuity(raw)).digest);
  await assert.rejects(async () => cs.gate.verify(), {code: 'continuity_mismatch'});
});
