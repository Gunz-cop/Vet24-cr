-- Private candidate approval registry; no migration or automatic approval of existing intents.
CREATE TABLE admin_link_publication_approvals (
 approval_ref TEXT PRIMARY KEY,
 operation_id TEXT NOT NULL UNIQUE REFERENCES admin_link_publication_intents(operation_id),
 intent_digest TEXT NOT NULL CHECK(length(intent_digest)=64 AND intent_digest NOT GLOB '*[^a-f0-9]*'),
 actor_ref TEXT NOT NULL,
 decided_at INTEGER NOT NULL CHECK(typeof(decided_at)='integer' AND decided_at>=0),
 expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>decided_at AND expires_at-decided_at<=86400),
 revoked_at INTEGER CHECK(revoked_at IS NULL OR (typeof(revoked_at)='integer' AND revoked_at>=decided_at)),
 revoked_by TEXT,
 CHECK((revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
