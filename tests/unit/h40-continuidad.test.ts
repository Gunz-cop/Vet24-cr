import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {faultyD1, freshD1} from '../helpers/dossier-backend.ts';
import {d1DatabaseClock, d1Registry, d1Storage, restoreD1DossierStore, createD1DossierStore, D1_COMMIT_LOG_WINDOW} from '../../scripts/clinics/dossier/d1.ts';
import {continuityDigest, createContinuityStore, exportContinuity, initializeContinuity, memoryContinuityWitness, openContinuityStore, readContinuity,
  restoreContinuityStore, type ContinuityStore, type MemoryContinuityWitness} from '../../scripts/clinics/dossier/continuity.ts';
import {fixtureGitReconciliation} from '../../scripts/clinics/dossier/git-reconciliation.ts';
import {fixtureGitJournal} from '../../scripts/clinics/dossier/git-journal.ts';
import {canonicalJson, candidateStates, decisionBinding, approvedLinkPatchOf, validateExportBody, INTEGRITY_DOMAINS, type Dossier} from '../../scripts/clinics/dossier/core.ts';
import {sealStore} from '../../scripts/clinics/dossier/service.ts';
import {createSimulatedDossierStore, fixtureIntegrity, restoreSimulatedDossierStore} from '../../scripts/clinics/dossier/simulated.ts';
import {createLocalGitFixture} from '../../scripts/clinics/git-fixtures/local.ts';
import {GitFixtureFault} from '../../scripts/clinics/git-fixtures/fault.ts';
import type {GitTarget} from '../../scripts/clinics/git-fixtures/ports.ts';
import {recordLinkRetirement} from '../../src/lib/admin/link-review-store.ts';
import {clinicBytes} from './h31-fixture.ts';

/** H40 — regression oracles for H39-01..07 over the integral continuity design (ADR-F4-004).
 * Every case that reproduced a defect on the H39 candidate asserts here the INVERTED oracle. All of
 * it is local: Miniflare D1, a bare reftable Git fixture, an in-memory witness. No remote D1, no
 * network, no publication; every coordinator answer keeps `authorization: 'not_granted'`. */

const editor = {role: 'editor', id: 'editor-h40-fixture'} as const;
const engine = {role: 'engine', id: 'engine-h40-fixture'} as const;
const web = 'https://sede-h40.example.org/';
const other = 'https://otra-h40.example.org/';
const fb = 'https://www.facebook.com/sede.h40';
const journalSchema = readFileSync(new URL('../../scripts/clinics/dossier/migrations/0010_fixture_git_journal.sql', import.meta.url), 'utf8');
const code = async (fn: () => Promise<unknown>) => { try { await fn(); return null; } catch (e) { return (e as {code?: string}).code ?? String(e); } };

async function database() {
  const db = await freshD1();
  for (const sql of journalSchema.split(';').map(s => s.trim()).filter(Boolean)) await db.prepare(sql).run();
  return db;
}
async function continuity(witness: MemoryContinuityWitness = memoryContinuityWitness(), storeId = randomUUID()) {
  const raw = await database();
  const cs = await createContinuityStore(raw, {witness, storeId, clock: d1DatabaseClock(raw)});
  return {raw, witness, storeId, cs};
}
const restoreInto = async (envelope: string, witness: MemoryContinuityWitness, storeId: string) => {
  const raw = await database();
  return {raw, cs: await restoreContinuityStore(raw, envelope, {witness, storeId, clock: d1DatabaseClock(raw)})};
};

async function fixture(t: TestContext, witness?: MemoryContinuityWitness) {
  const base = await continuity(witness);
  const {cs} = base;
  const repo = createLocalGitFixture('sede', clinicBytes);
  t.after(repo.dispose);
  const git = (args: string[], input?: string | Uint8Array) => execFileSync('git', args, {cwd: repo.directory, input});
  const {slug, baseCommit, blobSha} = await repo.target.readBase('sede');
  const snapshot = {slug, baseCommit, blobSha};
  const now = new Date();
  const store = cs.store;
  const id = await store.open(editor, slug, now, 90, snapshot);
  const registry = d1Registry(cs.db);
  const operationId = randomUUID();
  const request = {operationId, slug, dossierId: id};
  const ref = 'refs/heads/vet24-sim-' + createHash('sha256').update('vet24:sim-ref:v1\0' + operationId).digest('hex');
  const receipt = ref.replace('refs/heads/', 'refs/vet24-fixture-receipts/');
  const read = () => store.read(editor, id, now);
  const add = async (value: string, field: 'web' | 'facebook' = 'web') => {
    await store.ingest(engine, id, slug, snapshot, [{kind: 'candidate', field, value, sourceRef: 's1', sources: [{id: 's1', provenanceId: 'p1'}]}], false, now,
      {source: clinicBytes, baseline: {web: {current: 'https://old.example.org/', protected: false, retired: []},
        facebook: {current: '', protected: false, retired: []}}});
    return (await read()).entries.find(e => e.kind === 'candidate' && e.value === value)!.id;
  };
  const decide = async (candidateId: string, outcome: 'approve' | 'reject' = 'approve') => store.append(editor, id,
    {kind: 'decision', candidateId, outcome, reviewRef: 'review-h40-fixture'}, now, {expectedRevision: (await read()).revision});
  const candidate = await add(web);
  await decide(candidate);
  const run = (extra: Partial<Parameters<typeof fixtureGitReconciliation>[0]> = {}, req = request) =>
    fixtureGitReconciliation({continuity: cs, git: repo.target, editor, ...extra})(req);
  const row = () => fixtureGitJournal(cs.db).get(repo.target.fixtureId);
  // Coordinated: an expiry is a covered write like any other.
  const expire = () => cs.db.prepare('UPDATE dossier_git_fixture_operations SET lease_until=0').run();
  return {...base, repo, git, snapshot, now, store, id, registry, request, ref, receipt, read, add, decide, candidate, run, row, expire};
}

// ------------------------------------------------------------------ H39-01 editorial uniqueness
test('H40 E01 (H39-01): A→retiro→B sustituye A de forma irreversible; clear, rechazo de B y restauración no reviven A', async t => {
  const f = await fixture(t);
  const second = await f.add(other);
  await f.registry.set('sede', {web: {protected: false, retired: [web]}});
  await f.decide(second);
  const decision = (await f.read()).entries.at(-1)!;
  assert.equal(decision.kind, 'decision');
  assert.deepEqual(decision.kind === 'decision' && decision.supersedes, [f.candidate], 'the core records the replacement');
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {web: other});
  // The documental backup of that history is now restorable (validated by the same reducer)…
  const documental = await f.store.serialize(editor, f.now);
  const restored = await restoreD1DossierStore(await freshD1(), documental);
  const states = candidateStates((await restored.read(editor, f.id, f.now)).entries);
  assert.deepEqual([states.get(f.candidate), states.get(second)], ['invalidated', 'approve']);
  // …but never projected (H39-02).
  assert.equal(await code(async () => restored.approvedLinkPatch(editor, f.id, f.now)), 'continuity_required');
  // Clearing the retirement does not revive A: one approval per field.
  const beforeClear = await exportContinuity(f.cs);
  await f.registry.set('sede', {});
  const view = await f.store.editorialView(editor, f.id, f.now);
  assert.deepEqual([view.states.get(f.candidate), view.states.get(second), view.approvedPatch.web], ['invalidated', 'approve', other]);
  // An integral backup after the clear reproduces the same history.
  const back = await restoreInto(await exportContinuity(f.cs), f.witness, f.storeId);
  assert.deepEqual(await back.cs.store.approvedLinkPatch(editor, f.id, f.now), {web: other});
  assert.equal(await code(async () => restoreContinuityStore(back.raw, beforeClear, {witness: f.witness, storeId: f.storeId})), 'rollback_detected');
  // Rejecting B does not bring A back either; only a new explicit decision approves A again.
  const store = back.cs.store;
  const rev = async () => ({expectedRevision: (await store.read(editor, f.id, f.now)).revision});
  await store.append(editor, f.id, {kind: 'decision', candidateId: second, outcome: 'reject', reviewRef: 'review-h40-reject'}, f.now, await rev());
  assert.deepEqual(await store.approvedLinkPatch(editor, f.id, f.now), {});
  await store.append(editor, f.id, {kind: 'decision', candidateId: f.candidate, outcome: 'approve', reviewRef: 'review-h40-again'}, f.now, await rev());
  assert.deepEqual(await store.approvedLinkPatch(editor, f.id, f.now), {web});
});

test('H40 E02-E03 (H39-01): competidor efectivo rechazado; sustitución falsificada, ausente o en rechazo invalida el respaldo; duplicidad falla cerrada', async t => {
  const f = await fixture(t);
  const second = await f.add(other);
  assert.equal(await code(async () => f.decide(second)), 'conflicting_approval', 'A is still effective');
  // A caller can never supply a substitution.
  assert.equal(await code(async () => f.store.append(editor, f.id, {kind: 'decision', candidateId: second, outcome: 'approve',
    reviewRef: 'review-h40-forged', supersedes: [f.candidate]} as never, f.now, {expectedRevision: (await f.read()).revision})), 'invalid_entry');
  await f.registry.set('sede', {web: {protected: false, retired: [web]}});
  await f.decide(second);
  const body = JSON.parse(await f.store.serialize(editor, f.now));
  delete body.keyId; delete body.mac;
  assert.doesNotThrow(() => validateExportBody(body), 'control');
  const d = body.dossiers[0] as Dossier;
  const last = d.entries.length - 1;
  const target = d.entries.find(e => e.kind === 'candidate' && e.id === second)!;
  const rebind = (decision: Record<string, unknown>) => ({...decision,
    binding: decisionBinding(d.dossierId, d.snapshot!, target as never, decision as never)});
  const variants: [string, (x: Record<string, unknown>) => Record<string, unknown>][] = [
    ['substitution removed', x => { const {supersedes: _, ...rest} = x; return rebind(rest); }],
    ['substitution of a non-approval', x => rebind({...x, supersedes: [d.entries.find(e => e.kind === 'decision')!.id]})],
    ['substitution of itself', x => rebind({...x, supersedes: [second]})],
    ['binding not covering the substitution', x => ({...x, supersedes: [f.candidate, second].sort()})],
    // H40.1 (SU-05): every competitor named, plus an entry that is not an approval of the field.
    ['substitution naming an extra non-approval', x => rebind({...x, supersedes: [f.candidate, d.entries.find(e => e.kind === 'decision')!.id]
      .sort((a, b) => parseInt(a.slice(2), 16) - parseInt(b.slice(2), 16))})],
    // H40.1 (SU-08): a re-approval of A that names A itself (the replay alone would accept it).
    ['substitution of its own target', x => { const a = d.entries.find(e => e.kind === 'candidate' && e.id === f.candidate)!;
      const decision = {...x, candidateId: f.candidate, supersedes: [f.candidate]};
      return {...decision, binding: decisionBinding(d.dossierId, d.snapshot!, a as never, decision as never)}; }],
  ];
  // H40.1 (SU-04): the binding commits to the substitution (versioned domain), not only to the decision.
  {
    const x = d.entries[last] as Record<string, unknown>;
    const {supersedes: _, ...without} = x;
    assert.notEqual(decisionBinding(d.dossierId, d.snapshot!, target as never, x as never),
      decisionBinding(d.dossierId, d.snapshot!, target as never, without as never));
  }
  // Each variant is resealed with the AUTHENTIC fixture key: the semantic validation rejects it,
  // not the MAC (E03).
  const integrity = fixtureIntegrity();
  const keyId = integrity.keyId;
  for (const [label, edit] of variants) {
    const copy = structuredClone(body);
    copy.dossiers[0].entries[last] = edit(copy.dossiers[0].entries[last]);
    assert.throws(() => validateExportBody(copy), {code: 'invalid_snapshot'}, label);
    const mac = await integrity.seal(INTEGRITY_DOMAINS.export, canonicalJson({keyId, body: copy}));
    assert.equal(await code(async () => restoreD1DossierStore(await freshD1(), JSON.stringify({...copy, keyId, mac}))), 'invalid_snapshot', label);
  }
  {
    // Control: the untouched body, resealed the same way, restores.
    const mac = await integrity.seal(INTEGRITY_DOMAINS.export, canonicalJson({keyId, body}));
    await restoreD1DossierStore(await freshD1(), JSON.stringify({...body, keyId, mac}));
  }
  // Two effective approvals of one field are never resolved by traversal order.
  const incoherent = structuredClone(d);
  incoherent.entries = incoherent.entries.map(e => e.kind === 'decision' && e.supersedes ? (({supersedes: _, ...rest}) => rest)(e) : e) as Dossier['entries'];
  assert.throws(() => approvedLinkPatchOf(incoherent), {code: 'integrity_failure'});
});

// ------------------------------------------------------------------ H39-06 registry replacement
test('H40 R01 (H39-06): dos reemplazos concurrentes del registro dan uno de los dos órdenes seriales, nunca la unión; 0003 intacta', async () => {
  const db = await freshD1();
  assert.equal((await recordLinkRetirement(db, {slug: 'sede', field: 'facebook', scope: 'href', href: fb, reason: 'unrelated_content',
    actorRef: 'actor-hsynthetic', reviewRef: 'review-retiring', provenanceRef: 'src-synthetic'}, new Date())).status, 'recorded');
  let arrived = 0;
  const both = Promise.withResolvers<void>();
  // The barrier holds both WRITE batches after both READS happened: the race H39 S09 exercised.
  const wrapped = new Proxy(db, {get(target, key) {
    if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
      if (statements.length > 3 && arrived < 2) { if (++arrived === 2) both.resolve(); await both.promise; }
      return target.batch(statements);
    };
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
  const registry = d1Registry(wrapped);
  await Promise.all([registry.set('sede', {web: {protected: false, retired: [web]}}), registry.set('sede', {web: {protected: false, retired: [other]}})]);
  const record = await d1Registry(db).lookup('sede');
  const own = record.fields.web!.retired;
  assert.equal(own.length, 1, 'never the union');
  assert.equal(record.fields.facebook!.retired.length, 1, 'the 0003 href mark intact');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM dossier_registry_transitions').first('n'), 2);
});

test('H40 R02 (H39-06): respuesta perdida tras aplicar el reemplazo se resuelve por identidad de transición, sin duplicar eventos; la revisión distingue estados iguales', async () => {
  const db = await freshD1();
  const events = async () => Number(await db.prepare('SELECT count(*) AS n FROM dossier_registry_events').first('n'));
  let lost = true;
  const faulty = faultyD1(db, {batch: sql => sql.some(s => s.startsWith('INSERT INTO dossier_registry_events')) && lost ? (lost = false, 'fail_after') : 'pass'});
  await d1Registry(faulty).set('sede', {web: {protected: true, retired: [web]}});
  assert.equal(await events(), 2, 'applied once, not retried blindly');
  const r1 = (await d1Registry(db).lookup('sede')).revision;
  await d1Registry(db).set('sede', {web: {protected: true, retired: [web]}});
  const r2 = (await d1Registry(db).lookup('sede')).revision;
  assert.notEqual(r1, r2, 'same projection, different revision');
});

// ------------------------------------------------------------------ H39-07 D15
test('H40 M01 (H39-07): lote aplicado con metadata incoherente → outcome_unknown y confirmación positiva, sin repetir el lote (ventana y registro completo)', async () => {
  for (const fullCommitLog of [false, true]) {
    const db = await freshD1();
    await createD1DossierStore(db);
    const real = d1Storage(db, {fullCommitLog});
    const initial = await real.head();
    const {head} = await sealStore(fixtureIntegrity(), {...initial.value, version: 1}, []);
    let batches = 0;
    const wrapped = new Proxy(db, {get(target, key) {
      if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
        batches++;
        const result = await target.batch(statements);
        // The head UPDATE is statement 1 (after the version guard) in both layouts.
        return result.map((r, i) => i === 1 ? {...r, meta: {...r.meta, changes: 0}} : r);
      };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    }});
    await assert.rejects(d1Storage(wrapped, {fullCommitLog}).commit({expectedVersion: 0, head, keyId: head.keyId, writes: [],
      audit: {op: 'read', outcome: 'ok', role: 'editor'}}), {kind: 'outcome_unknown'});
    assert.equal(await real.committed(1, head.seal), true);
    assert.equal(batches, 1);
    // Control: the normal answer is a success.
    const next = await sealStore(fixtureIntegrity(), {...initial.value, version: 2}, []);
    assert.equal(await real.commit({expectedVersion: 1, head: next.head, keyId: next.head.keyId, writes: [], audit: {op: 'read', outcome: 'ok', role: 'editor'}}), true);
  }
});

test('H40 C07: el registro completo de confirmaciones sobrevive al recorte de 1024 (sembrado, no 1024 commits físicos)', async () => {
  const db = await freshD1();
  await createD1DossierStore(db);
  const storage = d1Storage(db, {fullCommitLog: true});
  const initial = await storage.head();
  const last = D1_COMMIT_LOG_WINDOW + 100;
  // SEEDED intermediate confirmations (distinguished from physical commits, as the relevo asks).
  await db.prepare(`WITH RECURSIVE v(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM v WHERE n<?) INSERT INTO dossier_commit_log (version,seal) SELECT n,? FROM v`)
    .bind(last - 1, initial.seal).run();
  await db.prepare('UPDATE dossier_head SET version=? WHERE id=1').bind(last - 1).run();
  const {head} = await sealStore(fixtureIntegrity(), {...initial.value, version: last}, []);
  assert.equal(await storage.commit({expectedVersion: last - 1, head, keyId: head.keyId, writes: [], audit: {op: 'read', outcome: 'ok', role: 'editor'}}), true);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM dossier_commit_log').first('n'), last);
  assert.equal(await storage.committed(1, initial.seal), true, 'an early confirmation is still answered');
  assert.equal(await storage.committed(1, head.seal), false);
});

// ------------------------------------------------------------------ continuity: identity, genesis, restore
test('H40 C01: génesis solo explícita, con identidad nueva y base vacía; abrir nunca es alta', async () => {
  const witness = memoryContinuityWitness();
  const {raw, storeId} = await continuity(witness);
  assert.equal(await code(async () => initializeContinuity(await database(), {witness, storeId})), 'identity_mismatch', 'an identity is used once');
  assert.equal(await code(async () => openContinuityStore(await database(), {witness, storeId})), 'continuity_required', 'empty tables are not genesis');
  assert.equal(await code(async () => openContinuityStore(raw, {witness, storeId: randomUUID()})), 'continuity_required', 'unknown identity');
  // A database with anything in it is never a genesis; the failed genesis stays pending for good.
  const used = await database();
  await createD1DossierStore(used);
  const fresh = randomUUID();
  assert.equal(await code(async () => initializeContinuity(used, {witness, storeId: fresh})), 'continuity_mismatch');
  assert.equal(await code(async () => openContinuityStore(used, {witness, storeId: fresh})), 'reconcile_required', 'pending genesis');
  assert.equal(witness.inspect().stores[fresh].pending?.purpose, 'genesis');
});

test('H40 C02-C03 (H39-02): el respaldo integral vigente preserva retiros propios y 0003; antiguo, ajeno, documental o incompleto se rechazan antes de efectos', async t => {
  const f = await fixture(t);
  await f.decide(await f.add(fb, 'facebook'));
  await f.registry.set('sede', {web: {protected: false, retired: [web]}});
  // The 0003 writer runs unchanged, through the coordinated handle.
  assert.equal((await recordLinkRetirement(f.cs.db, {slug: 'sede', field: 'facebook', scope: 'href', href: fb, reason: 'unrelated_content',
    actorRef: 'actor-hsynthetic', reviewRef: 'review-retiring', provenanceRef: 'src-synthetic'}, f.now)).status, 'recorded');
  assert.deepEqual(await f.store.approvedLinkPatch(editor, f.id, f.now), {});
  const old = await exportContinuity(f.cs);
  await f.store.append(editor, f.id, {kind: 'observation', text: 'posterior'}, f.now);
  const envelope = await exportContinuity(f.cs);
  // Rejected before any effect: rollback, other identity (same key), documental format, missing component.
  const target = await database();
  const probe = (text: string, storeId = f.storeId) => code(async () => restoreContinuityStore(target, text, {witness: f.witness, storeId}));
  assert.equal(await probe(old), 'rollback_detected');
  assert.equal(await probe(envelope, randomUUID()), 'identity_mismatch');
  assert.equal(await probe(await f.store.serialize(editor, f.now)), 'invalid_snapshot');
  const partial = JSON.parse(envelope);
  delete partial.components.admin_link_retirements;
  delete partial.mac;
  const integrity = fixtureIntegrity();
  partial.mac = await integrity.seal(INTEGRITY_DOMAINS.continuity, canonicalJson(partial));
  assert.equal(await probe(JSON.stringify(partial)), 'partial_restore');
  assert.equal((await readContinuity(target)).storeId, null, 'nothing was written');
  // The current envelope restores the whole system: retired values stay retired.
  const expected = await f.store.read(editor, f.id, f.now);
  const back = await restoreInto(await exportContinuity(f.cs), f.witness, f.storeId);
  assert.deepEqual(await back.cs.store.approvedLinkPatch(editor, f.id, f.now), {});
  assert.deepEqual(await back.cs.store.read(editor, f.id, f.now), expected, 'same dossier');
  assert.deepEqual(await d1Registry(back.cs.db).lookup('sede'), await d1Registry(f.raw).lookup('sede'), 'same registry, 0003 included');
  // The source instance is now behind its own witness: it can never be used again.
  assert.equal(await code(async () => f.store.read(editor, f.id, f.now)), 'rollback_detected');
});

test('H40 C04 (H39-02): escrituras no coordinadas o borrado selectivo de cualquier componente bloquean la continuidad', async t => {
  const cases: [string, (raw: D1Database) => Promise<unknown>][] = [
    ['0003 retirement written outside the protocol', raw => recordLinkRetirement(raw, {slug: 'sede', field: 'web', scope: 'host', href: web,
      reason: 'unrelated_content', actorRef: 'actor-hsynthetic', reviewRef: 'review-retiring', provenanceRef: 'src-synthetic'}, new Date())],
    ['own registry event deleted', raw => raw.prepare('DELETE FROM dossier_registry_events WHERE seq=(SELECT max(seq) FROM dossier_registry_events)').run()],
    ['commit confirmation deleted', raw => raw.prepare('DELETE FROM dossier_commit_log WHERE version=1').run()],
    ['continuity sequence moved back', raw => raw.prepare('UPDATE dossier_continuity SET sequence=sequence-1').run()],
  ];
  for (const [label, tamper] of cases) {
    const f = await fixture(t);
    await f.registry.set('sede', {web: {protected: true, retired: []}});
    await tamper(f.raw);
    const outcome = await code(async () => f.store.read(editor, f.id, f.now));
    assert.ok(['continuity_mismatch', 'rollback_detected'].includes(outcome!), label + ': ' + outcome);
    assert.equal((await f.run()).status, 'reconcile_required', label);
    assert.equal(f.git(['for-each-ref', '--format=%(refname)']).toString().includes('vet24-sim-'), false, label);
  }
});

// ------------------------------------------------------------------ H39-03 dispatch continuity
test('H40 C05 (H39-03): con diario perdido, restaurado o UUID nuevo, stageRef se llama una sola vez', async t => {
  const f = await fixture(t);
  let calls = 0;
  const git: GitTarget = {...f.repo.target, async stageRef() { calls++; throw new GitFixtureFault('outcome_unknown', 'ref_possible'); }};
  assert.equal((await f.run({git})).status, 'reconcile_required');
  assert.equal(calls, 1);
  // A documental restore cannot even be opened as a continuity store.
  const documental = await database();
  await restoreD1DossierStore(documental, await f.store.serialize(editor, f.now));
  assert.equal(await code(async () => openContinuityStore(documental, {witness: f.witness, storeId: f.storeId})), 'continuity_required');
  // The integral restore keeps the journal AND the witness keeps the consumed right.
  const back = await restoreInto(await exportContinuity(f.cs), f.witness, f.storeId);
  const restoredRow = (await fixtureGitJournal(back.cs.db).get(f.repo.target.fixtureId))!;
  assert.deepEqual([restoredRow.lease_until, restoredRow.ref_attempted], [0, 1], 'leases invalidated by the restore');
  assert.equal((await f.run({git, continuity: back.cs})).status, 'reconcile_required');
  assert.equal((await f.run({git, continuity: back.cs}, {...f.request, operationId: randomUUID()})).status, 'stopped');
  // Even with the journal row gone (a coordinated deletion), the association forbids a new reservation.
  await back.cs.db.batch([back.cs.db.prepare('DELETE FROM dossier_git_fixture_events'), back.cs.db.prepare('DELETE FROM dossier_git_fixture_operations')]);
  assert.deepEqual(await f.run({git, continuity: back.cs}), {status: 'reconcile_required', reason: 'integrity', observation: 'unobserved', authorization: 'not_granted'});
  assert.equal((await f.run({git, continuity: back.cs}, {...f.request, operationId: randomUUID()})).status, 'reconcile_required');
  assert.equal(calls, 1, 'one dispatch for this fixture, ever');
});

test('H40 C06 (H39-03): efecto Git confirmado y respuesta perdida; tras restaurar se resuelve por observación, nunca por reenvío', async t => {
  const f = await fixture(t);
  await f.run({checkpoint: async step => { if (step === 'after_ref') throw Error('exit'); }});
  assert.equal((await f.row())!.state, 'ref_pending');
  const back = await restoreInto(await exportContinuity(f.cs), f.witness, f.storeId);
  const git: GitTarget = {...f.repo.target, async stageRef() { assert.fail('duplicate dispatch'); }};
  assert.equal((await f.run({git, continuity: back.cs})).status, 'verified');
  assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].everVerified, true);
});

// ------------------------------------------------------------------ protocol faults and instances
test('H40 C08: respuesta D1 perdida antes o después de aplicar; fallo del testigo al finalizar; reconciliación explícita', async () => {
  const {raw, witness, storeId, cs} = await continuity();
  const id = await cs.store.open(editor, 'sede', new Date(), 90);
  // Lost AFTER the batch applied: the gate adopts the single step; the caller sees an unknown outcome.
  let mode: 'fail_after' | 'fail_before' | null = 'fail_after';
  const faulty = cs.over(faultyD1(raw, {batch: sql => sql.some(s => s.startsWith('UPDATE dossier_head')) && mode ? ((m => (mode = null, m))(mode)) : 'pass'}));
  const store = (await openContinuityStore(raw, {witness, storeId})).store;
  void store;
  const before = witness.inspect().stores[storeId].point!.sequence;
  await faulty.db.batch([faulty.db.prepare("INSERT INTO dossier_registry_events (slug,field,kind,mark,actor_ref,recorded_at) VALUES ('sede','web','protect',NULL,'actor-fixtureregistry',1)"),
    faulty.db.prepare('UPDATE dossier_head SET last_time=last_time WHERE id=1')]).then(() => assert.fail('the answer was lost'), () => {});
  assert.equal(witness.inspect().stores[storeId].pending, null, 'adopted');
  assert.equal(witness.inspect().stores[storeId].point!.sequence, before + 1);
  // Lost BEFORE sending: unchanged state is fenced (the sequence moves) so a late copy can never apply.
  mode = 'fail_before';
  await faulty.db.batch([faulty.db.prepare('UPDATE dossier_head SET last_time=last_time WHERE id=1')]).then(() => assert.fail('not sent'), () => {});
  assert.equal(witness.inspect().stores[storeId].point!.sequence, before + 2, 'fenced');
  assert.equal((await cs.store.read(editor, id, new Date())).dossierId, id);
  // The witness fails at finalize: the transition stays pending; everything blocks until reconciled.
  let fail = false;
  const flaky = memoryContinuityWitness({fault: op => fail && op === 'finalize'});
  const b = await continuity(flaky);
  const did = await b.cs.store.open(editor, 'sede', new Date(), 90);
  fail = true;
  assert.equal(await code(async () => b.cs.store.append(editor, did, {kind: 'observation', text: 'x'}, new Date())), 'reconcile_required');
  fail = false;
  const blocked = await openContinuityStore(b.raw, {witness: flaky, storeId: b.storeId, gate: {waitMs: 50}}).then(() => 'opened', e => e.code);
  assert.equal(blocked, 'reconcile_required');
  assert.equal(await b.cs.gate.reconcile(), 'settled');
  assert.equal((await b.cs.store.read(editor, did, new Date())).entries.length, 1, 'the applied step was adopted, not lost or repeated');
});

test('H40 C09-C10: testigo ausente bloquea; dos instancias serializan; una instancia anterior a la restauración queda fuera', async t => {
  let down = false;
  const witness = memoryContinuityWitness({fault: () => down});
  const {raw, storeId, cs} = await continuity(witness);
  const id = await cs.store.open(editor, 'sede', new Date(), 90);
  const second = await openContinuityStore(raw, {witness, storeId});
  await Promise.all([0, 1, 2, 3].map(n => (n % 2 ? cs : second).store.append(engine, id, {kind: 'observation', text: 'n' + n}, new Date())));
  assert.equal((await cs.store.read(editor, id, new Date())).entries.length, 4);
  down = true;
  assert.equal(await code(async () => cs.store.read(editor, id, new Date())), 'continuity_required');
  down = false;
  const f = await fixture(t);
  const back = await restoreInto(await exportContinuity(f.cs), f.witness, f.storeId);
  assert.equal((await f.run()).status, 'reconcile_required', 'the pre-restore instance is a rollback');
  assert.equal((await f.run({continuity: back.cs})).status, 'verified');
});

// ------------------------------------------------------------------ H39-04 / H39-05 quarantine
test('H40 G01 (H39-04): falla la compensación tras una divergencia; el negativo del testigo impide confirmar otra vez tras ABA', async t => {
  const f = await fixture(t);
  assert.equal((await f.run()).status, 'verified');
  const sha = (await f.row())!.commit_sha;
  f.git(['update-ref', f.ref, f.snapshot.baseCommit, sha]);
  const db = faultyD1(f.cs.db, {batch: sql => sql[0].includes('SET state=') ? {replace: 1, sql: 'INSERT INTO dossier_git_fixture_events (fixture_id) VALUES (NULL)'} : 'pass'});
  const outcome = await f.run({db});
  assert.deepEqual([outcome.status, outcome.observation, outcome.authorization], ['reconcile_required', 'receipt_only', 'not_granted']);
  assert.deepEqual([(await f.row())!.state, (await f.row())!.observation], ['verified', 'matching'], 'the compensation really failed');
  assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'ref_diverged');
  f.git(['update-ref', f.ref, sha, f.snapshot.baseCommit]);
  await f.expire();
  const quarantined = await f.row();
  assert.equal((await f.run()).status, 'reconcile_required', 'no confirmation after the ABA');
  assert.deepEqual(await f.row(), quarantined, 'a quarantined fixture is not even leased');
});

test('H40 G02-G03 (H39-05): base con el mismo blob y testigo Git perdido son cuarentena pegajosa; tip_only inicial sigue incierto', async t => {
  {
    const f = await fixture(t);
    assert.equal((await f.run()).status, 'verified');
    const {baseCommit} = f.snapshot;
    const bytes = Buffer.concat([f.git(['cat-file', 'commit', baseCommit]), Buffer.from('\nOtro commit sintetico\n')]);
    const moved = f.git(['hash-object', '-t', 'commit', '-w', '--stdin'], bytes).toString().trim();
    f.git(['update-ref', 'refs/heads/fixture-base', moved, baseCommit]);
    assert.equal((await f.run()).status, 'reconcile_required');
    f.git(['update-ref', 'refs/heads/fixture-base', baseCommit, moved]);
    assert.equal((await f.run()).status, 'reconcile_required', 'the base came back: still quarantined');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'base_diverged');
  }
  {
    const f = await fixture(t);
    assert.equal((await f.run()).status, 'verified');
    const sha = (await f.row())!.commit_sha;
    f.git(['update-ref', '-d', f.receipt, sha]);
    assert.equal((await f.run()).status, 'reconcile_required');
    f.git(['update-ref', f.receipt, sha]);
    assert.equal((await f.run()).status, 'reconcile_required', 'a recreated receipt does not clear lost evidence');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'receipt_lost');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].observing, true, 'the observation of a confirmed result was opened first');
    assert.ok(f.git(['for-each-ref', '--format=%(refname)']).toString().includes(f.ref.replace('refs/heads/', '')), 'refs preserved');
  }
  {
    const f = await fixture(t);
    assert.equal((await f.run()).status, 'verified');
    const target: GitTarget = {...f.repo.target, async observeObjects() { return 'incomplete'; }};
    await f.expire();
    assert.equal((await f.run({git: target})).status, 'reconcile_required');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'objects_lost');
  }
  {
    // Initial tip_only without any confirmation stays uncertain (not a negative).
    const f = await fixture(t);
    const target: GitTarget = {...f.repo.target, async stageRef(plan) { f.git(['update-ref', plan.ref, plan.objects.commitSha]); throw new GitFixtureFault('outcome_unknown', 'ref_possible'); }};
    const outcome = await f.run({git: target});
    assert.deepEqual([outcome.status, outcome.observation], ['reconcile_required', 'tip_only']);
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, null);
  }
});

test('H40 P01: el testigo y las respuestas del coordinador no contienen valores privados', async t => {
  const f = await fixture(t);
  const canary = 'Orquidea-H40-Privado';
  await f.store.append(engine, f.id, {kind: 'observation', text: canary}, f.now);
  const outcome = await f.run();
  assert.equal(outcome.status, 'verified');
  const exposed = JSON.stringify([outcome, f.witness.inspect(), await f.store.audit()]);
  for (const token of [canary, web, f.id, editor.id, 'review-h40-fixture']) assert.equal(exposed.includes(token), false, token);
});

// ------------------------------------------------------------------ H40.1: coverage closed by the mutation campaign
const componentDigest = (name: string, rows: unknown) =>
  createHash('sha256').update(INTEGRITY_DOMAINS.continuity + '\0component\0' + name + '\0' + canonicalJson(rows)).digest('hex');
async function reseal(env: Record<string, unknown>) {
  const {mac: _, ...body} = env;
  return JSON.stringify({...body, mac: await fixtureIntegrity().seal(INTEGRITY_DOMAINS.continuity, canonicalJson(body))});
}

test('H40 W01: testigo monótono y pegajoso; el sobre integral exige el punto vigente exacto, base vacía y manifiesto coherente; lo documental sigue documental', async t => {
  // The witness on its own: genesis is never aborted, a point only moves forward, one pending at most.
  const w = memoryContinuityWitness();
  const sid = randomUUID();
  const genesis = await w.registerGenesis(sid);
  assert.equal(await code(async () => w.abort(genesis)), 'reconcile_required', 'a genesis is never aborted');
  const d = (c: string) => c.repeat(64);
  await w.finalize(genesis, {sequence: 1, digest: d('a')});
  const step = (await w.prepare(sid, {sequence: 1, digest: d('a')}, 'mutation'))!;
  assert.equal(await w.prepare(sid, {sequence: 1, digest: d('a')}, 'mutation'), null, 'one pending transition at most');
  assert.equal(await code(async () => w.finalize(step, {sequence: 1, digest: d('b')})), 'continuity_mismatch', 'never the same or an older point');
  await w.finalize(step, {sequence: 2, digest: d('b')});
  assert.deepEqual(w.inspect().stores[sid].point, {sequence: 2, digest: d('b')});
  const fixtureId = randomUUID();
  const operationId = randomUUID();
  assert.equal(await w.bindFixture(fixtureId, {storeId: sid, operationId, intentDigest: d('c')}), 'bound');
  assert.equal(await w.bindFixture(fixtureId, {storeId: sid, operationId, intentDigest: d('c')}), 'same');
  assert.equal(await w.bindFixture(fixtureId, {storeId: sid, operationId: randomUUID(), intentDigest: d('c')}), 'conflict', 'one association per fixture');
  assert.equal(await w.bindFixture(fixtureId, {storeId: sid, operationId, intentDigest: d('d')}), 'conflict');
  assert.equal(await w.beginObservation(fixtureId, 'obs-w01'), true);
  await w.markNegative(fixtureId, 'base_diverged');
  await w.markNegative(fixtureId, 'receipt_lost');
  assert.equal(w.inspect().fixtures[fixtureId].negative, 'base_diverged', 'the first negative stays');
  assert.equal(await code(async () => w.markVerified(fixtureId, operationId, 'obs-w01')), 'reconcile_required', 'no confirmation over a negative');
  assert.equal(await w.consumeDispatch(fixtureId, operationId), false, 'no dispatch over a negative');
  assert.equal(await code(async () => initializeContinuity(await database(), {witness: w, storeId: 'no-es-un-uuid'})), 'identity_mismatch');
  assert.equal(w.inspect().stores['no-es-un-uuid'], undefined, 'a malformed identity is never registered');

  // The integral envelope: same sequence with other content, an incoherent manifest, a non-empty target.
  const f = await fixture(t);
  await f.registry.set('sede', {web: {protected: true, retired: []}});
  const envelope = JSON.parse(await exportContinuity(f.cs));
  const probe = async (text: string, target?: D1Database) => code(async () => restoreContinuityStore(target ?? await database(), text, {witness: f.witness, storeId: f.storeId}));
  const point = structuredClone(f.witness.inspect().stores[f.storeId].point);
  {
    const forged = structuredClone(envelope);
    forged.components.dossier_registry_events = forged.components.dossier_registry_events.slice(0, -1);
    forged.digest = continuityDigest(f.storeId, forged.sequence, forged.components);
    forged.manifest.dossier_registry_events = {count: forged.components.dossier_registry_events.length,
      digest: componentDigest('dossier_registry_events', forged.components.dossier_registry_events)};
    assert.equal(await probe(await reseal(forged)), 'continuity_mismatch', 'same sequence, other content: a fork, never current');
  }
  {
    const forged = structuredClone(envelope);
    forged.manifest.dossier_head = {...forged.manifest.dossier_head, count: forged.manifest.dossier_head.count + 1};
    assert.equal(await probe(await reseal(forged)), 'invalid_snapshot', 'the manifest must describe the components');
  }
  {
    const target = await database();
    await target.prepare("INSERT INTO dossier_registry_events (seq,slug,field,kind,mark,actor_ref,recorded_at) VALUES (9999,'otra','web','protect',NULL,'actor-fixtureregistry',1)").run();
    assert.equal(await probe(JSON.stringify(envelope), target), 'invalid_snapshot', 'never merged into a non-empty database');
    assert.equal(await target.prepare('SELECT count(*) AS n FROM dossier_registry_events').first('n'), 1, 'nothing was written');
  }
  assert.deepEqual(f.witness.inspect().stores[f.storeId], {point, pending: null}, 'no refused envelope moved the witness');
  // Control: the untouched envelope restores.
  assert.equal(await probe(JSON.stringify(envelope)), null);

  // A documental restore stays documental when reopened, in D1 and in the simulated store.
  const plain = await freshD1();
  const store = await createD1DossierStore(plain);
  const id = await store.open(editor, 'sede', f.now, 90);
  const serialized = await store.serialize(editor, f.now);
  assert.deepEqual(await store.approvedLinkPatch(editor, id, f.now), {}, 'control');
  const documental = await freshD1();
  await restoreD1DossierStore(documental, serialized);
  assert.equal(await code(async () => (await createD1DossierStore(documental)).approvedLinkPatch(editor, id, f.now)), 'continuity_required');
  const simulated = await createSimulatedDossierStore();
  const sid2 = await simulated.open(editor, 'sede', f.now, 90);
  const restored = await restoreSimulatedDossierStore(await simulated.serialize(editor, f.now));
  assert.equal(await code(async () => restored.approvedLinkPatch(editor, sid2, f.now)), 'continuity_required');
  assert.equal(await code(async () => restored.editorialView(editor, sid2, f.now)), 'continuity_required');
});

test('H40 E04 (H39-01): aprobación en carrera con un retiro propio o 0003 nunca deja un valor retirado aprobado; una escritura obsoleta se rechaza', async t => {
  for (const [via, order] of [['registry', 'race'], ['0003', 'race'], ['registry', 'approval_first'], ['0003', 'approval_first']] as const) {
    const f = await fixture(t);
    const c = await f.add(fb, 'facebook');
    const stale = (await f.read()).revision;
    const retire = via === 'registry'
      ? () => f.registry.set('sede', {facebook: {protected: false, retired: [fb]}})
      : () => recordLinkRetirement(f.cs.db, {slug: 'sede', field: 'facebook', scope: 'href', href: fb, reason: 'unrelated_content',
        actorRef: 'actor-hsynthetic', reviewRef: 'review-retiring', provenanceRef: 'src-synthetic'}, f.now);
    // The race (both in flight) and the order the race rarely produces locally (approval applied first).
    const [approval, retirement] = order === 'race' ? await Promise.allSettled([f.decide(c), retire()])
      : [await Promise.allSettled([f.decide(c)]).then(r => r[0]), await Promise.allSettled([retire()]).then(r => r[0])];
    if (order === 'approval_first') assert.equal(approval.status, 'fulfilled', via);
    assert.equal(retirement.status, 'fulfilled', via);
    if (approval.status === 'rejected') assert.equal((approval.reason as {code?: string}).code, 'value_retired', via);
    const patch = await f.store.approvedLinkPatch(editor, f.id, f.now);
    assert.equal(patch.facebook, undefined, via + ': a retired value is never approved, whatever the order');
    assert.equal((await f.store.editorialView(editor, f.id, f.now)).approvedPatch.facebook, undefined, via);
    // A write prepared before the race (stale revision) is refused, never applied over the new state.
    assert.equal(await code(async () => f.store.append(editor, f.id, {kind: 'decision', candidateId: c, outcome: 'approve',
      reviewRef: 'review-h40-stale'}, f.now, {expectedRevision: stale})), approval.status === 'fulfilled' ? 'revision_conflict' : 'value_retired', via);
  }
});

test('H40 G04 (H39-05): revocación entre la última guarda y Git; un envío, cuarentena pegajosa y nunca verified', async t => {
  const f = await fixture(t);
  let calls = 0;
  const git: GitTarget = {...f.repo.target, async stageRef(plan) { calls++; return f.repo.target.stageRef(plan); }};
  const outcome = await f.run({git, checkpoint: async step => {
    if (step === 'before_ref') await f.registry.set('sede', {web: {protected: false, retired: [web]}});
  }});
  // The physical window between the last guard and the ref transaction cannot be closed locally: the
  // ref is created, but its confirmation is refused and the fixture is quarantined.
  assert.equal(calls, 1);
  assert.deepEqual([outcome.status, outcome.reason, outcome.authorization], ['reconcile_required', 'dossier_or_registry_changed', 'not_granted']);
  assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'dossier_or_registry_changed');
  await f.registry.set('sede', {});
  await f.expire();
  assert.equal((await f.run({git})).status, 'reconcile_required', 'clearing the retirement does not lift the quarantine');
  assert.equal(calls, 1, 'never a second dispatch');
});

test('H40 C11: base y testigo perdidos a la vez: todo bloquea; una génesis nueva no puede repetir el efecto Git', async t => {
  const f = await fixture(t);
  assert.equal((await f.run()).status, 'verified');
  const refs = f.git(['for-each-ref', '--format=%(refname) %(objectname)']).toString();
  // Both lost: the empty database and a fresh witness prove nothing about the old identity.
  const lost = memoryContinuityWitness();
  const raw = await database();
  assert.equal(await code(async () => openContinuityStore(raw, {witness: lost, storeId: f.storeId})), 'continuity_required');
  // A genesis in a new witness is indistinguishable from a first genesis (ADR-F4-004 §3). Even then,
  // the reference that was already created can never be created or moved again: Git's own CAS refuses.
  const cs = await createContinuityStore(raw, {witness: lost, storeId: f.storeId, clock: d1DatabaseClock(raw)});
  const id = await cs.store.open(editor, f.snapshot.slug, f.now, 90, f.snapshot);
  await cs.store.ingest(engine, id, f.snapshot.slug, f.snapshot, [{kind: 'candidate', field: 'web', value: web, sourceRef: 's1',
    sources: [{id: 's1', provenanceId: 'p1'}]}], false, f.now, {source: clinicBytes, baseline: {web: {current: 'https://old.example.org/', protected: false, retired: []},
    facebook: {current: '', protected: false, retired: []}}});
  const candidate = (await cs.store.read(editor, id, f.now)).entries.find(e => e.kind === 'candidate')!.id;
  await cs.store.append(editor, id, {kind: 'decision', candidateId: candidate, outcome: 'approve', reviewRef: 'review-h40-fixture'}, f.now,
    {expectedRevision: (await cs.store.read(editor, id, f.now)).revision});
  let calls = 0;
  const git: GitTarget = {...f.repo.target, async stageRef(plan) { calls++; return f.repo.target.stageRef(plan); }};
  const outcome = await fixtureGitReconciliation({continuity: cs, git, editor})({...f.request, dossierId: id});
  assert.equal(calls, 0, 'the pre-existing reference stops the coordinator before any dispatch');
  assert.notEqual(outcome.status, 'verified', 'a lost history never confirms again');
  assert.equal(outcome.authorization, 'not_granted');
  assert.equal(f.git(['for-each-ref', '--format=%(refname) %(objectname)']).toString(), refs, 'no reference created or moved');
});

test('H40 K01: guarda de continuidad, paso único, identidad y punto exportado son comprobaciones independientes', async () => {
  // The guard refuses a batch whose expected sequence moved under it (a race the witness did not see).
  {
    const {raw, witness, storeId, cs} = await continuity();
    let armed = false;
    const racing = {prepare: (sql: string) => raw.prepare(sql), async batch(list: D1PreparedStatement[]) {
      if (armed && list.length === 5) { armed = false; await raw.prepare('UPDATE dossier_continuity SET sequence=sequence+1 WHERE id=1').run(); }
      return raw.batch(list);
    }} as unknown as D1Database;
    const g = cs.over(racing);
    armed = true;
    assert.equal(await code(async () => g.db.prepare("INSERT INTO dossier_registry_events (slug,field,kind,mark,actor_ref,recorded_at) VALUES ('sede','web','protect',NULL,'actor-fixtureregistry',1)").run()),
      'continuity_mismatch');
    assert.equal(await raw.prepare('SELECT count(*) AS n FROM dossier_registry_events').first('n'), 0, 'nothing applied');
    assert.notEqual(witness.inspect().stores[storeId].pending, null, 'never finalized');
  }
  // A covered write that moves the continuity row itself is never confirmed as one step.
  {
    const {witness, storeId, cs} = await continuity();
    assert.equal(await code(async () => cs.db.prepare('UPDATE dossier_continuity SET sequence=sequence+5 WHERE id=1').run()), 'reconcile_required');
    assert.notEqual(witness.inspect().stores[storeId].pending, null, 'stays pending');
    assert.equal(await cs.gate.reconcile(), 'blocked');
  }
  // Another registered identity at the same sequence is an identity mismatch, not just another point.
  {
    const witness = memoryContinuityWitness();
    const a = await continuity(witness);
    const b = await continuity(witness);
    assert.equal(await code(async () => openContinuityStore(a.raw, {witness, storeId: b.storeId})), 'identity_mismatch');
  }
  // The export checks the witness again after reading: a transition started meanwhile refuses it.
  {
    const {cs} = await continuity();
    const point = await cs.gate.verify();
    const moving = {...cs.witness, read: async () => ({point, pending: {expected: point, purpose: 'mutation' as const}})};
    assert.equal(await code(async () => exportContinuity({...cs, witness: moving})), 'reconcile_required');
  }
});

test('H40 K02: el derecho de envío vive en el testigo: un diario rebobinado no compra otro envío; una intención reescrita es integridad', async t => {
  {
    const f = await fixture(t);
    let calls = 0;
    const git: GitTarget = {...f.repo.target, async stageRef() { calls++; throw new GitFixtureFault('outcome_unknown', 'ref_possible'); }};
    assert.equal((await f.run({git})).status, 'reconcile_required');
    // A coordinated rewind of the journal (a defect or a manual edit) back to 'prepared'.
    await f.cs.db.prepare("UPDATE dossier_git_fixture_operations SET state='prepared',ref_attempted=0,objects_verified=0,lease_until=0,reason='intent',observation='unobserved'").run();
    const outcome = await f.run({git});
    assert.deepEqual([outcome.status, outcome.reason, outcome.authorization], ['reconcile_required', 'dispatch', 'not_granted']);
    assert.equal(calls, 1, 'the consumed right is never handed out again');
  }
  {
    const f = await fixture(t);
    assert.equal((await f.run()).status, 'verified');
    await f.cs.db.prepare("UPDATE dossier_git_fixture_operations SET registry_revision='otra-revision',lease_until=0").run();
    const before = await f.row();
    assert.deepEqual(await f.run(), {status: 'reconcile_required', reason: 'integrity', observation: 'matching', authorization: 'not_granted'});
    assert.deepEqual(await f.row(), before, 'refused before any journal step');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, null);
  }
});

test('H40 K03: cuarentena sin marca previa: negativo concurrente, marca fallida con ABA posterior y divergencia en el primer envío', async t => {
  // A negative recorded by another executor between the first read and the settlement is honoured.
  {
    const f = await fixture(t);
    assert.equal((await f.run()).status, 'verified');
    await f.expire();
    let fired = false;
    const racing = {...f.witness, async fixture(id: string) {
      const flags = await f.witness.fixture(id);
      if (!fired) { fired = true; await f.witness.markNegative(id, 'ref_diverged'); }
      return flags;
    }};
    const outcome = await f.run({continuity: {...f.cs, witness: racing}});
    assert.deepEqual([outcome.status, outcome.reason], ['reconcile_required', 'conflict']);
    assert.equal((await f.row())!.state, 'reconcile_required', 'never confirmed over a negative');
  }
  // The witness mark fails when the divergence is observed; the ref then comes back (ABA). The
  // journal's own observation keeps it quarantined, and the next settlement makes it sticky.
  {
    let failMark = false;
    const f = await fixture(t, memoryContinuityWitness({fault: op => failMark && op === 'markNegative'}));
    assert.equal((await f.run()).status, 'verified');
    const sha = (await f.row())!.commit_sha;
    f.git(['update-ref', f.ref, f.snapshot.baseCommit, sha]);
    await f.expire();
    failMark = true;
    assert.deepEqual([(await f.run()).observation, f.witness.inspect().fixtures[f.repo.target.fixtureId].negative], ['receipt_only', null]);
    failMark = false;
    f.git(['update-ref', f.ref, sha, f.snapshot.baseCommit]);
    await f.expire();
    assert.equal((await f.run()).status, 'reconcile_required', 'an ABA after an unrecorded divergence never confirms');
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'ref_diverged');
  }
  // On the first observation after the dispatch: another tip, or a receipt without the tip.
  for (const kind of ['diverged', 'receipt_only'] as const) {
    const f = await fixture(t);
    const git: GitTarget = {...f.repo.target, async stageRef(plan) {
      if (kind === 'diverged') f.git(['update-ref', plan.ref, f.snapshot.baseCommit]);
      else f.git(['update-ref', f.receipt, plan.objects.commitSha]);
      throw new GitFixtureFault('outcome_unknown', 'ref_possible');
    }};
    const outcome = await f.run({git});
    assert.deepEqual([outcome.status, outcome.observation], ['reconcile_required', kind], kind);
    assert.equal(f.witness.inspect().fixtures[f.repo.target.fixtureId].negative, 'ref_diverged', kind);
  }
});
