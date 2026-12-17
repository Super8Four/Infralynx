# Application settings

Open **Settings** in the sidebar. Display, Inventory, Branching, Sessions, Banners and Sign-in method each have a page. [Registries](REGISTRIES.md) manages IPAM records in the selected inventory. [Device library](DEVICE_REPOS.md) manages shared definition catalogs. The other pages manage shared configuration.

The operator can read and update 19 controls through `GET` and `PATCH /api/settings/`. Send a JSON object containing only the changed keys. GET includes a read-only `timeZones` array. The picker can be filtered by city or region. Choose a listed value, check the preview and save. A successful patch returns the full effective settings. The service checks the merged values under a PostgreSQL row lock, so competing edits to different keys are preserved. A failed patch saves nothing.

| Control | Default | Accepted values and effect |
| --- | --- | --- |
| `PAGINATE_COUNT` | 50 | Integer from 1 to 1,000, up to the current maximum. Sets the default size of paged results. |
| `MAX_PAGE_SIZE` | 1,000 | Integer from 1 to 1,000. Lower `PAGINATE_COUNT` in the same patch when needed. |
| `BANNER_LOGIN` | Empty | Plain text visible before sign-in. Keep private information out of this field. |
| `BANNER_TOP`, `BANNER_BOTTOM` | Empty | Plain text visible to authenticated users. |
| `MAINTENANCE_MODE` | False | Blocks inventory writes. The operator can still change settings to restore service. |
| `TIME_ZONE` | UTC | Choose a case-sensitive value from the timeZones list. Timestamps use that zone in the UI. |
| `BRANCHING_ENABLED` | True | Show the branch graph and enable isolated inventory operations. Disabling it preserves snapshots. |
| `BRANCH_MAX_DEPTH` | 6 | From 1 to 12. Applies to new forks. |
| `AUTH_MODE` | local | Local sign-in or an additional external provider, either ad or oidc. |
| `AD_URL`, `AD_DOMAIN`, `AD_USERS` | Empty | LDAPS endpoint, DNS domain and allowed usernames. |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_SUBJECTS` | Empty | HTTPS issuer, client ID and approved subject identifiers. |
| `DATE_FORMAT` | `YYYY-MM-DD` | Also accepts `MM/DD/YYYY` or `DD/MM/YYYY`. API timestamps remain unchanged. |
| `SESSION_COOKIE_AGE` | 43,200 seconds | Integer from 300 to 2,592,000. Controls the server-side lifetime of new browser sessions. Existing sessions retain their expiry. |
| `ENFORCE_GLOBAL_UNIQUE` | True only when the environment variable equals `true` | Checks subsequent global prefix and IP address writes. Existing duplicates remain. Each VRF retains its own setting. |

Banner text accepts tabs and line breaks, with a maximum of 2,000 UTF-16 code units per banner. Use JSON booleans and numbers. Unknown keys, empty patches, invalid values and conflicting page sizes return HTTP 400. Read-only accounts receive HTTP 403 on the operator endpoint.

For example, send this body to `PATCH /api/settings/` to reduce both page sizes.

```json
{"PAGINATE_COUNT": 20, "MAX_PAGE_SIZE": 40}
```

The browser reads `GET /api/preferences/`. Anonymous requests receive the login banner and authentication mode. Authenticated users also receive the other banners, branching availability, maintenance state, page controls, display time zone and date format. Treat all banners as public-facing text. Never enter credentials in them.

Migration `003_settings.sql` creates one row in `infralynx.settings`. It stores explicit overrides, the last operator name and the update time. Directory and SSO connection metadata are operator-only. See [sign-in options](SIGN_IN.md) and [branching](BRANCHING.md). Credentials and database connections remain in [deployment configuration](../CONFIGURATION.md). Reverting a change requires another patch with the previous values. There is no settings revision history or reset-to-environment operation.

Registry records have their own [Settings page](REGISTRIES.md). The values live in the IPAM inventory, separate from the 19 scalar and list controls.

## Reference coverage

[The source inventory](inventory/settings.json) classifies all 123 NetBox v4.7.7 entries prefixed with `setting:` in [the feature inventory](inventory/features.jsonl). They include 97 static keys, 24 configuration parameters and the `SOCIAL_AUTH_*` and `SWIFT_*` families. Nine entries have live equivalents, five map partly to deployment configuration, 31 describe fixed behavior and 78 are unsupported. The inventory records each source file and line. These dispositions describe coverage, without implying behavior matches in every detail.

`LOGIN_TIMEOUT` maps to `SESSION_COOKIE_AGE`. `DATE_FORMAT` is an Infralynx display preference. Structured defaults such as `DEFAULT_DASHBOARD`, custom validators, remote group synchronization and arbitrary plugin configuration cannot be edited through this endpoint. The reference defaults global IP uniqueness to true. Infralynx keeps the deployment's current default until an explicit override is saved.

