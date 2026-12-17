-- This records which defaults have been considered, independent of the
-- operator's inventory. A rename or deletion must survive a later restart.
CREATE TABLE infralynx.registry_defaults (
    slug text PRIMARY KEY,
    considered_at timestamptz NOT NULL DEFAULT now()
);
