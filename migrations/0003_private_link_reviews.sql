-- Candidate private metadata only. No raw URLs, page bodies, contact
-- details, free text, evidence JSON or client supplied identity.
-- Do not apply remotely before independent review and migration approval.
CREATE TABLE IF NOT EXISTS admin_link_review_events (
  slug TEXT NOT NULL CHECK(length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  field TEXT NOT NULL CHECK(field IN ('web','facebook','instagram')),
  base_commit TEXT NOT NULL CHECK(length(base_commit)=40 AND base_commit NOT GLOB '*[^0-9a-f]*'),
  blob_sha TEXT NOT NULL CHECK(blob_sha='' OR (length(blob_sha)=40 AND blob_sha NOT GLOB '*[^0-9a-f]*')),
  href_sha256 TEXT NOT NULL CHECK(length(href_sha256)=64 AND href_sha256 NOT GLOB '*[^0-9a-f]*'),
  revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 2147483647),
  finding TEXT NOT NULL CHECK(finding IN ('matched_branch','redirect','unrelated_content','expired_domain','wrong_branch','unavailable','ambiguous','revoked')),
  review_ref TEXT NOT NULL UNIQUE CHECK(length(review_ref) BETWEEN 15 AND 55 AND substr(review_ref,1,7)='review-' AND substr(review_ref,8) NOT GLOB '*[^a-z]*'),
  provenance_ref TEXT NOT NULL CHECK(length(provenance_ref) BETWEEN 12 AND 28 AND substr(provenance_ref,1,4)='src-' AND substr(provenance_ref,5) NOT GLOB '*[^a-z]*'),
  actor_ref TEXT NOT NULL CHECK(length(actor_ref) BETWEEN 14 AND 54 AND substr(actor_ref,1,6)='actor-' AND substr(actor_ref,7) NOT GLOB '*[^a-z]*'),
  observed_at INTEGER NOT NULL CHECK(typeof(observed_at)='integer' AND observed_at>=0),
  recorded_at INTEGER NOT NULL CHECK(typeof(recorded_at)='integer' AND recorded_at>=observed_at),
  expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>recorded_at AND expires_at-observed_at<=2592000),
  PRIMARY KEY (slug,field,base_commit,blob_sha,href_sha256,revision)
);
-- Retirements survive snapshot changes; reinstatement deliberately unsupported.
CREATE TABLE IF NOT EXISTS admin_link_retirements (
  slug TEXT NOT NULL CHECK(length(slug) BETWEEN 1 AND 160 AND slug NOT GLOB '*[^a-z0-9-]*'),
  field TEXT NOT NULL CHECK(field IN ('web','facebook','instagram')),
  scope TEXT NOT NULL CHECK(scope IN ('href','host')),
  value_sha256 TEXT NOT NULL CHECK(length(value_sha256)=64 AND value_sha256 NOT GLOB '*[^0-9a-f]*'),
  reason TEXT NOT NULL CHECK(reason IN ('unrelated_content','expired_domain','wrong_branch')),
  review_ref TEXT NOT NULL UNIQUE CHECK(length(review_ref) BETWEEN 15 AND 55 AND substr(review_ref,1,7)='review-' AND substr(review_ref,8) NOT GLOB '*[^a-z]*'),
  provenance_ref TEXT NOT NULL CHECK(length(provenance_ref) BETWEEN 12 AND 28 AND substr(provenance_ref,1,4)='src-' AND substr(provenance_ref,5) NOT GLOB '*[^a-z]*'),
  actor_ref TEXT NOT NULL CHECK(length(actor_ref) BETWEEN 14 AND 54 AND substr(actor_ref,1,6)='actor-' AND substr(actor_ref,7) NOT GLOB '*[^a-z]*'),
  recorded_at INTEGER NOT NULL CHECK(typeof(recorded_at)='integer' AND recorded_at>=0),
  PRIMARY KEY (slug,field,scope,value_sha256)
);
