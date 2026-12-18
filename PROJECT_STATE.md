# Infralynx v0.1.0-alpha.9

**PARTIALLY CONVERTED** | Isolated test release | 2026-12-17

The standalone application runs on ARM64 K3s in `infralynx-test` using the imported image `docker.io/library/infralynx:alpha-9-arm64`. PostgreSQL retains inventory, registry choices, dashboard preferences, branch history and settings. Valkey holds sessions and throttling counters. No public ingress is required. The private LAN forward is temporary. Use the [access guide](INSTALL.md#access-and-verification) when it expires.

The [new logos](docs/BRAND.md) are on the login screen and in navigation. Verified 278 tests on Windows and ARM64, 14 live checks and 54 browser checks. No migration is needed from alpha.8.

The alpha.8 demo contains 3 mapped sites, 6 racks, 18 devices, 3 clusters and 6 VMs. The isolated device catalog holds 17,758 device types and 3,131 elevation images. A temporary branch verified dry run, device type creation, front photo download, adding a tag and isolation from main. The branch was removed. See the [test report](TEST_REPORT.md).

## Resume development

1. Confirm the tag, service version, readiness and database backup before any changes.
2. Review [remaining work](TASKS.md), [limitations](BLOCKERS.md) and [compatibility](KNOWN_DIFFERENCES.md). Re-run the comparison on identical disposable data sets. Preserve the existing demonstration inventory.
3. Validate the [portable setup](docs/PORTABLE.md) on an isolated second host and verify restore from backup. Keep identity providers disconnected until a private HTTPS test environment is ready.
4. Follow [Contributing](CONTRIBUTING.md) for the next alpha. The previous project remains in [Git history](https://github.com/Super8Four/Infralynx/tree/287d653e57a2edbef7706c13d9db8e2a9ba400e9).
