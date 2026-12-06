// Regressions for DIFFERENT idempotency keys competing for the same entity (AUD-ADM-03, part 3).
//
// Ownership of the key (admin-reservation.test.ts) is necessary but not sufficient: request B
// with its own key can hold a perfectly valid reservation and still lose the race on the entity
// (same report revision, same failed proposal, same override revision). Its mutation changes 0
// rows. The invariant under test: a reservation is never finalized as a success unless THIS
// request's own mutation took effect, and the key then stores and replays the conflict.
//
// `commit` is the one function the handlers use to run an entity batch, so these tests run the
// real SQL and the real success/conflict decision on SQLite. Interleavings are driven by hand.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  applied,
  commit,
  overrideStatements,
  peek,
  proposalStatements,
  removeMissingOverrideStatements,
  reportStatements,
  reserve,
  retryProposalStatements,
  type OverrideWrite,
  type Reservation,
} from "../../src/lib/admin/reservation.ts";
import { createD1, type FakeD1 } from "./helpers/d1-sqlite.ts";

const OK = (who: string) => JSON.stringify({ success: true, by: who });
const CONFLICT = { status: 409, body: JSON.stringify({ success: false, error: "CONFLICT" }) };
const KEYS = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"];

const get = (db: FakeD1, sql: string, ...params: unknown[]) => {
  const found = db.raw.prepare(sql).get(...(params as never[]));
  return found ? ({ ...found } as Record<string, unknown>) : undefined;
};
const count = (db: FakeD1, table: string) => Number(get(db, `SELECT COUNT(*) AS n FROM ${table}`)?.n);
const stored = (db: FakeD1, key: string) => get(db, "SELECT status, response_json AS body FROM admin_idempotency WHERE idempotency_key = ?", key) as { status: number; body: string };
async function own(db: FakeD1, subject: string, key: string, hash = `h-${key}`): Promise<Reservation> {
  const r = await reserve(db, subject, key, "PATCH", "/api/x", hash);
  assert.equal(r.kind, "owned");
  return (r as { kind: "owned"; reservation: Reservation }).reservation;
}
const seedReport = (db: FakeD1, id = 7) => db.raw.prepare("INSERT INTO reports (id, clinic_slug, clinic_name, reason, description) VALUES (?, 'c', 'Clínica', 'otro', 'x')").run(id);
const seedFailed = (db: FakeD1, retryable = 1, status = "failed") =>
  db.raw.prepare("INSERT INTO clinic_proposals (operation_id, subject, idempotency_key, payload_hash, slug, base_commit, payload_json, status, retryable) VALUES ('op-1', 'editor', 'k-orig', 'h0', 'c', 'abc', '{}', ?, ?)").run(status, retryable);

const report = (db: FakeD1, r: Reservation, who: string, expectedRevision: number, actor = "editor") =>
  commit(db, r, reportStatements(db, r, { id: 7, status: "reviewed", next: expectedRevision + 1, actor, note: `nota ${who}`, expectedRevision, responseStatus: 200, responseText: OK(who) }), CONFLICT);
const retry = (db: FakeD1, r: Reservation, who: string) =>
  commit(db, r, retryProposalStatements(db, r, "op-1", "editor", 202, OK(who)), CONFLICT);
const override = (w: Partial<OverrideWrite> & { who: string }) => ({
  slug: "clinica-uno", exists: false, expectedRevision: 0, next: 1, closed: 0, active: 1, message: `aviso ${w.who}`, schedule: null, expiresAt: null,
  actor: w.who, beforeJson: "null", afterJson: JSON.stringify({ by: w.who }), status: 200, responseText: OK(w.who), ...w,
});
const save = (db: FakeD1, r: Reservation, w: ReturnType<typeof override>) => commit(db, r, overrideStatements(db, r, w), CONFLICT);

test("reporte: dos claves, mismo actor y misma revisión → solo una escribe; la otra guarda y reproduce un 409, nunca un éxito", async () => {
  const db = createD1();
  seedReport(db);
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);

  assert.deepEqual(await report(db, a, "A", 0), { kind: "applied" });
  // Same actor, same expected revision: the old finish saw "revision 1 by this actor" (A's write) and claimed success.
  assert.deepEqual(await report(db, b, "B", 0), { kind: "rejected" });

  assert.deepEqual(stored(db, KEYS[0]), { status: 200, body: OK("A") });
  assert.deepEqual(stored(db, KEYS[1]), { status: 409, body: CONFLICT.body });
  assert.deepEqual(get(db, "SELECT revision AS r, resolution_note AS n FROM admin_report_state"), { r: 1, n: "nota A" });
  // The loser's key now replays the conflict, not a success that never happened.
  assert.deepEqual(await peek(db, "editor", KEYS[1], `h-${KEYS[1]}`), { kind: "replay", status: 409, body: CONFLICT.body });
});

test("reporte: la misma carrera sobre una fila existente, y con otro actor", async () => {
  for (const actorB of ["editor", "otro-editor"]) {
    const db = createD1();
    seedReport(db);
    db.raw.prepare("INSERT INTO admin_report_state (report_id, status, revision, reviewed_by) VALUES (7, 'new', 1, 'seed')").run();
    const [a, b, c] = [await own(db, "editor", KEYS[0]), await own(db, actorB, KEYS[1]), await own(db, "editor", KEYS[2])];
    assert.equal((await report(db, a, "A", 1)).kind, "applied");
    assert.equal((await report(db, b, "B", 1, actorB)).kind, "rejected", actorB);
    assert.equal((await report(db, c, "C", 1)).kind, "rejected");
    assert.equal(get(db, "SELECT revision AS r FROM admin_report_state")?.r, 2);
    assert.equal(get(db, "SELECT COUNT(*) AS n FROM admin_idempotency WHERE status = 200")?.n, 1, "exactly one success is on record");
    assert.equal(get(db, "SELECT COUNT(*) AS n FROM admin_idempotency WHERE status = 409")?.n, 2);
  }
});

test("reporte: una revisión equivocada o un reporte inexistente no crea estado ni éxito", async () => {
  const db = createD1();
  const a = await own(db, "editor", KEYS[0]);
  assert.equal((await report(db, a, "A", 0)).kind, "rejected", "no such report");
  assert.equal(count(db, "admin_report_state"), 0);
  seedReport(db);
  db.raw.prepare("INSERT INTO admin_report_state (report_id, status, revision) VALUES (7, 'new', 4)").run();
  const b = await own(db, "editor", KEYS[1]);
  assert.equal((await report(db, b, "B", 0)).kind, "rejected", "stale expected revision");
  assert.equal(get(db, "SELECT revision AS r FROM admin_report_state")?.r, 4);
});

test("reintento de propuesta: dos claves sobre la misma operación fallida → una sola vuelve a pending", async () => {
  const db = createD1();
  seedFailed(db);
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);
  assert.deepEqual(await retry(db, a, "A"), { kind: "applied" });
  // The old batch ended with an UNCONDITIONAL status update, so B stored 202 although its UPDATE changed 0 rows.
  assert.deepEqual(await retry(db, b, "B"), { kind: "rejected" });
  assert.deepEqual(stored(db, KEYS[0]), { status: 202, body: OK("A") });
  assert.deepEqual(stored(db, KEYS[1]), { status: 409, body: CONFLICT.body });
});

test("reintento de propuesta: el predicado exige retryable = 1 también en la escritura, no solo en la lectura previa", async () => {
  // A permanent failure (retryable = 0) must never be resurrected.
  const permanent = createD1();
  seedFailed(permanent, 0);
  assert.equal((await retry(permanent, await own(permanent, "editor", KEYS[0]), "A")).kind, "rejected");
  assert.deepEqual(get(permanent, "SELECT status, retryable FROM clinic_proposals"), { status: "failed", retryable: 0 });

  // The time-of-check/time-of-use case: A retried it, the runner failed it for good, B's retry is late.
  const db = createD1();
  seedFailed(db);
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);
  assert.equal((await retry(db, a, "A")).kind, "applied");
  db.raw.prepare("UPDATE clinic_proposals SET status = 'failed', retryable = 0, error_code = 'PERMANENT'").run();
  assert.equal((await retry(db, b, "B")).kind, "rejected");
  assert.deepEqual(get(db, "SELECT status, retryable, error_code FROM clinic_proposals"), { status: "failed", retryable: 0, error_code: "PERMANENT" });

  // Not failed at all (pending, or somebody else's operation): rejected as well.
  const pending = createD1();
  seedFailed(pending, 1, "pending");
  assert.equal((await retry(pending, await own(pending, "editor", KEYS[0]), "A")).kind, "rejected");
  const foreign = createD1();
  seedFailed(foreign);
  const intruder = await own(foreign, "intruso", KEYS[0]);
  assert.equal((await commit(foreign, intruder, retryProposalStatements(foreign, intruder, "op-1", "intruso", 202, OK("X")), CONFLICT)).kind, "rejected");
  assert.equal(get(foreign, "SELECT status FROM clinic_proposals")?.status, "failed");
});

test("override existente: dos claves y actores distintos en la misma revisión → 409 limpio, sin excepción ni auditoría ajena", async () => {
  const db = createD1();
  db.raw.prepare("INSERT INTO admin_overrides (clinic_slug, revision, updated_by) VALUES ('clinica-uno', 3, 'seed')").run();
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "otro-editor", KEYS[1]);
  const upd = (who: string) => override({ who, exists: true, expectedRevision: 3, next: 4 });
  assert.equal((await save(db, a, upd("editor"))).kind, "applied");
  // Previously: the duplicate audit row threw UNIQUE(clinic_slug, revision), the handler answered 503.
  assert.deepEqual(await save(db, b, upd("otro-editor")), { kind: "rejected" });
  assert.equal(count(db, "override_audit"), 1);
  assert.equal(get(db, "SELECT actor_sub AS a FROM override_audit")?.a, "editor");
  assert.equal(get(db, "SELECT updated_by AS u, revision AS r FROM admin_overrides")?.u, "editor");
  assert.equal(stored(db, KEYS[1]).status, 409);
});

test("override inexistente: dos claves creando a la vez → una crea, la otra recibe 409 (no una violación de clave primaria)", async () => {
  const db = createD1();
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);
  assert.equal((await save(db, a, override({ who: "A" }))).kind, "applied");
  assert.equal((await save(db, b, override({ who: "B" }))).kind, "rejected");
  assert.equal(get(db, "SELECT updated_by AS u FROM admin_overrides")?.u, "A");
  assert.equal(count(db, "override_audit"), 1);
  assert.deepEqual(stored(db, KEYS[1]), { status: 409, body: CONFLICT.body });
});

test("baja de un override inexistente: si otra solicitud lo crea antes, la baja no declara éxito", async () => {
  const db = createD1();
  const remover = await own(db, "editor", KEYS[0]);
  const creator = await own(db, "editor", KEYS[1]);
  // The remover read "no override" earlier; the creator wins before the remover's batch runs.
  assert.equal((await save(db, creator, override({ who: "C" }))).kind, "applied");
  const outcome = await commit(db, remover, removeMissingOverrideStatements(db, remover, "clinica-uno", "editor", 200, OK("R")), CONFLICT);
  assert.deepEqual(outcome, { kind: "rejected" });
  assert.equal(count(db, "admin_overrides"), 1, "the override created meanwhile is still there");
  assert.equal(stored(db, KEYS[0]).status, 409);
});

test("baja de un override inexistente: dos bajas con claves distintas son ambas un éxito legítimo (el estado pedido es 'no existe')", async () => {
  const db = createD1();
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);
  const rm = (r: Reservation, who: string) => commit(db, r, removeMissingOverrideStatements(db, r, "clinica-uno", "editor", 200, OK(who)), CONFLICT);
  assert.equal((await rm(a, "A")).kind, "applied");
  assert.equal((await rm(b, "B")).kind, "applied");
  assert.equal(count(db, "override_audit"), 1, "the marker is deduplicated by (slug, 0)");
});

test("alta de propuesta: la fila de la operación es el testigo; otra clave y misma ficha no comparten operación", async () => {
  const db = createD1();
  const a = await own(db, "editor", KEYS[0]);
  const b = await own(db, "editor", KEYS[1]);
  const mk = (id: string, r: Reservation) =>
    proposalStatements(db, r, { operationId: id, subject: "editor", key: r.key, payloadHash: `h-${r.key}`, slug: "c", baseCommit: "abc", blobSha: null, payloadJson: "{}", status: 202, responseText: OK(id) });
  assert.deepEqual(await commit(db, a, mk("op-A", a), CONFLICT), { kind: "applied" });
  assert.deepEqual(await commit(db, b, mk("op-B", b), CONFLICT), { kind: "applied" });
  assert.equal(count(db, "clinic_proposals"), 2);
  // The final status cannot be written for an operation id this request did not insert.
  const c = await own(db, "editor", KEYS[2]);
  const forged = proposalStatements(db, c, { operationId: "op-A", subject: "editor", key: c.key, payloadHash: "x", slug: "c", baseCommit: "abc", blobSha: null, payloadJson: "{}", status: 202, responseText: OK("forged") });
  await assert.rejects(db.batch(forged), /UNIQUE|constraint/i);
  assert.equal(stored(db, KEYS[2]).status, 102, "a throwing batch rolls back: the reservation is untouched");
});

test("invariante: con N claves compitiendo por la misma entidad hay exactamente un éxito registrado y una sola mutación", async () => {
  const db = createD1();
  seedReport(db);
  const owners = await Promise.all(KEYS.map((k) => own(db, "editor", k)));
  const outcomes = [];
  for (const [i, r] of owners.entries()) outcomes.push((await report(db, r, `R${i}`, 0)).kind);
  assert.deepEqual(outcomes.filter((o) => o === "applied").length, 1);
  assert.equal(get(db, "SELECT COUNT(*) AS n FROM admin_idempotency WHERE status = 200")?.n, 1);
  assert.equal(get(db, "SELECT revision AS r FROM admin_report_state")?.r, 1);
});

test("`applied` exige que el primero y el último de los lotes hayan cambiado exactamente una fila", () => {
  const rows = (...n: number[]) => n.map((changes) => ({ meta: { changes } }));
  assert.equal(applied(rows(1, 1, 1)), true);
  assert.equal(applied(rows(1, 1, 0)), false);
  assert.equal(applied(rows(0, 1, 1)), false, "the old shape: a successful final status without the mutation");
  assert.equal(applied(rows(1)), false);
  assert.equal(applied([]), false);
});

test("replay antes de consultar estado mutable: lo guardado se repite aunque la entidad ya se haya movido", async () => {
  const db = createD1();
  seedReport(db);
  const a = await own(db, "editor", KEYS[0]);
  assert.equal((await report(db, a, "A", 0)).kind, "applied");
  db.raw.prepare("UPDATE admin_report_state SET revision = 9").run(); // the world moved on
  assert.deepEqual(await peek(db, "editor", KEYS[0], `h-${KEYS[0]}`), { kind: "replay", status: 200, body: OK("A") });
  assert.deepEqual(await peek(db, "editor", KEYS[0], "otro-hash"), { kind: "payload_conflict" });
  assert.equal(await peek(db, "editor", KEYS[2], "h"), null, "an unknown key is not a replay");
  await own(db, "editor", KEYS[1]);
  assert.equal(await peek(db, "editor", KEYS[1], `h-${KEYS[1]}`), null, "an in-flight key is left to reserve()");
});

test("orden en los manejadores: el replay precede a GitHub, al reloj y a la lectura del estado", () => {
  const api = readFileSync("src/lib/admin/api.ts", "utf8");
  const body = (name: string) => {
    const start = api.indexOf(`export async function ${name}(`);
    const next = api.indexOf("\nexport async function ", start + 10);
    return api.slice(start, next < 0 ? undefined : next);
  };
  const before = (src: string, a: string, b: string) => {
    const i = src.indexOf(a);
    const j = src.indexOf(b);
    assert.ok(i > 0 && j > 0, `${a} / ${b}`);
    assert.ok(i < j, `${a} debe ir antes que ${b}`);
  };
  // H34: the legacy intake and its retry are retired (H-11). They answer 410 before reading the
  // request, D1 or GitHub, so there is no replay/mutable-state ordering left to check; assert that
  // they stay closed instead of the main-side ordering, which applied to the live writer.
  for (const retired of [body("proposal"), body("retryOperation")]) {
    assert.match(retired, /LEGACY_PROPOSALS_RETIRED/);
    assert.doesNotMatch(retired, /reserveRequest\(|replayFirst\(|clinic_proposals|verifyGithubSource\(|request\.json\(/);
  }
  assert.doesNotMatch(api, /proposalStatements|retryProposalStatements/, "the API does not import the legacy outbox builders");
  const override = body("saveOverride");
  before(override, "replayFirst(", "Date.now()");
  before(override, "replayFirst(", "SELECT * FROM admin_overrides");
  const patch = body("patchReport");
  before(patch, "reserveRequest(", "SELECT id FROM reports");
});

test("coexistencia: una versión anterior del Worker que finaliza la reserva retomada no produce un segundo éxito", async () => {
  // Mixed-version window of a rolling deploy. The previous Worker finishes with
  // "WHERE status = 102" and no token; the new owner must notice and not apply or claim success.
  const db = createD1();
  seedReport(db);
  const original = await own(db, "editor", KEYS[0]); // new Worker, request A
  db.raw.prepare("UPDATE admin_idempotency SET created_at = datetime('now', '-200 seconds')").run();
  const retryOwner = await reserve(db, "editor", KEYS[0], "PATCH", "/api/x", `h-${KEYS[0]}`); // takes it over
  assert.equal(retryOwner.kind, "owned");
  const newOwner = (retryOwner as { reservation: Reservation }).reservation;
  // The previous Worker's original request completes its own ungated final write.
  db.raw.prepare("UPDATE admin_idempotency SET status = 200, response_json = ? WHERE subject = 'editor' AND idempotency_key = ? AND status = 102").run(OK("legacy"), KEYS[0]);
  // The new owner's batch then finds the key finished: no claim, nothing written, it replays the stored answer.
  const outcome = await report(db, newOwner, "NEW", 0);
  assert.deepEqual(outcome, { kind: "replay", status: 200, body: OK("legacy") });
  assert.equal(count(db, "admin_report_state"), 0, "the new owner did not apply a second effect");
  void original;
});

test("coexistencia: la reserva con token se lee con normalidad desde la versión anterior y sin cambio de esquema", async () => {
  const db = createD1();
  const a = await own(db, "editor", KEYS[0]);
  // The previous Worker only reads {status, response_json}: a pending row is a 102 with a JSON body, as before.
  const row = stored(db, KEYS[0]);
  assert.equal(row.status, 102);
  assert.equal(JSON.parse(row.body).error, "REQUEST_IN_PROGRESS");
  assert.equal(JSON.parse(row.body).success, false);
  // Finished rows are plain client responses with no token, readable by either version.
  assert.equal((await report(db, a, "A", 0)).kind, "rejected"); // no such report: stored as 409
  assert.doesNotMatch(stored(db, KEYS[0]).body, /owner/);
  const columns = db.raw.prepare("PRAGMA table_info(admin_idempotency)").all().map((c) => (c as { name: string }).name);
  assert.deepEqual(columns, ["subject", "idempotency_key", "method", "path", "payload_hash", "status", "response_json", "created_at"]);
});
