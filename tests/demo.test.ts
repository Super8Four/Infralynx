import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { restore, snapshot } from "../src/database.ts";
import { seedDemo } from "../src/demo.ts";
import { Inventory } from "../src/inventory.ts";
import { availableIPs, parseAddress } from "../src/ipam.ts";
import { withPolicy } from "../src/request-policy.ts";

test("demo CLI fails closed before opening the database", () => {
  const run = spawnSync(process.execPath, ["src/demo.ts"], {
    encoding: "utf8",
    env: { ALLOW_DEMO_SEED: "1" },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /ALLOW_DEMO_SEED=true/);
  assert.equal(run.stdout, "");
});

test("demo inventory links documentation IP space to populated racks and leaves free allocations", () => {
  const inv = new Inventory();
  const result = withPolicy(
    { MAX_PAGE_SIZE: 1000, PAGINATE_COUNT: 50, ENFORCE_GLOBAL_UNIQUE: true },
    () => seedDemo(inv),
  );
  assert.equal(result.created, 189);
  assert.equal(result.skipped, 0);
  assert.deepEqual(result.counts, {
    "ipam/rirs": 1,
    "dcim/manufacturers": 1,
    "dcim/device-roles": 3,
    "dcim/device-types": 3,
    "ipam/roles": 7,
    "dcim/sites": 3,
    "dcim/racks": 3,
    "ipam/aggregates": 3,
    "ipam/prefixes": 21,
    "ipam/ip-ranges": 9,
    "dcim/devices": 18,
    "dcim/interfaces": 36,
    "ipam/ip-addresses": 81,
  });
  const ips = inv.all("ipam/ip-addresses").map((r) => r.data);
  const ranges = inv.all("ipam/ip-ranges").map((r) => r.data);
  const prefixes = inv.all("ipam/prefixes").map((r) => r.data);
  assert.equal(
    new Set(ips.map((ip) => String(ip.address).split("/")[0])).size,
    81,
  );
  assert.equal(new Set(ips.map((ip) => ip.dns_name)).size, 81);
  assert.equal(
    ips.filter((ip) => ip.assigned_object_type === "dcim.interface").length,
    36,
  );
  for (const ip of ips) {
    assert.match(String(ip.dns_name), /\.demo\.example$/);
    const host = parseAddress(ip.address, "address");
    assert.ok(host.network < host.value && host.value < host.last);
  }
  for (const { data } of inv.all("dcim/devices")) {
    const primary = inv.get("ipam/ip-addresses", Number(data.primary_ip4)).data;
    const iface = inv.get(
      "dcim/interfaces",
      Number(primary.assigned_object_id),
    ).data;
    const device = inv.get("dcim/devices", Number(iface.device)).data;
    assert.equal(device.name, data.name);
    assert.equal(inv.get("dcim/racks", Number(data.rack)).data.site, data.site);
  }
  for (const net of ["192.0.2.", "198.51.100.", "203.0.113."]) {
    assert.equal(
      ips.filter((ip) => String(ip.address).startsWith(net)).length,
      27,
    );
    assert.ok(
      prefixes.some(
        (p) => p.prefix === net + "0/24" && p.status === "container",
      ),
    );
    const clients = prefixes.find((p) => p.prefix === net + "128/26");
    assert.ok(clients);
    const free = availableIPs(clients, ips, ranges, 100);
    assert.ok(free.includes(net + "136/26"));
    assert.ok(!free.includes(net + "135/26"));
    assert.ok(!free.includes(net + "170/26"));
    assert.equal(free.length, 62 - 7 - 16);
  }
});

test("replaying a persisted seed keeps edits, names and counters unchanged", () => {
  const inv = new Inventory();
  seedDemo(inv);
  inv.save(
    "ipam/rirs",
    { name: "Custom registry", slug: "custom-registry" },
    1,
    true,
  );
  inv.save("dcim/sites", { name: "Renamed campus" }, 1, true);
  inv.save(
    "ipam/ip-addresses",
    { address: "192.0.2.3/27", description: "Operator edit" },
    1,
    true,
  );
  const saved = snapshot(inv);
  const replay = restore(JSON.parse(JSON.stringify(saved)));
  assert.equal(seedDemo(replay).created, 0);
  assert.deepEqual(snapshot(replay), saved);
  assert.equal(replay.changes.length, 0);
});

test("preexisting test data is never adopted, overwritten or duplicated", () => {
  const inv = new Inventory();
  const registry = inv.save("ipam/rirs", {
    name: "Existing",
    slug: "existing",
  });
  inv.save("ipam/aggregates", { prefix: "192.0.2.0/25", rir: registry.id });
  inv.save("ipam/prefixes", {
    prefix: "192.0.2.0/27",
    description: "Existing",
  });
  inv.save("ipam/ip-addresses", { address: "192.0.2.2/32" });
  inv.save("ipam/ip-addresses", { address: "192.0.2.178/26" });
  inv.save("ipam/ip-ranges", {
    start_address: "192.0.2.69/24",
    end_address: "192.0.2.76/24",
    mark_populated: true,
  });
  const before = snapshot(inv);
  const result = seedDemo(inv);
  for (const row of before.rows)
    assert.deepEqual(inv.get(row.path, row.id), row);
  assert.equal(result.counts["ipam/aggregates"], 2);
  assert.equal(result.counts["ipam/prefixes"], 20);
  assert.equal(result.counts["ipam/ip-ranges"], 7);
  const addresses = inv
    .all("ipam/ip-addresses")
    .map((row) => String(row.data.address).split("/")[0]);
  assert.equal(addresses.filter((a) => a === "192.0.2.2").length, 1);
  assert.ok(!addresses.includes("192.0.2.71"));
  assert.ok(!addresses.includes("192.0.2.75"));
  assert.equal(seedDemo(inv).created, 0);
});

test("an unrelated registry using the reserved slug blocks seeding", () => {
  const inv = new Inventory();
  inv.save("ipam/rirs", { name: "Unrelated", slug: "infralynx-demo-registry" });
  const before = snapshot(inv);
  assert.throws(() => seedDemo(inv), /slug already exists/i);
  assert.deepEqual(snapshot(inv), before);
});
