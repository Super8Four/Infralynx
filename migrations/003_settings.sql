-- Store only explicit, non-secret application preferences. Environment defaults
-- stay in the process. The singleton row serializes all settings patches.
CREATE TABLE IF NOT EXISTS infralynx.settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    jsonb_typeof(overrides) = 'object' AND
    overrides - ARRAY[
      'BANNER_TOP','BANNER_BOTTOM','BANNER_LOGIN','PAGINATE_COUNT','MAX_PAGE_SIZE',
      'TIME_ZONE','DATE_FORMAT','MAINTENANCE_MODE','SESSION_COOKIE_AGE','ENFORCE_GLOBAL_UNIQUE'
    ]::text[] = '{}'::jsonb
  )
);
INSERT INTO infralynx.settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
