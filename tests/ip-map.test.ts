import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../src/catalog.ts";
import { snapshot } from "../src/database.ts";
import { seedDemo } from "../src/demo.ts";
import { Inventory } from "../src/inventory.ts";
import { ipMap } from "../src/ip-map.ts";

function map(inv: Inventory, query = "") {
  return ipMap(
    inv,
    new URL("https://inventory.example/api/ipam/map/?" + query),
  );
}

test("empty IP map has no placeholder area or cells", () => {
  assert.deepEqual(map(new Inventory()), {
    area: null,
    aggregates: [],
    prefixes: [],
    ranges: [],
    total: "0",
    used: 0,
    cells: [],
  });
});

test("demo IP map links nested prefixes, ranges and DNS without modifying inventory", () => {
  const inv = new Inventory();
  seedDemo(inv);
  const before = JSON.stringify(snapshot(inv));
  const overview = map(inv);
  assert.deepEqual(
    overview.aggregates.map((a) => a.label),
    ["192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24"],
  );
  assert.equal(overview.area?.kind, "aggregate");
  assert.equal(overview.total, "256");
  assert.equal(overview.cells.length, 256);
  assert.equal(overview.used, 27);
  assert.equal(overview.prefixes[0].used, 27);
  assert.equal(overview.ranges[0].used, 8);
  assert.equal(overview.cells[240].status, "free");
  assert.equal(overview.cells[200].status, "reserved");
  assert.equal(overview.cells[100].status, "reserved");
  assert.ok(overview.cells[100].addressId);
  assert.equal(overview.cells[170].status, "reserved");
  assert.equal(overview.cells[170].addressId, undefined);
  assert.equal(overview.cells[171].used, 0);
  const linked = overview.cells[75];
  assert.equal(linked.status, "assigned");
  assert.match(linked.detail, /demo-hbr-srv-01\.hbr\.demo\.example/);
  assert.equal(linked.label, "192.0.2.75");
  assert.equal(
    inv.get("ipam/ip-addresses", Number(linked.addressId)).data.address,
    "192.0.2.75/26",
  );
  const prefix = map(inv, "aggregate=1&prefix=" + linked.prefixId);
  assert.equal(prefix.area?.label, "192.0.2.64/26");
  assert.equal(prefix.cells.length, 64);
  assert.equal(prefix.used, 10);
  assert.deepEqual(prefix.ranges, overview.ranges);
  const range = map(inv, "range=" + linked.rangeId);
  assert.equal(range.area?.label, "192.0.2.70 - 192.0.2.105");
  assert.equal(range.cells.length, 36);
  assert.equal(range.used, 8);
  assert.equal(range.cells[5].prefixId, linked.prefixId);
  assert.equal(range.cells[0].status, "reserved");
  assert.equal(map(inv, "aggregate=2").area?.label, "198.51.100.0/24");
  assert.equal(JSON.stringify(snapshot(inv)), before);
});

test("numeric sorting, VRF filtering and unique host counts are independent of row order", () => {
  const inv = new Inventory();
  const rir = inv.save("ipam/rirs", { name: "Example", slug: "example" }).id;
  for (const prefix of [
    "2001:db8::/120",
    "203.0.113.128/25",
    "203.0.113.64/26",
  ])
    inv.save("ipam/aggregates", { prefix, rir });
  const vrf = inv.save("ipam/vrfs", { name: "Separate routing table" }).id;
  const privatePrefix = inv.save("ipam/prefixes", {
    prefix: "203.0.113.64/27",
    vrf,
  });
  inv.save("ipam/ip-addresses", {
    address: "203.0.113.69/27",
    vrf,
    status: "reserved",
  });
  const assigned = inv.save("ipam/ip-addresses", {
    address: "203.0.113.69/32",
    vrf,
    dns_name: "service.example",
  });
  inv.save("ipam/ip-ranges", {
    start_address: "203.0.113.70",
    end_address: "203.0.113.75",
    vrf,
  });
  const global = map(inv);
  assert.equal(global.area?.label, "203.0.113.64/26");
  assert.equal(global.used, 0);
  assert.equal(global.ranges.length, 0);
  assert.equal(global.prefixes.length, 0);
  assert.ok(global.cells.every((c) => c.status === "free"));
  const isolated = map(inv, "prefix=" + privatePrefix.id + "&vrf=" + vrf);
  assert.equal(isolated.used, 1);
  assert.equal(isolated.cells[5].addressId, assigned.id);
  assert.equal(isolated.cells[5].status, "assigned");
  assert.equal(isolated.cells[6].status, "reserved");
  assert.throws(() => map(inv, "prefix=" + privatePrefix.id), { status: 404 });
});

test("IPv6 map partitions a /1 exactly and distinguishes assigned, reserved and partially covered bins", () => {
  const inv = new Inventory();
  inv.save("ipam/prefixes", { prefix: "::/1" });
  inv.save("ipam/prefixes", { prefix: "80::/9", status: "reserved" });
  inv.save("ipam/ip-addresses", { address: "::2/128" });
  inv.save("ipam/ip-addresses", {
    address: "7fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff/128",
    status: "reserved",
  });
  inv.save("ipam/ip-addresses", { address: "0.0.0.2/32" });
  const result = map(inv);
  assert.equal(result.total, String(1n << 127n));
  assert.equal(result.used, 2);
  assert.equal(result.cells.length, 256);
  assert.ok(result.cells.every((c) => c.total === String(1n << 119n)));
  assert.equal(result.cells[0].status, "mixed");
  assert.equal(result.cells[0].used, 1);
  assert.equal(result.cells[1].status, "reserved");
  assert.equal(result.cells[2].status, "free");
  assert.equal(result.cells[255].status, "mixed");
  assert.equal(result.cells[255].used, 1);
  assert.doesNotThrow(() => JSON.stringify(result));
});

test("uneven ranges preserve all endpoints and select the tightest overlapping range", () => {
  const inv = new Inventory();
  const big = inv.save("ipam/ip-ranges", {
    start_address: "2001:db8::1",
    end_address: "2001:db8::101",
  });
  const small = inv.save("ipam/ip-ranges", {
    start_address: "2001:db8::ff",
    end_address: "2001:db8::101",
  });
  inv.save("ipam/ip-addresses", {
    address: "2001:db8::101",
    dns_name: "last.example",
  });
  const result = map(inv);
  assert.equal(result.area?.id, big.id);
  assert.equal(result.cells.length, 256);
  assert.equal(
    result.cells.reduce((n, c) => n + Number(c.total), 0),
    257,
  );
  assert.equal(result.cells[255].status, "mixed");
  assert.equal(result.cells[255].label, "2001:db8::100 - 2001:db8::101");
  assert.equal(result.cells[255].rangeId, small.id);
  assert.equal(result.cells[255].addressId, undefined);
  const detail = map(inv, "range=" + small.id);
  assert.equal(detail.cells.length, 3);
  assert.match(detail.cells[2].detail, /last\.example/);
  assert.equal(detail.cells[2].status, "assigned");
});

test("IP map rejects ambiguous, unknown and mismatched selections", () => {
  const inv = new Inventory();
  seedDemo(inv);
  for (const query of [
    "range=1&prefix=1",
    "aggregate=1&aggregate=2",
    "prefix=",
    "prefix=-1",
    "aggregate=2&prefix=1",
    "aggregate=1&range=6",
    "vrf=xyz",
    "vrf=9999999999999999999",
  ])
    assert.throws(
      () => map(inv, query),
      (e) => e instanceof ApiError && e.status === 400,
    );
  for (const query of ["aggregate=99", "prefix=99", "range=99", "vrf=99"])
    assert.throws(
      () => map(inv, query),
      (e) => e instanceof ApiError && e.status === 404,
    );
});
