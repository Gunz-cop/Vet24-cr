import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {faultyD1, freshD1} from '../helpers/dossier-backend.ts';
import {applyPrivateDossierSchema, d1Registry, createD1DossierStore, d1DatabaseClock, d1Storage, D1_COMMIT_LOG_WINDOW} from '../../scripts/clinics/dossier/d1.ts';
import {fixtureGitReconciliation} from '../../scripts/clinics/dossier/git-reconciliation.ts';
import {createContinuityStore, memoryContinuityWitness, openContinuityStore} from '../../scripts/clinics/dossier/continuity.ts';
import {fixtureGitJournal} from '../../scripts/clinics/dossier/git-journal.ts';
import {createLocalGitFixture, reopenLocalGitFixture} from '../../scripts/clinics/git-fixtures/local.ts';
import {GitFixtureFault} from '../../scripts/clinics/git-fixtures/fault.ts';
import type {GitTarget} from '../../scripts/clinics/git-fixtures/ports.ts';
import {recordLinkRetirement} from '../../src/lib/admin/link-review-store.ts';
import {sealStore, verifiedExport} from '../../scripts/clinics/dossier/service.ts';
import {fixtureIntegrity} from '../../scripts/clinics/dossier/simulated.ts';
import {planSimulatedDraftPr} from '../../scripts/clinics/plan-simulated-draft-pr.ts';
import {proposeLinkChange} from '../../scripts/clinics/editorial-bridge.ts';
import {clinicBytes, containsMarker, MARKERS, operationId} from './h31-fixture.ts';

const slug = 'sede';
const editor = {role: 'editor', id: 'editor-fixture'} as const;
const engine = {role: 'engine', id: 'engine-fixture'} as const;
const value = 'https://sede.example.org/';
const ref = 'refs/heads/vet24-sim-' + createHash('sha256').update('vet24:sim-ref:v1\0' + operationId).digest('hex');
const receipt = ref.replace('refs/heads/', 'refs/vet24-fixture-receipts/');
const schema = readFileSync(new URL('../../scripts/clinics/dossier/migrations/0010_fixture_git_journal.sql', import.meta.url), 'utf8');
const failure = new GitFixtureFault('outcome_unknown', 'ref_possible');

async function fixture(t: TestContext, beforeRefTransaction?: () => Promise<void>, database?: D1Database) {
  const repo = createLocalGitFixture(slug, clinicBytes, beforeRefTransaction);
  t.after(repo.dispose);
  const git = (args: string[], input?: string | Uint8Array) => execFileSync('git', args, {cwd: repo.directory, input});
  const base = await repo.target.readBase(slug);
  const snapshot = {slug, baseCommit: base.baseCommit, blobSha: base.blobSha};
  const raw = database ?? await freshD1();
  for (const sql of schema.split(';').map(x => x.trim()).filter(Boolean)) await raw.prepare(sql).run();
  // H40 (ADR-F4-004): the coordinator only runs over a continuity store. Preparation only: every
  // write of this fixture (journal expiry, registry, 0003, seeding) now goes through the protocol.
  const witness = memoryContinuityWitness();
  const storeId = randomUUID();
  const continuity = await createContinuityStore(raw, {witness, storeId, clock: d1DatabaseClock(raw)});
  const {db, store} = continuity;
  const now = new Date();
  const id = await store.open(editor, slug, now, 90, snapshot);
  const verification = {source: clinicBytes, baseline: {web: {current: 'https://old.example.org/', protected: false, retired: []}}};
  await store.ingest(engine, id, slug, snapshot,
    [{kind: 'candidate', field: 'web', value, sourceRef: 's1', sources: [{id: 's1', provenanceId: 'p1'}]}], false, now, verification);
  const dossier = await store.read(editor, id, now);
  const candidate = dossier.entries[0].id;
  await store.append(editor, id, {kind: 'decision', candidateId: candidate, outcome: 'approve', reviewRef: 'review-fixture'},
    now, {expectedRevision: dossier.revision});
  const request = {slug, dossierId: id, operationId};
  const run = (extra: Partial<Parameters<typeof fixtureGitReconciliation>[0]> = {}) =>
    fixtureGitReconciliation({continuity, git: repo.target, editor, ...extra})(request);
  const observation = () => repo.target.observe(ref);
  const journal = () => fixtureGitJournal(db).get(repo.target.fixtureId);
  const expire = () => db.prepare('UPDATE dossier_git_fixture_operations SET lease_until=1').run();
  const revoke = async () => {
    const latest = await store.read(editor, id, now);
    await store.append(editor, id, {kind: 'decision', candidateId: candidate, outcome: 'reject', reviewRef: 'review-revocation'},
      now, {expectedRevision: latest.revision});
  };
  const moveBase = () => {
    const commit = git(['cat-file', 'commit', base.baseCommit]).toString().replace('Public fixture base', 'External fixture base');
    const sha = git(['hash-object', '-t', 'commit', '-w', '--stdin'], commit).toString().trim();
    git(['update-ref', 'refs/heads/fixture-base', sha, base.baseCommit]);
    return sha;
  };
  return {repo, db, raw, witness, storeId, continuity, git, base, snapshot, store, id, now, verification, request, run, observation, journal, expire, revoke, moveBase};
}

test('H38 parity and privacy: inspect every actual object, ref, commit message and draft metadata', async t => {
  const f = await fixture(t);
  const {store, id, now} = f;
  await store.append(editor, id, {kind: 'informant', contact: {name: MARKERS.name, email: MARKERS.email, phone: MARKERS.phone}}, now);
  await store.append(engine, id, {kind: 'observation', text: MARKERS.note}, now);
  await store.append(engine, id, {kind: 'raw_evidence', sourceRef: 's1', content: MARKERS.raw}, now);
  const social = [{field: 'facebook', value: 'https://facebook.com/sede.fixture'},
    {field: 'instagram', value: 'https://instagram.com/sede.fixture'}] as const;
  const candidates = [...social, {field: 'telefono2', value: MARKERS.privateField}] as const;
  await store.ingest(engine, id, slug, f.snapshot, candidates.map(candidate =>
    ({kind: 'candidate', ...candidate, sourceRef: 's1', sources: [{id: 's1', provenanceId: 'p1'}]})), false, now, {
    source: clinicBytes, baseline: {
      facebook: {current: '', protected: false, retired: []}, instagram: {current: '', protected: false, retired: []},
      telefono2: {current: '', protected: false, retired: []},
    },
  });
  for (const entry of (await store.read(editor, id, now)).entries) {
    if (entry.kind !== 'candidate' || entry.field === 'web') continue;
    const revision = (await store.read(editor, id, now)).revision;
    await store.append(editor, id, {kind: 'decision', candidateId: entry.id, outcome: 'approve', reviewRef: 'review-fixture'},
      now, {expectedRevision: revision});
  }
  const retired = 'https://facebook.com/private-marker-fixture';
  await d1Registry(f.db).set(slug, {facebook: {protected: false, retired: [retired]}});
  const registry = await d1Registry(f.db).lookup(slug);
  const dossier = await store.read(editor, id, now);
  assert.ok(containsMarker(JSON.stringify(dossier)));
  const privateMarks = registry.fields.facebook!.retired;
  assert.equal(privateMarks.length, 1);
  assert.ok((await store.audit()).length > 0);
  const proposal = await proposeLinkChange(store, editor, id, f.snapshot, clinicBytes, now);
  assert.equal(proposal.status, 'ready_for_authorization');
  if (proposal.status !== 'ready_for_authorization') throw Error('missing proposal');
  assert.deepEqual(proposal.changedFields, ['web', 'facebook', 'instagram']);
  assert.equal(proposal.privateOnlyApproved, 1);
  const actual = await f.run();
  assert.deepEqual(actual, {status: 'verified', reason: 'verified', observation: 'matching', authorization: 'not_granted'});
  const row = (await f.journal())!;
  const refs = f.git(['for-each-ref', '--format=%(refname) %(objectname)']).toString();
  assert.match(refs, new RegExp(receipt + ' ' + row.commit_sha));
  assert.deepEqual(f.git(['cat-file', 'blob', row.blob]), Buffer.from(proposal.bytes));
  assert.equal(f.git(['rev-parse', row.commit_sha + '^{tree}']).toString().trim(), row.tree);
  assert.equal(f.git(['diff-tree', '--no-commit-id', '--name-only', '-r', row.commit_sha]).toString(), proposal.path + '\n');
  const draft = planSimulatedDraftPr({
    refPlanInput: {operationId, currentBaseCommit: row.base_commit, simulatedCommitSha: row.commit_sha,
      observation: {ref, status: 'complete', entries: []},
      objects: {snapshot: f.snapshot, baseCommitBytes: f.base.baseCommitBytes, baseEntries: f.base.baseEntries,
        projected: {status: 'ready_for_simulated_blob', path: proposal.path, bytes: proposal.bytes, blobSha: row.blob, sha256: proposal.sha256},
        simulatedBlobSha: row.blob}},
    refConfirmation: {status: 'complete', repository: 'Gunz-cop/Vet24-cr', ref, sha: row.commit_sha},
    observation: {status: 'complete', repository: 'Gunz-cop/Vet24-cr', headRef: ref, scope: 'all',
      baseRef: 'refs/heads/main', baseSha: row.base_commit, entries: []},
  });
  assert.equal(draft.status, 'planned');
  const all = f.git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)']).toString().trim().split('\n');
  assert.deepEqual(new Set(all.map(line => line.split(' ')[1])), new Set(['blob', 'tree', 'commit']));
  const surfaces = [refs, JSON.stringify(draft), ...all.map(line => {
    const [sha, kind] = line.split(' ');
    return f.git(['cat-file', kind, sha]).toString('utf8');
  })];
  for (const surface of surfaces) {
    assert.equal(containsMarker(surface), false);
    for (const mark of [...privateMarks, retired]) assert.equal(surface.includes(mark), false);
    assert.equal(surface.includes(dossier.dossierId), false);
    assert.equal(surface.includes('review-fixture'), false);
    assert.equal(surface.includes('editor-fixture'), false);
    assert.equal(surface.includes('raw_evidence'), false);
  }
  const events = (await f.db.prepare('SELECT state FROM dossier_git_fixture_events ORDER BY version').all()).results;
  assert.deepEqual(events.map(x => x.state), ['prepared', 'prepared', 'writing_objects', 'objects_verified', 'ref_pending', 'verified']);
});

test('H38 refuses an injected canary before creating even an unreachable blob', async t => {
  const f = await fixture(t);
  const before = f.git(['count-objects', '-v']).toString();
  const target: GitTarget = {...f.repo.target, stageObjects: async (plan, guard) => {
    const bytes = Buffer.from(MARKERS.raw);
    const sha = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    await f.repo.target.stageObjects({...plan, blob: {bytes, sha}}, guard);
  }};
  assert.equal((await f.run({git: target})).reason, 'integrity');
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
});

test('H38 lost reply before Git effect leaves an ambiguous ref and objects outside any ref', async t => {
  const f = await fixture(t);
  let sends = 0;
  const target: GitTarget = {...f.repo.target, async stageRef() { sends++; throw failure; }};
  const outcome = await f.run({git: target});
  assert.deepEqual([outcome.status, outcome.observation], ['reconcile_required', 'absent']);
  assert.deepEqual(await f.observation(), {base: f.base.baseCommit, tip: null, receipt: null});
  const row = (await f.journal())!;
  assert.equal(row.objects_verified, 1);
  assert.equal(row.ref_attempted, 1);
  const unreachable = f.git(['fsck', '--unreachable', '--no-reflogs']).toString();
  for (const [type, sha] of [['commit', row.commit_sha], ['tree', row.tree], ['blob', row.blob]]) {
    assert.ok(unreachable.includes('unreachable ' + type + ' ' + sha));
    assert.equal(containsMarker(f.git(['cat-file', type, sha]).toString()), false);
  }
  assert.equal((await f.run({git: target})).status, 'reconcile_required');
  assert.equal(sends, 1);
  const reused = await fixtureGitReconciliation({continuity: f.continuity, git: target, editor})({...f.request, operationId: randomUUID()});
  assert.equal(reused.reason, 'conflict');
});

test('H38 lost reply after Git effect is resolved by receipt and exact objects without another send', async t => {
  const f = await fixture(t);
  let sends = 0;
  const target: GitTarget = {...f.repo.target, async stageRef(plan) {
    sends++; await f.repo.target.stageRef(plan); throw failure;
  }};
  assert.equal((await f.run({git: target})).status, 'verified');
  assert.equal((await f.run({git: target})).status, 'verified');
  assert.equal(sends, 1);
});

test('H38 interruption after intent resumes prepared with the same operation in a new executor', async t => {
  const f = await fixture(t);
  const crashed = await f.run({checkpoint: async step => {if (step === 'prepared') throw Error('exit');}});
  assert.equal(crashed.status, 'reconcile_required');
  assert.equal((await f.journal())!.state, 'prepared');
  assert.equal((await f.observation()).tip, null);
  const reopened = reopenLocalGitFixture(f.repo.directory);
  assert.equal((await f.run({git: reopened})).status, 'verified');
});

test('H38 interruption after Git and before result leaves a recoverable checkpoint', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => {if (step === 'after_ref') throw Error('exit');}});
  assert.equal((await f.journal())!.state, 'ref_pending');
  assert.equal((await f.run()).status, 'busy');
  await f.expire();
  assert.equal((await f.run({git: reopenLocalGitFixture(f.repo.directory)})).status, 'verified');
});

test('H38 concurrent executors and an expired generation cannot dispatch a second ref write', async t => {
  const f = await fixture(t);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const first = f.run({checkpoint: async step => {
    if (step === 'before_ref') { entered.resolve(); await release.promise; }
  }});
  await Promise.race([entered.promise, first.then(outcome => assert.fail('executor did not pause: ' + outcome.reason))]);
  try {
    assert.equal((await f.run()).status, 'busy');
    await f.expire();
    const successor = await f.run();
    assert.deepEqual([successor.status, successor.observation], ['reconcile_required', 'absent']);
  } finally { release.resolve(); }
  assert.equal((await first).status, 'reconcile_required', 'stale D1 generation cannot confirm');
  assert.equal((await f.observation()).receipt, (await f.journal())!.commit_sha, 'D1 did not fence the paused Git call');
  assert.equal((await f.run()).status, 'verified');
  const firstDispatch = await f.db.prepare("SELECT min(generation) AS n FROM dossier_git_fixture_events WHERE state='ref_pending'").first('n');
  assert.equal(firstDispatch, 1);
  assert.equal((await f.journal())!.generation, 3);
});

test('H38 expiry before dispatcher checkpoint blocks the stale object writer', async t => {
  const f = await fixture(t);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const before = f.git(['count-objects', '-v']).toString();
  const target: GitTarget = {...f.repo.target, async stageObjects(plan, guard) {
    entered.resolve(); await release.promise; await f.repo.target.stageObjects(plan, guard);
  }};
  const first = f.run({git: target});
  await Promise.race([entered.promise, first.then(outcome => assert.fail('executor did not pause: ' + outcome.reason))]);
  try {
    await f.expire();
    assert.equal((await f.run()).status, 'reconcile_required');
  } finally { release.resolve(); }
  assert.equal((await first).status, 'reconcile_required');
  assert.equal((await f.observation()).tip, null);
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
});

test('H38 native CAS detects a base move after adapter observation and creates neither ref', async t => {
  let moveBase: () => string;
  const f = await fixture(t, async () => {moveBase();});
  moveBase = f.moveBase;
  const outcome = await f.run();
  assert.deepEqual([outcome.status, outcome.reason], ['reconcile_required', 'conflict']);
  const seen = await f.observation();
  assert.notEqual(seen.base, f.base.baseCommit);
  assert.equal(seen.tip, null);
  assert.equal(seen.receipt, null);
  assert.equal((await f.journal())!.objects_verified, 1);
});

test('H38 native CAS preserves a concurrently created target, without writing a receipt', async t => {
  let conflict: () => void;
  const f = await fixture(t, async () => conflict());
  conflict = () => {f.git(['update-ref', ref, f.base.baseCommit]);};
  assert.equal((await f.run()).reason, 'conflict');
  assert.deepEqual(await f.observation(), {base: f.base.baseCommit, tip: f.base.baseCommit, receipt: null});
});

test('H38 a later foreign update or deletion is not undone and the receipt proves an earlier effect', async t => {
  const f = await fixture(t);
  const original = (await f.run()).status;
  assert.equal(original, 'verified');
  const row = (await f.journal())!;
  f.git(['update-ref', ref, f.base.baseCommit, row.commit_sha]);
  let seen = await f.run();
  assert.deepEqual([seen.status, seen.observation], ['reconcile_required', 'receipt_only']);
  assert.equal((await f.observation()).tip, f.base.baseCommit);
  f.git(['update-ref', '-d', ref, f.base.baseCommit]);
  seen = await f.run();
  assert.deepEqual([seen.status, seen.observation], ['reconcile_required', 'receipt_only']);
  assert.equal((await f.observation()).receipt, row.commit_sha);
  const unavailable = {...f.repo.target, async observe() { throw new GitFixtureFault('unavailable'); }};
  assert.equal((await f.run({git: unavailable})).observation, 'receipt_only', 'unavailability cannot erase divergence');
  f.git(['update-ref', ref, row.commit_sha]);
  assert.equal((await f.run()).status, 'reconcile_required', 'observed divergence cannot be cleared by an ABA');
});

test('H38 a matching tip without atomic receipt is insufficient', async t => {
  const f = await fixture(t);
  let observations = 0;
  const target: GitTarget = {...f.repo.target, async stageRef(plan) {
    f.git(['update-ref', plan.ref, plan.objects.commitSha]); throw failure;
  }, async observe(name) {
    if (++observations === 2) {
      const commit = (await f.repo.target.observe(name)).tip!;
      f.git(['update-ref', receipt, commit]);
    }
    return f.repo.target.observe(name);
  }};
  assert.deepEqual([(await f.run({git: target})).observation, (await f.journal())!.state], ['tip_only', 'reconcile_required']);
  assert.equal((await f.observation()).receipt, null);
});

test('H38 retry survives eviction from the 1024-version dossier confirmation log', async t => {
  const f = await fixture(t);
  assert.equal((await f.run()).status, 'verified');
  const storage = d1Storage(f.db);
  const initial = await storage.head();
  const fixtureVersion = initial.value.version + D1_COMMIT_LOG_WINDOW + 1;
  // Seed the intermediate version numbers with an authenticated, unchanged dossier.
  // The real D1 commit performs eviction; no test manually deletes the old log entry.
  await f.db.prepare(`WITH RECURSIVE versions(v) AS (SELECT ? UNION ALL SELECT v+1 FROM versions WHERE v<?)
    INSERT INTO dossier_commit_log (version,seal) SELECT v,? FROM versions`)
    .bind(initial.value.version + 1, fixtureVersion - 1, initial.seal).run();
  const {head} = await sealStore(fixtureIntegrity(), {...initial.value, version: fixtureVersion},
    [(await storage.get(f.id))!.value]);
  assert.equal(await storage.commit({expectedVersion: initial.value.version, head, keyId: head.keyId,
    writes: [], audit: {op: 'read', outcome: 'ok', role: 'editor'}}), true);
  assert.equal(await f.db.prepare('SELECT count(*) AS n FROM dossier_commit_log').first('n'), D1_COMMIT_LOG_WINDOW);
  await assert.rejects(storage.committed(initial.value.version, initial.seal), {kind: 'outcome_unknown'});
  const target: GitTarget = {...f.repo.target, async stageRef() { assert.fail('duplicate dispatch'); }};
  assert.equal((await f.run({git: target})).status, 'verified');
});

test('H38 revoke immediately after final D1 check, before Git: actual effect is quarantined', async t => {
  const f = await fixture(t);
  const outcome = await f.run({checkpoint: async step => {if (step === 'before_ref') await f.revoke();}});
  assert.deepEqual([outcome.status, outcome.observation, outcome.reason], ['reconcile_required', 'matching', 'dossier_or_registry_changed']);
  const row = (await f.journal())!;
  assert.equal((await f.observation()).tip, row.commit_sha);
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {});
  assert.equal((await f.run()).status, 'reconcile_required');
});

test('H38 registry retirement during recovery prevents confirmation', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => {if (step === 'after_ref') throw Error('exit');}});
  await f.expire();
  let observed = false;
  const target: GitTarget = {...f.repo.target, async observe(name) {
    const seen = await f.repo.target.observe(name);
    if (!observed) {
      observed = true;
      await d1Registry(f.db).set(slug, {web: {protected: false, retired: [value]}});
    }
    return seen;
  }};
  assert.deepEqual([(await f.run({git: target})).status, (await f.journal())!.observation], ['reconcile_required', 'matching']);
});

test('H38 registry changes independently before object creation block all effects', async t => {
  const f = await fixture(t);
  const before = f.git(['count-objects', '-v']).toString();
  const outcome = await f.run({checkpoint: async step => {
    if (step === 'prepared') await d1Registry(f.db).set(slug, {instagram: {protected: true, retired: []}});
  }});
  assert.equal(outcome.status, 'stopped', 'registry revision CAS applies even when web projection is identical');
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
});

test('H38 unavailable Git or D1 leaves uncertainty and never resumes a write', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => {if (step === 'after_ref') throw Error('exit');}});
  await f.expire();
  const target: GitTarget = {...f.repo.target, async observe() {throw new GitFixtureFault('unavailable');},
    async stageRef() { assert.fail('duplicate dispatch'); }};
  const unavailable = await f.run({git: target});
  assert.deepEqual([unavailable.status, unavailable.reason, unavailable.observation], ['reconcile_required', 'unavailable', 'unavailable']);
  const db = {prepare() {throw new Error('D1 off');}} as unknown as D1Database;
  assert.equal((await f.run({db, git: target})).status, 'reconcile_required');
  assert.equal((await f.run()).status, 'verified');
});

test('H38 exact 0003 retirement blocks an equivalent differently spelled approval', async t => {
  const f = await fixture(t);
  assert.equal((await recordLinkRetirement(f.db, {slug, field: 'web', href: 'https://www.sede.example.org/', scope: 'href',
    reason: 'wrong_branch', reviewRef: 'review-synthetic', provenanceRef: 'src-synthetic', actorRef: 'actor-synthetic'}, f.now)).status, 'recorded');
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {});
  assert.equal((await f.run()).status, 'reconcile_required');
  assert.equal((await f.observation()).tip, null);
});

test('H38 oversized negative evidence seals a sticky capacity hold under the SQLite byte limit', async t => {
  const f = await fixture(t);
  for (let n = 0; n < 15; n++) await f.store.append(engine, f.id, {kind: 'raw_evidence', sourceRef: 's1', content: 'x'.repeat(65_000)}, f.now);
  const values = [value, ...Array.from({length: 63}, (_, n) => 'https://retired.example.org/' + n + '/' + 'ñ'.repeat(1950))];
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {web: value});
  const ingest = await f.store.ingest(engine, f.id, slug, f.snapshot, [{kind: 'finding', field: 'web', reason: 'retired_value', values}],
    false, f.now, f.verification);
  assert.equal(ingest.appended, 0);
  const view = await f.store.editorialView(editor, f.id, f.now);
  assert.equal(view.saturated, true);
  assert.equal(view.dossier.capacityBlocked, true);
  const restored = await verifiedExport(await f.store.serialize(editor, f.now), fixtureIntegrity());
  assert.equal(restored.dossiers[0].capacityBlocked, true);
  assert.deepEqual(view.approvedPatch, {});
  assert.ok((await f.db.prepare('SELECT length(CAST(body AS BLOB)) AS size FROM dossier_rows').first<number>('size'))! <= 1024*1024);
  assert.equal((await f.run()).status, 'reconcile_required');
  assert.equal((await f.observation()).tip, null);
});

test('H38 adapter graph stays free of private store and D1 imports', () => {
  const graph = new Set<string>();
  function visit(url: URL) {
    if (graph.has(url.pathname)) return;
    graph.add(url.pathname);
    assert.doesNotMatch(url.pathname, /\/dossier\/|editorial-bridge|private-dossier|src\/worker/);
    const source = readFileSync(url, 'utf8');
    for (const [, relative] of source.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)) visit(new URL(relative, url));
  }
  visit(new URL('../../scripts/clinics/git-fixtures/local.ts', import.meta.url));
  assert.ok(graph.size >= 4);
});

test('H38 revalidates a retirement before each Git object, leaving only previously written objects', async t => {
  const f = await fixture(t);
  let checks = 0;
  const target: GitTarget = {...f.repo.target, async stageObjects(plan, guard) {
    await f.repo.target.stageObjects(plan, async () => {
      if (++checks === 2) await d1Registry(f.db).set(slug, {web: {protected: false, retired: [value]}});
      await guard();
    });
  }};
  const outcome = await f.run({git: target});
  assert.equal(outcome.status, 'reconcile_required');
  assert.equal(checks, 2);
  const row = (await f.journal())!;
  assert.equal(f.git(['cat-file', '-t', row.blob]).toString().trim(), 'blob');
  assert.doesNotMatch(f.git(['fsck', '--unreachable']).toString(), /unreachable commit/);
  assert.equal(row.objects_verified, 0);
  assert.equal(row.ref_attempted, 0);
  assert.equal((await f.observation()).tip, null);
});

test('H38 D1 response loss after dispatch reservation never authorizes the expired successor to send', async t => {
  const f = await fixture(t);
  let advances = 0, sends = 0;
  const db = faultyD1(f.db, {batch: sql => sql[0].includes('SET state=') && ++advances === 3 ? 'fail_after' : 'pass'});
  const target: GitTarget = {...f.repo.target, async stageRef() { sends++; }};
  assert.equal((await f.run({db, git: target})).status, 'reconcile_required');
  assert.equal((await f.journal())!.state, 'ref_pending');
  await f.expire();
  assert.equal((await f.run({git: target})).status, 'reconcile_required');
  assert.equal(sends, 0);
});

test('H38 a journal event failure rolls back the paired D1 state transition', async t => {
  const f = await fixture(t);
  const db = faultyD1(f.db, {batch: sql => sql[1]?.includes('INSERT INTO dossier_git_fixture_events')
    ? {replace: 1, sql: 'INSERT INTO dossier_git_fixture_events(fixture_id) VALUES (NULL)'} : 'pass'});
  assert.equal((await f.run({db})).status, 'reconcile_required');
  assert.equal(await f.journal(), null);
  assert.equal((await f.observation()).tip, null);
  assert.equal((await f.run()).status, 'verified');
});

test('H38 final D1 SQL CAS rejects a registry change during confirmation, even with matching Git', async t => {
  const f = await fixture(t);
  let changed = false;
  const db = new Proxy(f.db, {
    get(target, property) {
      if (property === 'batch') return async (statements: D1PreparedStatement[]) => {
        if (!changed && (await f.journal())?.state === 'ref_pending' && (await f.observation()).receipt) {
          changed = true;
          await d1Registry(f.db).set(slug, {instagram: {protected: true, retired: []}});
        }
        return target.batch(statements);
      };
      const member = Reflect.get(target, property);
      return typeof member === 'function' ? member.bind(target) : member;
    },
  });
  assert.deepEqual([(await f.run({db})).status, (await f.journal())!.reason], ['reconcile_required', 'dossier_or_registry_changed']);
  assert.equal(changed, true);
});

test('H38 journal guards enforce the dossier revision and one-way transitions', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => {if (step === 'prepared') throw Error('exit');}});
  const journal = fixtureGitJournal(f.db);
  const row = (await journal.take((await f.journal())!))!;
  const old = await f.store.read(editor, f.id, f.now);
  await f.store.append(editor, f.id, {kind: 'observation', text: 'fixture note'}, f.now,
    {expectedRevision: old.revision});
  assert.equal(await journal.live(row), false);
  assert.equal(await journal.advance(row, 'writing_objects', 'objects', 'unobserved', true), null);
  await assert.rejects(async () => journal.advance(row, 'ref_pending', 'dispatch', 'unobserved', true), /journal_transition/);
  assert.equal((await f.journal())!.state, 'prepared');
});

test('H38 adapter prevalidates hashes before invoking Git for any object', async t => {
  const f = await fixture(t);
  const before = f.git(['count-objects', '-v']).toString();
  const target: GitTarget = {...f.repo.target, stageObjects: async (plan, guard) => {
    await f.repo.target.stageObjects({...plan, blob: {...plan.blob, bytes: Buffer.from('different fixture')}}, guard);
  }};
  assert.equal((await f.run({git: target})).reason, 'integrity');
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
});

test('H38 adapter rejects a noncanonical base tree that a flat listing would hide', async t => {
  const f = await fixture(t);
  const root = f.git(['ls-tree', f.base.baseCommit]).toString();
  const empty = f.git(['mktree'], '').toString().trim();
  const withEmpty = f.git(['mktree'], root + '040000 tree ' + empty + '\tempty\n').toString().trim();
  const commit = f.git(['cat-file', 'commit', f.base.baseCommit]).toString().replace(/^tree [a-f0-9]{40}/, 'tree ' + withEmpty);
  const sha = f.git(['hash-object', '-t', 'commit', '-w', '--stdin'], commit).toString().trim();
  f.git(['update-ref', 'refs/heads/fixture-base', sha]);
  await assert.rejects(f.repo.target.readBase(slug), {kind: 'integrity'});
});

test('H38 recovery rejects lost or corrupt object evidence despite a matching receipt and branch', async t => {
  const f = await fixture(t);
  const target: GitTarget = {...f.repo.target, async observeObjects(plan) {
    return (await f.observation()).receipt ? 'incomplete' : f.repo.target.observeObjects(plan);
  }};
  const outcome = await f.run({git: target});
  assert.deepEqual([outcome.status, outcome.reason, outcome.observation], ['reconcile_required', 'integrity', 'matching']);
});

test('H38 reference changes during final observation block confirmation', async t => {
  const f = await fixture(t);
  let count = 0;
  const target: GitTarget = {...f.repo.target, async observe(name) {
    if (++count === 2) f.git(['update-ref', ref, f.base.baseCommit]);
    return f.repo.target.observe(name);
  }};
  const outcome = await f.run({git: target});
  assert.deepEqual([outcome.status, outcome.observation], ['reconcile_required', 'receipt_only']);
});

test('H38 expired generation guard remains effective before takeover', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => {if (step === 'prepared') throw Error('exit');}});
  const journal = fixtureGitJournal(f.db);
  const row = (await journal.take((await f.journal())!))!;
  assert.equal(await journal.live(row), true);
  await f.expire();
  assert.equal(await journal.live(row), false);
  assert.equal(await journal.advance(row, 'writing_objects', 'objects', 'unobserved', true), null);
});

test('H38 recovery binds the full reprojected plan to the reserved intention', async t => {
  const f = await fixture(t);
  const store = {...f.store, async editorialView(...args: Parameters<typeof f.store.editorialView>) {
    const view = await f.store.editorialView(...args);
    if ((await f.observation()).receipt) view.approvedPatch.web = 'https://different.example.org/';
    return view;
  }};
  const outcome = await f.run({continuity: {...f.continuity, store}});
  assert.deepEqual([outcome.status, outcome.reason, outcome.observation], ['reconcile_required', 'dossier_or_registry_changed', 'matching']);
});

test('H38 reopens persisted Miniflare and Git after interruption without dispatching again', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'vet24-h38-d1-'));
  const open = () => new Miniflare(convertV4MiniflareOptions({name: 'h38-restart',
    modules: true,
    script: "export default {fetch() {return new Response('fixture')}}",
    d1Databases: {DB: 'h38-persisted'},
    resourcePersistencePath: directory,
  }));
  let instance = open();
  t.after(async () => { await instance.dispose(); rmSync(directory, {recursive: true, force: true}); });
  const initial = await instance.getD1Database('DB') as unknown as D1Database;
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
  await applyPrivateDossierSchema(initial, {
    m0003: read('../../migrations/0003_private_link_reviews.sql'),
    m0009: read('../../scripts/clinics/dossier/migrations/0009_private_dossier.sql'),
    m0011: read('../../scripts/clinics/dossier/migrations/0011_fixture_continuity.sql'),
  });
  const f = await fixture(t, undefined, initial);
  await f.run({checkpoint: async step => {if (step === 'after_ref') throw Error('exit');}});
  assert.equal((await f.journal())!.state, 'ref_pending');
  await f.expire();
  await instance.dispose();
  instance = open();
  const db = await instance.getD1Database('DB') as unknown as D1Database;
  const continuity = await openContinuityStore(db, {witness: f.witness, storeId: f.storeId, clock: d1DatabaseClock(db)});
  const reopened = reopenLocalGitFixture(f.repo.directory);
  const git = {...reopened, async stageRef() { assert.fail('duplicate dispatch across restart'); }};
  assert.equal((await f.run({continuity, git})).status, 'verified');
  assert.equal((await fixtureGitJournal(db).get(reopened.fixtureId))!.generation, 2);
});

test('H38 an authentic legacy D1 row at the byte ceiling is already closed to projection', async t => {
  const f = await fixture(t);
  const storage = d1Storage(f.db);
  const old = await storage.head();
  const row = (await storage.get(f.id))!.value;
  const legacy = {...row, revision: row.revision + 1, entries: [...row.entries]};
  const head = {...old.value, version: old.value.version + 1, counters: {...old.value.counters}};
  const raw = (content: string) => ({kind: 'raw_evidence' as const, sourceRef: 's1', content,
    id: 'e-' + (++head.counters.entry).toString(16).padStart(4, '0')});
  for (let n = 0; n < 16; n++) legacy.entries.push(raw('x'.repeat(65_000)));
  const tail = raw('');
  legacy.entries.push(tail);
  tail.content = 'x'.repeat(1024 * 1024 - 8 - Buffer.byteLength(JSON.stringify(legacy)));
  const sealed = await sealStore(fixtureIntegrity(), head, [legacy]);
  assert.equal(await storage.commit({expectedVersion: old.value.version, head: sealed.head, keyId: sealed.head.keyId,
    writes: [{write: {kind: 'put', dossier: legacy, expectedRevision: row.revision}, seal: sealed.rows[0].seal}],
    audit: {op: 'append', outcome: 'ok', role: 'engine'}}), true);
  assert.equal(await f.db.prepare('SELECT length(CAST(body AS BLOB)) AS size FROM dossier_rows').first('size'), 1024 * 1024 - 8);
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {});
  assert.equal((await f.run()).status, 'reconcile_required');
  assert.equal((await f.observation()).tip, null);
});

test('H38 a dangling symbolic destination blocks object writes and remains untouched', async t => {
  const f = await fixture(t);
  f.git(['symbolic-ref', ref, 'refs/heads/missing']);
  const before = f.git(['count-objects', '-v']).toString();
  assert.equal((await f.run()).reason, 'conflict');
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
  assert.equal(f.git(['symbolic-ref', ref]).toString().trim(), 'refs/heads/missing');
});

test('H38 a descendant of the planned reference is a conflict before object writes', async t => {
  const f = await fixture(t);
  f.git(['update-ref', ref + '/another', f.base.baseCommit]);
  const before = f.git(['count-objects', '-v']).toString();
  assert.equal((await f.run()).reason, 'conflict');
  assert.equal(f.git(['count-objects', '-v']).toString(), before);
  assert.equal(f.git(['rev-parse', ref + '/another']).toString().trim(), f.base.baseCommit);
});

test('H38 mutating a projected buffer while a guard waits cannot write a private Git object', async t => {
  const f = await fixture(t);
  const target: GitTarget = {...f.repo.target, async stageObjects(plan, guard) {
    const bytes = Buffer.from(plan.blob.bytes);
    await f.repo.target.stageObjects({...plan, blob: {...plan.blob, bytes}}, async () => {
      await guard();
      bytes.write(MARKERS.raw);
    });
  }};
  assert.equal((await f.run({git: target})).status, 'verified');
  const all = f.git(['cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)']).toString().trim().split('\n');
  for (const line of all) {
    const [sha, kind] = line.split(' ');
    assert.equal(containsMarker(f.git(['cat-file', kind, sha]).toString()), false);
  }
});
