# Configuration

The [operator settings guide](docs/SETTINGS.md) covers controls editable without restart. Connection addresses, keys and runtime secrets stay in deployment configuration.

The service reads environment variables. The test renderer maps the `infralynx-test-config` Secret to the app and keeps the upstream credentials separate. Production configuration compatibility remains incomplete. Python configuration files are never evaluated.

| Variable | Meaning |
|---|---|
| ADMIN_USERNAME | Defaults to admin |
| OIDC_CLIENT_SECRET | Read from a deployment secret for OpenID Connect. See [sign-in](docs/SIGN_IN.md) |
| ADMIN_PASSWORD | Required, 16 or more characters |
| API_TOKEN | Required write credential, at least 32 characters |
| READ_TOKEN | Optional distinct read-only credential, at least 32 characters |
| PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD | Standard node-postgres settings. Use a dedicated database. PGDATABASE or DATABASE_URL is required |
| DATABASE_URL | Alternative PostgreSQL connection string |
| REDIS_HOST, REDIS_PASSWORD | Valkey or Redis service host and credential |
| REDIS_URL | Alternative Redis connection URL. Use a dedicated cache |
| PUBLIC_URL | Absolute HTTP(S) origin for API links. Defaults to http://127.0.0.1:3000 |
| INTERNAL_URL | Optional allowlisted in-cluster origin. Exact Host matches use that origin in API links |
| HOST, PORT | Listen address and port. Defaults to 0.0.0.0 and 3000 |
| COOKIE_SECURE | Defaults to true. The isolated HTTP test service sets false |
| ENFORCE_GLOBAL_UNIQUE | Set true to enforce uniqueness in global IP and prefix tables. VRFs also honor their own flag |

Use different values for each credential. Session cookies are HttpOnly, SameSite Lax. Sessions expire after 12 hours or a password change. Repeated failed logins are limited by source IP. API callers send an Authorization header using Token or Bearer with the configured credential. Cookie writes must include `X-Requested-With: XMLHttpRequest`. The test application does not offer account provisioning or per-object access policies.

## Device type imports

The UI accepts pasted YAML or an uploaded file. A library API request is a JSON object containing `yaml` as a string, and `dry_run` as a required boolean. Send it to `/api/dcim/device-types/import/`. Set `format` to `infralynx` for the native device form instead of the stricter community schema. The equivalent paths for rack types, module types and module bay types use the corresponding library schemas. Download named component data from `/api/dcim/device-types/{id}/export/`. The YAML payload is limited to 2 MiB and the JSON body to 4 MiB. Collection bulk operations accept up to 1,000 objects. A duplicate or invalid member aborts the transaction.

See [library validation and fixtures](docs/LIBRARY.md) and [UI workflows](docs/VISUAL.md).
