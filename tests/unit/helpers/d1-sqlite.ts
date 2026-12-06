// A minimal D1 look-alike over node:sqlite, so the real SQL of the admin reservation can run
// against a real SQLite engine in unit tests. It implements only what the code under test
// uses: prepare/bind/run/first/all and an atomic batch (BEGIN ... COMMIT, ROLLBACK on error),
// which is the same guarantee D1 gives db.batch().
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

type Param = string | number | null | bigint;
const norm = (v: unknown): Param => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as Param));

export type FakeD1 = D1Database & {
  raw: DatabaseSync;
  /** Called with the SQL of every statement just before it executes (to interleave requests). */
  before: ((sql: string) => Promise<void> | void) | null;
};

export function createD1(): FakeD1 {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync("migrations/0001_admin_panel.sql", "utf8"));
  raw.exec(readFileSync("migrations/0002_proposal_runner.sql", "utf8"));

  const self = { raw, before: null } as unknown as FakeD1;

  const statement = (sql: string, params: Param[] = []) => {
    const exec = () => raw.prepare(sql);
    const stmt = {
      sql,
      bind: (...values: unknown[]) => statement(sql, values.map(norm)),
      async run() {
        await self.before?.(sql);
        return runSync();
      },
      async first<T>() {
        await self.before?.(sql);
        return (exec().get(...params) as T | undefined) ?? null;
      },
      async all<T>() {
        await self.before?.(sql);
        return { results: exec().all(...params) as T[], meta: {} };
      },
      runSync,
    };
    function runSync() {
      const r = exec().run(...params);
      return { success: true, results: [], meta: { changes: Number(r.changes) } };
    }
    return stmt;
  };

  Object.assign(self, {
    prepare: (sql: string) => statement(sql),
    async batch(statements: Array<{ sql: string; runSync: () => unknown }>) {
      for (const s of statements) await self.before?.(s.sql);
      raw.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        raw.exec("COMMIT");
        return out;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  });
  return self;
}

/** Makes a reservation look `seconds` old (the only clock the code consults is created_at). */
export function age(db: FakeD1, subject: string, key: string, seconds: number) {
  db.raw
    .prepare("UPDATE admin_idempotency SET created_at = datetime('now', ?) WHERE subject = ? AND idempotency_key = ?")
    .run(`-${seconds} seconds`, subject, key);
}
