import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { allocate } from "../src/allocate.ts";
import type { Data } from "../src/catalog.ts";
import { Inventory } from "../src/inventory.ts";
import { pagination } from "../src/pagination.ts";
import { policy, withPolicy } from "../src/request-policy.ts";
import { topology } from "../src/topology.ts";

const strict = {
  PAGINATE_COUNT: 1,
  MAX_PAGE_SIZE: 2,
  ENFORCE_GLOBAL_UNIQUE: true,
};
const alternate = {
  PAGINATE_COUNT: 4,
  MAX_PAGE_SIZE: 5,
  ENFORCE_GLOBAL_UNIQUE: false,
};
const url = (query = "") =>
  new URL("https://test.example/api/dcim/cable-terminations/" + query);

test("Overlapping async requests isolate immutable settings and restore the standalone policy", async () => {
  const initial = policy();
  const first = { ...strict };
  const expected = async (snapshot: typeof strict) => {
    await setImmediate();
    assert.deepEqual(policy(), snapshot);
    assert.ok(Object.isFrozen(policy()));
    assert.equal(pagination(url()).limit, snapshot.PAGINATE_COUNT);
    assert.equal(pagination(url("?limit=0")).limit, snapshot.MAX_PAGE_SIZE);
    await setImmediate();
    assert.deepEqual(policy(), snapshot);
  };
  const a = withPolicy(first, () => expected(strict));
  first.PAGINATE_COUNT = 100;
  const b = withPolicy(alternate, () => expected(alternate));
  await Promise.all([a, b]);
  assert.deepEqual(policy(), initial);
  assert.throws(
    () =>
      withPolicy(strict, () => {
        throw Error("request aborted");
      }),
    /aborted/,
  );
  assert.deepEqual(policy(), initial);
});

test("Availability responses honor request defaults and maximums without limiting batch allocation", () => {
  const inv = new Inventory();
  const parent = inv.save("ipam/vlan-groups", { name: "Lab", slug: "lab" });
  const count = (q: string) =>
    allocate(inv, parent, "available-vlans", undefined, url(q)).length;
  withPolicy(strict, () => {
    assert.equal(count(""), 1);
    assert.equal(count("?limit=invalid"), 1);
    assert.equal(count("?limit=200"), 2);
    assert.equal(count("?limit=0"), 2);
    const batch = ["A", "B", "C"].map((name) => ({ name }));
    assert.equal(
      allocate(inv, parent, "available-vlans", batch, url()).length,
      3,
    );
  });
  withPolicy(alternate, () => {
    assert.equal(count(""), 4);
    assert.equal(count("?limit=0"), 5);
  });
});

test("Global IPAM uniqueness applies per request while VRF rules remain independent", () => {
  const inv = new Inventory();
  const unique = inv.save("ipam/vrfs", {
    name: "Unique",
    enforce_unique: true,
  });
  const shared = inv.save("ipam/vrfs", {
    name: "Shared",
    enforce_unique: false,
  });
  const prefix = (vrf?: number) =>
    inv.save("ipam/prefixes", { vrf: vrf ?? null, prefix: "192.0.2.0/24" });
  const address = (mask: number) =>
    inv.save("ipam/ip-addresses", { address: "192.0.2.1/" + mask });
  withPolicy(strict, () => {
    prefix();
    address(24);
    assert.throws(() => prefix(), { status: 400 });
    assert.throws(() => address(32), { status: 400 });
    prefix(shared.id);
    prefix(shared.id);
  });
  withPolicy(alternate, () => {
    prefix();
    address(32);
    prefix(unique.id);
    assert.throws(() => prefix(unique.id), { status: 400 });
  });
});

test("Topology batches include all nested endpoints on capped pages", () => {
  const stamp = "2026-01-01T00:00:00Z";
  const row = (path: string, id: number, data: Data) => ({
    path,
    id,
    data,
    metadata: {},
    created: stamp,
    last_updated: stamp,
  });
  const end = (object_id: number) => [
    { object_type: "dcim.interface", object_id },
  ];
  const inv = new Inventory([
    row("dcim/interfaces", 1, { name: "p1" }),
    row("dcim/interfaces", 2, { name: "p2" }),
    row("dcim/interfaces", 3, { name: "p3" }),
    row("dcim/interfaces", 4, { name: "p4" }),
    row("dcim/cables", 1, { a_terminations: end(1), b_terminations: end(2) }),
    row("dcim/cables", 2, { a_terminations: end(3), b_terminations: end(4) }),
  ]);
  withPolicy(strict, () => {
    assert.equal((topology(inv, url()).results as Data[]).length, 1);
    const page = topology(inv, url("?limit=99"));
    assert.equal(page.count, 4);
    assert.deepEqual(
      (page.results as Data[]).map((r) => (r.termination as Data).name),
      ["p1", "p2"],
    );
    const second = topology(inv, new URL(String(page.next)));
    assert.deepEqual(
      (second.results as Data[]).map((r) => (r.termination as Data).name),
      ["p3", "p4"],
    );
  });
});
