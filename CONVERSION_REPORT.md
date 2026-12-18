# Infralynx conversion report

**PARTIALLY CONVERTED** | v0.1.0-alpha.9 · 2026-12-17

Infralynx is an independent Node.js application with a PostgreSQL schema, Valkey sessions, administrative controls, a browser interface and a versioned test image. It is suitable for isolated evaluation with synthetic data. A production replacement still requires substantial work on compatibility, migration, authorization and capacity.

## Baseline and implementation

- The reviewed release is [NetBox v4.7.7](https://github.com/netbox-community/netbox/releases/tag/v4.7.7), pinned to [7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e](https://github.com/netbox-community/netbox/tree/7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e). The original uses Python, Django, Django REST Framework, PostgreSQL, Redis-compatible services, workers, templates and browser assets.
- [Device Type Library bdb50c3783d392308ebba5384b179e4ec15dc523](https://github.com/netbox-community/devicetype-library/tree/bdb50c3783d392308ebba5384b179e4ec15dc523) supplies device, module, module bay and rack definitions. The offline snapshot contains 20,051 YAML records. The separate PostgreSQL catalog imported 3,131 image files from a pinned archive.
- The application server, CLI, browser, tests, parsers, comparison tools and deployment programs are authored in TypeScript. The browser and production server execute compiled JavaScript. Styles, markup, migrations and deployment configuration use their native formats. Only the isolated reference image uses the upstream Python runtime. The standalone bundle and request path require neither Python nor the reference service.
- Fastify handles HTTP and cookies, pg supplies PostgreSQL access, the redis client speaks to Valkey, Ajv checks schemas, yaml handles documents and ipaddr.js parses addresses. The remaining packages, 45 upstream Python runtime requirements, browser dependencies, their replacements and gaps are in [Dependencies](DEPENDENCIES.md). A module rename does not establish compatibility.
- The revised identity replaces the legacy logos and edition label. A [lynx profile and lowercase wordmark](docs/BRAND.md), stroke icons, Inter type, gunmetal surfaces, dark blue navigation and crimson actions implement the owner's later visual direction. Keep the license and attribution notices intact.

## Measures

| Item | Result | How to interpret it |
|---|---:|---|
| Source files | 2,329 | All tracked release paths including tests and assets. The library has 23,296 additional files. |
| Complete translations | 2 | Two utility files have full-file evidence. Many additional modules contribute partial behavior. |
| Identical source files | 74 | Font, license and schema paths matched by the source scanner. Renamed stylesheet paths are excluded. |
| Tracked contracts | 3,588 | Includes overlapping methods, modules, views, settings and four library workflows. Dynamic features may have escaped static extraction. |
| Fully implemented rows | 5 / 3,588 (0.139%) | The secret-key command and four YAML import families. Partial work receives no complete-row credit. |
| Independently verified rows | 1 / 3,588 (0.028%) | The secret-key command. The library corpus is tested in memory. Full reference-equivalence evidence is incomplete. |
| REST method and path matches | 1,015 / 1,256 (80.81%) | The dispatcher recognizes these upstream operations. This does not establish validation, authorization, output or state-change equivalence. |
| Missing REST operations | 241 | The [operation report](docs/inventory/api-coverage.json) lists each gap. |
| Settings | 19 editable | Nine of the 123 upstream entries have live equivalents and the new identity and branch controls are documented separately. Five more map to deployment controls, 31 have fixed behavior and 78 are unsupported. |

The [matrix](FEATURE_PARITY.md) and [source mapping](SOURCE_MAPPING.md) use different denominators. Neither measures engineering effort. See [settings](docs/SETTINGS.md), [browser evidence](docs/VISUAL.md), [API behavior](docs/API.md), [independent audit](docs/AUDIT.md) and [tests](TEST_REPORT.md).

## Work still required

No direct upgrade from a Django database is supported. The data model and change log differ, image coverage is limited to device library imports and schema-specific validations need further work. Directory provisioning, granular object access, live SSO verification, background execution, webhooks, GraphQL, custom scripts, plugin compatibility, localization and specialized views remain open. The current storage layer takes a full snapshot and serializes writes. Use a dedicated test database. See [known differences](KNOWN_DIFFERENCES.md).

The [install guide](INSTALL.md) covers deployment, private access, backups and rollback. The [build guide](BUILD.md) provides install, compile, test and packaging commands. Run tests in the isolated project namespace. Review missing operations and record comparison results before promoting any additional parity rows.
