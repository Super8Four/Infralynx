# Infralynx v0.1.0-alpha.7

**PARTIALLY CONVERTED** | Isolated test release | 2026-12-16

The standalone application runs on ARM64 K3s in `infralynx-test` using the imported image `docker.io/library/infralynx:alpha-7-arm64`. PostgreSQL retains inventory, registry choices, dashboard preferences, branch history and settings. Valkey holds sessions and throttling counters. No public ingress is required. The private LAN forward is temporary. Use the [access guide](INSTALL.md#access-and-verification) when it expires.

The deployment passed 231 offline tests on Windows and ARM64, 14 cluster checks and 42 desktop and mobile browser checks. Of 18 paired API comparisons, 13 matched. See the [test report](TEST_REPORT.md). The optional sample inventory and branch history survived the upgrade. The new registry view showed 19 built-in choices plus one existing demo record.

## Resume development

1. Confirm the tag, service version, readiness and database backup before any changes.
2. Review [remaining work](TASKS.md), [limitations](BLOCKERS.md) and [compatibility](KNOWN_DIFFERENCES.md). Re-run the comparison on identical disposable data sets. Preserve the existing demonstration inventory.
3. Validate the [portable setup](docs/PORTABLE.md) on an isolated second host and verify restore from backup. Keep identity providers disconnected until a private HTTPS test environment is ready.
4. Follow [Contributing](CONTRIBUTING.md) for the next alpha. The previous project remains in [Git history](https://github.com/Super8Four/Infralynx/tree/287d653e57a2edbef7706c13d9db8e2a9ba400e9).
