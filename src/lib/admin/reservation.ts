// Ownership of an idempotency reservation, and every write that depends on it.
//
// A reservation is a row in `admin_idempotency` with status 102. Whoever holds it may
// execute the operation once. A reservation older than STALE_RESERVATION_SECONDS is
// presumed abandoned and a retry may take it over, but the original request can still be
// alive (a slow isolate, a long D1 stall). So time alone is not ownership:
//
//  - every reservation carries a private token (stored in `response_json` while the status
//    is 102; it is never returned to a client);
//  - taking over replaces the token atomically, so exactly one retry wins and the previous
//    holder stops owning it at that instant;
//  - EVERY write of the operation and its final status update checks, in the same statement
//    and therefore in the same atomic batch, that the token is still the caller's. A request
//    that lost ownership changes nothing, whichever statement it reaches first.
//
// Owning the reservation is necessary but not sufficient. Two requests with DIFFERENT keys
// can compete for the same entity (same report revision, same failed proposal). The loser's
// mutation changes 0 rows, so its final status must not claim success: the entity builders
// below start with a CLAIM, a single statement that swaps the reservation's token for a new
// one only if the caller still owns it AND the entity precondition (expected revision, row
// absent, proposal failed and retryable, ...) holds at that very moment. Every later
// statement, and the final status update, require the claimed token. The claim is therefore
// the witness that this request's own mutation happened: no claim, no mutation, no success.
// A batch is applied if and only if its first (claim or insert) and last (final status)
// statements each changed exactly one row; see `applied`.
//
// No schema change is needed. This module is pure (no Worker imports) so the exact SQL can
// be exercised against a real SQLite in unit tests.

type Database = D1Database;
type Statement = D1PreparedStatement;

// A 102 reservation older than this may be taken over by a retry with the same payload.
export const STALE_RESERVATION_SECONDS = 120;

export type Reservation = { subject: string; key: string; token: string };
export type ReserveResult =
  | { kind: "owned"; reservation: Reservation }
  | { kind: "replay"; status: number; body: string }
  | { kind: "payload_conflict" }
  | { kind: "in_progress" }
  | { kind: "unavailable" };

const pendingToken = () =>
  JSON.stringify({ success: false, error: "REQUEST_IN_PROGRESS", owner: crypto.randomUUID() });

/** SQL condition and binds that are true only while `r` still owns its reservation. */
const OWNS = "EXISTS (SELECT 1 FROM admin_idempotency WHERE subject = ? AND idempotency_key = ? AND status = 102 AND response_json = ?)";
const ownsBinds = (r: Reservation) => [r.subject, r.key, r.token];

export async function reserve(
  db: Database,
  subject: string,
  key: string,
  method: string,
  path: string,
  payloadHash: string,
): Promise<ReserveResult> {
  const token = pendingToken();
  const inserted = await db
    .prepare(
      "INSERT OR IGNORE INTO admin_idempotency (subject, idempotency_key, method, path, payload_hash, status, response_json, created_at) VALUES (?, ?, ?, ?, ?, 102, ?, datetime('now'))",
    )
    .bind(subject, key, method, path, payloadHash, token)
    .run();
  if (Number(inserted.meta?.changes || 0) === 1) return { kind: "owned", reservation: { subject, key, token } };

  const read = () =>
    db
      .prepare("SELECT payload_hash as payloadHash, status, response_json as responseJson FROM admin_idempotency WHERE subject = ? AND idempotency_key = ?")
      .bind(subject, key)
      .first<{ payloadHash: string; status: number; responseJson: string }>();
  const row = await read();
  if (!row) return { kind: "unavailable" };
  if (row.payloadHash !== payloadHash) return { kind: "payload_conflict" };
  if (Number(row.status) !== 102) return { kind: "replay", status: Number(row.status), body: row.responseJson };

  // Take over only a clearly stale reservation, and only by replacing the exact token we
  // observed: if the holder finished, or another retry won, this changes nothing.
  const taken = await db
    .prepare(
      "UPDATE admin_idempotency SET response_json = ?, created_at = datetime('now') WHERE subject = ? AND idempotency_key = ? AND payload_hash = ? AND status = 102 AND response_json = ? AND created_at <= datetime('now', ?)",
    )
    .bind(token, subject, key, payloadHash, row.responseJson, `-${STALE_RESERVATION_SECONDS} seconds`)
    .run();
  if (Number(taken.meta?.changes || 0) === 1) return { kind: "owned", reservation: { subject, key, token } };

  // The holder may have finished between our read and the takeover attempt.
  const again = await read();
  if (again && Number(again.status) !== 102 && again.payloadHash === payloadHash)
    return { kind: "replay", status: Number(again.status), body: again.responseJson };
  return { kind: "in_progress" };
}

/** Final status update, valid only for the current owner. `extra` adds conditions. */
export function finishStatement(db: Database, r: Reservation, status: number, body: string, extra?: { sql: string; binds: unknown[] }): Statement {
  return db
    .prepare(`UPDATE admin_idempotency SET status = ?, response_json = ? WHERE subject = ? AND idempotency_key = ? AND status = 102 AND response_json = ?${extra ? ` AND ${extra.sql}` : ""}`)
    .bind(status, body, r.subject, r.key, r.token, ...(extra?.binds ?? []));
}

export type Settled =
  | { kind: "stored" }
  | { kind: "replay"; status: number; body: string }
  | { kind: "superseded" };

/**
 * Records the final outcome of a request that did not complete its own batch. If the
 * caller still owns the reservation the outcome is stored. If it lost ownership, nothing
 * is written: when the new owner already finished, that stored response is returned
 * (the operation happened once and every holder of the key sees the same answer);
 * otherwise the caller is told it was superseded.
 */
export async function settle(db: Database, r: Reservation, status: number, body: string): Promise<Settled> {
  const done = await finishStatement(db, r, status, body).run();
  if (Number(done.meta?.changes || 0) === 1) return { kind: "stored" };
  const row = await db
    .prepare("SELECT status, response_json as responseJson FROM admin_idempotency WHERE subject = ? AND idempotency_key = ?")
    .bind(r.subject, r.key)
    .first<{ status: number; responseJson: string }>();
  if (row && Number(row.status) !== 102) return { kind: "replay", status: Number(row.status), body: row.responseJson };
  return { kind: "superseded" };
}

/**
 * Read-only look at the key BEFORE anything mutable is consulted (GitHub, proposal or report
 * state, time-dependent validation): a stored outcome must be replayed as it was, even if the
 * world has moved on since. Returns null when the key is new or still in flight; `reserve`
 * remains the only authority that grants ownership.
 */
export async function peek(db: Database, subject: string, key: string, payloadHash: string): Promise<ReserveResult | null> {
  const row = await db
    .prepare("SELECT payload_hash as payloadHash, status, response_json as responseJson FROM admin_idempotency WHERE subject = ? AND idempotency_key = ?")
    .bind(subject, key)
    .first<{ payloadHash: string; status: number; responseJson: string }>();
  if (!row) return null;
  if (row.payloadHash !== payloadHash) return { kind: "payload_conflict" };
  if (Number(row.status) !== 102) return { kind: "replay", status: Number(row.status), body: row.responseJson };
  return null;
}

type Precondition = { sql: string; binds: unknown[] };

/**
 * First statement of an entity batch. Swaps the token (and so proves ownership and the
 * entity precondition in one atomic step). Returns the statement and the reservation the
 * remaining statements must present.
 */
function claim(db: Database, r: Reservation, pre: Precondition): { statement: Statement; owner: Reservation } {
  const owner: Reservation = { ...r, token: pendingToken() };
  const statement = db
    .prepare(`UPDATE admin_idempotency SET response_json = ? WHERE subject = ? AND idempotency_key = ? AND status = 102 AND response_json = ? AND ${pre.sql}`)
    .bind(owner.token, r.subject, r.key, r.token, ...pre.binds);
  return { statement, owner };
}

const changedRows = (r: { meta?: { changes?: number } } | undefined) => Number(r?.meta?.changes || 0);

/** True only when this request's own mutation and its final status both took effect. */
export function applied(results: Array<{ meta?: { changes?: number } }>): boolean {
  return results.length >= 2 && changedRows(results[0]) === 1 && changedRows(results[results.length - 1]) === 1;
}

export type Committed =
  | { kind: "applied" }
  | { kind: "rejected" }
  | { kind: "replay"; status: number; body: string }
  | { kind: "superseded" };

/**
 * Runs an entity batch. `applied`: the caller's own mutation happened and its success is
 * stored. Otherwise nothing of this request was applied and `rejected` means the fallback
 * (a 409, normally) was stored as the outcome of the key; a request that no longer owns the
 * key gets the new owner's stored response, or `superseded`. A throwing batch rolls back
 * entirely (the caller handles the exception).
 */
export async function commit(db: Database, r: Reservation, statements: Statement[], fallback: { status: number; body: string }): Promise<Committed> {
  const results = await db.batch(statements);
  if (applied(results)) return { kind: "applied" };
  const settled = await settle(db, r, fallback.status, fallback.body);
  return settled.kind === "stored" ? { kind: "rejected" } : settled;
}


// ---------------------------------------------------------------------------
// Entity batches. Each builder returns the statements of ONE atomic batch.
// ---------------------------------------------------------------------------

export type OverrideWrite = {
  slug: string;
  exists: boolean;
  expectedRevision: number;
  next: number;
  closed: number;
  active: number;
  message: string | null;
  schedule: string | null;
  expiresAt: unknown;
  actor: string;
  beforeJson: string;
  afterJson: string;
  status: number;
  responseText: string;
};

export function overrideStatements(db: Database, r: Reservation, w: OverrideWrite): Statement[] {
  const eventId = crypto.randomUUID();
  const { statement: claimed, owner } = claim(
    db,
    r,
    w.exists
      ? { sql: "EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ? AND revision = ?)", binds: [w.slug, w.expectedRevision] }
      : { sql: "? = 0 AND NOT EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ?)", binds: [w.expectedRevision, w.slug] },
  );
  const write = w.exists
    ? db
        .prepare(`UPDATE admin_overrides SET is_temporarily_closed = ?, override_status_text = ?, schedule_json = ?, expires_at = ?, revision = ?, updated_by = ?, active = ?, updated_at = datetime('now') WHERE clinic_slug = ? AND revision = ? AND ${OWNS}`)
        .bind(w.closed, w.message, w.schedule, w.expiresAt, w.next, w.actor, w.active, w.slug, w.expectedRevision, ...ownsBinds(owner))
    : db
        .prepare(`INSERT INTO admin_overrides (clinic_slug, is_temporarily_closed, override_status_text, schedule_json, expires_at, revision, updated_by, active) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ? = 0 AND ${OWNS}`)
        .bind(w.slug, w.closed, w.message, w.schedule, w.expiresAt, w.next, w.actor, w.active, w.expectedRevision, ...ownsBinds(owner));
  // The audit row is this operation's: it carries a fresh event id and is written only under the claim.
  const audit = db
    .prepare(`INSERT INTO override_audit (event_id, clinic_slug, revision, actor_sub, before_json, after_json) SELECT ?, ?, ?, ?, ?, ? WHERE ${OWNS} AND EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ? AND revision = ?)`)
    .bind(eventId, w.slug, w.next, w.actor, w.beforeJson, w.afterJson, ...ownsBinds(owner), w.slug, w.next);
  const finish = finishStatement(db, owner, w.status, w.responseText, {
    sql: "EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ? AND revision = ?) AND EXISTS (SELECT 1 FROM override_audit WHERE event_id = ?)",
    binds: [w.slug, w.next, eventId],
  });
  return [claimed, write, audit, finish];
}

/**
 * Removing an override that does not exist. The success being claimed is "no override exists",
 * which the claim verifies atomically (a request that raced a creation is rejected, not told
 * it succeeded). The audit marker is best effort and deduplicated by (slug, 0).
 */
export function removeMissingOverrideStatements(db: Database, r: Reservation, slug: string, actor: string, status: number, responseText: string): Statement[] {
  const { statement: claimed, owner } = claim(db, r, { sql: "NOT EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ?)", binds: [slug] });
  return [
    claimed,
    db
      .prepare(`INSERT OR IGNORE INTO override_audit (event_id, clinic_slug, revision, actor_sub, before_json, after_json) SELECT ?, ?, 0, ?, NULL, NULL WHERE ${OWNS}`)
      .bind(crypto.randomUUID(), slug, actor, ...ownsBinds(owner)),
    finishStatement(db, owner, status, responseText, { sql: "NOT EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ?)", binds: [slug] }),
  ];
}

export type ProposalWrite = {
  operationId: string; subject: string; key: string; payloadHash: string; slug: string;
  baseCommit: unknown; blobSha: unknown; payloadJson: string; stage?: 'evidence_review' | null; status: number; responseText: string;
};

/** The operation id is fresh and unique: its row is the witness that this request inserted it. */
export function proposalStatements(db: Database, r: Reservation, w: ProposalWrite): Statement[] {
  return [
    db
      .prepare(`INSERT INTO clinic_proposals (operation_id, subject, idempotency_key, payload_hash, slug, base_commit, expected_blob_sha, payload_json, status, stage, retryable, attempts, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 0, 0, datetime('now') WHERE ${OWNS}`)
      .bind(w.operationId, w.subject, w.key, w.payloadHash, w.slug, w.baseCommit, w.blobSha, w.payloadJson, w.stage ?? null, ...ownsBinds(r)),
    finishStatement(db, r, w.status, w.responseText, {
      sql: "EXISTS (SELECT 1 FROM clinic_proposals WHERE operation_id = ? AND subject = ? AND idempotency_key = ?)",
      binds: [w.operationId, w.subject, w.key],
    }),
  ];
}

// The stage guard makes this terminal transition atomic and prevents duplicate discards.
export function discardRetainedRow(db: Database, operationId: string, subject: string, reason: string) {
  return db.prepare(`
      UPDATE clinic_proposals
      SET stage = 'discarded', retryable = 0, next_attempt_at = NULL,
          state_version = state_version + 1, updated_at = datetime('now'),
          payload_json = json_set(payload_json, '$.discard', json_object('reason', ?, 'by', ?, 'at', datetime('now')))
      WHERE operation_id = ? AND stage = 'evidence_review'
        AND blob_sha IS NULL AND evidence_blob_sha IS NULL
    `).bind(reason, subject, operationId).run();
}

export function retryProposalStatements(db: Database, r: Reservation, operationId: string, subject: string, status: number, responseText: string): Statement[] {
  const failed = "EXISTS (SELECT 1 FROM clinic_proposals WHERE operation_id = ? AND subject = ? AND status = 'failed' AND retryable = 1)";
  const { statement: claimed, owner } = claim(db, r, { sql: failed, binds: [operationId, subject] });
  return [
    claimed,
    db
      .prepare(`UPDATE clinic_proposals SET status = 'pending', error_code = NULL, retryable = 0, updated_at = datetime('now') WHERE operation_id = ? AND subject = ? AND status = 'failed' AND retryable = 1 AND ${OWNS}`)
      .bind(operationId, subject, ...ownsBinds(owner)),
    finishStatement(db, owner, status, responseText, {
      sql: "EXISTS (SELECT 1 FROM clinic_proposals WHERE operation_id = ? AND subject = ? AND status = 'pending' AND retryable = 0)",
      binds: [operationId, subject],
    }),
  ];
}

export type ReportWrite = {
  id: string | number; status: unknown; next: number; actor: string; note: unknown; expectedRevision: unknown;
  responseStatus: number; responseText: string;
};

export function reportStatements(db: Database, r: Reservation, w: ReportWrite): Statement[] {
  const { statement: claimed, owner } = claim(db, r, {
    sql: "EXISTS (SELECT 1 FROM reports WHERE id = ?) AND COALESCE((SELECT revision FROM admin_report_state WHERE report_id = ?), 0) = ?",
    binds: [w.id, w.id, w.expectedRevision],
  });
  return [
    claimed,
    db
      .prepare(`INSERT INTO admin_report_state (report_id, status, revision, reviewed_by, reviewed_at, resolution_note) SELECT ?, ?, ?, ?, datetime('now'), ? WHERE ${OWNS} ON CONFLICT(report_id) DO UPDATE SET status = excluded.status, revision = excluded.revision, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at, resolution_note = excluded.resolution_note WHERE admin_report_state.revision = ? AND ${OWNS}`)
      .bind(w.id, w.status, w.next, w.actor, w.note, ...ownsBinds(owner), w.expectedRevision, ...ownsBinds(owner)),
    finishStatement(db, owner, w.responseStatus, w.responseText, { sql: "EXISTS (SELECT 1 FROM admin_report_state WHERE report_id = ? AND revision = ? AND reviewed_by = ?)", binds: [w.id, w.next, w.actor] }),
  ];
}
