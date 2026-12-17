import assert from "node:assert/strict";
import { test } from "node:test";
import { restore, snapshot } from "../src/database.ts";
import { seedDemo } from "../src/demo.ts";
import { seedTopology } from "../src/demo-topology.ts";
import { Inventory } from "../src/inventory.ts";
import { locateSite, siteMap } from "../src/site-map.ts";

const city = (physical_address: string) => locateSite({ physical_address });
const sites = "dcim/sites";

test("Site coordinates take priority, including zero, and invalid pairs cannot fall back to a city", () => {
  const physical_address = "Paris, France";
  for (const [latitude, longitude] of [
    [0, 0],
    [90, -180],
    [-90, 180],
    [48.123, -122.987],
  ]) {
    assert.deepEqual(locateSite({ physical_address, latitude, longitude }), {
      latitude,
      longitude,
      precision: "coordinates",
    });
  }
  for (const values of [
    { latitude: 0 },
    { longitude: 0 },
    { latitude: 91, longitude: 1 },
    { latitude: 0, longitude: -181 },
    { latitude: NaN, longitude: 0 },
    { latitude: "30", longitude: "40" },
  ])
    assert.equal(locateSite({ ...values, physical_address }), null);
});

test("Offline city lookup requires complete segments and consistent region and country", () => {
  assert.equal(city("Seattle"), null);
  assert.equal(city("Seattle Street, WA, USA"), null);
  assert.equal(city("Springfield, USA"), null);
  assert.equal(city("Portland, US"), null);
  assert.equal(city("Seattle, OR, USA"), null);
  assert.equal(city("Seattle, WA, Canada"), null);
  assert.equal(city("Portland, Maine, USA")?.latitude, 43.6722);
  assert.deepEqual(city("Portland, OR, USA"), {
    latitude: 45.522,
    longitude: -122.6819,
    precision: "city",
  });
  assert.deepEqual(city("Portland, Oregon"), city("Portland, OR, USA"));
  assert.deepEqual(
    city("100 Example Street\n Seattle; WA 98101-1234, U.S.A."),
    city("Seattle, Washington"),
  );
  assert.equal(city("Seattle, Washington")?.precision, "city");
  assert.equal(city("London, UK")?.latitude, 51.5019);
  assert.deepEqual(city("London, United Kingdom"), city("London, GB"));
  assert.equal(city("London, CA")?.latitude, 42.97);
  assert.equal(city("Sao Paulo, BR")?.precision, "city");
  assert.deepEqual(city("São Paulo, Brazil"), city("Sao Paulo, BR"));
});

test("The site map reports region labels, direct counts and unmapped sites without editing inventory", () => {
  const inv = new Inventory();
  assert.deepEqual(siteMap(inv), { sites: [] });
  const region = inv.save("dcim/regions", {
    name: "Region",
    slug: "region",
  }).id;
  const empty = inv.save(sites, { name: "Zulu", slug: "zulu" });
  const site = inv.save(sites, {
    name: "Alpha",
    slug: "alpha",
    region,
    physical_address: "Denver, CO",
  }).id;
  const location = inv.save("dcim/locations", {
    name: "Room",
    slug: "room",
    site,
  }).id;
  inv.save("dcim/racks", { site, name: "Rack", location });
  inv.save("ipam/prefixes", {
    prefix: "192.0.2.0/24",
    scope_type: "dcim.site",
    scope_id: site,
  });
  inv.save("ipam/prefixes", {
    prefix: "198.51.100.0/24",
    scope_type: "dcim.region",
    scope_id: region,
  });
  const before = structuredClone(snapshot(inv));
  const [first, last] = siteMap(inv).sites;
  assert.deepEqual(first, {
    id: site,
    name: "Alpha",
    region: "Region",
    address: "Denver, CO",
    status: "active",
    point: city("Denver, CO"),
    devices: 0,
    locations: 1,
    racks: 1,
    prefixes: 1,
    clusters: 0,
  });
  assert.deepEqual(last, {
    id: empty.id,
    name: "Zulu",
    region: "",
    address: "",
    status: "active",
    point: null,
    devices: 0,
    locations: 0,
    racks: 0,
    prefixes: 0,
    clusters: 0,
  });
  assert.deepEqual(snapshot(inv), before);
});

test("Demo topology requires the sample inventory and refuses to adopt edited sites", () => {
  const inv = new Inventory();
  assert.throws(() => seedTopology(inv), /sample inventory/);
  seedDemo(inv);
  const site = inv.all(sites)[0];
  inv.save(sites, { name: "Production" }, site.id, true);
  assert.throws(() => seedTopology(inv), /missing or edited/);
});

test("Demo topology adds linked sample records once and preserves a manually located site", () => {
  const inv = new Inventory();
  seedDemo(inv);
  const manual = inv.all(sites)[0];
  inv.save(
    sites,
    { latitude: 0, longitude: 0, physical_address: "Operator address" },
    manual.id,
    true,
  );
  assert.deepEqual(seedTopology(inv), { created: 16 });
  const map = siteMap(inv);
  assert.equal(map.sites.length, 3);
  for (const site of map.sites) {
    assert.partialDeepStrictEqual(site, {
      devices: 6,
      racks: 2,
      locations: 1,
      prefixes: 7,
      clusters: 1,
    });
    assert.equal(site.point?.precision, "coordinates");
    if (site.id === manual.id) {
      assert.equal(site.address, "Operator address");
      assert.equal(site.point?.latitude, 0);
    } else assert.ok(site.address.endsWith(", USA"));
    const cluster = inv
      .all("virtualization/clusters")
      .find((row) => row.data.scope_id === site.id);
    assert.equal(cluster?.data.scope_type, "dcim.site");
    const guests = inv
      .all("virtualization/virtual-machines")
      .filter((row) => row.data.site === site.id);
    assert.equal(guests.length, 2);
    assert.ok(guests.every((row) => row.data.cluster === cluster?.id));
  }
  const state = structuredClone(snapshot(inv));
  const replay = restore(structuredClone(state));
  assert.deepEqual(seedTopology(replay), { created: 0 });
  assert.deepEqual(snapshot(replay), state);
});
