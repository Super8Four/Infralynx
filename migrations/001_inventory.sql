-- A separate schema. No statement edits the upstream tables.
CREATE SCHEMA IF NOT EXISTS infralynx;
CREATE TABLE IF NOT EXISTS infralynx.objects (
  path text NOT NULL, id bigint NOT NULL CHECK (id BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'),
  metadata jsonb NOT NULL DEFAULT '{}',
  created timestamptz NOT NULL, last_updated timestamptz NOT NULL,
  PRIMARY KEY (path,id)
);
CREATE TABLE IF NOT EXISTS infralynx.sequences (
  path text PRIMARY KEY, last_id bigint NOT NULL CHECK(last_id > 0)
);
CREATE TABLE IF NOT EXISTS infralynx.changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('create','update','delete')),
  actor text NOT NULL, request_id uuid NOT NULL, path text NOT NULL, object_id bigint NOT NULL,
  time timestamptz NOT NULL DEFAULT now(), before_data jsonb, after_data jsonb
);
CREATE INDEX IF NOT EXISTS changes_by_object ON infralynx.changes(path,object_id,time DESC);
CREATE UNIQUE INDEX IF NOT EXISTS manufacturer_slug ON infralynx.objects ((data->>'slug')) WHERE path='dcim/manufacturers';
CREATE UNIQUE INDEX IF NOT EXISTS manufacturer_name ON infralynx.objects ((data->>'name')) WHERE path='dcim/manufacturers';
CREATE UNIQUE INDEX IF NOT EXISTS device_type_slug ON infralynx.objects ((data->>'manufacturer'),(data->>'slug')) WHERE path='dcim/device-types';
CREATE UNIQUE INDEX IF NOT EXISTS device_type_model ON infralynx.objects ((data->>'manufacturer'),(data->>'model')) WHERE path='dcim/device-types';
