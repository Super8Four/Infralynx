type Definition = Record<string, unknown>;
type Component = Definition & { name: string };
const virtual = new Set(["bridge", "virtual", "lag"]);
const wireless = new Set([
  "ieee802.11a",
  "ieee802.11g",
  "ieee802.11n",
  "ieee802.11ac",
  "ieee802.11ad",
  "ieee802.11ax",
  "ieee802.11ay",
  "ieee802.11be",
  "ieee802.15.1",
  "ieee802.15.4",
  "other-wireless",
  "gsm",
  "cdma",
  "lte",
  "4g",
  "5g",
]);

function components(record: Definition, key: string) {
  // Called only after schema validation.
  return (record[key] ?? []) as Component[];
}

function requiredName(value: unknown, path: string): asserts value is string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${path}: This field may not be blank.`);
}

/** Constraints that involve multiple fields or components of a single definition. */
export function validateDefinition(record: Definition, library: boolean) {
  requiredName(record.manufacturer, "manufacturer");
  const label = Object.hasOwn(record, "model") ? "model" : "name";
  requiredName(record[label], label);
  if (record.subdevice_role === "child" && record.u_height !== 0)
    throw new Error("u_height: Child device types must be 0U.");
  if (typeof record.u_height === "number") {
    if (record.u_height > 999.5)
      throw new Error(
        "u_height: Ensure that there are no more than 3 digits before the decimal point.",
      );
    if (!Number.isInteger(record.u_height * 2))
      throw new Error(
        "u_height: U height must be in increments of 0.5 rack units.",
      );
  }
  if (
    components(record, "device-bays").length &&
    record.subdevice_role !== "parent"
  )
    throw new Error(
      'subdevice_role: Must be set to "parent" to allow device bays.',
    );
  if (typeof record.weight === "number") {
    const weight = record.weight;
    if (weight > 999999.99 || Math.round(weight * 100) / 100 !== weight)
      throw new Error(
        "weight: Expected at most six whole and two fractional digits.",
      );
    if (!record.weight_unit)
      throw new Error("weight_unit: Must specify a unit when setting a weight");
  }

  for (const [key, items] of Object.entries(record)) {
    if (
      !Array.isArray(items) ||
      ["port-mappings", "module_bay_types", "tags"].includes(key)
    )
      continue;
    const names = new Set<string>();
    for (const [index, component] of items.entries()) {
      const path = `${key}[${index}].name`;
      const name = component.name;
      requiredName(name, path);
      const identity =
        key === "inventory-items" ? [component.parent, name].join(":") : name;
      if (names.has(identity))
        throw new Error(`${path}: Duplicate component name ${name}`);
      names.add(identity);
    }
  }

  for (const port of components(record, "power-ports")) {
    if (
      Number(port.maximum_draw) > 2147483647 ||
      Number(port.allocated_draw) > 2147483647
    )
      throw new Error(
        `power-ports/${port.name}: Maximum draw field value is 2147483647.`,
      );
    if (
      typeof port.allocated_draw === "number" &&
      typeof port.maximum_draw === "number" &&
      port.allocated_draw > port.maximum_draw
    )
      throw new Error(
        `power-ports/${port.name}: Allocated draw cannot exceed the maximum draw (${port.maximum_draw}W).`,
      );
  }
  for (const key of ["cooling-intakes", "cooling-outflows"]) {
    for (const port of components(record, key)) {
      for (const field of ["max_flow", "diameter"]) {
        const size = port[field];
        if (typeof size !== "number") continue;
        if (!port[`${field}_unit`])
          throw new Error(`${key}/${port.name}: Missing ${field}_unit.`);
        if (Math.round(size * 100) / 100 !== size)
          throw new Error(`${field}: Expected at most two fractional digits.`);
      }
    }
  }
  for (const [key, field, target] of [
    ["power-outlets", "power_port", "power-ports"],
    ["cooling-outflows", "cooling_intake", "cooling-intakes"],
  ]) {
    const known = new Set(components(record, target).map((item) => item.name));
    for (const item of components(record, key)) {
      const reference = item[field];
      if (typeof reference === "string" && !known.has(reference))
        throw new Error(`${key}/${item.name}: Unknown ${field} ${reference}`);
    }
  }

  const interfaces = new Map(
    components(record, "interfaces").map((port) => [port.name, port]),
  );
  const assigned = new Set<string>();
  for (const port of interfaces.values()) {
    const path = `interfaces/${port.name}: `;
    const type = String(port.type);
    if (
      (port.poe_type && !port.poe_mode) ||
      (library && port.poe_mode && !port.poe_type)
    )
      throw new Error(`${path}Specify both poe_mode and poe_type.`);
    if ((port.poe_mode || port.poe_type) && virtual.has(type))
      throw new Error(`${path}Virtual interfaces cannot have a PoE mode.`);
    if (port.rf_role && !wireless.has(type))
      throw new Error(
        `${path}Wireless role may be set only on wireless interfaces.`,
      );
    for (const field of ["bridge", "parent"]) {
      const reference = port[field];
      if (typeof reference !== "string") continue;
      if (port.name === reference)
        throw new Error(`${path}An interface cannot be its own ${field}.`);
      if (!interfaces.has(reference))
        throw new Error(`${path}Unknown ${field} ${reference}`);
    }
    if (
      port.channels &&
      (port.channel_id ||
        wireless.has(type) ||
        virtual.has(type) ||
        type === "channel")
    )
      throw new Error(
        `${path}Only a physical parent interface may be channelized.`,
      );
    if (type === "channel" && !port.channel_id)
      throw new Error(
        `${path}Channel interfaces must have a channel ID assigned.`,
      );
    if (port.parent && type !== "virtual" && !port.channel_id)
      throw new Error(
        `${path}Only virtual interfaces or channel subinterfaces may have a parent.`,
      );
    if (typeof port.channel_id === "number") {
      if (virtual.has(type) || wireless.has(type))
        throw new Error(
          `${path}Only physical or channel interfaces can have a channel ID.`,
        );
      const parent = interfaces.get(String(port.parent));
      if (
        !port.parent ||
        !parent?.channels ||
        port.channel_id > Number(parent.channels)
      )
        throw new Error(
          `${path}Channel ID must refer to a valid channel on its parent.`,
        );
      const channel = `${parent.name}:${port.channel_id}`;
      if (assigned.has(channel))
        throw new Error(`${path}Channel is already assigned.`);
      assigned.add(channel);
    }
  }

  for (const side of ["front", "rear"]) {
    const positions = new Map<string, number>();
    const used = new Set<string>();
    for (const port of components(record, `${side}-ports`)) {
      const count = Number(port.positions);
      if (count > 1024)
        throw new Error(`${side}-ports/${port.name}: Maximum 1024 positions.`);
      positions.set(port.name, count);
    }
    for (const item of components(record, "port-mappings")) {
      const name = String(item[`${side}_port`]);
      const position = Number(item[`${side}_port_position`]);
      const count = positions.get(name);
      if (count === undefined)
        throw new Error(`port-mappings: Unknown ${side} port ${name}`);
      if (position > count)
        throw new Error(
          `port-mappings: Invalid ${side} port position (${position}) on ${name}`,
        );
      const key = `${name}:${position}`;
      if (used.has(key))
        throw new Error(
          `port-mappings: Duplicate ${side} port position on ${key}`,
        );
      used.add(key);
    }
  }
}
