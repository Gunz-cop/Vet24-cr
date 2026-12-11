import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {freshD1} from '../helpers/dossier-backend.ts';
import {d1DatabaseClock} from '../../scripts/clinics/dossier/d1.ts';
import {createContinuityStore, memoryContinuityWitness, type MemoryContinuityWitness} from '../../scripts/clinics/dossier/continuity.ts';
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

/** One complete private history (its own database, witness and store identity) over a Git fixture.
 * A second history over the same fixture is what is left after losing the database AND the witness. */
async function history(repo: Repo, witness: MemoryContinuityWitness = memoryContinuityWitness()) {
  const raw = await freshD1();
  for (const sql of journalSchema.split(';').map(s => s.trim()).filter(Boolean)) await raw.prepare(sql).run();
  const cs = await createContinuityStore(raw, {witness, storeId: randomUUID(), clock: d1DatabaseClock(raw)});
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
  const row = () => fixtureGitJournal(cs.db).get(repo.target.fixtureId);
  const expire = () => cs.db.prepare('UPDATE dossier_git_fixture_operations SET lease_until=0').run();
  const flags = () => witness.inspect().fixtures[repo.target.fixtureId];
  const ref = 'refs/heads/vet24-sim-' + createHash('sha256').update('vet24:sim-ref:v1\0' + request.operationId).digest('hex');
  return {raw, witness, cs, request, run, row, expire, flags, ref, receipt: ref.replace('refs/heads/', 'refs/vet24-fixture-receipts/')};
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
});
