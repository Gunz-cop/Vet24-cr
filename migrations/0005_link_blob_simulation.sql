-- Simulation journal only. Not a remote Git effect log or production permission.
CREATE TABLE admin_link_blob_simulations (
 operation_id TEXT PRIMARY KEY REFERENCES admin_link_publication_intents(operation_id),
 lease_owner TEXT NOT NULL,
 lease_version INTEGER NOT NULL CHECK(typeof(lease_version)='integer' AND lease_version>=1),
 expected_blob_sha TEXT NOT NULL CHECK(length(expected_blob_sha)=40 AND expected_blob_sha NOT GLOB '*[^a-f0-9]*'),
 expected_sha256 TEXT NOT NULL CHECK(length(expected_sha256)=64 AND expected_sha256 NOT GLOB '*[^a-f0-9]*'),
 status TEXT NOT NULL CHECK(status IN ('prepared','simulated_verified','reconcile_required')),
 prepared_at INTEGER NOT NULL CHECK(typeof(prepared_at)='integer' AND prepared_at>=0),
 finished_at INTEGER CHECK(finished_at IS NULL OR (typeof(finished_at)='integer' AND finished_at>=prepared_at)),
 CHECK((status='prepared' AND finished_at IS NULL) OR (status<>'prepared' AND finished_at IS NOT NULL))
);
