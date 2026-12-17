-- Record account timestamps separately from credentials. Secrets are exclusively
-- supplied at runtime. Disabling a token also hides that principal from the API.
CREATE TABLE IF NOT EXISTS infralynx.principals (
  id smallint PRIMARY KEY CHECK (id IN (1, 2)),
  username text NOT NULL,
  date_joined timestamptz NOT NULL DEFAULT now(),
  last_login timestamptz
);
CREATE INDEX IF NOT EXISTS changes_by_request ON infralynx.changes (request_id);
