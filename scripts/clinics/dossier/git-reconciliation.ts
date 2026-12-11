import {createHash, randomUUID} from 'node:crypto';
import {proposeLinkChange} from '../editorial-bridge.ts';
import {GitFixtureFault} from '../git-fixtures/fault.ts';
import type {GitFixturePlan, GitObservation, GitTarget} from '../git-fixtures/ports.ts';
import {planSimulatedDraftPr} from '../plan-simulated-draft-pr.ts';
import {planSimulatedGitObjects} from '../plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from '../plan-simulated-git-ref.ts';
import {canonicalJson, DossierError, type DossierActor} from './core.ts';
import type {ContinuityStore, NegativeReason} from './continuity.ts';
import {fixtureGitJournal, type Intent, type JournalRow, type Observation, type Reason} from './git-journal.ts';
import type {DossierStore} from './ports.ts';

type Request = { operationId: string; dossierId: string; slug: string };
type Result = {
  status: 'verified' | 'stopped' | 'busy' | 'reconcile_required';
  reason: Reason;
  observation: Observation;
  authorization: 'not_granted';
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const refOf = (operationId: string) => 'refs/heads/vet24-sim-' +
  createHash('sha256').update('vet24:sim-ref:v1\0' + operationId).digest('hex');
const result = (status: Result['status'], reason: Reason, observation: Observation = 'unobserved'): Result =>
  ({status, reason, observation, authorization: 'not_granted'});

class Blocked extends Error {}
/** The one-time dispatch right of this fixture was already consumed, in the witness or in the fixture. */
class Consumed extends Error {}
function reasonOf(error: unknown): Reason {
  if (error instanceof Blocked) return 'dossier_or_registry_changed';
  if (error instanceof Consumed) return 'dispatch';
  if (error instanceof GitFixtureFault) return error.kind;
  if (error instanceof DossierError) {
    if (['storage_unavailable','audit_unavailable','revision_conflict'].includes(error.code)) return 'unavailable';
    if (['rollback_detected','integrity_failure','continuity_required','continuity_mismatch','identity_mismatch','partial_restore',
      'reconcile_required'].includes(error.code)) return 'integrity';
    if (['dossier_expired','unknown_dossier'].includes(error.code)) return 'dossier_or_registry_changed';
  }
  return 'outcome_unknown';
}

function classify(row: Intent, seen: GitObservation): Observation {
  if (seen.receipt === row.commit_sha) return seen.tip === row.commit_sha ? 'matching' : 'receipt_only';
  if (seen.receipt || seen.namespaceConflict) return 'diverged';
  if (seen.tip === row.commit_sha) return 'tip_only';
  return seen.tip ? 'diverged' : 'absent';
}

const negativeReason: Record<NegativeReason, Reason> = {
  base_diverged: 'conflict', ref_diverged: 'conflict', receipt_lost: 'integrity', objects_lost: 'integrity',
  dossier_or_registry_changed: 'dossier_or_registry_changed',
};
const intentKeys = ['fixture_id', 'operation_id', 'dossier_id', 'slug', 'dossier_revision', 'registry_revision',
  'base_commit', 'base_blob', 'blob', 'tree', 'commit_sha', 'ref'] as const;
/** H40: the intent a fixture is associated with in the witness (no private value, only a digest). */
export const intentDigest = (row: Intent) => createHash('sha256').update('vet24:fixture-intent:v1\0')
  .update(canonicalJson(Object.fromEntries(intentKeys.map(key => [key, row[key]])))).digest('hex');

/** Local fixture lifecycle. A durable ref checkpoint is a one-time dispatch capability.
 * A later generation may observe that checkpoint but can never dispatch from it.
 *
 * H40 (ADR-F4-004 §6): it only runs over a CONTINUITY store. Before anything, D1 must be proven at
 * the witness's point; a fixture is associated in the witness BEFORE its journal row is reserved, so
 * a lost or restored-away journal never reserves it again; the right to send the ref is consumed
 * BEFORE the journal moves to ref_pending, in the witness and then in an exclusive mark inside the
 * fixture (H42): stageRef runs at most once per fixture while EITHER survives; any evidence lost after a confirmation, a diverged base or ref, or a changed dossier or
 * registry is recorded in the witness as a sticky negative BEFORE the compensation is attempted.
 *
 * H42: after the dispatch every observation runs inside a phase owned by one attempt, which only
 * that attempt closes: with a full verification, or with an uncertain result without adverse
 * evidence. An attempt that dies while observing leaves its fixture quarantined for good (accepted:
 * fixtures are disposable, consistency goes first). */
export function fixtureGitReconciliation(options: {
  continuity: ContinuityStore; store?: DossierStore;
  /** The D1 handle used for the journal: the continuity database, or a test wrapper over it. */
  db?: D1Database; git: GitTarget; editor: DossierActor; leaseMs?: number;
  // Fixture seams for deterministic interleavings. No hooks exist in any runtime entry point.
  checkpoint?: (step: 'prepared' | 'before_ref' | 'after_ref') => Promise<void>;
}) {
  const {git, editor, checkpoint, continuity} = options;
  const store = continuity?.store as DossierStore;
  const misconfigured = !continuity || (options.store !== undefined && options.store !== store);
  const witness = continuity?.witness;
  const journal = fixtureGitJournal((options.db ?? continuity?.db) as D1Database, options.leaseMs);
  const negative = async (row: Intent, reason: NegativeReason) => {
    try { await witness.markNegative(row.fixture_id, reason); } catch {}
  };

  async function prepare(request: Request) {
    const base = await git.readBase(request.slug);
    const {slug, baseCommit, blobSha} = base;
    const snapshot = {slug, baseCommit, blobSha};
    const proposal = await proposeLinkChange(store, editor, request.dossierId, snapshot, base.bytes, new Date());
    if (proposal.status !== 'ready_for_authorization' || proposal.authorization !== 'not_granted' ||
      typeof proposal.registryRevision !== 'string') throw new Blocked();
    const bytes = proposal.bytes;
    const blob = {sha: createHash('sha1').update('blob ' + bytes.byteLength + '\0').update(bytes).digest('hex'), bytes};
    const projected = {status: 'ready_for_simulated_blob' as const, path: proposal.path, bytes, blobSha: blob.sha, sha256: proposal.sha256};
    const objectInput = {snapshot, baseCommitBytes: base.baseCommitBytes, baseEntries: base.baseEntries,
      projected, simulatedBlobSha: blob.sha};
    const objects = planSimulatedGitObjects(objectInput);
    if (objects.status !== 'planned') throw new GitFixtureFault('integrity');
    const ref = refOf(request.operationId);
    const refPlanInput = {operationId: request.operationId, objects: objectInput, currentBaseCommit: baseCommit,
      simulatedCommitSha: objects.commitSha, observation: {ref, status: 'complete' as const, entries: []}};
    const refPlan = planSimulatedGitRef(refPlanInput);
    if (refPlan.status !== 'planned' || refPlan.ref !== ref) throw new GitFixtureFault('integrity');
    const plan: GitFixturePlan = {baseCommit, blob, objects, ref};
    const intent: Intent = {
      fixture_id: git.fixtureId, operation_id: request.operationId, dossier_id: request.dossierId, slug,
      dossier_revision: proposal.dossierRevision, registry_revision: proposal.registryRevision, base_commit: baseCommit,
      base_blob: blobSha, blob: blob.sha, tree: objects.treeSha, commit_sha: objects.commitSha, ref,
    };
    return {intent, plan, refPlanInput};
  }

  async function checkedPlan(row: JournalRow, request: Request) {
    const prepared = await prepare(request);
    if (Object.entries(prepared.intent).some(([key, value]) => row[key as keyof Intent] !== value)) throw new Blocked();
    return prepared;
  }

  async function preflight(row: JournalRow) {
    const base = await git.readBase(row.slug);
    if (base.baseCommit !== row.base_commit || base.blobSha !== row.base_blob) throw new GitFixtureFault('conflict');
    if (!await journal.live(row)) throw new Blocked();
  }

  async function settle(row: JournalRow, request: Request, failure: Reason): Promise<Result> {
    let flags;
    try { flags = await witness.fixture(row.fixture_id); } catch { flags = null; }
    if (!flags) return result('reconcile_required', 'integrity', row.observation);
    if (flags.negative) {
      try { await journal.advance(row, 'reconcile_required', row.reason, row.observation, false); } catch {}
      return result('reconcile_required', negativeReason[flags.negative], row.observation);
    }
    if (row.observation === 'receipt_only' || row.observation === 'diverged' || row.reason === 'dossier_or_registry_changed') {
      await negative(row, row.reason === 'dossier_or_registry_changed' ? 'dossier_or_registry_changed' : 'ref_diverged');
      try { await journal.advance(row, 'reconcile_required', row.reason, row.observation, false); } catch {}
      return result('reconcile_required', row.reason, row.observation);
    }
    const everVerified = flags.everVerified;
    // H42: once the right to send was consumed, nothing is observed outside a phase owned by THIS
    // attempt. Adverse evidence whose negative (witness) and compensation (journal) were both lost
    // leaves the phase open, and a phase somebody else left open is never confirmed over.
    const observer = row.ref_attempted || flags.dispatchConsumed ? randomUUID() : null;
    if (observer) {
      let opened = false;
      try { opened = await witness.beginObservation(row.fixture_id, observer); } catch {}
      if (!opened) {
        try { await journal.advance(row, 'reconcile_required', 'outcome_unknown', row.observation, false); } catch {}
        return result('reconcile_required', 'outcome_unknown', row.observation);
      }
    }
    let adverse = false;
    let observation: Observation = 'unavailable';
    let reason = failure;
    let verifiedObjects = row.objects_verified === 1;
    try {
      const first = await git.observe(row.ref);
      observation = classify(row, first);
      // Evidence once confirmed and now missing or different is LOST evidence, never "not yet".
      if (everVerified && observation !== 'matching') {
        await negative(row, observation === 'receipt_only' || observation === 'diverged' ? 'ref_diverged' : 'receipt_lost');
        throw new GitFixtureFault('conflict');
      }
      if (observation === 'diverged' || (row.ref_attempted && observation === 'receipt_only')) {
        await negative(row, 'ref_diverged');
        throw new GitFixtureFault('conflict');
      }
      if (!row.ref_attempted) {
        const {plan} = await checkedPlan(row, request);
        verifiedObjects = await git.observeObjects(plan) === 'verified';
        throw new GitFixtureFault('outcome_unknown');
      }
      if (observation !== 'matching') throw new GitFixtureFault('outcome_unknown');
      if (first.base !== row.base_commit) {
        await negative(row, 'base_diverged');
        throw new GitFixtureFault('conflict');
      }
      let checked;
      try { checked = await checkedPlan(row, request); }
      catch (error) {
        if (error instanceof Blocked) await negative(row, 'dossier_or_registry_changed');
        throw error;
      }
      const {plan, refPlanInput} = checked;
      if (await git.observeObjects(plan) !== 'verified') {
        if (everVerified) await negative(row, 'objects_lost');
        throw new GitFixtureFault('integrity');
      }
      const final = await git.observe(row.ref);
      observation = classify(row, final);
      if (observation !== 'matching' || final.base !== row.base_commit) {
        await negative(row, final.base !== row.base_commit ? 'base_diverged' : 'ref_diverged');
        throw new GitFixtureFault('conflict');
      }

      // The PR planner runs only on private fixture inputs. Its fixed metadata is never sent anywhere.
      const repository = 'Gunz-cop/Vet24-cr';
      const pr = planSimulatedDraftPr({refPlanInput,
        refConfirmation: {status: 'complete', repository, ref: row.ref, sha: row.commit_sha},
        observation: {status: 'complete', repository, headRef: row.ref, scope: 'all',
          baseRef: 'refs/heads/main', baseSha: row.base_commit, entries: []}});
      if (pr.status !== 'planned') throw new GitFixtureFault('integrity');
      if (await journal.advance(row, 'verified', 'verified', observation, true)) {
        // Only a full verification of the same intent under the journal CAS closes the phase.
        // Unanswered, the phase stays open: nobody can tell later that this was once confirmed.
        try { await witness.markVerified(row.fixture_id, row.operation_id, observer!); }
        catch { return result('reconcile_required', 'unavailable', observation); }
        return result('verified', 'verified', observation);
      }
      // A lost CAS may only mean a stale generation: not a positive negative. A real change of the
      // dossier or registry is detected (and made sticky) by checkedPlan on the next observation.
      reason = 'dossier_or_registry_changed';
    } catch (error) {
      if (!(error instanceof GitFixtureFault && error.kind === 'outcome_unknown')) reason = reasonOf(error);
      // Every negative above comes with one of these. An unavailable Git, D1 or witness does not.
      adverse = error instanceof GitFixtureFault ? error.kind === 'conflict' || error.kind === 'integrity'
        : reason === 'dossier_or_registry_changed';
    }
    // Logical compensation withdrawn by CAS for this generation. Keep Git refs and
    // loose objects intact, including on divergence or an ABA we cannot exclude.
    try { await journal.advance(row, 'reconcile_required', reason, observation, false, verifiedObjects); } catch {}
    if (observer && !adverse) try { await witness.endObservation(row.fixture_id, observer); } catch {}
    return result('reconcile_required', reason, observation);
  }

  return async function run(request: Request): Promise<Result> {
    if (!uuid.test(request.operationId) || !/^dos-[a-f0-9]{4,8}$/.test(request.dossierId) || editor.role !== 'editor') {
      return result('stopped', 'integrity');
    }
    if (misconfigured) return result('stopped', 'integrity');
    let row: JournalRow | null = null;
    try {
      // No proven continuity, no coordination: not even a read of the journal is trusted.
      await continuity.gate.verify();
      row = await journal.get(git.fixtureId);
      let binding = await witness.fixture(git.fixtureId);
      // H42: the fixture's own mark. It survives the joint loss of D1 and the witness, so no other
      // history (whatever its UUID) reserves, writes objects or sends again.
      const claimed = await git.dispatchClaimed();
      if (!row) {
        // An association without its journal row is a lost journal, never a fresh fixture: no new
        // reservation, whatever the operation (relevo, tabla de diario).
        if (binding) return result('reconcile_required', 'integrity');
        if (claimed) throw new Consumed();
        const prepared = await prepare(request);
        row = await journal.reserve(prepared.intent) ?? await journal.get(git.fixtureId);
        if (!row) return result('stopped', 'conflict');
        await checkpoint?.('prepared');
      }
      if (row.operation_id !== request.operationId || row.dossier_id !== request.dossierId || row.slug !== request.slug) {
        return result('stopped', 'conflict');
      }
      if (row.state === 'stopped') return result('stopped', row.reason, row.observation);
      if (!binding) {
        // The association is made from the RESERVED row, after it applied. A row without association
        // never dispatched (the one-time right lives in the association), so binding it late is safe;
        // a reservation that failed leaves no association behind.
        const bound = await witness.bindFixture(git.fixtureId,
          {storeId: continuity.storeId, operationId: row.operation_id, intentDigest: intentDigest(row)});
        if (bound === 'conflict') return result('reconcile_required', 'integrity', row.observation);
        binding = await witness.fixture(git.fixtureId);
      }
      if (!binding || binding.storeId !== continuity.storeId || binding.operationId !== row.operation_id ||
        binding.intentDigest !== intentDigest(row)) return result('reconcile_required', 'integrity', row.observation);
      if (binding.negative) return result('reconcile_required', negativeReason[binding.negative], row.observation);
      if (claimed && row.state === 'prepared') throw new Consumed();
      row = await journal.take(row);
      if (!row) return result('busy', 'lease');
      if (row.state !== 'prepared') return await settle(row, request, row.ref_attempted ? 'outcome_unknown' : 'interrupted_objects');

      const {plan} = await checkedPlan(row, request);
      await preflight(row);
      const writing = await journal.advance(row, 'writing_objects', 'objects', 'unobserved', true);
      if (!writing) throw new Blocked();
      row = writing;
      try { await git.stageObjects(plan, () => preflight(writing)); }
      catch (error) { return await settle(row, request, reasonOf(error)); }
      const staged = await journal.advance(row, 'objects_verified', 'objects', 'unobserved', true);
      if (!staged) throw new Blocked();
      row = staged;

      await preflight(row);
      // The one-time right is consumed BEFORE the journal moves, in the witness and then in the
      // fixture: an unanswered claim or advance can never leave a second executor (or this one after
      // a restore) with a right to send.
      if (!await witness.consumeDispatch(row.fixture_id, row.operation_id)) throw new Consumed();
      if (!await git.claimDispatch(row.operation_id)) throw new Consumed();
      const dispatch = await journal.advance(row, 'ref_pending', 'dispatch', 'unobserved', true);
      if (!dispatch) throw new Blocked();
      row = dispatch;
      await checkpoint?.('before_ref');
      let failure: Reason = 'outcome_unknown';
      try { await git.stageRef(plan); } catch (error) { failure = reasonOf(error); }
      await checkpoint?.('after_ref');
      return await settle(row, request, failure);
    } catch (error) {
      const reason = reasonOf(error);
      // A process exit leaves the last confirmed checkpoint intact. Unanswered journal
      // mutations may have applied; only a fresh invocation may inspect their state.
      if (row?.state === 'prepared' && row.generation > 0 && (reason === 'conflict' || reason === 'dossier_or_registry_changed')) {
        try {
          if (await journal.advance(row, 'stopped', reason, 'unobserved', false)) return result('stopped', reason);
        } catch {}
      }
      return result('reconcile_required', reason);
    }
  };
}
