# Infralynx test report

**PARTIALLY CONVERTED** | v0.1.0-alpha.7 · 2026-12-15

## Release verification

- A fresh export of the Git index installed offline from the frozen lockfile. Type checking, lint, compilation, 231 tests and package inspection succeeded. The ARM64 Linux build ran the same 231 tests successfully.
- K3s validated the resources in the test namespace. Database, cache and application rolled out. The application pod was ready with zero restarts at verification. All 14 [live checks](tests/cluster.ts) passed. The private workstation received HTTP 200 for the home page, ready status and the expected version and browser assets.
- The database retained the sample inventory. The registry API returned the previous demo authority and 19 defaults. All [42 Chromium checks](docs/evidence/alpha-7-arm64/summary.txt) passed across 1440 and 390 pixel widths. The workflow exercised the address map, same-tab navigation, seven settings pages, hardware preview, the branch graph, and private IPv4 and 32-bit ASN presets.
- On the preceding alpha, loading the 189-record demo twice created no duplicates. Six settings round trips, a nested fork, direct child merge to main, isolation and revert were tested. The [alpha.6 browser run](docs/evidence/alpha-6-arm64/summary.txt) passed 36 checks.
- Five paired comparisons differed. The status responses expose different runtime metadata. The authenticated users had different timestamps. List counts and records for sites, device types and prefixes differed on the demonstration installation. Repeat these cases with identical fixtures to separate data differences from behavior. Both synthetic write records were deleted. The comparison job reports failure when differences remain.
- Docker Compose configuration validation passed on ARM64 with placeholder settings and no running stack. The Compose guide, live directory login and a real OpenID provider still require separate end-to-end validation. No external identity provider is needed to run the default local evaluation.

## Earlier verification

- The pinned inventory and public API contract were inspected without importing upstream Python into the application. The [operation inventory](docs/inventory/api-coverage.json) exercises the TypeScript dispatcher with synthetic requests and a stopped database boundary. Live tests check a narrower set of effects.
- All 20,051 pinned definitions passed isolated import and stable re-export, including 17,758 devices with 189,626 components, 2,132 modules with 13,319 components, 155 rack types and six module bay types. Each case started with a fresh inventory. Vendor collisions in a combined deployment, all first-pass field values and elevation images remain unverified.
- Build 001 passed eight live checks. Build 002 passed 96 local and nine live checks, including 107 GET and 107 OPTIONS requests. An initial PostgreSQL connection refusal led to one restart. The next image added limited retry before beginning a migration.
- Build 003 passed 120 offline tests on Windows and again in the ARM64 build stage. All ten live tests passed. Authentication, read-only access, rejection of invalid settings, login/logout, 109 lists and 109 OPTIONS calls, atomic rollback, component cloning, library preview, commit and export, and IPv6 allocation were exercised. A separate operator PATCH saved the unchanged date format, returned HTTP 200 and all ten values read back unchanged.
- The first reference job failed at startup. Its replacement discovered 15,212 upstream tests but exceeded the job's 1,500 MiB limit. A separate single-process run of the manufacturer, device type and site API test classes completed 125 tests successfully. Those exercise the upstream application only. They are excluded from the Infralynx totals.

## Paired comparisons

| Isolated run | API cases matched | Exact parsed responses | Reference median | Infralynx median | Screens pixel-identical |
|---|---:|---:|---:|---:|---:|
| [001](docs/evidence/test-001-arm64/api.json) | 14/18 | 10/18 | 119 ms | 10 ms | 4/24 |
| [002](docs/evidence/test-002-arm64/api.json) | 16/18 | 10/18 | 93.5 ms | 5 ms | 0/24 |
| [005](docs/evidence/test-005-arm64/api.json) | 16/18 | 10/18 | 103 ms | 10 ms | Separate UX checks |
| [alpha.7](docs/evidence/alpha-7-arm64/api.json) | 13/18 | 7/18 | 93.5 ms | 15 ms | Separate UX checks |

The exact column uses the harness's parsed response comparison. Timings are single paired requests across a mixture of 18 operations, including writes and a cold initial request. They do not establish performance under load. The runs confirmed cleanup of their temporary manufacturer records. The missing root and DCIM directory entries were resolved in 002. The two remaining differences in 002 were the runtime status fields and principal creation and login timestamps. See [differential methodology](docs/DIFFERENTIAL.md).

All 24 screenshot pairs were captured in each historical run. The comparison jobs deliberately fail on any unmatched pixel. The requested branding and color changes make a zero-difference result inappropriate as a visual acceptance criterion. Their raw differences remain recorded. [Build 003](docs/evidence/test-003-arm64/summary.txt) passed 14 of 16 dark-layout checks. Mobile device type and site tables widened the page by 161 and 86 pixels. A diagnostic Chromium run showed that making the table scroll region a positioning container reduced the document width from 551 to 390 pixels while retaining the scrollable table.

## Limits

The live application and databases ran in the approved namespace. No production workload was tested. Full upstream suite success, field-level API equivalence, migration from a live source, end-to-end recovery, complete accessibility and sustained performance remain unverified. The [build commands](BUILD.md), [visual methodology](docs/VISUAL.md) and [cluster procedure](INSTALL.md) describe how to repeat these checks.
