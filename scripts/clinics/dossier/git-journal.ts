import {NOW_MS, REGISTRY_REVISION} from './d1.ts';

export type State = 'prepared' | 'writing_objects' | 'objects_verified' | 'ref_pending' |
  'verified' | 'stopped' | 'reconcile_required';
export type Reason = 'intent' | 'lease' | 'objects' | 'dispatch' | 'verified' | 'conflict' |
  'unavailable' | 'integrity' | 'outcome_unknown' | 'dossier_or_registry_changed' | 'interrupted_objects';
export type Observation = 'unobserved' | 'unavailable' | 'matching' | 'receipt_only' | 'tip_only' | 'diverged' | 'absent';
export type Intent = {
  fixture_id: string; operation_id: string; dossier_id: string; slug: string;
  dossier_revision: number; registry_revision: string; base_commit: string; base_blob: string;
  blob: string; tree: string; commit_sha: string; ref: string;
};
export type JournalRow = Intent & {
  state: State; generation: number; lease_until: number; version: number; ref_attempted: 0 | 1;
  objects_verified: 0 | 1; reason: Reason; observation: Observation;
};

const table = 'dossier_git_fixture_operations';
const next: Record<State, readonly State[]> = {
  prepared: ['writing_objects', 'stopped'],
  writing_objects: ['objects_verified', 'reconcile_required'],
  objects_verified: ['ref_pending', 'reconcile_required'],
  ref_pending: ['verified', 'reconcile_required'],
  verified: ['verified', 'reconcile_required'],
  reconcile_required: ['reconcile_required', 'verified'],
  stopped: [],
};
const intentColumns = [
  'fixture_id', 'operation_id', 'dossier_id', 'slug', 'dossier_revision', 'registry_revision',
  'base_commit', 'base_blob', 'blob', 'tree', 'commit_sha', 'ref',
] as const;
const guard = `EXISTS (SELECT 1 FROM dossier_rows WHERE dossier_id=? AND slug=? AND revision=?
  AND json_extract(body,'$.retentionUntil')>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  AND ${REGISTRY_REVISION}=?`;
const guardParams = (i: Intent) => [i.dossier_id, i.slug, i.dossier_revision, i.slug, i.slug, i.registry_revision];

export function fixtureGitJournal(db: D1Database, leaseMs = 20_000) {
  if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 60_000) throw new RangeError('fixture_lease');
  const get = (fixtureId: string) => db.prepare(`SELECT * FROM ${table} WHERE fixture_id=?`).bind(fixtureId).first<JournalRow>();

  // The event belongs to the same transaction as the row transition. changes() refers
  // to the preceding statement in this batch; a CAS miss cannot emit an event.
  async function write(statement: D1PreparedStatement, fixtureId: string) {
    const [updated, event] = await db.batch<JournalRow>([statement, db.prepare(`
      INSERT INTO dossier_git_fixture_events
      SELECT fixture_id,version,generation,state,reason,observation,objects_verified,ref_attempted,${NOW_MS}
      FROM ${table} WHERE fixture_id=? AND changes()=1`).bind(fixtureId)]);
    if (!updated.success || !event.success || updated.results.length !== Number(event.meta.changes)) {
      throw new Error('journal_outcome_unknown');
    }
    return updated.results[0] ?? null;
  }

  return {
    get,
    reserve(intent: Intent) {
      return write(db.prepare(`INSERT INTO ${table} (${intentColumns.join(',')})
        SELECT ${intentColumns.map(() => '?').join(',')} WHERE ${guard}
        ON CONFLICT DO NOTHING RETURNING *`)
        .bind(...intentColumns.map(key => intent[key]), ...guardParams(intent)), intent.fixture_id);
    },
    take(row: JournalRow) {
      return write(db.prepare(`UPDATE ${table} SET generation=generation+1,version=version+1,
        lease_until=${NOW_MS}+? WHERE fixture_id=? AND version=? AND lease_until<=${NOW_MS}
        AND state!='stopped' RETURNING *`).bind(leaseMs, row.fixture_id, row.version), row.fixture_id);
    },
    async live(row: JournalRow) {
      const live = await db.prepare(`SELECT 1 AS ok FROM ${table}
        WHERE fixture_id=? AND version=? AND generation=? AND lease_until>${NOW_MS} AND ${guard}`)
        .bind(row.fixture_id, row.version, row.generation, ...guardParams(row)).first();
      return Boolean(live);
    },
    advance(row: JournalRow, state: State, reason: Reason, observation: Observation, requireLive: boolean, verifiedObjects = state === 'objects_verified') {
      if (!next[row.state].includes(state)) throw new Error('journal_transition');
      const release = state === 'verified' || state === 'stopped' || state === 'reconcile_required';
      return write(db.prepare(`UPDATE ${table} SET state=?,reason=?,observation=?,version=version+1,
        ref_attempted=max(ref_attempted,?),objects_verified=max(objects_verified,?),
        lease_until=CASE WHEN ? THEN 0 ELSE lease_until END
        WHERE fixture_id=? AND version=? AND generation=? AND state=? AND lease_until>${NOW_MS}
        AND (? != 'ref_pending' OR ref_attempted=0)
        ${requireLive ? 'AND ' + guard : ''} RETURNING *`)
        .bind(state, reason, observation, Number(state === 'ref_pending'), Number(verifiedObjects),
          Number(release), row.fixture_id, row.version, row.generation, row.state, state,
          ...(requireLive ? guardParams(row) : [])), row.fixture_id);
    },
  };
}
