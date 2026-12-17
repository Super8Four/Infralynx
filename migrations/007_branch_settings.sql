-- The initial rollout's acceptance test explicitly saved false. Enable
-- branches once during this upgrade. Subsequent operator edits are preserved.
ALTER TABLE infralynx.settings DROP CONSTRAINT settings_overrides_check,
  ADD CONSTRAINT settings_overrides_check CHECK (
    jsonb_typeof(overrides) = 'object' AND
    overrides - ARRAY[
      'BANNER_TOP','BANNER_BOTTOM','BANNER_LOGIN','PAGINATE_COUNT','MAX_PAGE_SIZE',
      'TIME_ZONE','DATE_FORMAT','MAINTENANCE_MODE','SESSION_COOKIE_AGE','ENFORCE_GLOBAL_UNIQUE',
      'BRANCHING_ENABLED','BRANCH_MAX_DEPTH','AUTH_MODE','AD_URL','AD_DOMAIN','AD_USERS',
      'OIDC_ISSUER','OIDC_CLIENT_ID','OIDC_SUBJECTS'
    ]::text[] = '{}'::jsonb
  );
UPDATE infralynx.settings SET overrides=overrides-'BRANCHING_ENABLED'
WHERE id=1 AND overrides->'BRANCHING_ENABLED'='false'::jsonb;
