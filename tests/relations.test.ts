import { test } from "node:test";
import assert from "node:assert/strict";
import { Inventory } from "../src/inventory.ts";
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
