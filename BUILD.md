# Build and verification

Use Node.js 24.14 or newer in the 24 series, and pnpm 11.25.0. The locked dependency graph and committed catalog support builds without either upstream checkout. Run these from the workspace root.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm lint
pnpm test
pnpm build
pnpm pack --pack-destination artifacts
```

The test command uses Node's built-in test runner and native TypeScript stripping. Browser tests run in an isolated DOM. No local database, web listener or browser is needed. The Docker build runs the checks again in an ARM64 Linux stage on the Pi. A separate verifier stage adds Chromium for live comparisons.

```sh
docker build --platform linux/arm64 --target runtime -t infralynx:alpha-7-arm64 .
docker build --platform linux/arm64 --target verifier -t infralynx-verifier:alpha-7-arm64 .
```

## Reproduce conversion evidence

If the read-only references are absent, obtain them in separate directories. Archived source outside Git is insufficient for blob and provenance checks.

```sh
git -c core.autocrlf=false clone --depth 1 --branch v4.7.7 https://github.com/netbox-community/netbox.git .upstream/netbox
git -c core.autocrlf=false clone --no-checkout https://github.com/netbox-community/devicetype-library.git .upstream/devicetype-library
git -C .upstream/devicetype-library checkout --detach bdb50c3783d392308ebba5384b179e4ec15dc523
node tools/catalog.ts
node tools/ui-metadata.ts
node tools/bundle-library.ts
node tools/corpus.ts
node tools/roundtrip.ts
node tools/coverage.ts
node tools/inventory.ts
node tools/differential.ts --self-test
node tools/api-coverage.ts --check
```

The portable library-data directory contains the read-only compressed YAML snapshot. It ships with the application. Rebuild it only from the pinned library checkout. Neither Python nor a source checkout is required for the normal build.

The coverage generator only assigns full credit to individually recorded rows. Update `docs/reviewed.json` with reviewed evidence before regeneration. The inventory generator fails on unknown feature IDs or unexpected revisions. See [comparison harness](docs/DIFFERENTIAL.md) and [visual checks](docs/VISUAL.md).
