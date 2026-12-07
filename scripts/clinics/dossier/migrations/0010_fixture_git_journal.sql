-- Local fixture coordination only. Never applied by Wrangler.
CREATE TABLE dossier_git_fixture_operations (
 fixture_id TEXT PRIMARY KEY,
 operation_id TEXT NOT NULL UNIQUE,
 dossier_id TEXT NOT NULL,
 slug TEXT NOT NULL,
 dossier_revision INTEGER NOT NULL,
 registry_revision TEXT NOT NULL,
 base_commit TEXT NOT NULL,
 base_blob TEXT NOT NULL,
 blob TEXT NOT NULL,
 tree TEXT NOT NULL,
 commit_sha TEXT NOT NULL,
 ref TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','writing_objects','objects_verified','ref_pending','verified','stopped','reconcile_required')),
 generation INTEGER NOT NULL DEFAULT 0,
 lease_until INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 0,
 ref_attempted INTEGER NOT NULL DEFAULT 0 CHECK (ref_attempted IN (0,1)),
 objects_verified INTEGER NOT NULL DEFAULT 0 CHECK (objects_verified IN (0,1)),
 reason TEXT NOT NULL DEFAULT 'intent',
 observation TEXT NOT NULL DEFAULT 'unobserved'
);

CREATE TABLE dossier_git_fixture_events (
 fixture_id TEXT NOT NULL REFERENCES dossier_git_fixture_operations(fixture_id),
 version INTEGER NOT NULL,
 generation INTEGER NOT NULL,
 state TEXT NOT NULL,
 reason TEXT NOT NULL,
 observation TEXT NOT NULL,
 objects_verified INTEGER NOT NULL,
 ref_attempted INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 PRIMARY KEY (fixture_id,version)
);
