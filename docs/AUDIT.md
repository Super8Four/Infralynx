# Independent implementation audit

## Migration 005 follow-up

This pass reviewed the source, test definitions and written instructions for settings, external sign-in and branching. It did not contact a cluster, directory or identity provider. The earlier review below describes a prior build.

| Area | Current evidence and remaining checks |
| --- | --- |
| Identity | Migration 005 reserves principal IDs 1 and 2 and stores a distinct key for each external provider, authority and subject. External sessions receive read-only access. The server compares the authentication epoch and current allowlist on each session lookup. Provider fixtures cover LDAPS options and simulated binds, signed ID tokens, issuer, audience, nonce and state checks. A real TLS directory bind, identity provider redirect, browser callback and provider revocation remain unverified. |
| HTTP sign-in | The home test origin cannot use external sign-in. The reviewed login form disabled directory use on HTTP while the SSO link could navigate into a JSON 503 response. Allow local recovery and verify the browser presents a clear HTTPS requirement for both methods. Never use real provider credentials in this HTTP environment. |
| Configuration | The service has 18 mutable controls and returns the supported time zone list on GET only. Anonymous preferences contain the login banner and authentication mode. Authenticated preferences include the branching flag. The older ten-control settings guide and previous preference descriptions need reconciliation with the current routes. |
| Inventory isolation | The browser scopes selection per user and tab and checks that the stored selection still matches before sending inventory requests. Server-side selection requires an operator, rejects unrelated routes and loads a ready branch under the transaction boundary. Tests cover stale selections, reference conflicts, rollback, overlapping edits and branch-specific exports. The in-memory SQL fixtures cannot establish database isolation under real concurrent writes. |
| Preview and commit | The server computes a fresh plan on commit. A new, nonconflicting edit can enter the commit after a preview. Review the committed change list and coordinate simultaneous writers until a preview revision check is available. A branch deletion permanently removes its undo snapshots. |

Before broader use, verify the migration against a copy of an existing test database, retained local sign-in, allowlist changes, the enabled and disabled branch states, and branch workflows across two browser sessions. Check the latest deployment evidence before relying on these paths.

Reviewed on 2026-12-15 against the v4.7.7 checkout. The review covered the available source, manifests and test code. Subsequent deployments and code changes require their own verification. **Release decision is to keep Infralynx restricted to synthetic test data.**

## Checks performed

- Examined the original Django base model, authentication, tokens, user model, IPAM serializers, interface constraints and pagination directly. Compared the TypeScript transaction boundary, domain validation, serialization, authentication, UI imports, container build, manifest renderer and comparison tooling.
- Re-ran `node --test tests/*.test.ts` in the workspace. At this review checkpoint 56 tests passed, none failed or skipped. `node_modules/.bin/tsc.cmd --noEmit` exited successfully. These checks started no app server or database. The UI tests use an isolated DOM and supplied responses.
- Inspected the full-library round-trip log. It records successful re-export of 17,758 device, 2,132 module, 155 rack and six module-bay records. Each case uses a fresh inventory. Stable second export cannot detect fields lost during the first import. The check does not prove inter-file deduplication, existing-data compatibility, image transfer or PostgreSQL performance.
- Ran independent in-memory probes. Initially the model accepted an empty array as a manufacturer ID, an address referencing a nonexistent interface and a prefix referencing a nonexistent site. Repeated all three probes after the validation patch and observed field errors for all three. The source rule for paired IDs is in `netbox/netbox/models/__init__.py`, in `BaseModel.clean`.

## Findings sent to the implementer

| Area | Observation | Required verification |
| --- | --- | --- |
| Reference container | The first upstream rollout log shows a permission error opening the startup script. The transfer uses a restrictive umask. Non-root containers need access to entry points, bundled dependencies, migrations and static files. | Confirm startup, actual HTTP requests and a browser-rendered asset from each new image. |
| Reference sign-in | The reference bootstrap initially used an absent `is_staff` field and initialized v1 tokens through `plaintext`. The upstream model generates a different token when `token` is absent. | Check the current bootstrap against `users/models/users.py` and `users/models/tokens.py`, then verify the real API token and browser session. |
| Comparison job | Reviewed the image tag argument, DNS-safe Job, container and hostname values, and the race between creating a Job and waiting for its Pod. | Server-validate the rendered resources. Record the two comparison exit statuses separately from application readiness. |
| Address allocation | The initial endpoint allowed a mask shorter than the parent network. The pinned `AvailableIPRequestSerializer` requires a mask at least as long as the parent. | Reject a /16 request inside a /24 without consuming an address. |
| Relationship validation | The three probes now fail closed. A generic relation map cannot prove all permitted object types or model-specific deletion behavior. | Test invalid type and ID combinations, cross-scope updates, deletion, reassignment and rollback against the original. |

The follow-up source inspection confirmed explicit file permissions and ownership in both image definitions, removal of the absent user field, token construction via the model's token argument, forwarding the verification tag, streaming Job logs directly and the parent-mask check. The comparison job name must be a valid DNS label. Use a short lowercase image tag containing only letters, digits and hyphens unless the renderer sanitizes it. These source corrections still require execution evidence.

## Remaining replacement risks

1. **Durable data.** PostgreSQL stores a separate JSONB inventory, sequences and change records. Existing Django tables, foreign keys, content types and migrations are not directly supported. No verified lossless migration or production rollback was observed.
2. **Identity.** Static configuration for an administrator and tokens does not implement object permissions, dynamic users, expiry, source-IP constraints, LDAP or SSO. The reference code is in `netbox/netbox/api/authentication.py`. The test deployment uses HTTP with private services. Keep real credentials and customer data out of it.
3. **Capacity and concurrency.** Each inventory transaction reads every object and every writer takes the same advisory lock. The implementation can serialize conflicting allocations in one database, but the memory and latency costs grow with all stored objects, even on narrow list requests. Measure representative loads and simultaneous writers before any operational use.
4. **Behavior.** An OpenAPI request schema alone cannot reproduce Django model hooks, dynamic custom fields, cable tracing, module installation, job queues, reports, GraphQL, plugins and webhooks. Counters, generic filters and computed values need behavior-specific evidence. A route present in the catalog does not establish parity.
5. **User experience.** The browser uses client-side rendering and a generic form builder. Exact copies of CSS and fonts do not verify matching page composition, interactions, localization or accessibility. Review source and target screenshots with equivalent data.

The app image and the upstream test oracle are separate. Python in the oracle is appropriate for comparison only. The K3s manifests use ClusterIP, an isolated namespace and disabled pod service-account token mounts. The operator still uses the Pi's administrative client for provisioning. These checks do not certify cluster policy enforcement, isolation under failure or restoration.

This point-in-time review did not connect to a cluster. Use the latest root test report and deployment evidence for later runs, final counts and issue resolution.
