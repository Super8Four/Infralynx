import assert from "node:assert/strict";
import { test } from "node:test";
import { resource, type Data } from "../src/catalog.ts";
import { Inventory, type Row } from "../src/inventory.ts";
import { trace } from "../src/trace.ts";

type Segment = [Data[], Data, Data[]];
type Path = {
  path: Data[][];
  is_active: boolean;
  is_complete: boolean;
  is_split: boolean;
};
const link = (row: Row) => ({
  object_type:
    row.path.split("/")[0] + "." + resource(row.path).model.toLowerCase(),
  object_id: row.id,
});
const named = (name: string) => ({ name, slug: name.toLowerCase() });
const url = (row: Row, action = "trace", query = "") =>
  new URL(
    "https://test.example/api/" +
      row.path +
      "/" +
      row.id +
      "/" +
      action +
      "/" +
      query,
  );
function fixture() {
  const inv = new Inventory();
  const site = inv.save("dcim/sites", named("Site"));
  const vendor = inv.save("dcim/manufacturers", named("Vendor"));
  const type = inv.save("dcim/device-types", {
    manufacturer: vendor.id,
    model: "Router",
    slug: "router",
  });
  const role = inv.save("dcim/device-roles", {
    ...named("Role"),
    color: "336699",
  });
  const devices = ["Alpha", "Beta", "Panel"].map((name) =>
    inv.save("dcim/devices", {
      name,
      role: role.id,
      site: site.id,
      device_type: type.id,
    }),
  );
  const interfaces = devices.map((d, i) =>
    inv.save("dcim/interfaces", {
      device: d.id,
      type: "1000base-t",
      name: "eth" + i,
    }),
  );
  const cable = (a: Row, b: Row | Row[], data: Data = {}) =>
    inv.save("dcim/cables", {
      label: "Line",
      a_terminations: [link(a)],
      b_terminations: (Array.isArray(b) ? b : [b]).map(link),
      ...data,
    });
  const get = (row: Row) => trace(inv, url(row)) as Segment[];
  const paths = (row: Row) => trace(inv, url(row, "paths")) as Path[];
  return { inv, site, devices, interfaces, cable, get, paths };
}

test("Trace projects both endpoints and scalar cable status in either direction", () => {
  const {
    inv,
    interfaces: [a, b],
    cable,
    get,
  } = fixture();
  assert.deepEqual(get(a), []);
  const c = cable(a, b, { length: 3.5, length_unit: "m", status: "planned" });
  const [[near, wire, far]] = get(a);
  assert.equal(near[0].name, "eth0");
  assert.equal(far[0].name, "eth1");
  assert.equal(wire.id, c.id);
  assert.equal(wire.status, "planned");
  assert.equal(wire.length, 3.5);
  assert.equal(wire.length_unit, "m");
  assert.equal(Object.hasOwn(wire, "tags"), false);
  assert.equal(get(b)[0][2][0].id, a.id);
  assert.throws(() => trace(inv, url(a, "paths")), { status: 404 });
  assert.throws(() => trace(inv, url({ ...a, id: 999 })), { status: 404 });
});

test("Pass-through ports retain incomplete paths and reverse active flags for planned cables", () => {
  const {
    inv,
    devices,
    interfaces: [a, b],
    cable,
    get,
    paths,
  } = fixture();
  const data = { device: devices[2].id, type: "8p8c", positions: 1 };
  const rear = inv.save("dcim/rear-ports", { ...data, name: "Rear" });
  const front = inv.save("dcim/front-ports", {
    ...data,
    name: "Front",
    rear_ports: [{ position: 1, rear_port: rear.id, rear_port_position: 1 }],
  });
  cable(a, front);
  assert.deepEqual(get(a)[1].slice(1), [[], []]);
  assert.equal(paths(front)[0].is_complete, false);
  cable(rear, b, { status: "planned" });
  assert.equal(get(b)[1][2][0].name, "eth0");
  const found = paths(rear);
  assert.equal(found.length, 2);
  for (const p of found) {
    assert.equal(p.path.length, 6);
    assert.equal(p.is_complete, true);
    assert.equal(p.is_active, false);
    assert.equal(p.is_split, false);
  }
  assert.deepEqual(paths(front), found);
});

test("An unpositioned rear connection is split and cannot claim a remote endpoint", () => {
  const {
    inv,
    devices,
    interfaces: [a],
    cable,
    paths,
  } = fixture();
  const rear = inv.save("dcim/rear-ports", {
    device: devices[2].id,
    type: "8p8c",
    positions: 2,
    name: "Rear",
  });
  cable(a, rear);
  const [p] = paths(rear);
  assert.equal(p.is_split, true);
  assert.equal(p.is_complete, false);
});

test("Physical circuit sides trace through to a device, virtual terminations are not physical path nodes", () => {
  const {
    inv,
    interfaces: [a, b],
    cable,
    get,
    paths,
  } = fixture();
  const provider = inv.save("circuits/providers", named("ISP"));
  const type = inv.save("circuits/circuit-types", named("Fiber"));
  const circuit = inv.save("circuits/circuits", {
    cid: "X",
    provider: provider.id,
    type: type.id,
  });
  const [first, last] = ["A", "Z"].map((term_side) =>
    inv.save("circuits/circuit-terminations", {
      circuit: circuit.id,
      term_side,
    }),
  );
  cable(a, first);
  cable(last, b);
  assert.equal(get(a)[1][2][0].name, "eth1");
  assert.equal(paths(first).length, 2);
  assert.deepEqual(paths(first), paths(last));
  const vt = inv.save("circuits/virtual-circuit-types", named("VX"));
  const network = inv.save("circuits/provider-networks", {
    name: "WAN",
    provider: provider.id,
  });
  const vc = inv.save("circuits/virtual-circuits", {
    cid: "V1",
    type: vt.id,
    provider_network: network.id,
  });
  const end = inv.save("circuits/virtual-circuit-terminations", {
    virtual_circuit: vc.id,
    interface: b.id,
  });
  assert.deepEqual(paths(end), []);
});

test("Console ports, power ports, power feeds and power outlets use the same real trace", () => {
  const { inv, site, devices, cable, get } = fixture();
  const port = (kind: string, name: string, index: number) =>
    inv.save("dcim/" + kind, { name, device: devices[index].id });
  const panel = inv.save("dcim/power-panels", { name: "Panel", site: site.id });
  const feed = inv.save("dcim/power-feeds", {
    name: "UPS",
    power_panel: panel.id,
  });
  for (const [a, b] of [
    [
      port("console-ports", "Serial", 0),
      port("console-server-ports", "Terminal", 1),
    ],
    [port("power-ports", "AC", 0), port("power-outlets", "PDU", 1)],
    [feed, port("power-ports", "Backup", 0)],
  ]) {
    cable(a, b);
    assert.equal(get(a)[0][2][0].name, b.data.name);
    assert.equal(get(b)[0][2][0].name, a.data.name);
  }
});

test("Profile breakout maps remote positions and SVG escapes labels", () => {
  const {
    inv,
    interfaces: [a, b, c],
    cable,
    get,
  } = fixture();
  cable(a, [b, c], {
    profile: "breakout-1c2p-2c1p",
    label: "<script>alert(1)</script>",
  });
  assert.deepEqual(
    get(a)[0][2].map((e) => e.name),
    ["eth1", "eth2"],
  );
  assert.equal(get(c)[0][2][0].name, "eth0");
  const svg = String(trace(inv, url(a, "trace", "?render=svg&width=640")));
  assert.match(svg, /^<svg .*width="640"/);
  assert.match(svg, /&lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(
    String(trace(inv, url(a, "trace", "?render=svg&width=invalid"))),
    /width="400"/,
  );
});
