# Changes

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
