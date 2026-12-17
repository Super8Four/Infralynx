import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Inventory } from "../src/inventory.ts";
import {
  definitions,
  importDefinitions,
  exportDefinition,
} from "../src/importer.ts";
import { availableIPs } from "../src/ipam.ts";
import { pagination, pageLinks } from "../src/pagination.ts";
const named = (name: string) => ({ name, slug: name });
for (const [name, count] of [
  ["eaton", 28],
  ["netbox-device", 36],
] as const)
  test(name + " device templates import, export and instantiate", () => {
    const text = readFileSync(
      new URL("../src/library/fixtures/" + name + ".yaml", import.meta.url),
      "utf8",
    );
    const inv = new Inventory();
    const data = definitions(text, "device-types", name === "netbox-device");
    const [result] = importDefinitions(inv, data);
    assert.equal(result.components, count);
    const type = inv.get("dcim/device-types", result.id);
    const exported = exportDefinition(inv, type);
    const second = new Inventory();
    const [again] = importDefinitions(
      second,
      definitions(exported, "device-types", true),
    );
    assert.deepEqual(again, result);
    assert.equal(
      exportDefinition(second, second.get(type.path, again.id)),
      exported,
    );
    const role = inv.save("dcim/device-roles", named("router"));
    const site = inv.save("dcim/sites", named("edge"));
    const device = inv.save("dcim/devices", {
      name: "d1",
      device_type: result.id,
      role: role.id,
      site: { slug: "edge" },
    });
    assert.equal(device.data.site, site.id);
    const outlet = inv.all("dcim/power-outlets")[0];
    assert.equal(
      inv.get("dcim/power-ports", Number(outlet.data.power_port)).data.device,
      device.id,
    );
    assert.throws(() => inv.remove(type.path, type.id), /referenced/);
    inv.remove(device.path, device.id);
    assert.equal(inv.all("dcim/power-outlets").length, 0);
    inv.remove(type.path, type.id);
    assert.equal(inv.all("dcim/power-outlet-templates").length, 0);
  });
test("uniqueness, missing references and hierarchy cycles", () => {
  const inv = new Inventory();
  const root = inv.save("dcim/regions", named("root"));
  const child = inv.save("dcim/regions", {
    ...named("child"),
    parent: root.id,
  });
  assert.throws(
    () => inv.save(root.path, { parent: child.id }, root.id, true),
    /circular/,
  );
  assert.throws(
    () => inv.save("dcim/sites", { ...named("lost"), region: 9 }),
    /not found/,
  );
  inv.save("dcim/sites", named("one"));
  assert.throws(() => inv.save("dcim/sites", named("one")), /exists/);
});
test("IPv4 network normalization, pool, long IPv6 subnet and ranges", () => {
  const inv = new Inventory();
  const p = inv.save("ipam/prefixes", { prefix: "192.0.2.3/30" }).data;
  assert.equal(p.prefix, "192.0.2.0/30");
  assert.deepEqual(availableIPs(p, [], [], 4), [
    "192.0.2.1/30",
    "192.0.2.2/30",
  ]);
  assert.equal(availableIPs({ ...p, is_pool: true }, [], [], 4).length, 4);
  assert.equal(
    availableIPs({ ...p, prefix: "192.0.2.0/31" }, [], [], 4).length,
    2,
  );
  const v = inv.save("ipam/prefixes", { prefix: "2001:db8::/32" }).data;
  const range = {
    vrf: null,
    start_address: "2001:db8::1/32",
    end_address: "2001:db8:ffff::/32",
    mark_populated: true,
  };
  assert.deepEqual(availableIPs(v, [], [range], 1), ["2001:db8:ffff::1/32"]);
  assert.throws(() => inv.save("ipam/prefixes", { prefix: "::/0" }), /mask/);
});
test("cursor is inclusive and forward only, clamping and incompatible query parameters", () => {
  const url = new URL("http://example.test/api/dcim/sites/?start=0&limit=2");
  assert.deepEqual(pageLinks(url, pagination(url), 4, [8, 11]), {
    count: null,
    next: "http://example.test/api/dcim/sites/?limit=2&start=12",
    previous: null,
  });
  url.searchParams.set("offset", "0");
  assert.throws(() => pagination(url), /mutually exclusive/);
  url.search = "?start=1&ordering=name";
  assert.throws(() => pagination(url), /Ordering/);
  url.search = "?limit=0";
  assert.equal(pagination(url).limit, 1000);
  assert.equal(pagination(url, 50, 0).limit, 0);
  url.search = "?start=-1";
  assert.throws(() => pagination(url), /non-negative/);
});
