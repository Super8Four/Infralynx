import {
  type Data,
  type Field,
  type Resource,
  ApiError,
  invalid,
  object,
} from "./catalog.ts";
import { normalizeNetwork } from "./ipam.ts";
import { Ajv } from "ajv";
import { Ajv2019 } from "ajv/dist/2019.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import { fullFormats } from "ajv-formats/dist/formats.js";

// Check only the bundled meta-schema. Never compile, resolve or fetch user-supplied schemas.
const schemaOptions = {
  ownProperties: true,
  formats: { regex: fullFormats.regex },
};
const drafts = new Map([
  ["https://json-schema.org/draft/2020-12/schema", new Ajv2020(schemaOptions)],
  ["https://json-schema.org/draft/2019-09/schema", new Ajv2019(schemaOptions)],
  ["http://json-schema.org/draft-07/schema", new Ajv(schemaOptions)],
]);
function validateProfile(input: Data, data: Data) {
  for (const key of ["data_source", "data_file"])
    if (input[key] != null)
      invalid(key, "Synchronized data sources are unavailable.");
  if (data.schema == null) return;
  if (!object(data.schema)) invalid("schema", "Invalid JSON schema definition");
  const draft =
    data.schema.$schema ?? "https://json-schema.org/draft/2020-12/schema";
  const validator =
    typeof draft === "string" ? drafts.get(draft.replace(/#$/, "")) : undefined;
  if (!validator) invalid("schema", "Unsupported JSON Schema draft.");
  let valid = false;
  try {
    valid = validator.validateSchema(data.schema) === true;
  } catch {
    // Malformed or excessively nested schemas are client errors.
  }
  if (!valid) invalid("schema", "Invalid JSON schema definition");
}

// Model defaults not represented by the generated OpenAPI request schema.
const defaults = new Map<string, Data>([
  [
    "PowerFeed",
    {
      voltage: 120,
      amperage: 15,
      max_utilization: 80,
      type: "primary",
      supply: "ac",
      phase: "single-phase",
    },
  ],
  ["Role", { weight: 1000 }],
  ["Tag", { weight: 1000 }],
  ["SavedFilter", { weight: 100 }],
  ["VirtualMachine", { start_on_boot: "off" }],
  ["VirtualCircuitTermination", { role: "peer" }],
  ["TunnelTermination", { role: "peer" }],
]);

// precision from Django DecimalField declarations. Widths and ranges come
// from the request schema. Compare by round trip so 0.29 is a valid weight.
const decimalPlaces = new Map<string, number>([
  ["weight", 2],
  ["length", 2],
  ["distance", 2],
  ["diameter", 2],
  ["max_flow", 2],
  ["cooling_capacity", 2],
  ["rf_channel_frequency", 3],
  ["rf_channel_width", 3],
  ["latitude", 6],
  ["longitude", 6],
  ["vcpus", 2],
  ["default_vcpus", 2],
]);

function fallback(r: Resource, key: string, f: Field): unknown {
  if (r.model === "VLANGroup" && key === "vid_ranges") return [[1, 4094]];
  if (f.default !== undefined) return f.default;
  const modelDefaults = defaults.get(r.model);
  if (modelDefaults && Object.hasOwn(modelDefaults, key))
    return modelDefaults[key];
  if (key === "status")
    return (
      f.choices?.find((c) => c.value === "active")?.value ??
      f.choices?.[0]?.value
    );
  if (key === "color" && f.minLength) return "9e9e9e";
  if (key === "positions") return 1;
  if (key === "enabled" || key === "vm_role" || key === "is_full_depth")
    return true;
  if (r.model === "Rack" || r.model === "RackType") {
    if (key === "width") return 19;
    if (key === "u_height") return 42;
    if (key === "starting_unit") return 1;
  }
  if (f.nullable) return null;
  if (f.type === "array") return [];
  if (f.type === "object") return {};
  if (f.type === "boolean") return false;
  if (f.type === "string") return "";
  return null;
}
function validateRanges(input: unknown[]) {
  if (!input.length) invalid("vid_ranges", "This field cannot be blank.");
  const pairs = input.map((range) => {
    if (!Array.isArray(range) || range.length !== 2)
      invalid(
        "vid_ranges",
        "Ranges must be specified in the form (lower, upper).",
      );
    if (!range.every(Number.isSafeInteger))
      invalid("vid_ranges", "Range boundaries must be defined as integers.");
    const [lo, hi] = range;
    if (lo < 1)
      invalid(
        "vid_ranges",
        `Starting VLAN ID in range (${lo}) cannot be less than 1`,
      );
    if (hi > 4094)
      invalid(
        "vid_ranges",
        `Ending VLAN ID in range (${hi}) cannot exceed 4094`,
      );
    if (lo > hi)
      invalid(
        "vid_ranges",
        `Ending VLAN ID in range must be greater than or equal to the starting VLAN ID (${lo}-${hi})`,
      );
    return [lo, hi] as [number, number];
  });
  const sorted = pairs.toSorted(([a], [b]) => a - b);
  if (sorted.some(([lo], i) => i > 0 && sorted[i - 1][1] >= lo))
    invalid("vid_ranges", "Ranges cannot overlap.");
  return pairs;
}
function fieldValue(field: Field, key: string, input: unknown): unknown {
  if (input === null) {
    if (field.nullable) return null;
    invalid(key, "This field may not be null.");
  }
  if (field.type === "array") {
    if (!Array.isArray(input)) invalid(key, "Expected a list of items.");
    if (key === "vid_ranges") return validateRanges(input);
    if (field.itemType === "integer" && !input.every(Number.isSafeInteger))
      invalid(key, "A valid integer is required.");
    return input;
  }
  if (field.relation) return input;
  if (field.type === "object") {
    if (!object(input)) invalid(key, "Expected a dictionary of items.");
    return input;
  }
  let value = input;
  if (field.type === "boolean") {
    if ([true, "true", 1, "1", "yes", "on"].includes(value as string))
      return true;
    if ([false, "false", 0, "0", "no", "off"].includes(value as string))
      return false;
    invalid(key, "Must be a valid boolean.");
  }
  if (field.type === "number" || field.type === "integer") {
    const integer = field.type === "integer";
    const n =
      typeof value === "number"
        ? value
        : typeof value === "string" &&
            /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())
          ? Number(value)
          : NaN;
    if (!Number.isFinite(n) || (integer && !Number.isSafeInteger(n)))
      invalid(
        key,
        integer
          ? "A valid integer is required."
          : "A valid number is required.",
      );
    if (
      field.maximum !== undefined &&
      (field.exclusiveMaximum ? n >= field.maximum : n > field.maximum)
    )
      invalid(
        key,
        `Ensure this value is less than or equal to ${field.maximum}.`,
      );
    if (
      field.minimum !== undefined &&
      (field.exclusiveMinimum ? n <= field.minimum : n < field.minimum)
    )
      invalid(
        key,
        `Ensure this value is greater than or equal to ${field.minimum}.`,
      );
    const places = decimalPlaces.get(key);
    if (!integer && places !== undefined) {
      const scale = 10 ** places;
      if (Math.round(n * scale) / scale !== n)
        invalid(
          key,
          `Ensure that there are no more than ${places} decimal places.`,
        );
    }
    value = n;
  } else {
    if (typeof value !== "string" && typeof value !== "number")
      invalid(key, "Not a valid string.");
    const s = String(value).trim();
    if (!s && (field.minLength || field.required) && !field.allowBlank)
      invalid(key, "This field may not be blank.");
    if (s.includes("\0")) invalid(key, "Null characters are not allowed.");
    if (!s.isWellFormed())
      invalid(key, "Surrogate characters are not allowed.");
    if (field.maxLength && [...s].length > field.maxLength)
      invalid(
        key,
        `Ensure this field has no more than ${field.maxLength} characters.`,
      );
    if (s && field.pattern && !new RegExp(field.pattern, "u").test(s))
      invalid(
        key,
        key === "slug"
          ? 'Enter a valid "slug" consisting of letters, numbers, underscores or hyphens.'
          : "This value does not match the required pattern.",
      );
    if (
      s &&
      field.format === "date" &&
      (!/^\d{4}-\d\d-\d\d$/.test(s) ||
        !Number.isFinite(Date.parse(s)) ||
        new Date(s).toISOString().slice(0, 10) !== s)
    )
      invalid(
        key,
        "Date has wrong format. Use one of these formats instead: YYYY-MM-DD.",
      );
    if (s && field.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
      invalid(key, "Enter a valid email address.");
    if (
      s &&
      field.format === "uri" &&
      (!URL.canParse(s) || !/^https?:/.test(s))
    )
      invalid(key, "Enter a valid URL.");
    value = s;
  }
  if (
    field.choices &&
    !field.choices.some((c) => c.value === value) &&
    !(field.allowBlank && value === "")
  )
    invalid(key, `"${value}" is not a valid choice.`);
  return value;
}

// dcim/models/mixins.py InterfaceValidationMixin and device_components.py
const virtualTypes = new Set(["virtual", "bridge", "lag"]);
const wirelessTypes = new Set([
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

function validateInterface(r: Resource, data: Data) {
  const type = String(data.type);
  const virtual = virtualTypes.has(type);
  const wireless = wirelessTypes.has(type);
  const display =
    r.fields.type.choices?.find((c) => c.value === type)?.label ?? type;
  if (data.parent && type !== "virtual" && data.channel_id == null)
    invalid(
      "parent",
      "Only virtual interfaces, or a channel subinterface with a channel ID assigned, may be assigned to a parent interface.",
    );
  if (data.channels && data.channel_id)
    invalid(
      "non_field_errors",
      "An interface cannot be both channelized and bound to a channel on a parent interface.",
    );
  if (data.channels && (virtual || wireless || type === "channel"))
    invalid("channels", `${display} interfaces cannot be channelized.`);
  if (type === "channel" && data.channel_id == null)
    invalid(
      "channel_id",
      "Channel interfaces must have a channel ID assigned.",
    );
  if (data.channel_id != null) {
    if (virtual || wireless)
      invalid(
        "channel_id",
        "A channel ID cannot be assigned to a virtual, LAG, bridge, or wireless interface.",
      );
    if (!data.parent)
      invalid(
        "parent",
        "A channel subinterface must be assigned to a parent interface.",
      );
  }
  if (virtual && data.poe_mode)
    invalid("poe_mode", "Virtual interfaces cannot have a PoE mode.");
  if (virtual && data.poe_type)
    invalid("poe_type", "Virtual interfaces cannot have a PoE type.");
  if (data.poe_type && !data.poe_mode)
    invalid("poe_type", "Must specify PoE mode when designating a PoE type.");
  if (!wireless && data.rf_role)
    invalid("rf_role", "Wireless role may be set only on wireless interfaces.");
  if (virtual && data.mark_connected)
    invalid(
      "mark_connected",
      `${display} interfaces cannot be marked as connected.`,
    );
  if (type === "virtual" && data.lag != null)
    invalid("lag", "Virtual interfaces cannot have a parent LAG interface.");
  if (!wireless && data.rf_channel)
    invalid("rf_channel", "Channel may be set only on wireless interfaces.");
  if (!wireless && data.rf_channel_frequency)
    invalid(
      "rf_channel_frequency",
      "Channel frequency may be set only on wireless interfaces.",
    );
  if (!wireless && data.rf_channel_width)
    invalid(
      "rf_channel_width",
      "Channel width may be set only on wireless interfaces.",
    );
  if (!data.mode && data.untagged_vlan)
    invalid(
      "untagged_vlan",
      "Interface mode does not support an untagged vlan.",
    );
}

function validateMeasurements(r: Resource, data: Data) {
  // Tag, Role and SavedFilter use an unrelated integer sort weight.
  if (r.fields.weight_unit && data.weight != null) {
    if (data.weight && !data.weight_unit)
      invalid("weight_unit", "Must specify a unit when setting a weight.");
    if (Number(data.weight) < 0)
      invalid("weight", "Ensure this value is greater than or equal to 0.");
  }
  if (r.model === "Rack" || r.model === "RackType") {
    const hasDimensions =
      data.outer_width || data.outer_depth || data.outer_height;
    if (hasDimensions && !data.outer_unit)
      invalid(
        "non_field_errors",
        "Must specify a unit when setting an outer dimension",
      );
    if (!hasDimensions) data.outer_unit = null;
    if (data.max_weight && !data.weight_unit)
      invalid(
        "non_field_errors",
        "Must specify a unit when setting a maximum weight",
      );
  }
  for (const [field, label] of [
    ["diameter", "diameter"],
    ["max_flow", "maximum flow"],
    ["distance", "distance"],
    ["length", "cable length"],
  ]) {
    const unit = `${field}_unit`;
    if (!r.fields[unit]) continue;
    if (data[field] == null) data[unit] = null;
    else if (!data[unit] && !(field === "distance" && data[field] === 0))
      invalid(
        "non_field_errors",
        `Must specify a unit when setting a ${label}`,
      );
  }
}

export function validate(
  r: Resource,
  input: unknown,
  previous?: Data,
  partial = false,
) {
  if (!object(input))
    invalid("non_field_errors", "Expected a dictionary of items.");
  const data: Data = {};
  const errors: Data = {};
  for (const [key, field] of Object.entries(r.fields)) {
    if (field.readOnly) continue;
    if (!Object.hasOwn(input, key)) {
      if (field.required && (!partial || !previous)) {
        errors[key] = ["This field is required."];
        continue;
      }
      data[key] =
        previous && Object.hasOwn(previous, key)
          ? previous[key]
          : fallback(r, key, field);
      continue;
    }
    try {
      data[key] = fieldValue(field, key, input[key]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      Object.assign(errors, error.body);
    }
  }
  if (Object.keys(errors).length) throw new ApiError(400, errors);
  if (r.model === "ConfigContextProfile") validateProfile(input, data);
  // The operator is the only writable principal (core.initializePrincipals).
  // Never accept a caller-provided identity or change authorship on PUT or PATCH.
  if (r.model === "JournalEntry")
    data.created_by = previous ? previous.created_by : 1;
  if (r.model === "DeviceType") {
    if (Number(data.u_height) % 0.5)
      invalid("u_height", "U height must be in increments of 0.5 rack units.");
    if (data.u_height && data.subdevice_role === "child")
      invalid("u_height", "Child device types must be 0U.");
  }
  if (
    r.model.endsWith("Template") &&
    r.fields.device_type &&
    r.fields.module_type
  ) {
    if (data.device_type && data.module_type)
      invalid(
        "non_field_errors",
        "A component template cannot be associated with both a device type and a module type.",
      );
    if (!data.device_type && !data.module_type)
      invalid(
        "non_field_errors",
        "A component template must be associated with either a device type or a module type.",
      );
  }
  if (r.model === "Interface" || r.model === "InterfaceTemplate")
    validateInterface(r, data);
  if (
    (r.model === "PowerPort" || r.model === "PowerPortTemplate") &&
    typeof data.allocated_draw === "number" &&
    typeof data.maximum_draw === "number" &&
    data.allocated_draw > data.maximum_draw
  ) {
    invalid(
      "allocated_draw",
      `Allocated draw cannot exceed the maximum draw (${data.maximum_draw}W).`,
    );
  }
  if (r.model === "PowerFeed") {
    if (data.voltage === 0) invalid("voltage", "This value may not be 0.");
    if (data.supply === "ac" && Number(data.voltage) < 0)
      invalid("voltage", "Voltage cannot be negative for AC supply");
  }
  if (r.model === "Device") {
    if (!data.rack && data.face)
      invalid("face", "Cannot select a rack face without assigning a rack.");
    if (!data.rack && data.position)
      invalid(
        "position",
        "Cannot select a rack position without assigning a rack.",
      );
    if (Number(data.position) % 0.5)
      invalid("position", "Position must be in increments of 0.5 rack units.");
    if (data.position && !data.face)
      invalid("face", "Must specify rack face when defining rack position.");
  }
  validateMeasurements(r, data);
  if (data.time_zone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: String(data.time_zone) });
    } catch {
      invalid("time_zone", "Invalid time zone.");
    }
  }
  if (r.model === "MACAddress") {
    const mac = String(data.mac_address).replace(/[.:-]/g, "").toUpperCase();
    if (!/^[A-F0-9]{12}$/.test(mac))
      invalid("mac_address", "Enter a valid MAC address.");
    data.mac_address = mac.match(/../g)?.join(":");
  }
  if (r.model === "ASNRange" && Number(data.start) >= Number(data.end))
    invalid(
      "non_field_errors",
      `Starting ASN (${data.start}) must be lower than ending ASN (${data.end}).`,
    );
  if (
    r.model === "VLANGroup" &&
    Boolean(data.scope_type) !== Boolean(data.scope_id)
  )
    invalid(
      data.scope_id ? "scope_type" : "scope_id",
      "A scope type and scope ID must be provided together.",
    );
  if (r.model === "VLAN") {
    if (data.qinq_svlan && data.qinq_role !== "cvlan")
      invalid(
        "qinq_svlan",
        "Only Q-in-Q customer VLANs maybe assigned to a service VLAN.",
      );
    if (!data.qinq_svlan && data.qinq_role === "cvlan")
      invalid(
        "qinq_role",
        "A Q-in-Q customer VLAN must be assigned to a service VLAN.",
      );
  }
  if (r.model === "VLAN" && (Number(data.vid) < 1 || Number(data.vid) > 4094))
    invalid("vid", "VLAN ID must be between 1 and 4094.");
  normalizeNetwork(r.model, data);
  return data;
}
