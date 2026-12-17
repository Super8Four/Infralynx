import type { Inventory } from "./inventory.ts";
import { database, transact } from "./database.ts";
import { withPolicy } from "./request-policy.ts";
import { getSettings } from "./settings.ts";
const campuses = [
  ["hbr", "Glass Harbor", "Seattle, WA, USA", 47.6062, -122.3321],
  ["rdg", "Juniper Ridge", "Denver, CO, USA", 39.7392, -104.9903],
  ["gln", "Amber Glen", "Nashville, TN, USA", 36.1627, -86.7816],
] as const;

export function seedTopology(inv: Inventory) {
  const demo = inv
    .all("ipam/rirs")
    .find((r) => r.metadata.demoSeed === "infralynx-demo-v1");
  if (!demo) throw Error("Install the sample inventory first.");
  if (
    inv
      .all("virtualization/cluster-types")
      .some((r) => r.metadata.demoTopology === 1)
  )
    return { created: 0 };
  const start = inv.changes.length;
  const type = inv.save(
    "virtualization/cluster-types",
    { name: "Demo Hypervisor", slug: "demo-hypervisor" },
    undefined,
    false,
    { demoTopology: 1 },
  );
  for (const [code, name, city, latitude, longitude] of campuses) {
    const site = inv
      .all("dcim/sites")
      .find(
        (r) =>
          r.data.slug === "demo-" + code &&
          r.data.name === "Demo · " + name &&
          r.data.description === name + " demonstration campus",
      );
    if (!site) throw Error("Demo site missing or edited.");
    if (
      site.data.latitude == null &&
      site.data.longitude == null &&
      !site.data.physical_address
    )
      inv.save(
        "dcim/sites",
        { latitude, longitude, physical_address: city },
        site.id,
        true,
      );
    const location = inv.save("dcim/locations", {
      site: site.id,
      name: "Demo compute room",
      slug: "demo-compute-" + code,
      status: "active",
    });
    inv.save("dcim/racks", {
      site: site.id,
      location: location.id,
      name: "DEMO-" + code.toUpperCase() + "-R02",
      status: "active",
      u_height: 42,
    });
    const cluster = inv.save("virtualization/clusters", {
      name: "Demo · " + name + " compute",
      type: type.id,
      status: "active",
      scope_type: "dcim.site",
      scope_id: site.id,
    });
    for (const suffix of ["01", "02"])
      inv.save("virtualization/virtual-machines", {
        site: site.id,
        cluster: cluster.id,
        name: "demo-" + code + "-vm" + suffix,
        status: "active",
        memory: 4096,
        vcpus: 2,
      });
  }
  return {
    created: inv.changes.slice(start).filter((c) => c.action === "create")
      .length,
  };
}
if (import.meta.main) {
  if (process.env.ALLOW_DEMO_SEED !== "true")
    throw Error("Explicit demo opt-in required.");
  const pool = database();
  try {
    const settings = await getSettings(pool);
    if (settings.MAINTENANCE_MODE) throw Error("Maintenance mode");
    console.log(
      await withPolicy(settings, () =>
        transact(pool, "infralynx-demo", true, seedTopology),
      ),
    );
  } finally {
    await pool.end();
  }
}
