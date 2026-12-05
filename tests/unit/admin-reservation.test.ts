// Concurrency regressions for the ownership of idempotency reservations (AUD-ADM-03).
//
// The scenario: request A reserves a key and is slow (a stalled isolate or D1 call). After
// 120 s a retry B legitimately takes the reservation over. A is NOT dead: it wakes up and
// still runs its writes and its final status update. These tests run the real SQL on SQLite
// and drive that interleaving deterministically; none of them depends on timing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  finishStatement,
  overrideStatements,
  proposalStatements,
  removeMissingOverrideStatements,
  reportStatements,
  reserve,
  retryProposalStatements,
  settle,
  type Reservation,
  type OverrideWrite,
} from "../../src/lib/admin/reservation.ts";
import { age, createD1, type FakeD1 } from "./helpers/d1-sqlite.ts";

const S = "admin-sub";
const K = "11111111-1111-4111-8111-111111111111";
const count = (db: FakeD1, table: string) => Number((db.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
const row = (db: FakeD1, sql: string, ...params: unknown[]) => {
  const found = db.raw.prepare(sql).get(...(params as never[]));
  return found ? ({ ...found } as Record<string, unknown>) : undefined;
};
const changes = (results: Array<{ meta?: { changes?: number } }>) => results.map((r) => Number(r.meta?.changes || 0));

async function own(db: FakeD1, hash = "h1", key = K): Promise<Reservation> {
  const r = await reserve(db, S, key, "PUT", "/api/x", hash);
  assert.equal(r.kind, "owned");
  return (r as { kind: "owned"; reservation: Reservation }).reservation;
}
const seedReport = (db: FakeD1, id: number) =>
  db.raw.prepare("INSERT INTO reports (id, clinic_slug, clinic_name, reason, description) VALUES (?, 'c', 'Clínica', 'otro', 'x')").run(id);
/** A reservation A that went stale and was taken over by B. */
async function takenOver(db: FakeD1, hash = "h1", key = K) {
  const a = await own(db, hash, key);
  age(db, S, key, 121);
  const b = await own(db, hash, key);
  assert.notEqual(a.token, b.token, "the takeover must replace the token");
  return { a, b };
}
const write = (who: string, over: Partial<OverrideWrite> = {}): OverrideWrite => ({
  slug: "clinica-uno",
  exists: false,
  expectedRevision: 0,
  next: 1,
  closed: 1,
  active: 1,
  message: `aviso de ${who}`,
  schedule: null,
  expiresAt: null,
  actor: who,
  beforeJson: "null",
  afterJson: JSON.stringify({ by: who }),
  status: 200,
  responseText: JSON.stringify({ success: true, by: who }),
  ...over,
});

test("el original lento, ya desplazado, no escribe nada y se entera de la respuesta del nuevo dueño", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);

  // A wakes up before B has written anything: every statement is a no-op.
  assert.deepEqual(changes(await db.batch(overrideStatements(db, a, write("A")))), [0, 0, 0, 0]);
  assert.equal(count(db, "admin_overrides"), 0);
  assert.equal(count(db, "override_audit"), 0);

  // B performs the operation once.
  assert.deepEqual(changes(await db.batch(overrideStatements(db, b, write("B")))), [1, 1, 1, 1]);

  // A, still alive, now tries to record its own outcome: it must not overwrite B's.
  const late = await settle(db, a, 503, JSON.stringify({ success: false, by: "A" }));
  assert.deepEqual(late, { kind: "replay", status: 200, body: JSON.stringify({ success: true, by: "B" }) });
  assert.deepEqual(row(db, "SELECT status, response_json AS body FROM admin_idempotency"), { status: 200, body: JSON.stringify({ success: true, by: "B" }) });
  assert.equal(row(db, "SELECT updated_by AS u, revision AS r FROM admin_overrides")?.u, "B");
  assert.equal(count(db, "override_audit"), 1);
});

test("el original lento llega DESPUÉS de que el nuevo dueño escribió: tampoco cambia nada (modificación de una ficha existente)", async () => {
  const db = createD1();
  db.raw.prepare("INSERT INTO admin_overrides (clinic_slug, revision, updated_by) VALUES ('clinica-uno', 3, 'seed')").run();
  const { a, b } = await takenOver(db);
  const upd = (who: string) => write(who, { exists: true, expectedRevision: 3, next: 4 });

  assert.deepEqual(changes(await db.batch(overrideStatements(db, b, upd("B")))), [1, 1, 1, 1]);
  // The same CAS would fail for A anyway (revision moved). The point is that A reports nothing
  // as its own and cannot change the stored answer either.
  assert.deepEqual(changes(await db.batch(overrideStatements(db, a, upd("A")))), [0, 0, 0, 0]);
  assert.equal(row(db, "SELECT updated_by AS u, revision AS r FROM admin_overrides")?.u, "B");
  assert.equal(count(db, "override_audit"), 1);
  assert.equal((await settle(db, a, 409, "{}")).kind, "replay");
});

test("mientras el nuevo dueño aún trabaja, el original desplazado recibe 'superseded' y no toca la reserva", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);
  assert.deepEqual(await settle(db, a, 503, JSON.stringify({ success: false })), { kind: "superseded" });
  const stored = row(db, "SELECT status, response_json AS body FROM admin_idempotency") as { status: number; body: string };
  assert.equal(stored.status, 102);
  assert.equal(stored.body, b.token, "la reserva sigue siendo del nuevo dueño");
});

test("el estado final de A no puede sobrescribir el de B ni con un finish directo", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);
  assert.equal(changes([await finishStatement(db, b, 200, '{"ok":"B"}').run()])[0], 1);
  assert.equal(changes([await finishStatement(db, a, 500, '{"ok":"A"}').run()])[0], 0);
  assert.equal(row(db, "SELECT response_json AS body FROM admin_idempotency")?.body, '{"ok":"B"}');
});

test("si el original termina ANTES de la toma, el reintento recibe la respuesta guardada (nunca ejecuta de nuevo)", async () => {
  const db = createD1();
  const a = await own(db);
  assert.deepEqual(changes(await db.batch(overrideStatements(db, a, write("A")))), [1, 1, 1, 1]);
  age(db, S, K, 600);
  const retry = await reserve(db, S, K, "PUT", "/api/x", "h1");
  assert.deepEqual(retry, { kind: "replay", status: 200, body: JSON.stringify({ success: true, by: "A" }) });
  assert.equal(count(db, "override_audit"), 1);
});

test("la reserva solo se toma cuando está claramente caducada (120 s) y con el mismo payload", async () => {
  const db = createD1();
  await own(db);
  age(db, S, K, 100);
  assert.deepEqual(await reserve(db, S, K, "PUT", "/api/x", "h1"), { kind: "in_progress" });
  age(db, S, K, 119);
  assert.deepEqual(await reserve(db, S, K, "PUT", "/api/x", "h1"), { kind: "in_progress" });
  age(db, S, K, 121);
  assert.deepEqual(await reserve(db, S, K, "PUT", "/api/x", "otro-payload"), { kind: "payload_conflict" });
  assert.equal((await reserve(db, S, K, "PUT", "/api/x", "h1")).kind, "owned");
});

test("tras una toma la reserva vuelve a ser reciente: un tercer reintento no la roba", async () => {
  const db = createD1();
  await takenOver(db);
  assert.deepEqual(await reserve(db, S, K, "PUT", "/api/x", "h1"), { kind: "in_progress" });
});

test("dos reintentos compiten por la misma reserva caducada: gana exactamente uno (toma entrelazada)", async () => {
  const db = createD1();
  const a = await own(db);
  age(db, S, K, 121);
  let armed = true;
  let c: Awaited<ReturnType<typeof reserve>> | undefined;
  // B has read the stale row; before B's takeover UPDATE runs, C completes its own takeover.
  db.before = async (sql) => {
    if (armed && sql.startsWith("UPDATE admin_idempotency SET response_json")) {
      armed = false;
      c = await reserve(db, S, K, "PUT", "/api/x", "h1");
    }
  };
  const b = await reserve(db, S, K, "PUT", "/api/x", "h1");
  db.before = null;
  assert.equal(c?.kind, "owned");
  assert.deepEqual(b, { kind: "in_progress" }, "B observed A's token, which C already replaced");
  const holder = row(db, "SELECT response_json AS t FROM admin_idempotency")?.t;
  assert.equal(holder, (c as { reservation: Reservation }).reservation.token);
  assert.notEqual(holder, a.token);
});

test("si el titular termina entre la lectura y la toma, el reintento recibe la respuesta, no una segunda ejecución", async () => {
  const db = createD1();
  const a = await own(db);
  age(db, S, K, 121);
  let armed = true;
  db.before = async (sql) => {
    if (armed && sql.startsWith("UPDATE admin_idempotency SET response_json")) {
      armed = false;
      await db.batch(overrideStatements(db, a, write("A")));
    }
  };
  const retry = await reserve(db, S, K, "PUT", "/api/x", "h1");
  db.before = null;
  assert.deepEqual(retry, { kind: "replay", status: 200, body: JSON.stringify({ success: true, by: "A" }) });
  assert.equal(count(db, "override_audit"), 1);
});

test("una reserva abandonada sin dueño registrado (formato anterior) también se puede recuperar", async () => {
  const db = createD1();
  db.raw
    .prepare("INSERT INTO admin_idempotency (subject, idempotency_key, method, path, payload_hash, status, response_json, created_at) VALUES (?, ?, 'PUT', '/api/x', 'h1', 102, '{\"success\":false,\"error\":\"REQUEST_IN_PROGRESS\"}', datetime('now', '-300 seconds'))")
    .run(S, K);
  assert.equal((await reserve(db, S, K, "PUT", "/api/x", "h1")).kind, "owned");
});

test("el token del dueño nunca sale en un resultado de reserva ni queda en la respuesta final", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);
  const outcomes = [await reserve(db, S, K, "PUT", "/api/x", "h1"), await reserve(db, S, K, "PUT", "/api/x", "otro"), await settle(db, a, 409, "{}")];
  for (const o of outcomes) assert.doesNotMatch(JSON.stringify(o), /owner|[0-9a-f]{8}-[0-9a-f]{4}-/);
  await db.batch(overrideStatements(db, b, write("B")));
  assert.doesNotMatch(String(row(db, "SELECT response_json AS j FROM admin_idempotency")?.j), /owner|REQUEST_IN_PROGRESS/);
});

test("finish exige además que la escritura exista: sin ella la reserva sigue abierta", async () => {
  const db = createD1();
  const a = await own(db);
  const r = await finishStatement(db, a, 200, "{}", { sql: "EXISTS (SELECT 1 FROM admin_overrides WHERE clinic_slug = ?)", binds: ["no-existe"] }).run();
  assert.equal(r.meta.changes, 0);
  assert.equal(row(db, "SELECT status FROM admin_idempotency")?.status, 102);
});

test("retry de propuesta: el original lento no revierte dos veces la misma operación (doble efecto)", async () => {
  const db = createD1();
  db.raw
    .prepare("INSERT INTO clinic_proposals (operation_id, subject, idempotency_key, payload_hash, slug, base_commit, payload_json, status, retryable) VALUES ('op-1', ?, 'k-orig', 'h0', 'c', 'abc', '{}', 'failed', 1)")
    .run(S);
  const { a, b } = await takenOver(db);
  const body = JSON.stringify({ operationId: "op-1", status: "pending", prUrl: null });

  assert.deepEqual(changes(await db.batch(retryProposalStatements(db, b, "op-1", S, 202, body))), [1, 1, 1]);
  // The runner picks it up and it fails again; the operation is retryable once more.
  db.raw.prepare("UPDATE clinic_proposals SET status = 'failed', retryable = 1 WHERE operation_id = 'op-1'").run();
  // A (the original request, still alive) must NOT apply the same retry a second time.
  assert.deepEqual(changes(await db.batch(retryProposalStatements(db, a, "op-1", S, 202, body))), [0, 0, 0]);
  assert.equal(row(db, "SELECT status FROM clinic_proposals WHERE operation_id = 'op-1'")?.status, "failed");
});

test("alta de propuesta: el original desplazado no inserta y no rompe con el índice único", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);
  const mk = (id: string, r: Reservation) =>
    proposalStatements(db, r, { operationId: id, subject: S, key: K, payloadHash: "h1", slug: "c", baseCommit: "abc", blobSha: null, payloadJson: "{}", status: 202, responseText: JSON.stringify({ operationId: id, status: "pending" }) });

  // Before B writes: A must not take the (subject, key) slot.
  assert.deepEqual(changes(await db.batch(mk("op-A", a))), [0, 0]);
  assert.equal(count(db, "clinic_proposals"), 0);
  assert.deepEqual(changes(await db.batch(mk("op-B", b))), [1, 1]);
  // After B wrote: A is a no-op instead of throwing on UNIQUE(subject, idempotency_key).
  assert.deepEqual(changes(await db.batch(mk("op-A", a))), [0, 0]);
  assert.equal(count(db, "clinic_proposals"), 1);
  assert.equal(row(db, "SELECT operation_id AS o FROM clinic_proposals")?.o, "op-B");
  assert.deepEqual((await settle(db, a, 503, "{}")).kind, "replay");
});

test("PATCH de reporte: el original desplazado no cambia el estado (alta y actualización)", async () => {
  const db = createD1();
  seedReport(db, 7);
  const { a, b } = await takenOver(db);
  const rep = (who: string, r: Reservation, expectedRevision: number, next: number) =>
    reportStatements(db, r, { id: 7, status: "reviewed", next, actor: who, note: `nota ${who}`, expectedRevision, responseStatus: 200, responseText: JSON.stringify({ success: true, by: who }) });

  assert.deepEqual(changes(await db.batch(rep("A", a, 0, 1))), [0, 0, 0]);
  assert.equal(count(db, "admin_report_state"), 0);
  assert.deepEqual(changes(await db.batch(rep("B", b, 0, 1))), [1, 1, 1]);

  // Update path (ON CONFLICT DO UPDATE): a later retry key where A lost its reservation.
  const k2 = "22222222-2222-4222-8222-222222222222";
  const { a: a2, b: b2 } = await takenOver(db, "h2", k2);
  assert.deepEqual(changes(await db.batch(rep("A2", a2, 1, 2))), [0, 0, 0]);
  assert.equal(row(db, "SELECT revision AS r, reviewed_by AS u FROM admin_report_state")?.u, "B");
  assert.deepEqual(changes(await db.batch(rep("B2", b2, 1, 2))), [1, 1, 1]);
  assert.equal(row(db, "SELECT revision AS r, reviewed_by AS u FROM admin_report_state")?.u, "B2");
});

test("baja de un override inexistente: solo el dueño deja la marca de auditoría", async () => {
  const db = createD1();
  const { a, b } = await takenOver(db);
  assert.deepEqual(changes(await db.batch(removeMissingOverrideStatements(db, a, "c", S, 200, "{}"))), [0, 0, 0]);
  assert.equal(count(db, "override_audit"), 0);
  assert.deepEqual(changes(await db.batch(removeMissingOverrideStatements(db, b, "c", S, 200, "{}"))), [1, 1, 1]);
});

test("api.ts no conserva ninguna escritura de reserva fuera del control de propiedad", () => {
  const api = readFileSync("src/lib/admin/api.ts", "utf8");
  assert.doesNotMatch(api, /completeReserved|reserveIdempotency/);
  assert.doesNotMatch(api, /UPDATE admin_idempotency/, "el estado final solo se escribe con el token del dueño");
  assert.doesNotMatch(api, /INSERT (OR IGNORE )?INTO (clinic_proposals|override_audit|admin_overrides|admin_report_state)/);
  assert.doesNotMatch(api, /UPDATE (clinic_proposals|admin_overrides)/);
  // Every mutation batch is built by the ownership-aware builders.
  for (const m of api.matchAll(/db\.batch\(\s*([A-Za-z]+)\(/g))
    assert.match(m[1], /^(overrideStatements|removeMissingOverrideStatements|proposalStatements|retryProposalStatements|reportStatements)$/);
  assert.equal([...api.matchAll(/db\.batch\(/g)].length, [...api.matchAll(/db\.batch\(\s*[A-Za-z]+Statements\(/g)].length);
});
