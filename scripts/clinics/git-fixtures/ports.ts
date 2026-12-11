import type {GitTreeEntry,planSimulatedGitObjects} from '../plan-simulated-git-objects.ts';
import type {SourceSnapshot} from '../project-reviewed-link-patch.ts';

export type GitBase = SourceSnapshot & {
  bytes: Uint8Array;
  baseCommitBytes: Uint8Array;
  baseEntries: readonly GitTreeEntry[];
};

export type GitFixturePlan = {
  baseCommit: string;
  blob: { sha: string; bytes: Uint8Array };
  objects: Extract<ReturnType<typeof planSimulatedGitObjects>, {status: 'planned'}>;
  ref: string;
};

export type GitFaultKind = 'conflict' | 'unavailable' | 'integrity' | 'outcome_unknown';
export type GitEffect = 'none' | 'objects_possible' | 'ref_possible';

/** The durable receipt is created atomically with the fixture branch. */
export type GitObservation = { base: string | null; tip: string | null; receipt: string | null; namespaceConflict?: true };
export type ObjectGuard = () => Promise<void>;

export interface GitTarget {
  readonly fixtureId: string;
  readBase(slug: string): Promise<GitBase>;
  stageObjects(plan: GitFixturePlan, beforeWrite: ObjectGuard): Promise<void>;
  stageRef(plan: GitFixturePlan): Promise<void>;
  /** H42: whether the single right to send of this fixture was ever claimed, by any operation of any
   * private history. The mark lives with the Git fixture and outlives D1 and its witness. */
  dispatchClaimed(): Promise<boolean>;
  /** Claims that right, irreversibly and at most once per fixture. False: already claimed. A throw
   * leaves the claim unknown: the caller must not send. */
  claimDispatch(operationId: string): Promise<boolean>;
  observe(ref: string): Promise<GitObservation>;
  observeObjects(plan: GitFixturePlan): Promise<'verified' | 'incomplete'>;
}
