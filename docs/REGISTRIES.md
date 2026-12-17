# Registry defaults and IPAM presets

Open **Settings → Registries** as an operator. This page shares records with **IPAM → RIRs**. Check the selected branch before making changes. **Add** creates a custom choice and **Edit** changes an existing one. An operator can maintain local naming conventions without editing configuration files. Maintenance mode blocks inventory changes.

## Create an aggregate or ASN range

1. Choose **Add aggregate** or **Add ASN range**. Select an existing registry or choose a preset to fill in the form.
2. Verify the prefix or bounds, selected authority and description. A custom authority works with manual entry. If a suggestion's authority is absent, review the choices or add it first.
3. Submit only when the allocation belongs in the selected inventory. Review the new record under IPAM. To test the form without changing data, leave before submitting.

| Purpose | Suggested values | Authority |
| --- | --- | --- |
| Private IPv4 | `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | [RFC 1918](https://www.rfc-editor.org/rfc/rfc1918.html) |
| Unique local IPv6 | `fc00::/7` | [RFC 4193](https://www.rfc-editor.org/rfc/rfc4193.html) |
| Shared IPv4 for carrier-grade NAT | `100.64.0.0/10` | [RFC 6598](https://www.rfc-editor.org/rfc/rfc6598.html) |
| Private 16-bit ASNs | 64512 through 65534 | [RFC 6996](https://www.rfc-editor.org/rfc/rfc6996.html) |
| Private 32-bit ASNs | 4200000000 through 4294967294 | [RFC 6996](https://www.rfc-editor.org/rfc/rfc6996.html) |

The broad prefixes describe categories of space. Use the actual allocation when entering inventory. For locally generated IPv6 ULAs, follow the identifier generation guidance in RFC 4193.

## What installation creates

An empty installation starts with 19 choices and zero implied allocations. The five [regional Internet registries](https://www.iana.org/numbers) are AFRINIC, APNIC, ARIN, LACNIC and RIPE NCC. IANA is a separate global authority. The 13 remaining choices are standards labels for internal inventory. Their private flag distinguishes them from public allocation authorities.

| Use | Standards labels |
| --- | --- |
| Private, unique local and shared addresses | RFC 1918, RFC 4193, RFC 6598 |
| Private ASNs | RFC 6996 |
| Documentation IP addresses and ASNs | RFC 5737, RFC 3849, RFC 9637, RFC 5398 |
| Link-local IPv4 and IPv6 | RFC 3927, RFC 4291 |
| Benchmarking | RFC 2544, RFC 5180 |
| IPv6 discard prefix | RFC 6666 |

The application never claims ownership, contacts a registry, or allocates addresses by installing these choices. Additional national registries and organization-specific authorities can be added locally.

## Upgrades and API use

Migration [009](../migrations/009_registry_defaults.sql) stores which defaults have already been considered. The [initializer](../src/registries.ts) checks existing names, slugs and change history, including common spelling variants. A transaction saves the markers with the main inventory and its audit records. Restarts preserve customizations and deletions. Existing branch snapshots can be synchronized with main after reviewing the diff.

Use `GET /api/ipam/rirs/` to read available choices. Use the returned numeric ID as `rir` when posting to `/api/ipam/aggregates/` or `/api/ipam/asn-ranges/`. Inspect the [API schema](API.md) for required fields and authorization. The optional [browser presets](../client/registry-defaults.ts) do not change the API contract.
