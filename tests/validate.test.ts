import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, resource, type Data } from "../src/catalog.ts";
import { componentNames, templatePath } from "../src/components.ts";
import { validate } from "../src/validate.ts";

function check(path: string, fields: Data, previous?: Data) {
  return validate(resource(path), fields, previous, previous !== undefined);
}
function denied(path: string, fields: Data, key: string, previous?: Data) {
  assert.throws(
    () => check(path, fields, previous),
    (error: unknown) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      const body = error.body as Record<string, string[]>;
      assert.ok(body[key]?.[0], error.message);
      return true;
    },
  );
}
const base = { name: "Test", slug: "test" };
const deviceType = { model: "Router", slug: "router", manufacturer: 1 };

test("organization sort weights are integers independent of measured weights", () => {
  for (const path of ["ipam/roles", "extras/tags"]) {
    assert.equal(check(path, base).weight, 1000);
    assert.equal(check(path, { ...base, weight: 13 }).weight, 13);
    denied(path, { ...base, weight: 1.2 }, "weight");
  }
});
test("DCIM decimal limits preserve legitimate fractional values and reject precision loss", () => {
  const types = "dcim/device-types";
  for (const weight of ["0.29", 0.07, 999999.99]) {
    const row = check(types, { ...deviceType, weight, weight_unit: "kg" });
    assert.equal(row.weight, Number(weight));
    denied(types, { weight_unit: null }, "weight_unit", row);
  }
  for (const weight of [1.234, 0.001, 1000000, -0.01])
    denied(types, { ...deviceType, weight, weight_unit: "kg" }, "weight");
  denied(types, { ...deviceType, u_height: 1.25 }, "u_height");
  denied(types, { ...deviceType, subdevice_role: "child" }, "u_height");
  assert.equal(
    check(types, { ...deviceType, u_height: 0, subdevice_role: "child" })
      .u_height,
    0,
  );
  const sites = "dcim/sites";
  assert.equal(
    check(sites, { ...base, latitude: 12.123456 }).latitude,
    12.123456,
  );
  denied(sites, { ...base, longitude: 1.1234567 }, "longitude");
  denied(sites, { ...base, latitude: 91 }, "latitude");
});
test("all twelve template kinds tolerate omitted optional attributes when instantiating components", () => {
  assert.equal(componentNames.length, 12);
  for (const group of componentNames) {
    const body: Data = { name: "A", device_type: 1 };
    if (group === "interfaces") body.type = "1000base-t";
    if (["front-ports", "rear-ports"].includes(group)) body.type = "8p8c";
    const template = check(templatePath(group), body);
    const output = check(`dcim/${group}`, { ...template, device: 2 });
    assert.equal(output.name, "A");
    assert.equal(output.device, 2);
    if (group === "interfaces") {
      assert.equal(output.enabled, true);
      assert.equal(output.poe_mode, null);
      assert.equal(output.mgmt_only, false);
    }
  }
});
test("power ports bound allocation by maximum draw on create and update", () => {
  for (const [path, owner] of [
    ["dcim/power-ports", "device"],
    ["dcim/power-port-templates", "device_type"],
  ]) {
    const base = { name: "PSU", [owner]: 1, maximum_draw: 100 };
    const row = check(path, { ...base, allocated_draw: 100 });
    assert.equal(row.allocated_draw, 100);
    denied(path, { maximum_draw: 90 }, "allocated_draw", row);
    denied(path, { ...base, allocated_draw: 101 }, "allocated_draw");
    denied(path, { ...base, allocated_draw: 0 }, "allocated_draw");
  }
});
test("power feed defaults and supply-specific voltage restrictions", () => {
  const path = "dcim/power-feeds";
  const row = check(path, { name: "A", power_panel: 1 });
  assert.partialDeepStrictEqual(row, {
    voltage: 120,
    amperage: 15,
    max_utilization: 80,
    phase: "single-phase",
    type: "primary",
    supply: "ac",
  });
  denied(path, { voltage: 0 }, "voltage", row);
  denied(path, { voltage: -48 }, "voltage", row);
  assert.equal(check(path, { supply: "dc", voltage: -48 }, row).voltage, -48);
});
test("cooling measurements and rack dimensions require units", () => {
  const inlet = "dcim/cooling-intake-templates";
  const base = { device_type: 1, name: "Inlet", type: "uqd" };
  denied(inlet, { ...base, diameter: 1 }, "non_field_errors");
  denied(inlet, { ...base, max_flow: 100 }, "non_field_errors");
  denied(inlet, { ...base, max_flow: 1.234, max_flow_unit: "lpm" }, "max_flow");
  const row = check(inlet, {
    ...base,
    diameter: 25.4,
    diameter_unit: "mm",
    max_flow: 10,
    max_flow_unit: "lpm",
  });
  assert.equal(check(inlet, { diameter: null }, row).diameter_unit, null);
  const racks = "dcim/racks";
  const rack = check(racks, { name: "R", site: 1 });
  assert.partialDeepStrictEqual(rack, {
    width: 19,
    u_height: 42,
    starting_unit: 1,
  });
  denied(racks, { outer_width: 10 }, "non_field_errors", rack);
  denied(racks, { max_weight: 200 }, "non_field_errors", rack);
});
test("template ownership is exclusive and front and rear positions span 1 through 1024", () => {
  for (const group of ["front-ports", "rear-ports"]) {
    const path = templatePath(group);
    const input = { name: "A", type: "8p8c" };
    denied(path, input, "non_field_errors");
    denied(
      path,
      { ...input, device_type: 1, module_type: 1 },
      "non_field_errors",
    );
    const row = check(path, { ...input, module_type: 1 });
    assert.equal(row.positions, 1);
    assert.equal(check(path, { positions: 1024 }, row).positions, 1024);
    for (const positions of [0, 1025, 1.5])
      denied(path, { positions }, "positions", row);
  }
});
test("PoE, wireless role, parent and channel restrictions apply to interfaces and templates", () => {
  for (const [path, owner] of [
    ["dcim/interfaces", "device"],
    ["dcim/interface-templates", "device_type"],
  ]) {
    const body = { name: "eth0", [owner]: 1, type: "1000base-t" };
    denied(path, { ...body, type: "virtual", poe_mode: "pd" }, "poe_mode");
    denied(path, { ...body, poe_type: "type1-ieee802.3af" }, "poe_type");
    denied(path, { ...body, rf_role: "ap" }, "rf_role");
    denied(path, { ...body, parent: 1 }, "parent");
    denied(path, { ...body, type: "channel" }, "channel_id");
    denied(path, { ...body, channel_id: 1 }, "parent");
    denied(path, { ...body, channels: 2, type: "bridge" }, "channels");
    denied(
      path,
      { ...body, channels: 4, channel_id: 1, parent: 2 },
      "non_field_errors",
    );
    assert.equal(
      check(path, { ...body, channel_id: 1, parent: 2, type: "channel" })
        .channel_id,
      1,
    );
    assert.equal(
      check(path, { ...body, type: "ieee802.11ax", rf_role: "ap" }).rf_role,
      "ap",
    );
  }
});
test("device position requires a rack and face and uses half-unit steps", () => {
  const path = "dcim/devices";
  const device = { site: 1, device_type: 1, role: 1 };
  denied(path, { ...device, face: "front" }, "face");
  denied(path, { ...device, position: 1 }, "position");
  denied(path, { ...device, position: 1, rack: 1 }, "face");
  denied(
    path,
    { ...device, position: 1.25, rack: 1, face: "front" },
    "position",
  );
  assert.equal(
    check(path, { ...device, position: 1.5, rack: 1, face: "front" }).position,
    1.5,
  );
});
