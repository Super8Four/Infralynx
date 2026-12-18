# Architecture

Infralynx is an independent TypeScript test implementation. The upstream Python checkout and the isolated Django oracle are comparison inputs. The runtime image contains the compiled Node implementation, its PostgreSQL migrations and web assets.

## HTTP and data flow

1. Fastify serves the static Tabler assets and shell in `src/ui.ts`. Browser modules compiled from `client/*.ts` to `public/*.js` request the authenticated catalog, render forms, and call the same collection URLs as API clients. There is no build-time or server-side dependency on the upstream checkout.
2. `src/main.ts` handles cookie sessions and API credentials. Valkey stores expiring session keys and login attempt counters. Cookie writes require a same-origin AJAX header. There is no CORS grant. `PUBLIC_URL` controls generated absolute links. Proxy-derived host and forwarding headers do not establish identity.
3. `src/api.ts` resolves a resource from `src/catalog.json`. The generator reads the v4.7.7 OpenAPI request/response pairs, labels and relations, excludes selected sensitive resources and requires manual review on version changes. A catalog entry establishes a schema, not full model parity.
4. PostgreSQL supplies a snapshot to `Inventory`. Field conversion and validation precede cross-object validation. Template materialization runs on device creation. Changes, monotonic per-collection IDs and audit rows are written in one transaction. All writers acquire one transaction-scoped advisory lock before reading, including available IP assignment. Errors and previews roll back. Readers use repeatable-read snapshots.
5. `src/serialize.ts` derives display values, selected fields, related brief records and counts. `src/ipam.ts` uses big integers for IPv6 arithmetic and interval jumps across populated ranges. Serialized IDs use safe JavaScript integers. Unsupported ID widths are rejected.
6. The library path validates YAML against the pinned JSON schemas and cross-component constraints, creates or resolves related names, then creates inventory rows and port mappings. Named forward links are resolved after template creation. The original availability flags are metadata. Image files are outside this importer.

## Limits of this architecture

The current store reads all inventory objects for each operation. Large inventories require selective queries, relational constraints and representative load tests before rollout. Every writer takes the same lock. A slow request can delay unrelated writes. The schema deliberately lives under `infralynx` in a dedicated database. No migration from existing Django tables is approved. The initial target has neither a background queue nor a plugin runtime.

## Trust and recovery

Inventory, sessions, tokens and change history are sensitive. Keep the test Service private, use only synthetic data and restrict shell access to the operator. Kubernetes Secrets are created on the Pi, not embedded in YAML. The Pod has no service account token. Administrative operations run through the Pi client. The namespace NetworkPolicy allows same-namespace ingress. Enforcement depends on the cluster network implementation. No controller, node setting or cluster-wide RBAC binding is installed.

A failed migration rolls back. A failed service rollout must leave the database volume and secrets intact. Preserve a verified backup before changes. See [installation and recovery](INSTALL.md) for the scoped operations. See [independent audit](docs/AUDIT.md) for the release risks.

## Where a change belongs

| Concern | Implementation and verification |
|---|---|
| Access and sessions | `src/main.ts` authenticates cookies and API headers through `src/auth.ts`. Only the configured operator can change settings. Valkey holds revocable sessions and per-source login counters. |
| Per-request policy | `src/settings.ts` validates changes under a PostgreSQL row lock. `src/request-policy.ts` freezes the current paging limits and uniqueness switch for the asynchronous request chain. No request rewrites process environment variables. |
| API dispatch | `src/api.ts` distinguishes discovery, projections and custom actions from ordinary mutations. `src/core.ts` and `src/topology.ts` implement independent read models. `src/openapi.ts` describes available operations. Test route matching with `node tools/api-coverage.ts`. |
| Inventory | `src/database.ts` encloses the snapshot, validation, mutation, change log and sequence updates in one transaction. `src/inventory.ts` owns relationships. `src/validate.ts` validates domain constraints. `src/serialize.ts` projects records for callers. |
| Device definitions | `tools/bundle-library.ts` builds read-only compressed files. `src/library/browse.ts` locates YAML. `src/importer.ts` processes the caller's explicit dry run or commit. |
| Frontend | `client/app.ts` dispatches routes. `client/common.ts` escapes template interpolation. The sidebar uses `client/icons.ts`, `tools/brand.ts` generates the [profile and wordmark](docs/BRAND.md) as static SVGs, and `public/palette.css` defines the palette. |
| Deployment | `tools/pi.ts` stages an allowlisted archive. `deploy/render.ts` generates isolated manifests. `deploy/pi.ts` validates, builds, imports and checks the app. `deploy/browser.ts` runs a separate Chromium job. |

New operations require a working handler, validation, a corresponding OpenAPI definition, tests for both allowed and rejected requests, and an entry in the coverage records. A dispatch match only proves that a request reaches code. Consult the [API guide](docs/API.md) and [test report](TEST_REPORT.md) before assuming compatible behavior.
