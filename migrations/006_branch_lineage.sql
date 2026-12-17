-- IDs and names are frozen at fork time. They intentionally have no cascading
-- foreign key, so removing a parent cannot orphan its child's inventory or history.
CREATE FUNCTION infralynx.branch_change_count(jsonb,jsonb)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog
AS $$
  SELECT count(*)::integer
  FROM jsonb_array_elements($1->'rows') AS a(item)
  FULL JOIN jsonb_array_elements($2->'rows') AS b(item)
    ON a.item->>'path' = b.item->>'path' AND a.item->>'id' = b.item->>'id'
  WHERE a.item->'data' IS DISTINCT FROM b.item->'data'
     OR a.item->'metadata' IS DISTINCT FROM b.item->'metadata'
$$;

ALTER TABLE infralynx.branches
  ADD COLUMN parent_id integer,
  ADD COLUMN parent_name text,
  ADD COLUMN depth smallint NOT NULL DEFAULT 1 CHECK (depth BETWEEN 1 AND 12),
  ADD CONSTRAINT branch_lineage CHECK (
    (depth = 1 AND parent_id IS NULL AND parent_name IS NULL)
    OR (depth > 1 AND parent_id IS NOT NULL AND parent_id > 0 AND parent_id < id
        AND parent_name IS NOT NULL AND length(parent_name) BETWEEN 1 AND 100)
  ),
  ADD COLUMN change_count integer GENERATED ALWAYS AS (
    CASE WHEN status = 'merged'
      THEN infralynx.branch_change_count(undo_before,undo_after)
      ELSE infralynx.branch_change_count(base,snapshot)
    END
  ) STORED;
CREATE INDEX branch_children ON infralynx.branches (parent_id) WHERE parent_id IS NOT NULL;
