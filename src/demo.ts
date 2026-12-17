import { database, transact } from "./database.ts";
import type { Inventory } from "./inventory.ts";
import { parseAddress } from "./ipam.ts";
import { withPolicy } from "./request-policy.ts";
import { getSettings } from "./settings.ts";

// RFC 5737 documentation networks and reserved .example domains only.
const campuses = [
  ["hbr", "Glass Harbor", "192.0.2"],
  ["rdg", "Juniper Ridge", "198.51.100"],
  ["gln", "Amber Glen", "203.0.113"],
] as const;
const hardware = [
  ["gw", "Edge", "Arc 8", "087e8b", 1],
  ["sw", "Access", "Leaf 48", "6554c0", 1],
  ["srv", "Compute", "Vertex 2U", "c76722", 2],
] as const;
const segments = [
  ["0/24", "container", "Campus"],
  ["0/25", "container", "Infrastructure"],
  ["0/27", "active", "Management"],
  ["32/27", "active", "Transit"],
  ["64/26", "active", "Services"],
  ["128/26", "active", "Clients"],
  ["192/27", "reserved", "Expansion"],
] as const;
const pools = [
  [70, 105, "Services", "Application servers", false],
  [135, 165, "Clients", "Workstations", false],
  [170, 185, "Clients", "Fully allocated guest leases", true],
] as const;
const services = [
  [68, "dns-01", "active"],
  [71, "dns-02", "active"],
  [77, "time", "active"],
  [85, "metrics", "active"],
  [87, "logs", "active"],
  [93, "archive", "deprecated"],
  [100, "replica", "reserved"],
  [109, "backup", "active"],
] as const;

const marker = "infralynx-demo-v1";

// Never adopt or update unrelated records. An existing named identifier
// collision fails validation inside the write transaction and rolls back.
export function seedDemo(inv: Inventory) {
  const counts: Record<string, number> = {};
  if (inv.all("ipam/rirs").some((r) => r.metadata.demoSeed === marker))
    return { status: "already-seeded", created: 0, counts, skipped: 0 };

  const firstChange = inv.changes.length;
  let skipped = 0;
  const aggregates = inv
    .all("ipam/aggregates")
    .map((r) => parseAddress(r.data.prefix, "prefix"));
  const prefixes = new Set(inv.all("ipam/prefixes").map((r) => r.data.prefix));
  const occupied = inv.all("ipam/ip-ranges").map(({ data }) => {
    const start = parseAddress(data.start_address, "start_address");
    return {
      bits: start.bits,
      lo: start.value,
      hi: parseAddress(data.end_address, "end_address").value,
    };
  });
  for (const { data } of inv.all("ipam/ip-addresses")) {
    const a = parseAddress(data.address, "address");
    occupied.push({ bits: a.bits, lo: a.value, hi: a.value });
  }
  // Check all VRFs and host masks, even if global uniqueness is disabled.
  function overlaps(start: string, end = start) {
    const lo = parseAddress(start, "start_address").value;
    const hi = parseAddress(end, "end_address").value;
    return occupied.some((a) => a.bits === 32 && a.lo <= hi && a.hi >= lo);
  }

  const registry = inv.save(
    "ipam/rirs",
    {
      name: "Infralynx Demo Registry",
      slug: "infralynx-demo-registry",
      is_private: true,
      description: "Fictional inventory using RFC 5737 documentation networks.",
    },
    undefined,
    false,
    { demoSeed: marker },
  );
  const manufacturer = inv.save("dcim/manufacturers", {
    name: "Demo Aster Works",
    slug: "demo-aster-works",
  });
  const equipment = hardware.map(([code, label, model, color, height]) => ({
    code,
    label,
    role: inv.save("dcim/device-roles", {
      name: "Demo " + label,
      slug: "demo-" + code,
      color,
    }).id,
    device_type: inv.save("dcim/device-types", {
      manufacturer: manufacturer.id,
      model: "Demo " + model,
      slug: "demo-aster-" + code,
      u_height: height,
      is_full_depth: true,
    }).id,
  }));
  const roles = new Map(
    segments.map(([, , role]) => [
      role,
      inv.save("ipam/roles", {
        name: "Demo " + role,
        slug: "demo-" + role.toLowerCase(),
      }).id,
    ]),
  );

  for (const [code, location, net] of campuses) {
    const site = inv.save("dcim/sites", {
      name: "Demo · " + location,
      slug: "demo-" + code,
      status: "active",
      description: location + " demonstration campus",
    });
    const rack = inv.save("dcim/racks", {
      site: site.id,
      name: "DEMO-" + code.toUpperCase() + "-R01",
      status: "active",
      u_height: 42,
      description: location + " network and compute",
    });
    const network = net + ".0/24";
    const block = parseAddress(network, "prefix");
    if (
      aggregates.some(
        (a) =>
          a.bits === block.bits &&
          a.network <= block.last &&
          a.last >= block.network,
      )
    )
      skipped++;
    else
      inv.save("ipam/aggregates", {
        prefix: network,
        rir: registry.id,
        description: location + " · Documentation space",
      });
    for (const [suffix, status, role] of segments) {
      const prefix = net + "." + suffix;
      if (prefixes.has(prefix)) {
        skipped++;
        continue;
      }
      inv.save("ipam/prefixes", {
        prefix,
        scope_type: "dcim.site",
        scope_id: site.id,
        status,
        role: roles.get(role),
        description: location + " · " + role,
      });
    }
    for (const [lo, hi, role, label, full] of pools) {
      const start_address = net + "." + lo + "/26",
        end_address = net + "." + hi + "/26";
      if (overlaps(start_address, end_address)) {
        skipped++;
        continue;
      }
      inv.save("ipam/ip-ranges", {
        start_address,
        end_address,
        status: "active",
        role: roles.get(role),
        mark_populated: full,
        mark_utilized: full,
        description: location + " · " + label,
      });
    }
    function address(
      host: number,
      name: string,
      status: string,
      label: string,
      iface?: number,
    ) {
      const cidr = net + "." + host + (host < 64 ? "/27" : "/26");
      if (overlaps(cidr)) {
        skipped++;
        return;
      }
      return inv.save("ipam/ip-addresses", {
        address: cidr,
        dns_name: name + "." + code + ".demo.example",
        status,
        description: location + " · " + label,
        ...(iface
          ? {
              assigned_object_type: "dcim.interface",
              assigned_object_id: iface,
            }
          : {}),
      });
    }
    for (const [i, unit] of [42, 40, 36, 35, 24, 20].entries()) {
      const {
        code: family,
        label,
        role,
        device_type,
      } = equipment[Math.floor(i / 2)];
      const name = "demo-" + code + "-" + family + "-0" + ((i % 2) + 1);
      const device = inv.save("dcim/devices", {
        name,
        device_type,
        role,
        site: site.id,
        rack: rack.id,
        position: unit,
        face: "front",
        status: "active",
        asset_tag: name.toUpperCase(),
        description: location + " · " + label,
      });
      const mgmt = inv.save("dcim/interfaces", {
        device: device.id,
        name: "mgmt0",
        type: "1000base-t",
        enabled: true,
        mgmt_only: true,
        description: "Out-of-band management",
      });
      const uplink = inv.save("dcim/interfaces", {
        device: device.id,
        name: "eth0",
        type: "10gbase-x-sfpp",
        enabled: true,
        description: label + " uplink",
      });
      address(
        [2, 4, 7, 10, 18, 25][i],
        name + "-mgmt",
        "active",
        "Management",
        mgmt.id,
      );
      const primary = address(
        [33, 34, 38, 50, 75, 96][i],
        name,
        "active",
        label,
        uplink.id,
      );
      if (primary)
        inv.save(device.path, { primary_ip4: primary.id }, device.id, true);
    }
    for (const [host, name, status] of services)
      address(host, name, status, "Service · " + name);
    for (const [i, host] of [135, 138, 140, 142, 153, 160, 164].entries())
      address(host, "desk-0" + (i + 1), "dhcp", "Workstation " + (i + 1));
  }
  let created = 0;
  for (const { action, path } of inv.changes.slice(firstChange)) {
    if (action !== "create") continue;
    created++;
    counts[path] = (counts[path] ?? 0) + 1;
  }
  return { status: "seeded", created, counts, skipped };
}

if (import.meta.main) {
  if (process.env.ALLOW_DEMO_SEED !== "true") {
    console.error(
      "Set ALLOW_DEMO_SEED=true explicitly to seed the isolated test inventory.",
    );
    process.exitCode = 1;
  } else {
    try {
      const pool = database();
      try {
        const settings = await getSettings(pool);
        if (settings.MAINTENANCE_MODE) throw new Error("Maintenance mode");
        const result = await withPolicy(settings, () =>
          transact(pool, "infralynx-demo", true, seedDemo),
        );
        console.log(JSON.stringify(result));
      } finally {
        await pool.end();
      }
    } catch {
      console.error(
        "Demo seed failed. Check database availability, maintenance mode and conflicting demo identifiers.",
      );
      process.exitCode = 1;
    }
  }
}
