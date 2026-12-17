import assert from "node:assert/strict";
import { test } from "node:test";
import { allocate } from "../src/allocate.ts";
import { Inventory } from "../src/inventory.ts";
import { ApiError, type Data } from "../src/catalog.ts";

const url = new URL(
  "https://netbox.example/api/ipam/prefixes/1/available-prefixes/?limit=1",
);
const prefixes = "ipam/prefixes",
  ranges = "ipam/ip-ranges",
  addresses = "ipam/ip-addresses";
const prefixAction = "available-prefixes",
  ipAction = "available-ips",
  vidAction = "available-vlans",
  asnAction = "available-asns";
const conflict = (e: unknown) => e instanceof ApiError && e.status === 409;
test("Prefix subtraction collapses descendants and ignores different VRFs", () => {
  const inv = new Inventory();
  const parent = inv.save(prefixes, { prefix: "10.0.0.0/24" });
  const vrf = inv.save("ipam/vrfs", { name: "Blue" });
  inv.save(prefixes, { prefix: "10.0.0.64/26" });
  inv.save(prefixes, { prefix: "10.0.0.64/27" });
  inv.save(prefixes, { prefix: "10.0.0.128/25", vrf: vrf.id });
  assert.deepEqual(allocate(inv, parent, prefixAction, undefined, url), [
    { family: 4, prefix: "10.0.0.0/26", vrf: null },
    { family: 4, prefix: "10.0.0.128/25", vrf: null },
  ]);
  const result = allocate(
    inv,
    parent,
    prefixAction,
    [{ prefix_length: 27 }, { prefix_length: 25 }, { prefix_length: 27 }],
    url,
  );
  assert.deepEqual(
    result.map((r) => r.prefix),
    ["10.0.0.0/27", "10.0.0.128/25", "10.0.0.32/27"],
  );
  assert.deepEqual(allocate(inv, parent, prefixAction, undefined, url), []);
});
test("Large IPv6 parent supports a single host followed by an aligned subnet", () => {
  const inv = new Inventory(),
    p = inv.save(prefixes, { prefix: "2001:db8::/32" });
  const result = allocate(
    inv,
    p,
    prefixAction,
    [{ prefix_length: 128 }, { prefix_length: 48 }],
    url,
  );
  assert.deepEqual(
    result.map((r) => r.prefix),
    ["2001:db8::/128", "2001:db8:1::/48"],
  );
});
test("Insufficient space and positional validation leave the inventory unchanged", () => {
  const inv = new Inventory(),
    parent = inv.save(prefixes, { prefix: "192.0.2.0/30" });
  assert.throws(
    () =>
      allocate(
        inv,
        parent,
        prefixAction,
        [{ prefix_length: 31 }, { prefix_length: 30 }],
        url,
      ),
    conflict,
  );
  assert.throws(
    () =>
      allocate(
        inv,
        parent,
        prefixAction,
        [{ prefix_length: 31 }, { prefix_length: "32" }, {}],
        url,
      ),
    (e) => {
      assert(e instanceof ApiError);
      assert.deepEqual(e.body, [
        {},
        { prefix_length: ["this field must be int type"] },
        { prefix_length: ["this field can not be missing"] },
      ]);
      return true;
    },
  );
  assert.equal(inv.all(prefixes).length, 1);
});
test("IP range includes boundaries, honors VRF, ignores duplicates and permits longer masks", () => {
  const inv = new Inventory(),
    vrf = inv.save("ipam/vrfs", { name: "Lab" });
  const parent = inv.save(ranges, {
    start_address: "10.0.0.0/30",
    end_address: "10.0.0.3/30",
    vrf: vrf.id,
  });
  inv.save(addresses, { address: "10.0.0.1/32", vrf: vrf.id });
  inv.save(addresses, { address: "10.0.0.1/30", vrf: vrf.id });
  inv.save(addresses, { address: "10.0.0.0/32" });
  const [first] = allocate(inv, parent, ipAction, undefined, url);
  assert.equal(first.address, "10.0.0.0/30");
  assert.equal((first.vrf as Data).id, vrf.id);
  assert.throws(
    () => allocate(inv, parent, ipAction, [{ prefix_length: 29 }], url),
    ApiError,
  );
  const batch = allocate(
    inv,
    parent,
    ipAction,
    [{ prefix_length: 32 }, {}, {}],
    url,
  );
  assert.deepEqual(
    batch.map((r) => r.address),
    ["10.0.0.0/32", "10.0.0.2/30", "10.0.0.3/30"],
  );
  assert.throws(() => allocate(inv, parent, ipAction, [{}], url), conflict);
});
test("Populated IPv6 range is exhausted without host enumeration", () => {
  const inv = new Inventory(),
    range = inv.save(ranges, {
      start_address: "2001:db8::/64",
      end_address: "2001:db8::ffff:ffff:ffff:ffff/64",
      mark_populated: true,
    });
  assert.deepEqual(allocate(inv, range, ipAction, undefined, url), []);
  assert.throws(() => allocate(inv, range, ipAction, [{}], url), conflict);
});
test("VLAN group uses ascending inclusive ranges, group-scoped reservations and atomic batches", () => {
  const inv = new Inventory();
  const group = inv.save("ipam/vlan-groups", {
    name: "Core",
    slug: "core",
    vid_ranges: [
      [100, 101],
      [200, 202],
    ],
  });
  inv.save("ipam/vlans", { vid: 100, name: "Core", group: group.id });
  inv.save("ipam/vlans", { vid: 101, name: "Other" });
  const [first] = allocate(inv, group, vidAction, undefined, url);
  assert.equal(first.vid, 101);
  assert.equal((first.group as Data).slug, "core");
  assert.throws(
    () =>
      allocate(
        inv,
        group,
        vidAction,
        [{ name: "Twin" }, { name: "Twin" }],
        url,
      ),
    ApiError,
  );
  assert.equal(inv.all("ipam/vlans").length, 2);
  const created = allocate(
    inv,
    group,
    vidAction,
    [{ name: "One", vid: 112 }, { name: "Two" }],
    url,
  );
  assert.deepEqual(
    created.map((r) => r.vid),
    [101, 200],
  );
});
test("ASN allocation skips occupied numbers, enforces RIR and bounds large reads", () => {
  const inv = new Inventory(),
    rir = inv.save("ipam/rirs", { name: "Test", slug: "test" });
  const range = inv.save("ipam/asn-ranges", {
    name: "All",
    slug: "all",
    rir: rir.id,
    start: 1,
    end: 4294967295,
  });
  inv.save("ipam/asns", { asn: 1, rir: rir.id });
  const page = allocate(inv, range, asnAction, undefined, url);
  assert.equal(page.length, 1);
  assert.equal(page[0].asn, 2);
  assert.equal((page[0].rir as Data).slug, "test");
  const created = allocate(
    inv,
    range,
    asnAction,
    [{ asn: 59, rir: 200 }, { description: "test" }],
    url,
  );
  assert.deepEqual(
    created.map((r) => r.asn),
    [2, 3],
  );
  assert.equal((created[0].rir as Data).id, rir.id);
  assert.equal(created[1].description, "test");
});
