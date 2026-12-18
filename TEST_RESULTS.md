# Verification history

## v0.1.0-alpha.9

278 tests passed on each of Windows and ARM64 Linux. All 14 live application checks and [54 browser checks](docs/evidence/alpha-9-arm64/summary.txt) passed. See the [test report](TEST_REPORT.md) for the selected logo captures.

## v0.1.0-alpha.8

277 tests on both Windows and ARM64, 14 live checks and [54 browser checks](docs/evidence/alpha-8-arm64/summary.txt) passed. Of 18 paired API comparisons, 12 matched. See [the report](TEST_REPORT.md) for discrepancies, image verification and deployment limits.

## v0.1.0-alpha.7

| Check | Result |
| --- | --- |
| Clean checkout, locked dependencies, TypeScript, lint, build and package | Passed |
| Offline tests | 231 passed on Windows and 231 on ARM64 |
| K3s application checks | 14 passed |
| [Desktop and mobile browser checks](docs/evidence/alpha-7-arm64/summary.txt) | 42 passed |
| [Paired API comparisons](docs/evidence/alpha-7-arm64/api.json) | 13 of 18 matched, 7 exact |

See the [test report](TEST_REPORT.md) for the five known differences and coverage limits.

## Earlier runs

The pinned library round trip passed for 20,051 definitions in isolated inventories. Build 001 passed 8 live checks and matched 14 of 18 paired API cases. Build 002 passed 96 local tests, ARM64 build checks and 9 live tests. Catalog discovery, 107 authenticated GETs and 107 OPTIONS requests passed. Paired API comparisons matched 16 of 18. See TEST_REPORT.md for evidence and restrictions.
