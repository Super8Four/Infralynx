/**
 * Differences between NetBox 4.7.7 DeviceTypeImportForm with the related
 * forms in dcim/forms/object_import.py and the community submission schema.
 * Keep the original submission schema unmodified for parseLibrary.
 */
import components from "./schema/components.json" with { type: "json" };
import deviceType from "./schema/devicetype.json" with { type: "json" };

function optional(schema: object) {
  return { anyOf: [schema, { type: "null" }] };
}
function collection(properties: Record<string, object>, required = ["name"]) {
  return {
    type: "array",
    items: {
      type: "object",
      required,
      properties,
      additionalProperties: false,
    },
  };
}

const device = deviceType.properties;
const templates = components.definitions;
const power = templates["power-port"].properties;
const outlet = templates["power-outlet"].properties;
const iface = templates.interface.properties;
const mapping = templates["port-mappings"].properties;
const enabled = { type: "boolean", default: true };
const color = { type: "string", pattern: "^([0-9a-fA-F]{6})?$" };
const channel = optional({ type: "integer", minimum: 1, maximum: 1024 });
const measurement = optional({
  type: "number",
  minimum: 0.01,
  maximum: 999999.99,
  multipleOf: 0.01,
});
const cooling = {
  name: power.name,
  label: power.label,
  description: power.description,
  type: optional({
    enum: ["uqd", "uqdb", "qdc", "camlock", "npt", "bsp", "proprietary"],
  }),
  diameter: measurement,
  diameter_unit: optional({ enum: ["mm", "cm", "in"] }),
};
const draw = optional({ type: "integer", minimum: 1, maximum: 2147483647 });

function port(key: "front-port" | "rear-port") {
  const port = templates[key].properties;
  return collection(
    {
      ...port,
      color,
      positions: { ...port.positions, maximum: 1024, default: 1 },
    },
    ["name", "type"],
  );
}

export const netboxSchema = {
  type: "object",
  required: ["manufacturer", "model", "slug"],
  additionalProperties: false,
  properties: {
    ...device,
    slug: { ...device.slug, pattern: "^[-a-zA-Z0-9_]+$" },
    u_height: { ...device.u_height, default: 1 },
    is_full_depth: { ...device.is_full_depth, default: true },
    exclude_from_utilization: { type: "boolean", default: false },
    default_platform: optional({ type: "string", maxLength: 100 }),
    weight: optional(device.weight),
    weight_unit: optional(device.weight_unit),
    airflow: optional(device.airflow),
    cooling_method: optional(device.cooling_method),
    subdevice_role: optional(device.subdevice_role),
    end_of_life: optional({ type: "string", format: "date" }),
    owner: optional({ type: "string", maxLength: 100 }),
    tags: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 100 },
      uniqueItems: true,
    },
    "console-ports": collection({
      ...templates["console-port"].properties,
      type: optional(templates["console-port"].properties.type),
    }),
    "console-server-ports": collection({
      ...templates["console-server-port"].properties,
      type: optional(templates["console-server-port"].properties.type),
    }),
    "power-ports": collection({
      ...power,
      type: optional(power.type),
      maximum_draw: draw,
      allocated_draw: draw,
    }),
    "power-outlets": collection({
      ...outlet,
      color,
      type: optional(outlet.type),
      power_port: optional(outlet.power_port),
      feed_leg: optional(outlet.feed_leg),
    }),
    "cooling-intakes": collection({
      ...cooling,
      max_flow: measurement,
      max_flow_unit: optional({ enum: ["lpm", "m3ph", "gpm"] }),
    }),
    "cooling-outflows": collection({
      ...cooling,
      cooling_intake: optional(power.name),
    }),
    interfaces: collection(
      {
        ...iface,
        enabled,
        mgmt_only: { ...iface.mgmt_only, default: false },
        parent: optional(iface.name),
        bridge: optional(iface.bridge),
        channels: channel,
        channel_id: channel,
        poe_mode: optional(iface.poe_mode),
        poe_type: optional(iface.poe_type),
        rf_role: optional(iface.rf_role),
      },
      ["name", "type"],
    ),
    "front-ports": port("front-port"),
    "rear-ports": port("rear-port"),
    "port-mappings": collection(
      {
        ...mapping,
        front_port_position: { ...mapping.front_port_position, default: 1 },
        rear_port_position: { ...mapping.rear_port_position, default: 1 },
      },
      ["front_port", "rear_port"],
    ),
    "module-bays": collection({
      ...templates["module-bay"].properties,
      enabled,
    }),
    "device-bays": collection({
      ...templates["device-bay"].properties,
      enabled,
    }),
    "inventory-items": collection({
      ...templates["inventory-item"].properties,
      role: optional(device.manufacturer),
      parent: optional({ type: "integer", minimum: 1 }),
    }),
  },
};
