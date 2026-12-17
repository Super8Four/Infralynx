# Infralynx API

Use the isolated `infralynx-test` deployment with synthetic records. This build implements part of NetBox Community 4.7.7. It has its own storage and authentication model. Keep production data and credentials out of this test environment.

## Start with a read

Sign in and open [the API explorer](http://127.0.0.1:8300/api/schema/swagger-ui/) during the approved home-LAN access window, or use the same path through the [SSH tunnel](../INSTALL.md). The explorer can send authenticated GET requests. The machine-readable OpenAPI 3.1 document is at `GET /api/schema/`. Use trailing slashes as shown. A missing slash on an API request causes an HTTP 301 redirect, which may change a write request into a GET.

For a Node 24 TypeScript client, set `INFRALYNX_READ_TOKEN` through the test client's secret manager. The example assumes the local SSH tunnel from the installation guide. It prints only the number of matching records.

```ts
const token = process.env.INFRALYNX_READ_TOKEN
if (!token) throw new Error("Missing test reader token")
const base = new URL("http://127.0.0.1:8301/")
const url = new URL("/api/dcim/manufacturers/", base)
url.search = new URLSearchParams({
  q: "Example", fields: "id,name,slug", limit: "10"
}).toString()
const response = await fetch(url, {
  headers: { Authorization: "Token " + token },
  redirect: "error",
  signal: AbortSignal.timeout(15000)
})
if (!response.ok) throw new Error("Infralynx returned HTTP " + response.status)
const page = await response.json()
console.log(page.count)
```

The private LAN forward uses plain HTTP. Prefer the tunnel for credentials. Generated links use a configured server origin, which may differ from the tunnel. Check the origin before following links. To keep traffic in the tunnel, copy only the path and query of an expected API link to the trusted local base. Never forward authorization headers to arbitrary links.

## Identity and discovery

| Endpoint | Behavior |
| --- | --- |
| `GET /health/ready` | Public. Checks PostgreSQL and the session cache. Returns 200 when ready or 503 when unavailable. |
| `GET /api/` and `GET /api/{app}/` | Directory of application and collection links. The plugins directory is empty. |
| `GET /api/status/` | Hostname, runtime versions and application names. |
| `GET /api/auth/check/` | Current username and a Boolean `write` flag. An absent session and absent token return 401 here. |
| `GET /api/authentication-check/` | Current user record, including identity and login timestamps. |
| `GET /api/catalog/` | The mutable collections, fields, relationships, choices and operation IDs. Computed views are separate. |
| `OPTIONS /api/{app}/{collection}/` | A writer receives field metadata under `actions.POST`. A reader receives an empty actions object. On an action URL, OPTIONS can describe the parent collection. Use the schema for the action's body. |
| `GET /api/search/?q=example&limit=10` | Searches inventory labels, slugs, descriptions, serials and asset tags. Returns a results array without a page count. |

- API calls accept either `Authorization: Bearer <token>` or `Authorization: Token <token>`. The configured token determines the permissions. Both schemes work for either role. An authorization header takes precedence over the cookie. Missing or invalid credentials generally return 403.
- Browser login uses `POST /login/` with a JSON username and password. Login, logout and cookie-authenticated writes require `X-Requested-With: XMLHttpRequest`. Cross-site writes with a session are rejected. The HTTP-only `sessionid` cookie uses SameSite Lax. The initial session lifetime is 12 hours and operators can configure it. `POST /logout/` revokes the session and clears the cookie. More than 12 login attempts from an IP within five minutes trigger 429. Successful login clears the counter.
- The operator can write inventory and read change snapshots. The optional reader can read inventory but cannot write or read change snapshots. This build has two configured roles and no NetBox object-level permission engine. Avoid storing secrets in descriptions, custom fields or imported YAML. Changes can retain prior values.
- Treat cookies and tokens as credentials. Keep them out of source, query strings, logs, screenshots and saved request examples.

## Dashboard, address space and branches

- `GET /api/extras/dashboard/` returns layout and config for the current user. Operators can PUT an array of widgets and a name, for example `{"layout":["Address space","IPAM"],"config":{"name":"Operations"}}`.
- `GET /api/ipam/map/` accepts aggregate, prefix, range and vrf identifiers. Choose at most one prefix or range. The server groups addresses into up to 256 cells. Totals are decimal strings for exact IPv6 representation. Usage counts explicitly recorded, distinct addresses. Free cells still require allocation validation.
- [Branching](BRANCHING.md) covers snapshots, change previews, headers and nested branches. [Sign-in](SIGN_IN.md) covers identity configuration and local recovery.

## Preferences and settings

`GET /api/preferences/` is public. Anonymous visitors receive `BANNER_LOGIN` and `AUTH_MODE`. Use that banner for information safe to display before sign-in. A valid browser session or API token adds `BRANCHING_ENABLED`, `BANNER_TOP`, `BANNER_BOTTOM`, `TIME_ZONE`, `DATE_FORMAT`, `MAINTENANCE_MODE`, `PAGINATE_COUNT` and `MAX_PAGE_SIZE`. The response omits the session lifetime and global uniqueness setting. Treat all banner content as plain text.

`GET /api/settings/` and `PATCH /api/settings/` require an operator. Both return the 19 settings documented in [Settings](SETTINGS.md). GET also provides a read-only timeZones list. An unauthenticated request or a read-only token receives 403. PATCH accepts a JSON object with one or more supported keys. Send only the keys you intend to change. For example, `{"PAGINATE_COUNT":25}` changes the default for everyone if the maximum permits it. An invalid value or unknown key returns 400. Cookie-authenticated PATCH requests require the same browser header as other writes.

| Key | Accepted value |
| --- | --- |
| `PAGINATE_COUNT` | Integer from 1 to 1,000, at most the configured maximum. Initial value 50. |
| `MAX_PAGE_SIZE` | Integer from 1 to 1,000, at least the default page size. Initial value 1,000. |
| `BANNER_LOGIN`, `BANNER_TOP`, `BANNER_BOTTOM` | Plain text up to 2,000 UTF-16 code units per banner. An empty string clears the banner. |
| `TIME_ZONE` | Select an exact entry from timeZones. Initial value `UTC`. |
| `DATE_FORMAT` | One of `YYYY-MM-DD`, `MM/DD/YYYY` or `DD/MM/YYYY`. |
| `MAINTENANCE_MODE` | When true, inventory writes return 503. Reads and operator settings edits remain available. |
| `SESSION_COOKIE_AGE` | Integer from 300 to 2,592,000 seconds. Initial value 43,200. |
| `ENFORCE_GLOBAL_UNIQUE` | Boolean uniqueness policy for prefixes and IP addresses outside a VRF. Each VRF uses its own policy. |

The server checks the effective page sizes together, including values omitted from a patch. To lower the maximum below the old default, include a compatible default in the same request. OpenAPI captures field ranges. The server also checks the relationship between the fields and validates time zone names.

## Inventory workflow

The following examples use synthetic records. When reproducing them, use the actual IDs returned by your test deployment.

1. Check `GET /api/dcim/manufacturers/?slug=example`. If no record exists, an operator can send `POST /api/dcim/manufacturers/` with `{"name":"Example","slug":"example"}` and JSON content type. Expect 201 and an object with an ID.
2. Send `POST /api/dcim/device-types/` with `{"manufacturer":{"slug":"example"},"model":"EX-1","slug":"example-ex-1"}`. A relation can take a positive numeric ID or an attribute map matching exactly one record. Some integer arrays require IDs. Responses can expand related objects to brief records.
3. Inspect `GET /api/dcim/device-types/?manufacturer=example&fields=id,model,manufacturer`. To filter by ID use `manufacturer_id`. Some choice fields return an object with `value` and `label`. Send the scalar value on writes.
4. To update one test record, send `PATCH /api/dcim/device-types/{id}/` with `{"description":"Lab unit"}`. Read the same detail endpoint to confirm the change. For auditing, filter `/api/core/object-changes/` by `changed_object_type=dcim.devicetype` and `changed_object_id`.

| Method | Collection | Detail at `/{id}/` |
| --- | --- | --- |
| GET | Page with `count`, `next`, `previous` and `results` | One record |
| POST | One object or an array. Returns 201 in the corresponding shape. | Unsupported |
| PUT | Array of objects with `id` and required fields | Object with required fields |
| PATCH | Array of objects with `id` and changed fields | Object with changed fields |
| DELETE | Array of objects containing `id` | No body required |

PUT and PATCH return 200. PUT requires the mandatory fields and preserves omitted optional values. Successful deletion returns 204. A bulk request accepts 1 to 1,000 objects and runs in a single transaction. An invalid member rolls back the request. JSON request bodies have a 4 MiB limit. Send JSON for writes. The current validator can ignore unknown and read-only keys. Verify persisted values with a read, particularly when porting a client.

### Paging and filtering

- Inventory lists use `PAGINATE_COUNT` by default. A limit of zero or a limit above `MAX_PAGE_SIZE` selects the configured maximum. Use `offset` for conventional paging. A comma-separated `ordering` value accepts a leading minus for descending fields.
- Use `start=0` for inclusive ID cursor paging. Omit both `offset` and `ordering`. Count and previous become null. Follow the next link until it is null. A final full page may be followed by an empty page.
- Use `brief=1`, `fields=id,name` or `omit=comments` for projections. The server applies fields first, then omit, then brief. Exact filters can be repeated. Most repeated filters match any supplied value. Repeated tags require all supplied tags.
- Examples include `name__ic=lab` for case-insensitive containment, `id__gte=10` for a lower bound and `parent=192.0.2.0/24` on IP addresses. Some unsupported filters are silently ignored. Check returned IDs and field values before using a filtered result for updates.

## Computed views

The following list endpoints are read-only and support numeric detail IDs. They use the same page envelope as inventory lists.

| Endpoint | Scope and filters |
| --- | --- |
| `/api/core/object-types/` | Catalog-derived types. Filter by `app_label`, `model` or `q`. IDs follow catalog order and can change across builds. |
| `/api/core/object-changes/` | Operator only. Filters include `action`, `user_name`, `request_id`, `changed_object_type` and `changed_object_id`. Results include before and after snapshots. One write transaction can produce multiple changes sharing a request ID. |
| `/api/users/users/` | Filter by username. Operators see the active configured principals. Readers see only themselves. Group and permission arrays are empty. |
| `/api/dcim/cable-terminations/` | Derived cable ends with numeric cable IDs, optional connector positions and brief termination objects. Filter by cable, cable end, termination type or termination ID. Treat computed IDs as local to this deployment. |

`GET /api/dcim/connected-device/?peer_device=leaf01&peer_interface=eth0` returns a single device reached from the named interface. Both names are mandatory. An ambiguous or absent device, missing interface or unresolved path returns 404. This lookup does not expose a full trace or paths API.

## Allocating resources

For a parent record, use GET to inspect available resources. The response is an unpaginated array. POST to the same URL with an object or an array to allocate one or more resources. The server chooses available values inside the write transaction. A prior GET provides no reservation. A successful POST returns 201. Read the response for the actual assignment.

| Parent path under `/api/ipam/` | Action | Example JSON body |
| --- | --- | --- |
| `prefixes/{id}/` | `available-ips/` | `{}` |
| `ip-ranges/{id}/` | `available-ips/` | `{"description":"Lab interface"}` |
| `prefixes/{id}/` | `available-prefixes/` | `{"prefix_length":28}` |
| `asn-ranges/{id}/` | `available-asns/` | `{}` |
| `vlan-groups/{id}/` | `available-vlans/` | `{"name":"Lab"}` |

Available-prefixes returns all free CIDR blocks. The other GET actions accept `limit`. Address allocations may specify a prefix length that fits the parent network and address family. Insufficient capacity returns 409. Re-read availability after conflicts or an uncertain transport outcome before attempting another allocation.

## Search the bundled library

Both API roles can read the 20,051 bundled type definitions. Library entries are source files, separate from imported inventory records. Search and detail requests leave inventory unchanged.

1. Request `GET /api/library/?kind=device-types&q=PDUMVR30HVNETLX&limit=25`. The response contains the total match count and a `results` array of metadata. Look for Eaton's Tripp Lite PDUMVR30HVNETLX.
2. Use the returned ID to request `GET /api/library/da3ed0e7e16d5394892bc54db6d5ee22/`. The detail object adds a `yaml` string to the same five fields. The stable 32-character lowercase hexadecimal ID identifies the source path. Inventory records have separate numeric IDs.
3. An operator can preview the definition by sending the unmodified YAML string as the `yaml` field with `dry_run` set to true in a JSON request to `POST /api/dcim/device-types/import/`. Leave the format field out for library definitions. The bundled Eaton example has 28 components. Previewing a definition already present in inventory can trigger a uniqueness error.

| Query parameter | Behavior |
| --- | --- |
| `kind` | Defaults to `device-types`. Also accepts `module-types`, `module-bay-types` and `rack-types`. |
| `q` | Optional case-insensitive search across manufacturer, model and slug. The maximum is 200 characters. |
| `limit` | Positive integer. Defaults to 25 and is capped at 50. Narrow the query when the count exceeds the result length. |

Each result contains `id`, `kind`, `manufacturer`, `model` and `slug`. Module bay types use the source name for model. A missing slug becomes an empty string. Invalid search parameters return 400. Unknown or malformed IDs return 404. An unavailable or damaged library returns 503.

## YAML preview and export

For device types, module types, rack types and module bay types, use the appropriate collection under `/api/dcim/`. Send JSON to the collection's `import/` action. This device type example requests a preview.

```json
{
  "dry_run": true,
  "yaml": "manufacturer: Example\nmodel: EX-2\nslug: example-ex-2\nu_height: 1\nis_full_depth: true\n"
}
```

A preview requires write access, returns 200 and rolls back the transaction. Preview IDs are provisional. Verify the model and component counts. To commit, send the same body with `dry_run` set to false and use the IDs in the 201 response. Fetch `GET /api/dcim/device-types/{id}/export/` for an `application/yaml` attachment. Other supported kinds use `module-types`, `rack-types` and `module-bay-types` in the same paths.

The API accepts up to 2 MiB of UTF-8 YAML inside the JSON body. Library validation is the default. Device types also accept `"format":"infralynx"`. Images are outside this workflow. See [library validation and fixtures](LIBRARY.md).

## Errors and operating limits

Validation failures usually return 400 with field errors or an array. Other failures can include a `detail` string. A missing object returns 404. An unsupported method may return 405, and a reader attempting a write receives 403. A referenced object may block deletion with 409. Oversized bodies and unsupported content types can return 413 and 415. For an internal error, retain the request ID and HTTP status without recording credentials or the request body.

The current inventory transaction loads an inventory snapshot. Pagination bounds the HTTP response, while the database read can still span the full inventory. Writes serialize on a PostgreSQL advisory lock. This build has no demonstrated production capacity or migration compatibility.

## Route coverage against NetBox 4.7.7

The pinned NetBox schema defines 1,256 operations across 322 paths. The [generated coverage report](inventory/api-coverage.json) contains current Infralynx totals and per-operation evidence. Read `summary.apiExcludingHeadAndOptions` for comparable method counts, `summary.byMethod` for HTTP method totals and `summary.apiExcludingHeadAndOptionsByFirstSegment` to locate gaps by application.

| Summary field | Interpretation |
| --- | --- |
| `netbox` | Operations declared in the pinned reference |
| `documented` | Infralynx operations in the selected group |
| `matched` | Both schemas declare the method and normalized path, and the dispatcher recognizes it |
| `unmatchedNetBox` | Upstream operations without a confirmed local match |
| `localOnly` | Infralynx additions, including discovery and YAML actions |
| `routedUndocumented` and `documentedUnreachable` | Discrepancies requiring review between local dispatch and documentation |

The local schema also describes HEAD and OPTIONS methods and service routes outside `/api/`. Including those operations in a raw count inflates the apparent overlap. The report separately counts matched routes with upstream query names or request media types absent from the local schema. Some filters are implemented dynamically. Multipart upload support is incomplete. Examples of missing NetBox functionality include script execution, user and token management, background tasks, configuration rendering, rack elevation and explicit trace endpoints.

### Reproduce the comparison

Use Node 24 with the locked dependencies, the pinned NetBox checkout in `.upstream/netbox` and the bundled archive in `library-data/`. If the archive is missing, build it with `node tools/bundle-library.ts` from the [pinned library checkout](LIBRARY.md). From the repository root, run the first command to regenerate the [per-operation evidence](inventory/api-coverage.json). The second checks a committed report without writing it. The third runs schema tests.

```sh
node tools/api-coverage.ts
node tools/api-coverage.ts --check
node --test tests/openapi.test.ts
```

The [comparison tool](../tools/api-coverage.ts) verifies the SHA-256 digest of the pinned NetBox OpenAPI file after normalizing line endings. It compares the union of the two schemas by HTTP method and case-sensitive path, replacing each named path variable with `{}` and preserving trailing slashes. It rejects duplicate keys. An operation counts as matched when both schemas declare it and the local API dispatcher recognizes it.

The tool injects synthetic requests in memory through the real [API dispatcher](../src/api.ts) with a write-capable test identity and ID 1 for numeric path variables. It checks the Eaton search and detail against the bundled archive. The storage boundary stops every transaction or SQL query before connecting. Dedicated Fastify routes, including preferences, settings, readiness and session management, receive a static registration check only. Each record identifies its source and target operation IDs, classification and dispatch outcome. The report distinguishes a 404 from a 405 and flags routes that disagree with the generated schema.

This comparison does not exercise live authentication, response payloads, persistence, object permissions or side effects. It cannot find an endpoint absent from both schemas. For behavior evidence, consult [differential testing](DIFFERENTIAL.md) and the separate [cluster tests](../tests/cluster.ts).

## Alpha.8 endpoints

Use [GET /api/dcim/site-map/](SITE_MAP.md) for branch-specific locations and counts. [Device library repositories](DEVICE_REPOS.md) support sync, search, image reads and type-only archives. [Tag operations](TAGS.md) are documented for 92 writable models. The generated schema covers 292 paths and 1,600 operations including HEAD and OPTIONS.
