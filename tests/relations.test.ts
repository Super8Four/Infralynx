import { test } from "node:test";
import assert from "node:assert/strict";
import { Inventory } from "../src/inventory.ts";
import { ApiError, object, type Data } from "../src/catalog.ts";
import { definitions, importDefinitions } from "../src/importer.ts";
import { serialize } from "../src/serialize.ts";

const name = (name: string) => ({ name, slug: name.toLowerCase() });
const sites = "dcim/sites",
  locations = "dcim/locations",
  racks = "dcim/racks",
  devices = "dcim/devices",
  types = "dcim/device-types",
  clusters = "virtualization/clusters",
  vms = "virtualization/virtual-machines",
  tags = "extras/tags";
function rejects(field: string, run: () => unknown) {
  assert.throws(
    run,
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 400 &&
      object(error.body) &&
      Object.hasOwn(error.body, field),
  );
}
function setup() {
  const inv = new Inventory();
  const site = inv.save(sites, name("North")).id;
  const other = inv.save(sites, name("South")).id;
  const location = inv.save(locations, { ...name("Room"), site }).id;
  const maker = inv.save("dcim/manufacturers", name("Maker")).id;
  const device_type = inv.save(types, {
    manufacturer: maker,
    model: "Switch",
    slug: "switch",
    u_height: 2,
  }).id;
  const role = inv.save("dcim/device-roles", name("Access")).id;
  const type = inv.save("virtualization/cluster-types", name("Hypervisor")).id;
  const host = { name: "Host", site, role, device_type };
  return { inv, site, other, location, maker, type, host };
}

test("Sites, rack assignments, device types, hosts and clusters require real prerequisites", () => {
  const { inv, site, host, maker } = setup();
  for (const [path, data, field] of [
    [sites, { name: "Incomplete" }, "slug"],
    [sites, { ...name("Other"), region: 777 }, "region"],
    [sites, { ...name("Other"), asns: [777] }, "asns"],
    [locations, name("Missing"), "site"],
    [types, { model: "Missing", slug: "missing" }, "manufacturer"],
    [racks, { name: "Unplaced" }, "site"],
    [clusters, { name: "Unplaced" }, "type"],
    [clusters, { name: "Unplaced", type: 0 }, "type"],
    [devices, { site, role: host.role }, "device_type"],
    [devices, { ...host, role: null }, "role"],
    [devices, { ...host, site: { name: "Missing" } }, "site"],
    [devices, { ...host, role: 999 }, "role"],
    [devices, { ...host, site: "unknown" }, "site"],
  ] as const)
    rejects(field, () => inv.save(path, data));
  rejects("site", () =>
    inv.save(
      devices,
      { role: host.role, device_type: host.device_type },
      undefined,
      true,
    ),
  );
  const result = inv.save(devices, {
    site: { name: "North" },
    role: { slug: "access" },
    device_type: { manufacturer: maker, model: "Switch" },
  });
  assert.equal(result.data.device_type, host.device_type);
  assert.equal(result.data.site, site);
  assert.equal(result.data.role, host.role);
  assert.throws(() => inv.remove(sites, site), { status: 409 });
});

test("Devices inherit their rack location and cannot mix locations, platforms or virtual chassis positions", () => {
  const { inv, host, site, other, location } = setup();
  const room = inv.save(locations, { ...name("Second"), site }).id;
  const rack = inv.save(racks, { name: "Frame", site, location }).id;
  rejects("location", () =>
    inv.save(racks, { name: "Bad", site: other, location }),
  );
  rejects("parent", () =>
    inv.save(locations, { ...name("Child"), site: other, parent: location }),
  );
  rejects("rack", () => inv.save(devices, { ...host, rack, site: other }));
  rejects("rack", () => inv.save(devices, { ...host, rack, location: room }));
  const maker = inv.save("dcim/manufacturers", name("Competitor")).id;
  const platform = inv.save("dcim/platforms", {
    ...name("Firmware"),
    manufacturer: maker,
  }).id;
  rejects("platform", () => inv.save(devices, { ...host, platform }));
  const chassis = inv.save("dcim/virtual-chassis", { name: "Pair" }).id;
  rejects("vc_position", () =>
    inv.save(devices, { ...host, virtual_chassis: chassis }),
  );
  const installed = inv.save(devices, { ...host, rack });
  assert.equal(installed.data.location, location);
  rejects("location", () => inv.save(racks, { location: room }, rack, true));
  rejects("site", () => inv.save(locations, { site: other }, location, true));
});

test("Rack type dimensions propagate to racks and cannot displace mounted devices", () => {
  const { inv, host, site, maker, location } = setup();
  const type = inv.save("dcim/rack-types", {
    manufacturer: maker,
    model: "Short",
    slug: "short",
    form_factor: "4-post-frame",
    u_height: 6,
  });
  const rack = inv.save(racks, {
    name: "Frame",
    site,
    location,
    rack_type: type.id,
    facility_id: "Room-A",
  });
  assert.equal(rack.data.u_height, 6);
  rejects("non_field_errors", () =>
    inv.save(racks, { site, location, name: "Frame" }),
  );
  rejects("non_field_errors", () =>
    inv.save(racks, { site, location, name: "Frame2", facility_id: "Room-A" }),
  );
  const body = { ...host, rack: rack.id, face: "front" };
  rejects("position", () => inv.save(devices, { ...body, position: 6 }));
  inv.save(devices, { ...body, position: 5 });
  rejects("rack_type", () =>
    inv.save(type.path, { u_height: 5 }, type.id, true),
  );
  assert.equal(inv.get(type.path, type.id).data.u_height, 6);
  inv.save(type.path, { u_height: 7 }, type.id, true);
  assert.equal(inv.get(racks, rack.id).data.u_height, 7);
  rejects("u_height", () =>
    inv.save(racks, { rack_type: null, u_height: 5 }, rack.id, true),
  );
  rejects("starting_unit", () =>
    inv.save(racks, { rack_type: null, starting_unit: 6 }, rack.id, true),
  );
});

test("Cluster scope and host membership are checked in both directions", () => {
  const { inv, site, other, location, type, host } = setup();
  const base = { name: "Compute", type };
  rejects("scope_type", () => inv.save(clusters, { ...base, scope_id: site }));
  rejects("scope_id", () =>
    inv.save(clusters, { ...base, scope_type: "dcim.site" }),
  );
  rejects("scope_type", () =>
    inv.save(clusters, {
      ...base,
      scope_type: "dcim.manufacturer",
      scope_id: 1,
    }),
  );
  const cluster = inv.save(clusters, {
    ...base,
    scope_type: "dcim.location",
    scope_id: location,
  }).id;
  rejects("name", () =>
    inv.save(clusters, { ...base, scope_type: "dcim.site", scope_id: site }),
  );
  const remote = inv.save(clusters, {
    ...base,
    scope_type: "dcim.site",
    scope_id: other,
  }).id;
  rejects("cluster", () => inv.save(devices, { ...host, cluster }));
  rejects("cluster", () => inv.save(devices, { ...host, cluster: remote }));
  const device = inv.save(devices, { ...host, cluster, location }).id;
  rejects("scope", () =>
    inv.save(
      clusters,
      { name: "Migrated", scope_type: "dcim.site", scope_id: other },
      cluster,
      true,
    ),
  );
  rejects("non_field_errors", () => inv.save(vms, { name: "Unplaced" }));
  rejects("cluster", () =>
    inv.save(vms, { name: "Wrong", site: other, cluster }),
  );
  rejects("device", () =>
    inv.save(vms, { name: "Wrong", device, cluster: remote }),
  );
  rejects("cluster", () => inv.save(vms, { name: "Wrong", device }));
  inv.save(vms, { name: "Guest", site, device, cluster });
  rejects("non_field_errors", () => inv.save(vms, { name: "GUEST", cluster }));
  rejects("device", () => inv.save(devices, { cluster: null }, device, true));
  inv.save(vms, { site, name: "Site-only" });
});

test("Primary addresses must be assigned through the right host and IP family", () => {
  const { inv, host } = setup();
  const device = inv.save(devices, host).id;
  const second = inv.save(devices, { ...host, name: "Other" }).id;
  const iface = inv.save("dcim/interfaces", {
    name: "eth0",
    type: "1000base-t",
    device,
  });
  const ip = inv.save("ipam/ip-addresses", {
    address: "192.0.2.10/24",
    assigned_object_type: "dcim.interface",
    assigned_object_id: iface.id,
  }).id;
  const outside = inv.save("ipam/ip-addresses", {
    address: "198.51.100.20/24",
    nat_inside: ip,
  }).id;
  rejects("primary_ip4", () =>
    inv.save(devices, { primary_ip4: ip }, second, true),
  );
  rejects("primary_ip6", () =>
    inv.save(devices, { primary_ip6: ip }, device, true),
  );
  rejects("oob_ip", () => inv.save(devices, { oob_ip: outside }, second, true));
  assert.equal(
    inv.save(devices, { primary_ip4: outside }, device, true).data.primary_ip4,
    outside,
  );
});

test("Tag names, explicit references and incremental updates respect object type restrictions", () => {
  const { inv, host } = setup();
  const all = inv.save(tags, name("All"));
  const servers = inv.save(tags, {
    ...name("Servers"),
    object_types: ["dcim.device"],
  });
  rejects("object_types", () =>
    inv.save(tags, { ...name("Bad"), object_types: ["unknown.object"] }),
  );
  rejects("tags", () =>
    inv.save(sites, { ...name("Tagged"), tags: [servers.id] }),
  );
  rejects("tags", () => inv.save(devices, { ...host, tags: ["Unknown"] }));
  rejects("tags", () =>
    inv.save(devices, { ...host, tags: [{ name: "Missing" }] }),
  );
  rejects("remove_tags", () =>
    inv.save(devices, { ...host, remove_tags: [all.id] }),
  );
  const device = inv.save(devices, {
    ...host,
    tags: [{ slug: "all" }, all.id, { name: "Servers" }],
  });
  assert.deepEqual(device.data.tags, [all.id, servers.id]);
  const update = (patch: Data) => inv.save(devices, patch, device.id, true);
  rejects("tags", () => update({ tags: [all.id], add_tags: [servers.id] }));
  rejects("remove_tags", () =>
    update({ remove_tags: [servers.id], add_tags: ["Servers"] }),
  );
  rejects("object_types", () =>
    inv.save(tags, { object_types: ["dcim.site"] }, servers.id, true),
  );
  assert.deepEqual(update({ remove_tags: [{ id: all.id }] }).data.tags, [
    servers.id,
  ]);
  assert.deepEqual(
    update({ add_tags: ["All"], remove_tags: [servers.id] }).data.tags,
    [all.id],
  );
  assert.deepEqual(update({ tags: [] }).data.tags, []);
  assert.equal(inv.all(tags).length, 2);
});

test("Native device type YAML resolves existing tag names and rejects missing or ineligible tags", () => {
  const { inv } = setup();
  const tag = inv.save(tags, {
    ...name("Reviewed"),
    object_types: ["dcim.devicetype"],
  });
  inv.save(tags, { ...name("Sites"), object_types: ["dcim.site"] });
  function run(label: string) {
    return importDefinitions(
      inv,
      definitions(
        "manufacturer: Maker\nmodel: Model\nslug: model\ntags: [" +
          label +
          "]\n",
        "device-types",
        true,
      ),
    );
  }
  rejects("tags", () => run("Unknown"));
  rejects("tags", () => run('"1"'));
  rejects("tags", () => run("Sites"));
  assert.equal(inv.all(tags).length, 2);
  const [{ id }] = run("Reviewed");
  const row = inv.get(types, id);
  assert.deepEqual(row.data.tags, [tag.id]);
  const output = serialize(
    inv,
    row,
    new URL("https://example.test/api/dcim/device-types/"),
  );
  assert.equal((output.tags as Data[])[0].name, "Reviewed");
});
test("reject a list as a single foreign key and unresolved generic IDs", () => {
  const inv = new Inventory();
  assert.throws(
    () =>
      inv.save("dcim/device-types", {
        manufacturer: [],
        slug: "one",
        model: "One",
      }),
    /single related object/,
  );
  const prefix = {
    prefix: "192.0.2.0/24",
    scope_type: "dcim.site",
    scope_id: 999,
  };
  assert.throws(
    () => inv.save("ipam/prefixes", prefix),
    /Related object not found/,
  );
  assert.throws(
    () =>
      inv.save("ipam/ip-addresses", {
        address: "192.0.2.1/24",
        assigned_object_type: "dcim.interface",
        assigned_object_id: 19,
      }),
    /Related object not found/,
  );
  const site = inv.save("dcim/sites", { name: "Example", slug: "example" });
  const row = inv.save("ipam/prefixes", { ...prefix, scope_id: site.id });
  assert.throws(() => inv.remove(site.path, site.id), /referenced/);
  inv.remove(row.path, row.id);
  inv.remove(site.path, site.id);
});
test("protect one rear port position from multiple mappings", () => {
  const inv = new Inventory();
  const manufacturer = inv.save("dcim/manufacturers", {
    name: "Lab",
    slug: "lab",
  }).id;
  const device_type = inv.save("dcim/device-types", {
    manufacturer,
    model: "Panel",
    slug: "panel",
  }).id;
  const rear_port = inv.save("dcim/rear-port-templates", {
    device_type,
    name: "rear",
    type: "8p8c",
  }).id;
  const front = {
    device_type,
    type: "8p8c",
    rear_ports: [{ position: 1, rear_port, rear_port_position: 1 }],
  };
  inv.save("dcim/front-port-templates", { ...front, name: "one" });
  assert.throws(
    () => inv.save("dcim/front-port-templates", { ...front, name: "two" }),
    /already mapped/,
  );
});
