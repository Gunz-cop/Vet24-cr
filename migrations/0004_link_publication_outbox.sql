-- Isolated candidate queue. No migration of legacy proposals.
CREATE TABLE admin_link_publication_intents (
  operation_id TEXT PRIMARY KEY,
  approval_ref TEXT NOT NULL UNIQUE,
  actor_ref TEXT NOT NULL,
  slug TEXT NOT NULL,
  base_commit TEXT NOT NULL CHECK(length(base_commit)=40 AND base_commit NOT GLOB '*[^0-9a-f]*'),
  blob_sha TEXT NOT NULL CHECK(length(blob_sha)=40 AND blob_sha NOT GLOB '*[^0-9a-f]*'),
  web TEXT,
  facebook TEXT,
  instagram TEXT,
  receipt_digest TEXT NOT NULL CHECK(length(receipt_digest)=64 AND receipt_digest NOT GLOB '*[^0-9a-f]*'),
  projected_sha256 TEXT NOT NULL CHECK(length(projected_sha256)=64 AND projected_sha256 NOT GLOB '*[^0-9a-f]*'),
  projected_blob_sha TEXT NOT NULL CHECK(length(projected_blob_sha)=40 AND projected_blob_sha NOT GLOB '*[^0-9a-f]*'),
  intent_digest TEXT NOT NULL CHECK(length(intent_digest)=64 AND intent_digest NOT GLOB '*[^0-9a-f]*'),
  policy_version INTEGER NOT NULL CHECK(policy_version=1),
  approved_at INTEGER NOT NULL CHECK(typeof(approved_at)='integer' AND approved_at>=0),
  expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>approved_at AND expires_at-approved_at<=86400),
  CHECK(web IS NOT NULL OR facebook IS NOT NULL OR instagram IS NOT NULL),
  CHECK(web IS NULL OR length(web)<=2048),
  CHECK(facebook IS NULL OR length(facebook)<=2048),
  CHECK(instagram IS NULL OR length(instagram)<=2048)
);
CREATE TABLE admin_link_publication_state (
  operation_id TEXT PRIMARY KEY REFERENCES admin_link_publication_intents(operation_id),
  status TEXT NOT NULL CHECK(status IN ('ready','leased','hold','reconcile_required','cancelled')),
  state_version INTEGER NOT NULL DEFAULT 0 CHECK(typeof(state_version)='integer' AND state_version>=0),
  lease_owner TEXT,
  lease_until INTEGER,
  updated_at INTEGER NOT NULL CHECK(typeof(updated_at)='integer' AND updated_at>=0),
  CHECK((status='leased' AND lease_owner IS NOT NULL AND typeof(lease_until)='integer') OR
        (status<>'leased' AND lease_owner IS NULL AND lease_until IS NULL))
);
CREATE INDEX idx_link_publication_state_ready ON admin_link_publication_state(status,updated_at,operation_id);
