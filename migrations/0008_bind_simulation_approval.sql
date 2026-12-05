-- Bind synthetic journal rows to the exact independent approval; old rows remain ineligible.
ALTER TABLE admin_link_blob_simulations ADD COLUMN approval_digest TEXT CHECK(approval_digest IS NULL OR (length(approval_digest)=64 AND approval_digest NOT GLOB '*[^a-f0-9]*'));
ALTER TABLE admin_link_stage_simulations ADD COLUMN approval_digest TEXT CHECK(approval_digest IS NULL OR (length(approval_digest)=64 AND approval_digest NOT GLOB '*[^a-f0-9]*'));
