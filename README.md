<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/infralynx-type-dark.svg">
  <img src="public/infralynx-type-light.svg" width="288" alt="Infralynx — IPAM • DCIM • CONNECTED">
</picture>

# Infralynx · 0.1.0-alpha.9

Infralynx is a **partially converted** TypeScript implementation of [NetBox Community v4.7.7](https://github.com/netbox-community/netbox/tree/7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e). It runs on Node.js with Fastify, PostgreSQL and Valkey. The dark interface uses a [lynx profile and a lowercase wordmark](docs/BRAND.md) in gunmetal, Salty Dog blue and crimson. The upstream Django application runs separately for comparisons.

**Use synthetic data only.** The storage schema, permissions, integrations and web interface differ from NetBox. Do not connect this build to a live NetBox database or use it as a production replacement.

[Release notes](releases/v0.1.0-alpha.9.md) | [Changelog](CHANGELOG.md) | [Test report](TEST_REPORT.md) | [Contributing](CONTRIBUTING.md) | [Security](SECURITY.md)

## Run a private evaluation

Use the [Docker Compose guide](docs/PORTABLE.md) on a separate server or the [K3s guide](INSTALL.md) for an ARM64 test cluster. For the dashboard examples, run the optional seed after the service reports healthy. These examples use documentation addresses. Repeating the seed preserves edits.

Follow [Optional demonstration inventory](docs/PORTABLE.md#3-optional-demonstration-inventory) to install example inventory and the sample branch graph.

## What's new in alpha.9

The [sign-in page](docs/evidence/alpha-9-arm64/desktop-dark-login-target.png) uses the stacked lynx. The sidebar wordmark carries the same **IPAM • DCIM • CONNECTED** tagline. The compact header keeps the ear detail at phone sizes.

## Features to try

- [Map your sites](docs/SITE_MAP.md), select a pin to inspect inventory and use the new branch history to review planned changes.
- [Create tags inline](docs/TAGS.md) and review [inventory prerequisites](docs/PREREQUISITES.md) before placing equipment.
- Open **Settings → Device library** to sync a public GitHub catalog, search models, view elevation images, download a library-only backup or preview an import. See [repository exchange](docs/DEVICE_REPOS.md).

## Explore the dashboard

![Address map with demonstration data](docs/evidence/alpha-9-arm64/desktop-dark-home-target.png)

Select an aggregate and choose a prefix or range. Each block shows a recorded address, a reservation, free space or a group of addresses. Point to a cell or focus it to see the DNS name and related records. Use **Customize dashboard** to name the dashboard and choose the visible widgets. Operator layouts persist across logins in PostgreSQL. Read-only layouts stay in the browser.

[Branch history](docs/BRANCHING.md) shows forks and merges. [Registry defaults](docs/REGISTRIES.md) covers built-in authorities and private address presets. [Sign-in options](docs/SIGN_IN.md) explains Active Directory and OpenID Connect.

## Try the private test deployment

Open [Infralynx](http://127.0.0.1:8300/) on the Compose host or through a tunnel. The same links work on a different host after substituting its approved private origin. The [readiness endpoint](http://127.0.0.1:8300/health/ready) checks PostgreSQL and Valkey.

1. Sign in with the isolated test account. See [access and verification](INSTALL.md#access-and-verification) and [password management](INSTALL.md#view-or-change-the-local-administrator-password).
2. Open **Devices → Device Types → Import** or go directly to the [import form](http://127.0.0.1:8300/dcim/device-types/import/).
3. Choose **Device Type Library**, search by vendor or model and load the result into the YAML editor. Alternatively, paste a definition or upload a YAML file from the [community device type library](https://github.com/netbox-community/devicetype-library/tree/bdb50c3783d392308ebba5384b179e4ec15dc523/device-types). A [sample Eaton device](src/library/fixtures/eaton.yaml) is included.
4. Choose **Dry Run** and check the manufacturer, model and component count. Choose **Submit** to save. Inspect the resulting device type and download the YAML export.

For a device test, create a site and a device role, then create a device using the imported type. Check the resulting interfaces and other components. The importer also accepts rack types, module types and module bay types. The bundled snapshot contains YAML. Use Settings → Device library for repository images.

## Configure and inspect

Open the Settings menu for Display, Inventory, Registries, Branching, Sessions, Banners Sign-in method or Device library. Use [Settings](http://127.0.0.1:8300/admin/settings/) for operator preferences. [The settings guide](docs/SETTINGS.md) explains each field and the remaining configuration gaps. The [API explorer](http://127.0.0.1:8300/api/schema/swagger-ui/) accepts read-only requests using your login. Production secrets are never exposed through these pages.

## Develop and verify

Run `pnpm bump:alpha` once per subsequent change batch. Commit the version files with the release. The CLI, page footer, status API and generated API document use the same version.

Run these checks from the project root with Node.js 24.14 or later in the 24 series and pnpm 11.25.0. They require no local service.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm lint
pnpm test
pnpm build
```

| Goal | Guide |
| --- | --- |
| Browse authenticated operations and examples | [API guide](docs/API.md) and [live explorer](http://127.0.0.1:8300/api/schema/swagger-ui/) |
| Install, run, back up or roll back the test deployment | [Installation](INSTALL.md) |
| Reproduce builds, packages and reference checkouts | [Build](BUILD.md) |
| Configure the service and import data | [Configuration](CONFIGURATION.md) and [library fixtures](docs/LIBRARY.md) |
| Understand storage, API and UI decisions | [Architecture](ARCHITECTURE.md) and [dependencies](DEPENDENCIES.md) |
| Check conversion scope and gaps | [Feature matrix](FEATURE_PARITY.md), [source mapping](SOURCE_MAPPING.md) and [known differences](KNOWN_DIFFERENCES.md) |
| Examine test evidence | [Test results](TEST_RESULTS.md), [API comparisons](docs/DIFFERENTIAL.md), [visual checks](docs/VISUAL.md) and [independent audit](docs/AUDIT.md) |
| Resume work | [Project state](PROJECT_STATE.md), [tasks](TASKS.md) and [blockers](BLOCKERS.md) |

See [LICENSE](LICENSE), [NOTICE](NOTICE) and [third-party license files](licenses/) for attribution and reuse terms.
