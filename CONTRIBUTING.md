# Contributing to Infralynx

Use Node.js 24.14 or newer in the 24 series and pnpm 11.25.0. Run the commands in [BUILD.md](BUILD.md) on a clean checkout. Application, browser, tests and deployment logic use strict TypeScript.

1. Create a topic branch from the current main branch. Keep unrelated changes separate.
2. Use the existing catalog and transaction boundary. Add regression tests covering valid operations, access checks, rejected input and failure recovery. Changes to data require a new numbered migration. Published migrations have immutable checksums.
3. When changing an API, update its OpenAPI schema, its relevant tests and the [API guide](docs/API.md). For UI work, check narrow and wide screens, keyboard navigation, theme contrast and same-tab routing.
4. Run `pnpm check`, `pnpm lint`, `pnpm test` and `pnpm build`. Run acceptance tests only on disposable installations with synthetic data.
5. Submit the change with a summary, test evidence, user impact and recovery notes. Keep local credentials, SSH material, deployment details, database dumps and raw logs outside Git.

## Releasing an alpha

Use `pnpm bump:alpha` once per release batch. Update the changelog and create a matching Markdown file under `releases/` named after the tag. Review the tracked tree before merging. The release workflow checks and compiles on Ubuntu. It publishes a GitHub prerelease with the compiled package and SHA-256 manifest if the release does not already exist. Verify the tag resolves to the reviewed commit and download the source archive for Compose.

See [architecture](ARCHITECTURE.md), [validation](TEST_REPORT.md), [the compatibility matrix](FEATURE_PARITY.md) and [known limitations](KNOWN_DIFFERENCES.md).
