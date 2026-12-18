# Conversion log
- 2026-12-15. Confirmed v4.7.7 from GitHub latest. Obtained shallow clean checkouts of NetBox at 7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e and devicetype-library at bdb50c3783d392308ebba5384b179e4ec15dc523. Read release, source, licensing, pagination and serializer code. No local service execution.
2026-12-15. Reference acquisition, cluster preflight and static inventory done. 107 collections translated into field metadata from the baseline. Test namespace created. Corrected server dry-run failure.

- 2026-12-15. Generated field metadata, domain and storage logic, import workflows, login and API. Verified an initial ARM64 rollout, separate reference comparison, and LAN login.
- 2026-12-15. Converted remaining browser and verification logic to strict TypeScript. Added IPAM allocations, topology, audit and identity reads, OpenAPI and a live explorer. Shipped the wireframe lynx and dark palette in test-002-arm64. The first migration connection failed transiently, followed by a successful restart. Added a bounded pre-transaction retry for the next rollout.

## 2026-12-15 - v0.1.0-alpha.7

Added a registry bootstrap transaction, custom registry management and address and ASN suggestions. Integrated the dashboard, branches, authentication settings, hardware catalog, and release documentation into the standalone TypeScript application. See [release notes](releases/v0.1.0-alpha.7.md) and [test evidence](TEST_REPORT.md).

## 2026-12-16 - v0.1.0-alpha.8

Published scope includes dashboard geography, inline tags, dependency validation, revised branch history, themed sign-in and device library exchange. The live catalog is stored independently of the active inventory. See [release details](releases/v0.1.0-alpha.8.md).

## 2026-12-17 - v0.1.0-alpha.9

Updated the logo on the login screen, navigation and browser tab. Both full designs use the same path lettering for IPAM • DCIM • CONNECTED. See [the artwork guide](docs/BRAND.md).
