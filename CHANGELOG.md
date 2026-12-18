# Changes

## [0.1.0-alpha.9](releases/v0.1.0-alpha.9.md) - 2026-12-17

- Applied the new profile logo on sign-in and the lowercase wordmark in navigation. Both full designs share **IPAM • DCIM • CONNECTED**.
- Added [reusable SVGs](docs/BRAND.md) for dark and light backgrounds, a compact mobile logo and a versioned tab icon. Browser checks verify which image loads and its proportions.

## [0.1.0-alpha.8](releases/v0.1.0-alpha.8.md) - 2026-12-16

- Added the original animated sign-in, N8E3T4 attribution, vertical branch history, mapped sites and sample virtualization inventory.
- Added inline tags and stronger creation and placement rules.
- Added public GitHub and local catalog import, image preview and data-only archive export. Fixed device and module bay defaults in YAML exports.

## [0.1.0-alpha.7](releases/v0.1.0-alpha.7.md) - 2026-12-16

- Install 19 registry options once and preserve operator overrides. Add seven optional IP and ASN presets and a branch-aware registry settings page.
- Ship the TypeScript app, sample inventory, dashboard address map, personal layouts, branch graph and previewable merges.
- Add dedicated same-tab settings, timezone search, local recovery, LDAPS and OpenID Connect configuration.
- Include a K3s operator command for viewing or rotating the local administrator password.
- Provide Compose and K3s deployment guides, REST examples, offline hardware definitions and test evidence.

## Initial development builds · 2026-12-15

Initial partial conversion from NetBox 4.7.7. Added independent TypeScript HTTP handling, PostgreSQL state and audit migrations, Valkey-backed sessions, inventory and IPAM rules, schema-driven forms and tables, community YAML validation and import, comparison tools and private ARM64 cluster manifests. The current release is for isolated evaluation only.

## 2026-12-15 · Test builds

- Switched the interface to the Infralynx wireframe lynx, dark mode, gunmetal, crimson and Salty Dog blue. Removed former brand icons.
- Added OpenAPI 3.1 discovery, authenticated GET explorer, read-only account and audit views, topology lookup and address, prefix, VLAN and ASN allocation.
- Moved browser, deployment, inventory and verification scripts to TypeScript. Separated the upstream test oracle from the standalone bundle.
