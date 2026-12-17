-- Per-principal layout persists across devices, sessions and image upgrades.
CREATE TABLE infralynx.dashboards (
    principal_id integer PRIMARY KEY REFERENCES infralynx.principals(id) ON DELETE CASCADE,
    layout jsonb NOT NULL CHECK (jsonb_typeof(layout)='array'),
    config jsonb NOT NULL CHECK (jsonb_typeof(config)='object'),
    updated_at timestamptz NOT NULL DEFAULT now()
);
