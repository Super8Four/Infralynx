import type { Pool } from "pg";
import { persistMain, readMain, transaction } from "./database.ts";

const path = "ipam/rirs";

function authority(name: string, description: string, is_private = false) {
  return {
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    is_private,
    description,
  };
}

// A standards-based authority represents only the local or reserved use
// described here. No prefix, address, ASN or ownership is inferred from it.
const standard = (number: number, description: string) =>
  authority("RFC " + number, description, true);
export const registryDefaults = [
  authority("AFRINIC", "African Network Information Centre"),
  authority("APNIC", "Asia Pacific Network Information Centre"),
  authority("ARIN", "American Registry for Internet Numbers"),
  authority(
    "LACNIC",
    "Latin American and Caribbean Internet Addresses Registry",
  ),
  authority("RIPE NCC", "Réseaux IP Européens Network Coordination Centre"),
  authority("IANA", "Internet Assigned Numbers Authority"),
  standard(1918, "Private-use IPv4 networks"),
  standard(4193, "Unique local IPv6 addresses"),
  standard(6598, "Shared IPv4 address space for carrier-grade NAT"),
  standard(6996, "Private-use autonomous system numbers"),
  standard(
    5737,
    "IPv4 documentation networks TEST-NET-1, TEST-NET-2 and TEST-NET-3",
  ),
  standard(3849, "IPv6 documentation prefix 2001:db8::/32"),
  standard(9637, "Additional IPv6 documentation prefix 3fff::/20"),
  standard(5398, "Autonomous system numbers reserved for documentation"),
  standard(3927, "IPv4 link-local addresses in 169.254.0.0/16"),
  standard(4291, "IPv6 link-local addresses in fe80::/10"),
  standard(2544, "IPv4 benchmark testing in 198.18.0.0/15"),
  standard(5180, "IPv6 benchmark testing in 2001:2::/48"),
  standard(6666, "IPv6 discard-only prefix 100::/64"),
] as const;

// Older inventories often use RFC1918, RFC_1918 or simply RIPE.
function key(value: string) {
  const normalized = value.toLowerCase().replace(/[\s_-]+/g, "");
  return normalized === "ripe" ? "ripencc" : normalized;
}

export async function initializeRegistries(pool: Pool) {
  // Use the same transaction, inventory validation and audit persistence as
  // normal writes. Keeping markers in the transaction makes failure retryable.
  return transaction(pool, true, async (client) => {
    const { rows } = await client.query<{ slug: string }>(
      "INSERT INTO infralynx.registry_defaults (slug) SELECT unnest($1::text[]) " +
        "ON CONFLICT (slug) DO NOTHING RETURNING slug",
      [registryDefaults.map((r) => r.slug)],
    );
    if (!rows.length) return 0;
    const pending = new Set(rows.map((r) => r.slug));
    // Respect changes made before this release, even if the current name
    // and slug have both changed or the registry was deleted entirely.
    const previous = await client.query<{ name: string; slug: string }>(
      "SELECT DISTINCT before_data->>'name' AS name, before_data->>'slug' AS slug " +
        "FROM infralynx.changes WHERE path=$1 AND action IN ('update','delete')",
      [path],
    );
    const inv = await readMain(client, true);
    const known = new Set<string>();
    for (const record of [
      ...previous.rows,
      ...inv.all(path).map((row) => row.data),
    ]) {
      if (typeof record.name === "string") known.add(key(record.name));
      if (typeof record.slug === "string") known.add(key(record.slug));
    }
    for (const entry of registryDefaults) {
      if (
        !pending.has(entry.slug) ||
        known.has(key(entry.slug)) ||
        known.has(key(entry.name))
      )
        continue;
      inv.save(path, entry);
    }
    await persistMain(client, inv, "infralynx-bootstrap");
    return inv.changes.length;
  });
}
