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
  observe(ref: string): Promise<GitObservation>;
  observeObjects(plan: GitFixturePlan): Promise<'verified' | 'incomplete'>;
}
