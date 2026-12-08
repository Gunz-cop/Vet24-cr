-- H40 (ADR-F4-004) PRIVATE migration of the fixture continuity layer. LOCAL TESTS ONLY (Miniflare).
-- Like 0009/0010 it lives outside migrations/ on purpose: `wrangler d1 migrations apply` never sees
-- it, no binding of the public Worker reads these tables and it must NEVER be applied remotely.
-- It assumes 0003 and 0009 were applied first (0010 too when the Git fixture coordinator is used).
-- No table stores a raw URL, phone, private marker or dossier value.

-- Identity of a registry replacement (H39-06): one row per applied `d1Registry.set` batch, so an
-- unanswered batch is resolved by its transition id instead of a blind retry.
CREATE TABLE IF NOT EXISTS dossier_registry_transitions (
  transition_id TEXT PRIMARY KEY CHECK (length(transition_id) = 36 AND transition_id NOT GLOB '*[^0-9a-f-]*'),
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  revision_before TEXT NOT NULL CHECK (length(revision_before) BETWEEN 3 AND 200)
);
-- Continuity identity and sequence of a fixture store (H39-02/03). The digest of the whole state
-- is NOT stored here: it lives in the external fixture witness, never derived from these tables.
CREATE TABLE IF NOT EXISTS dossier_continuity (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  store_id TEXT NOT NULL CHECK (length(store_id) = 36 AND store_id NOT GLOB '*[^0-9a-f-]*'),
  sequence INTEGER NOT NULL CHECK (typeof(sequence) = 'integer' AND sequence >= 1)
);
-- Continuity guard: a statement inserts NULL here when the continuity sequence moved, which aborts
-- the batch. Distinct from dossier_cas_guard so a business CAS conflict is never confused with it.
CREATE TABLE IF NOT EXISTS dossier_continuity_guard (ok INTEGER NOT NULL CHECK (ok = 1));
-- Marks a database filled from a DOCUMENTAL (format 3) export: it can be read, never projected.
CREATE TABLE IF NOT EXISTS dossier_documental_restore (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  restored_at INTEGER NOT NULL CHECK (typeof(restored_at) = 'integer')
);
