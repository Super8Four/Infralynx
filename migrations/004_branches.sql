-- Branch bodies contain only the catalog-backed inventory. Accounts, credentials,
-- settings and main change history are kept outside the snapshot.
CREATE TABLE IF NOT EXISTS infralynx.branches (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  schema_id text NOT NULL UNIQUE CHECK (schema_id ~ '^[a-z0-9]{8}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','merged')),
  owner text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  last_updated timestamptz NOT NULL DEFAULT now(),
  last_sync timestamptz,
  merged_time timestamptz,
  base jsonb NOT NULL CHECK (jsonb_typeof(base) = 'object'),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  undo_before jsonb,
  undo_after jsonb,
  CHECK (
    (status='ready' AND merged_time IS NULL AND undo_before IS NULL AND undo_after IS NULL)
    OR (status='merged' AND merged_time IS NOT NULL AND undo_before IS NOT NULL AND undo_after IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS branch_name ON infralynx.branches (lower(name));
-- Initialize high-water marks for inventories imported without sequence metadata.
INSERT INTO infralynx.sequences AS s (path,last_id)
  SELECT path,max(id) FROM infralynx.objects GROUP BY path
  ON CONFLICT (path) DO UPDATE SET last_id=GREATEST(s.last_id,excluded.last_id);
