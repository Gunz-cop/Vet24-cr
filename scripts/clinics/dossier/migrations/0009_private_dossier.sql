-- H37 (F4.1) PRIVATE migration of the dossier store. LOCAL TESTS ONLY (Miniflare / D1 local).
-- It lives outside migrations/ on purpose: `wrangler d1 migrations apply` never sees it, no binding
-- of the public Worker reads these tables and it must NEVER be applied to a remote database.
-- It assumes 0003_private_link_reviews.sql (admin_link_retirements) was applied first: the
-- registry reads 0003 retirements by their existing href/host hashes (see ADR-F4-002).
-- No table stores a raw URL, phone or private marker outside the sealed dossier body.

-- Single head: global version (CAS token), accepted clock, id counters, the row manifest the
-- head vouches for, and the head seal (HMAC over head + manifest) with the id of its key.
CREATE TABLE IF NOT EXISTS dossier_head (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL CHECK (typeof(version)='integer' AND version >= 0),
  last_time INTEGER CHECK (last_time IS NULL OR typeof(last_time)='integer'),
  counter_dossier INTEGER NOT NULL CHECK (typeof(counter_dossier)='integer' AND counter_dossier BETWEEN 0 AND 4294967295),
  counter_entry INTEGER NOT NULL CHECK (typeof(counter_entry)='integer' AND counter_entry BETWEEN 0 AND 4294967295),
  manifest TEXT NOT NULL CHECK (json_valid(manifest) AND length(manifest) <= 65536),
  seal TEXT NOT NULL CHECK (length(seal) = 64 AND seal NOT GLOB '*[^0-9a-f]*'),
  key_id TEXT NOT NULL CHECK (length(key_id) BETWEEN 1 AND 64)
);
-- One row per dossier: canonical body (the core's JSON) and its seal. `revision` and `slug`
-- duplicate the body so statements can be conditioned on them; the adapter checks they agree.
CREATE TABLE IF NOT EXISTS dossier_rows (
  dossier_id TEXT PRIMARY KEY CHECK (length(dossier_id) BETWEEN 8 AND 12 AND substr(dossier_id,1,4)='dos-' AND substr(dossier_id,5) NOT GLOB '*[^0-9a-f]*'),
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  revision INTEGER NOT NULL CHECK (typeof(revision)='integer' AND revision >= 1),
  body TEXT NOT NULL CHECK (json_valid(body) AND length(body) <= 1048576),
  seal TEXT NOT NULL CHECK (length(seal) = 64 AND seal NOT GLOB '*[^0-9a-f]*'),
  key_id TEXT NOT NULL CHECK (length(key_id) BETWEEN 1 AND 64)
);
-- Head seal of the last committed versions, to settle a commit whose answer was lost.
CREATE TABLE IF NOT EXISTS dossier_commit_log (
  version INTEGER PRIMARY KEY CHECK (typeof(version)='integer' AND version >= 1),
  seal TEXT NOT NULL CHECK (length(seal) = 64 AND seal NOT GLOB '*[^0-9a-f]*')
);
-- Fixed-code audit trail: never a value, URL, slug, identifier or identity.
CREATE TABLE IF NOT EXISTS dossier_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op TEXT NOT NULL CHECK (op IN ('open','append','ingest','read','approved_patch','editorial_view','purge','serialize','restore')),
  outcome TEXT NOT NULL CHECK (length(outcome) BETWEEN 2 AND 32 AND outcome NOT GLOB '*[^a-z_]*'),
  role TEXT NOT NULL CHECK (role IN ('engine','editor','viewer','invalid','system')),
  recorded_at INTEGER NOT NULL CHECK (typeof(recorded_at)='integer')
);
-- CAS guard: a statement inserts NULL here when a precondition fails, which aborts the batch.
CREATE TABLE IF NOT EXISTS dossier_cas_guard (ok INTEGER NOT NULL CHECK (ok = 1));
-- Persistent protection registry (append-only events). Retirements are MARKS (sha256), never values.
-- `clear` forgets this registry's state for the field (an explicit editorial act); 0003 retirements
-- are not affected by it and stay permanent, as 0003 intends.
CREATE TABLE IF NOT EXISTS dossier_registry_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL CHECK (length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  field TEXT NOT NULL CHECK (field IN ('telefono1','telefono2','whatsapp','web','facebook','instagram','nombre','zona','direccion','provincia','ubicacion')),
  kind TEXT NOT NULL CHECK (kind IN ('protect','unprotect','retire','clear')),
  mark TEXT CHECK ((kind = 'retire' AND length(mark) = 70 AND substr(mark,1,6) = 'equiv:' AND substr(mark,7) NOT GLOB '*[^0-9a-f]*') OR (kind <> 'retire' AND mark IS NULL)),
  actor_ref TEXT NOT NULL CHECK (length(actor_ref) BETWEEN 14 AND 54 AND substr(actor_ref,1,6)='actor-' AND substr(actor_ref,7) NOT GLOB '*[^a-z]*'),
  recorded_at INTEGER NOT NULL CHECK (typeof(recorded_at)='integer')
);
CREATE INDEX IF NOT EXISTS dossier_registry_events_slug ON dossier_registry_events (slug, seq);
