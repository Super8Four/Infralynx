import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseDeviceTypeImport, parseLibrary } from "../src/library/index.ts";

const fixture = (name: string) =>
  readFileSync(
    new URL(`../src/library/fixtures/${name}.yaml`, import.meta.url),
    "utf8",
  );
const minimal = {
  manufacturer: "Example",
  model: "X",
  slug: "example-x",
  u_height: 0.5,
  is_full_depth: false,
};
const body = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({ ...minimal, ...fields });

test("community Eaton outlet identifiers preserve quoted and unquoted leading zeros", () => {
  const text = fixture("eaton");
  const [record] = parseLibrary(text);
  assert.equal(record.manufacturer, "Eaton");
  const outlets = record["power-outlets"] as {
    name: string;
    power_port: string;
  }[];
  assert.equal(outlets.length, 24);
  for (const [i, outlet] of outlets.entries()) {
    assert.equal(outlet.name, String(i + 1).padStart(2, "0"));
    assert.equal(outlet.power_port, "Power");
  }
  assert.partialDeepStrictEqual(parseDeviceTypeImport(text)[0], record);
});

test("preserve PyYAML ambiguous scalar semantics and Unicode in a CRLF document", () => {
  const input = [
    "---",
    "manufacturer: Huawei",
    'model: "Ψ-24"',
    "slug: huawei-x",
    "u_height: 1",
    "is_full_depth: no",
    "part_number: 02351930",
    "comments: |",
    "  Testing",
    "  你好",
    "",
  ].join("\r\n");
  const [record] = parseLibrary(input);
  assert.equal(record.part_number, "02351930");
  assert.equal(record.is_full_depth, false);
  assert.equal(record.comments, "Testing\n你好\n");
  assert.equal(record.model, "Ψ-24");
});

test("documents and sequences preserve record order and distinguish a failed row", () => {
  const second = { ...minimal, model: "Y", slug: "example-y" };
  assert.deepEqual(
    parseLibrary(`${body()}\n---\n${JSON.stringify([second])}`),
    [minimal, second],
  );
  assert.deepEqual(parseLibrary(JSON.stringify([minimal, second])), [
    minimal,
    second,
  ]);
  assert.throws(
    () => parseLibrary(`${body()}\n---\n${body({ slug: "INVALID" })}`),
    /Record 2: \/slug/,
  );
  assert.throws(() => parseLibrary("[1]"), /must be object/);
  assert.throws(() => parseLibrary("---\nunknown"), /Invalid YAML data/);
  assert.throws(() => parseLibrary("[]"), /No records/);
  assert.throws(() => parseLibrary(""), /No records/);
});

test("present all fields and relationships of the upstream DeviceTypeTestCase YAML fixture", () => {
  const text = fixture("netbox-device");
  assert.throws(() => parseLibrary(text), /additional properties/);
  const [record] = parseDeviceTypeImport(text);
  assert.partialDeepStrictEqual(record, {
    manufacturer: "Generic",
    model: "TEST-1000",
    slug: "test-1000",
    default_platform: "Platform",
    u_height: 2,
    is_full_depth: false,
    airflow: "front-to-rear",
    subdevice_role: "parent",
    weight: 10,
    weight_unit: "kg",
    comments: "Test comment",
  });
  function rows(key: string) {
    const items = record[key] as Record<string, unknown>[];
    assert.equal(items.length, 3, key);
    return items;
  }
  assert.equal(rows("console-ports")[0].type, "de-9");
  assert.equal(rows("console-server-ports")[0].type, "rj-45");
  assert.equal(rows("power-ports")[0].type, "iec-60320-c14");
  assert.partialDeepStrictEqual(rows("power-outlets")[0], {
    type: "iec-60320-c13",
    power_port: "Power Port 1",
    feed_leg: "A",
  });
  assert.partialDeepStrictEqual(rows("cooling-intakes")[0], {
    type: "uqd",
    diameter: 1,
    diameter_unit: "in",
    max_flow: 100,
    max_flow_unit: "lpm",
  });
  assert.equal(rows("cooling-outflows")[0].cooling_intake, "Cooling Intake 1");
  assert.partialDeepStrictEqual(rows("interfaces")[0], {
    enabled: true,
    mgmt_only: true,
    type: "1000base-t",
  });
  assert.equal(rows("interfaces")[1].enabled, false);
  assert.equal(rows("front-ports")[0].positions, 1);
  assert.equal(rows("rear-ports")[0].positions, 1);
  assert.deepEqual(rows("port-mappings")[0], {
    front_port: "Front Port 1",
    rear_port: "Rear Port 1",
    front_port_position: 1,
    rear_port_position: 1,
  });
  assert.deepEqual(rows("module-bays")[0].module_bay_types, ["SFP28"]);
  assert.equal(rows("module-bays")[1].enabled, false);
  assert.equal(rows("device-bays")[0].enabled, true);
  assert.equal(rows("device-bays")[1].enabled, false);
  assert.equal(rows("inventory-items")[0].manufacturer, "Generic");
});

test("NetBox optional fields and defaults are distinct from strict community schema requirements", () => {
  const text =
    "manufacturer: Example\nmodel: Model\nslug: Model_X\nend_of_life: 2028-02-29\nairflow: null\ninterfaces:\n- name: eth0\n  type: 1000base-t\n  bridge: null\n  rf_role: null\n";
  const [record] = parseDeviceTypeImport(text);
  assert.partialDeepStrictEqual(record, {
    u_height: 1,
    is_full_depth: true,
    exclude_from_utilization: false,
    airflow: null,
    end_of_life: "2028-02-29",
  });
  assert.throws(
    () => parseDeviceTypeImport(text.replace("2028", "2027")),
    /end_of_life/,
  );
  assert.throws(() => parseLibrary(text), /Record 1/);
});

test("cross-field restrictions and decimal bounds apply to device types", () => {
  assert.equal(
    parseLibrary(body({ weight: 0.29, weight_unit: "kg" }))[0].weight,
    0.29,
  );
  for (const fields of [
    { weight: 1.234, weight_unit: "g" },
    { weight: 5 },
    { u_height: 1.25 },
    { u_height: -1 },
    { u_height: 1000 },
    { model: " " },
    { manufacturer: "" },
    { model: "a".repeat(101) },
    { slug: "x/route" },
    { extra: false },
    { airflow: "invalid" },
    { subdevice_role: "child" },
    { "device-bays": [{ name: "a" }] },
  ])
    assert.throws(() => parseLibrary(body(fields)), /Record 1/);
  assert.equal(
    parseLibrary(body({ u_height: 0, subdevice_role: "child" }))[0].u_height,
    0,
  );
  assert.equal(
    parseLibrary(
      body({ subdevice_role: "parent", "device-bays": [{ name: "A" }] }),
    )[0].subdevice_role,
    "parent",
  );
});

test("power and cooling relationships are scoped to the current definition", () => {
  const input = {
    name: "AC",
    type: "iec-60320-c14",
    maximum_draw: 80,
    allocated_draw: 100,
  };
  assert.throws(
    () => parseLibrary(body({ "power-ports": [input] })),
    /Allocated draw/,
  );
  assert.throws(
    () =>
      parseLibrary(
        body({
          "power-outlets": [
            { name: "out", type: "iec-60320-c13", power_port: "AC" },
          ],
        }),
      ),
    /Unknown power_port/,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(
        body({
          "cooling-outflows": [{ name: "out", cooling_intake: "missing" }],
        }),
      ),
    /Unknown cooling_intake/,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(
        body({ "cooling-intakes": [{ name: "in", diameter: 1 }] }),
      ),
    /diameter_unit/,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(
        body({ "cooling-intakes": [{ name: "in", max_flow: 1 }] }),
      ),
    /max_flow_unit/,
  );
});

test("mapping references are bounded by the port and unique on both sides", () => {
  const ports = {
    "front-ports": [{ name: "F", type: "8p8c", positions: 2 }],
    "rear-ports": [{ name: "R", type: "8p8c", positions: 2 }],
  };
  const pair = {
    front_port: "F",
    rear_port: "R",
    front_port_position: 1,
    rear_port_position: 1,
  };
  const input = (second: Record<string, unknown>) =>
    body({
      ...ports,
      "port-mappings": [
        pair,
        { ...pair, front_port_position: 2, rear_port_position: 2, ...second },
      ],
    });
  assert.equal(parseLibrary(input({})).length, 1);
  assert.throws(
    () => parseLibrary(input({ front_port: "no" })),
    /Unknown front port/,
  );
  assert.throws(
    () => parseLibrary(input({ front_port_position: 1 })),
    /Duplicate front port/,
  );
  assert.throws(
    () => parseLibrary(input({ rear_port_position: 1 })),
    /Duplicate rear port/,
  );
  assert.throws(
    () => parseLibrary(input({ rear_port_position: 3 })),
    /Invalid rear port position/,
  );
});

test("interface constraints include duplicate names, reference scope, wireless, channels and PoE", () => {
  const port = { name: "eth0", type: "1000base-t" };
  const child = {
    name: "eth0:1",
    type: "channel",
    parent: "eth0",
    channel_id: 1,
  };
  const parent = { ...port, channels: 4 };
  assert.throws(
    () => parseLibrary(body({ interfaces: [port, port] })),
    /Duplicate component name/,
  );
  assert.throws(
    () =>
      parseLibrary(body({ interfaces: [{ ...port, type: "unrecognized" }] })),
    /interfaces\/0\/type/,
  );
  assert.throws(
    () => parseLibrary(body({ interfaces: [{ ...port, bridge: "missing" }] })),
    /Unknown bridge/,
  );
  assert.throws(
    () => parseLibrary(body({ interfaces: [{ ...port, bridge: "eth0" }] })),
    /own bridge/,
  );
  assert.throws(
    () => parseLibrary(body({ interfaces: [{ ...port, poe_mode: "pd" }] })),
    /poe_type/,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(body({ interfaces: [{ ...port, rf_role: "ap" }] })),
    /Wireless role/,
  );
  assert.equal(
    parseDeviceTypeImport(body({ interfaces: [parent, child] })).length,
    1,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(
        body({ interfaces: [parent, { ...child, channel_id: 5 }] }),
      ),
    /Channel ID/,
  );
  assert.throws(
    () =>
      parseDeviceTypeImport(
        body({ interfaces: [parent, child, { ...child, name: "another" }] }),
      ),
    /already assigned/,
  );
});

test("independent module, module bay and rack schemas validate profile and dimensions", () => {
  const module = {
    manufacturer: "Example",
    model: "RAM",
    profile: "Memory",
    attribute_data: { class: "DDR5", size: 32 },
  };
  assert.deepEqual(parseLibrary(JSON.stringify(module), "module-types"), [
    module,
  ]);
  assert.throws(
    () =>
      parseLibrary(
        JSON.stringify({ ...module, attribute_data: { size: 32 } }),
        "module-types",
      ),
    /Record 1/,
  );
  const bay = { manufacturer: "Example", name: "Slot", slug: "slot" };
  assert.deepEqual(parseLibrary(JSON.stringify(bay), "module-bay-types"), [
    bay,
  ]);
  const rack = {
    manufacturer: "Example",
    model: "Cabinet",
    slug: "example-cabinet",
    form_factor: "4-post-frame",
    width: 19,
    u_height: 42,
    starting_unit: 1,
  };
  assert.deepEqual(parseLibrary(JSON.stringify(rack), "rack-types"), [rack]);
  assert.throws(
    () => parseLibrary(JSON.stringify({ ...rack, width: 21 }), "rack-types"),
    /width/,
  );
});

test("reject duplicate keys, tags, aliases, unsafe object properties and invalid scalars", () => {
  assert.throws(() => parseLibrary("slug: a\nslug: b"), /Duplicate YAML key/);
  assert.throws(() => parseLibrary("model: !unknown x"), /Invalid YAML/);
  assert.throws(() => parseLibrary("model: &name x\nslug: *name"), /aliases/);
  assert.throws(() => parseLibrary("model: ["), /Invalid YAML/);
  assert.throws(() => parseLibrary("weight: .inf"), /finite/);
  assert.throws(
    () => parseLibrary("weight: 9007199254740993"),
    /numeric range/,
  );
  assert.throws(() => parseLibrary('model: "\\0"'), /NUL/);
  assert.throws(() => parseLibrary(" ".repeat(2621441)), /limit/);
  assert.throws(
    () => parseLibrary("[".repeat(35) + "]".repeat(35)),
    /nesting limit/,
  );
  for (const key of ["__proto__", "constructor", "prototype", "<<"])
    assert.throws(
      () => parseLibrary(`data:\n  ${key}: 1`),
      /Unsupported YAML key/,
    );
});
