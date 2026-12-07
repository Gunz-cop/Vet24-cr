import {createHash} from 'node:crypto';
import {proposeLinkChange} from '../editorial-bridge.ts';
import {GitFixtureFault} from '../git-fixtures/fault.ts';
import type {GitFixturePlan, GitObservation, GitTarget} from '../git-fixtures/ports.ts';
import {planSimulatedDraftPr} from '../plan-simulated-draft-pr.ts';
import {planSimulatedGitObjects} from '../plan-simulated-git-objects.ts';
import {planSimulatedGitRef} from '../plan-simulated-git-ref.ts';
import {DossierError, type DossierActor} from './core.ts';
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
function reasonOf(error: unknown): Reason {
  if (error instanceof Blocked) return 'dossier_or_registry_changed';
  if (error instanceof GitFixtureFault) return error.kind;
  if (error instanceof DossierError) {
    if (['storage_unavailable','audit_unavailable','revision_conflict'].includes(error.code)) return 'unavailable';
    if (['rollback_detected','integrity_failure'].includes(error.code)) return 'integrity';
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

/** Local fixture lifecycle. A durable ref checkpoint is a one-time dispatch capability.
 * A later generation may observe that checkpoint but can never dispatch from it. */
export function fixtureGitReconciliation(options: {
  db: D1Database; store: DossierStore; git: GitTarget; editor: DossierActor; leaseMs?: number;
  // Fixture seams for deterministic interleavings. No hooks exist in any runtime entry point.
  checkpoint?: (step: 'prepared' | 'before_ref' | 'after_ref') => Promise<void>;
}) {
  const {git, store, editor, checkpoint} = options;
  const journal = fixtureGitJournal(options.db, options.leaseMs);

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
    if (row.observation === 'receipt_only' || row.observation === 'diverged' || row.reason === 'dossier_or_registry_changed') {
      try { await journal.advance(row, 'reconcile_required', row.reason, row.observation, false); } catch {}
      return result('reconcile_required', row.reason, row.observation);
    }
    let observation: Observation = 'unavailable';
    let reason = failure;
    let verifiedObjects = row.objects_verified === 1;
    try {
      const first = await git.observe(row.ref);
      observation = classify(row, first);
      if (!row.ref_attempted) {
        const {plan} = await checkedPlan(row, request);
        verifiedObjects = await git.observeObjects(plan) === 'verified';
        throw new GitFixtureFault('outcome_unknown');
      }
      if (observation !== 'matching') throw new GitFixtureFault('outcome_unknown');
      if (first.base !== row.base_commit) throw new GitFixtureFault('conflict');
      const {plan, refPlanInput} = await checkedPlan(row, request);
      if (await git.observeObjects(plan) !== 'verified') throw new GitFixtureFault('integrity');
      const final = await git.observe(row.ref);
      observation = classify(row, final);
      if (observation !== 'matching' || final.base !== row.base_commit) throw new GitFixtureFault('conflict');

      // The PR planner runs only on private fixture inputs. Its fixed metadata is never sent anywhere.
      const repository = 'Gunz-cop/Vet24-cr';
      const pr = planSimulatedDraftPr({refPlanInput,
        refConfirmation: {status: 'complete', repository, ref: row.ref, sha: row.commit_sha},
        observation: {status: 'complete', repository, headRef: row.ref, scope: 'all',
          baseRef: 'refs/heads/main', baseSha: row.base_commit, entries: []}});
      if (pr.status !== 'planned') throw new GitFixtureFault('integrity');
      if (await journal.advance(row, 'verified', 'verified', observation, true)) return result('verified', 'verified', observation);
      reason = 'dossier_or_registry_changed';
    } catch (error) {
      if (!(error instanceof GitFixtureFault && error.kind === 'outcome_unknown')) reason = reasonOf(error);
    }
    // Logical compensation withdrawn by CAS for this generation. Keep Git refs and
    // loose objects intact, including on divergence or an ABA we cannot exclude.
    try { await journal.advance(row, 'reconcile_required', reason, observation, false, verifiedObjects); } catch {}
    return result('reconcile_required', reason, observation);
  }

  return async function run(request: Request): Promise<Result> {
    if (!uuid.test(request.operationId) || !/^dos-[a-f0-9]{4,8}$/.test(request.dossierId) || editor.role !== 'editor') {
      return result('stopped', 'integrity');
    }
    let row: JournalRow | null = null;
    try {
      row = await journal.get(git.fixtureId);
      if (!row) {
        const prepared = await prepare(request);
        row = await journal.reserve(prepared.intent) ?? await journal.get(git.fixtureId);
        if (!row) return result('stopped', 'conflict');
        await checkpoint?.('prepared');
      }
      if (row.operation_id !== request.operationId || row.dossier_id !== request.dossierId || row.slug !== request.slug) {
        return result('stopped', 'conflict');
      }
      if (row.state === 'stopped') return result('stopped', row.reason, row.observation);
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
