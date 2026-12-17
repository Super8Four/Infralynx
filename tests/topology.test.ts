import assert from "node:assert/strict";
import { test } from "node:test";
import fastify from "fastify";
import type { Pool } from "pg";
import { api } from "../src/api.ts";
import { ApiError, type Data } from "../src/catalog.ts";
import { Inventory, type Row } from "../src/inventory.ts";
import { topology } from "../src/topology.ts";

const base = "https://test.example/netbox/api/dcim/";
const ends = "cable-terminations/";
const connected = "connected-device/?peer_device=";
const term = (row: Row) => ({
  object_type:
    "dcim." + row.path.split("/")[1].replaceAll("-", "").slice(0, -1),
  object_id: row.id,
});
function fixture() {
  const inv = new Inventory();
  const manufacturer = inv.save("dcim/manufacturers", {
    name: "Example",
    slug: "example",
  });
  const type = inv.save("dcim/device-types", {
    manufacturer: manufacturer.id,
    model: "Router",
    slug: "router",
  });
  const role = inv.save("dcim/device-roles", {
    name: "Router",
    slug: "router",
    color: "ff0000",
  });
  const site = inv.save("dcim/sites", { name: "Site", slug: "site" });
  const ports = ["alpha", "beta", "gamma"].map((name) => {
    const device = inv.save("dcim/devices", {
      name,
      role: role.id,
      site: site.id,
      device_type: type.id,
    });
    return inv.save("dcim/interfaces", {
      name: "eth0",
      type: "1000base-t",
      device: device.id,
    });
  });
  const cable = (a: Row, b: Row[], profile = "") =>
    inv.save("dcim/cables", {
      label: "uplink",
      a_terminations: [term(a)],
      b_terminations: b.map(term),
      profile,
      status: "connected",
    });
  const read = (path: string) => topology(inv, new URL(base + path));
  const lookup = (name: string) =>
    read(connected + name + "&peer_interface=eth0");
  return { inv, ports, cable, read, lookup };
}

test("Cable writes reject missing, duplicate, incompatible and over-capacity endpoints", () => {
  const {
    inv,
    ports: [a, b, c],
    cable,
  } = fixture();
  const power = inv.save("dcim/power-ports", {
    device: b.data.device,
    name: "AC",
  });
  for (const input of [
    {},
    { a_terminations: [term(a)] },
    ...[
      [],
      [null],
      [term(a)],
      [term(b), term(b)],
      [{ ...term(b), object_type: "dcim.device" }],
      [{ ...term(b), object_id: 9999 }],
      [{ ...term(b), object_id: 0 }],
      [term(power)],
      [term(b), term(power)],
    ].map((b_terminations) => ({ a_terminations: [term(a)], b_terminations })),
  ])
    assert.throws(() => inv.save("dcim/cables", input), { status: 400 });
  assert.throws(() => cable(a, [b, c], "single-1c1p"), { status: 400 });
  assert.equal(inv.all("dcim/cables").length, 0);
  const first = cable(a, [b]);
  assert.throws(() => cable(b, [c]), { status: 400 });
  assert.throws(() => cable(c, [a]), { status: 400 });
  assert.equal(
    inv.save(first.path, { label: "Still linked" }, first.id, true).data.label,
    "Still linked",
  );
  assert.equal(inv.all("dcim/cables").length, 1);
});

test("Rewiring and removing a cable release only detached endpoints", () => {
  const {
    inv,
    ports: [a, b, c],
    cable,
  } = fixture();
  const first = cable(a, [b]);
  const count = inv.changes.length;
  assert.throws(() => inv.remove(a.path, a.id), { status: 409 });
  assert.throws(() => inv.remove("dcim/devices", Number(b.data.device)), {
    status: 409,
  });
  assert.equal(inv.changes.length, count);
  inv.save(
    first.path,
    { b_terminations: [{ ...term(c), object_id: String(c.id) }] },
    first.id,
    true,
  );
  inv.remove("dcim/devices", Number(b.data.device));
  assert.ok(!inv.maybe(b.path, b.id));
  assert.throws(() => inv.remove(c.path, c.id), { status: 409 });
  inv.remove(first.path, first.id);
  inv.remove(c.path, c.id);
  assert.ok(!inv.maybe(c.path, c.id));
});

test("Cabled interfaces remain physical and cannot be marked connected separately", () => {
  const {
    inv,
    ports: [a, b],
    cable,
  } = fixture();
  for (const patch of [
    { mark_connected: true },
    { type: "virtual" },
    { type: "ieee802.11ax" },
  ]) {
    inv.save(
      b.path,
      { type: "1000base-t", mark_connected: false, ...patch },
      b.id,
      true,
    );
    assert.throws(() => cable(a, [b]), { status: 400 });
  }
  inv.save(b.path, { type: "5gbase-t" }, b.id, true);
  cable(a, [b]);
  assert.throws(() => inv.save(a.path, { mark_connected: true }, a.id, true), {
    status: 400,
  });
  assert.throws(() => inv.save(b.path, { type: "lag" }, b.id, true), {
    status: 400,
  });
});

test("Cable terminations reproduce the numeric cable reference and nested endpoint brief", () => {
  const { inv, ports, cable, read } = fixture();
  const c = cable(ports[0], [ports[1]]);
  const before = inv.changes.length;
  const response = read(ends);
  assert.equal(response.count, 2);
  const [a, b] = response.results as Data[];
  assert.equal(a.cable, c.id);
  assert.equal(a.cable_end, "A");
  assert.equal(a.display, "Cable uplink to eth0");
  assert.equal(a.url, base + ends + "1/");
  assert.equal(a.termination_id, ports[0].id);
  assert.equal(a.termination_type, "dcim.interface");
  assert.equal(a.connector, null);
  assert.equal(a.positions, null);
  assert.equal(b.cable_end, "B");
  assert.equal(((a.termination as Data).cable as Data).id, c.id);
  assert.equal(((b.termination as Data).device as Data).name, "beta");
  assert.deepEqual(read(ends + "1/"), a);
  assert.equal(inv.changes.length, before);
});

test("Cable filters, object filters, field selection and cursor navigation apply before projection", () => {
  const { ports, cable, read } = fixture();
  cable(ports[0], [ports[1]]);
  const page = read(
    ends +
      "?cable_id=1&cable_end=B&termination_type=dcim.interface&interface_id=2&fields=id,termination_id",
  );
  assert.deepEqual(page.results, [{ id: 2, termination_id: 2 }]);
  assert.equal(read(ends + "?consoleport_id=2").count, 0);
  assert.equal(read(ends + "?termination_id=2&termination_id=1").count, 2);
  const cursor = read(ends + "?start=0&limit=1&brief=1");
  assert.equal(cursor.count, null);
  assert.equal(new URL(String(cursor.next)).searchParams.get("start"), "2");
  assert.deepEqual(Object.keys((cursor.results as Data[])[0]).sort(), [
    "cable",
    "cable_end",
    "connector",
    "display",
    "id",
    "positions",
    "termination_id",
    "termination_type",
    "url",
  ]);
  assert.deepEqual(read(ends + "?ordering=-id&limit=1&fields=id").results, [
    { id: 2 },
  ]);
  assert.deepEqual(
    read(ends + "2/?omit=termination"),
    Object.fromEntries(
      Object.entries(read(ends + "2/")).filter(([k]) => k !== "termination"),
    ),
  );
  assert.throws(() => read(ends + "999/"), { status: 404 });
  assert.throws(() => read(ends + "?cable_id=999"), { status: 400 });
});

test("Connected device requires both names and resolves ordinary links in both directions", () => {
  const { ports, cable, read, lookup } = fixture();
  cable(ports[0], [ports[1]]);
  assert.equal(lookup("alpha").name, "beta");
  assert.equal(lookup("beta").name, "alpha");
  assert.throws(() => lookup("gamma"), { status: 404 });
  assert.throws(() => lookup("Alpha"), { status: 404 });
  assert.throws(() => read(connected + "alpha&peer_interface=eth9"), {
    status: 404,
  });
  assert.throws(
    () => read(connected + "alpha"),
    (e) =>
      e instanceof ApiError &&
      e.status === 400 &&
      (e.body as Data).detail ===
        'Request must include "peer_device" and "peer_interface" filters.',
  );
});

test("Breakout connectors expose positions and trace to the first interface on the far side", () => {
  const { ports, cable, read, lookup } = fixture();
  cable(ports[0], [ports[1], ports[2]], "breakout-1c2p-2c1p");
  const [a, b, c] = read(ends + "?brief=1").results as Data[];
  assert.deepEqual(a.positions, [1, 2]);
  assert.deepEqual(b.positions, [1]);
  assert.equal(c.connector, 2);
  assert.equal(c.termination_id, ports[2].id);
  assert.equal(read(ends + String(c.id) + "/").url, c.url);
  assert.equal(lookup("gamma").name, "alpha");
  assert.equal(lookup("alpha").name, "beta");
});

test("Pass-through front and rear ports continue a trace to the opposite device", () => {
  const { inv, ports, cable, lookup } = fixture();
  const common = { device: ports[2].data.device, type: "8p8c", positions: 1 };
  const rear = inv.save("dcim/rear-ports", { ...common, name: "rear" });
  const front = inv.save("dcim/front-ports", {
    ...common,
    name: "front",
    rear_ports: [{ position: 1, rear_port: rear.id, rear_port_position: 1 }],
  });
  cable(ports[0], [front]);
  assert.throws(() => lookup("alpha"), { status: 404 });
  cable(rear, [ports[1]]);
  assert.equal(lookup("alpha").name, "beta");
  assert.equal(lookup("beta").name, "alpha");
});

test("Removing one cable preserves the surviving termination IDs and removes stale paths", () => {
  const { inv, ports, cable, lookup, read } = fixture();
  const c = cable(ports[0], [ports[1]]);
  const port = inv.save("dcim/interfaces", {
    device: ports[0].data.device,
    type: "1000base-t",
    name: "eth1",
  });
  cable(port, [ports[2]]);
  inv.remove(c.path, c.id);
  assert.deepEqual(read(ends + "?fields=id").results, [{ id: 3 }, { id: 4 }]);
  assert.throws(() => lookup("beta"), { status: 404 });
  assert.equal(lookup("gamma").name, "alpha");
});
test("DCIM GET routes read a consistent snapshot and reject mutations", async (t) => {
  const { inv, ports, cable } = fixture();
  cable(ports[0], [ports[1]]);
  const rows = [...inv.ids.keys()]
    .flatMap((path) => inv.all(path))
    .map((row) => ({
      ...row,
      created: new Date(row.created),
      last_updated: new Date(row.last_updated),
    }));
  const statements: string[] = [];
  const pool = {
    connect: async () => ({
      query: async (sql: string) => {
        statements.push(sql);
        return { rows: sql.includes("FROM infralynx.objects") ? rows : [] };
      },
      release: () => {},
    }),
  } as unknown as Pool;
  const app = fastify();
  t.after(() => app.close());
  app.setErrorHandler((e, _, reply) => {
    if (e instanceof ApiError) return reply.code(e.status).send(e.body);
    throw e;
  });
  app.all("/api/*", (req, reply) =>
    api(
      pool,
      { username: "test", write: true },
      req,
      reply,
      new URL(req.url, "https://test.example"),
    ),
  );
  const path = "/api/dcim/";
  assert.equal((await app.inject(path + ends)).json().count, 2);
  assert.equal(
    (await app.inject(path + ends + "2/")).json().termination.device.name,
    "beta",
  );
  assert.equal(
    (await app.inject(path + connected + "alpha&peer_interface=eth0")).json()
      .name,
    "beta",
  );
  assert.equal((await app.inject(path + connected + "alpha")).statusCode, 400);
  assert.equal(
    (await app.inject(path + "connected-device/1/")).statusCode,
    404,
  );
  for (const url of [
    path + ends,
    path + ends + "1/",
    path + "connected-device/",
  ])
    assert.equal((await app.inject({ method: "POST", url })).statusCode, 405);
  assert.equal(statements.filter((s) => s.endsWith("READ ONLY")).length, 4);
  assert.equal(
    statements.some((s) => /^(INSERT|DELETE|UPDATE)/.test(s)),
    false,
  );
});
