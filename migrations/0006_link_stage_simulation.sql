-- Synthetic continuation journal only; no remote effects or legacy migration.
CREATE TABLE admin_link_stage_simulations (
 operation_id TEXT NOT NULL REFERENCES admin_link_publication_intents(operation_id),
 stage INTEGER NOT NULL CHECK(typeof(stage)='integer' AND stage BETWEEN 1 AND 4),
 lease_owner TEXT NOT NULL,
 lease_version INTEGER NOT NULL CHECK(typeof(lease_version)='integer' AND lease_version>=1),
 effect_digest TEXT NOT NULL CHECK(length(effect_digest)=64 AND effect_digest NOT GLOB '*[^a-f0-9]*'),
 status TEXT NOT NULL CHECK(status IN ('prepared','simulated_verified','reconcile_required')),
 prepared_at INTEGER NOT NULL CHECK(typeof(prepared_at)='integer' AND prepared_at>=0),
 finished_at INTEGER CHECK(finished_at IS NULL OR (typeof(finished_at)='integer' AND finished_at>=prepared_at)),
 PRIMARY KEY(operation_id,stage),
 CHECK((status='prepared' AND finished_at IS NULL) OR (status<>'prepared' AND finished_at IS NOT NULL))
);
