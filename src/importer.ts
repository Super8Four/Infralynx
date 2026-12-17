import { createHash } from "node:crypto";
import { stringify } from "yaml";
import { type Data, invalid, resource } from "./catalog.ts";
import { componentNames, templatePath } from "./components.ts";
import type { Inventory, Row } from "./inventory.ts";
import {
  parseLibrary,
  parseDeviceTypeImport,
  type LibraryKind,
} from "./library/index.ts";

export function definitions(text: string, kind: LibraryKind, native: boolean) {
  try {
    return native && kind === "device-types"
      ? parseDeviceTypeImport(text)
      : parseLibrary(text, kind);
  } catch (e) {
    invalid("yaml", e instanceof Error ? e.message : "Invalid YAML data.");
  }
}
function named(inv: Inventory, path: string, value: unknown) {
  const name = String(value).trim();
  const found = inv.all(path).find((r) => r.data.name === name);
  if (found) return found.id;
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  const digest = createHash("sha256").update(name).digest("hex").slice(0, 10);
  const unique =
    slug && !inv.all(path).some((r) => r.data.slug === slug)
      ? slug
      : (slug.slice(0, 88) || "item") + "-" + digest;
  return inv.save(path, { name, slug: unique }).id;
}
function metadata(input: Data) {
  return Object.fromEntries(
    Object.entries(input).filter(([key]) =>
      ["front_image", "rear_image", "is_powered", "_is_power_source"].includes(
        key,
      ),
    ),
  );
}
function inputData(input: Data, path: string) {
  const fields = resource(path).fields;
  return Object.fromEntries(
    Object.entries(input).filter(
      ([key]) =>
        Object.hasOwn(fields, key) &&
        !fields[key].readOnly &&
        !Object.hasOwn(metadata(input), key),
    ),
  );
}
export function importDefinitions(
  inv: Inventory,
  records: Data[],
  kind: LibraryKind = "device-types",
) {
  const path = "dcim/" + kind;
  return records.map((record) => {
    const body = inputData(record, path);
    body.manufacturer = named(inv, "dcim/manufacturers", record.manufacturer);
    if (kind === "module-types") {
      if (record.profile)
        body.profile = named(inv, "dcim/module-type-profiles", record.profile);
      if (record.attribute_data) body.attributes = record.attribute_data;
    }
    if (record.default_platform)
      body.default_platform = named(
        inv,
        "dcim/platforms",
        record.default_platform,
      );
    if (Array.isArray(record.module_bay_types))
      body.module_bay_types = record.module_bay_types.map((name) =>
        named(inv, "dcim/module-bay-types", name),
      );
    const root = inv.save(path, body, undefined, false, metadata(record));
    const owner = kind === "module-types" ? "module_type" : "device_type";
    const links = new Map<string, number>();
    const pending: { key: string; name: string; target: string; row: Row }[] =
      [];
    const lookup = (target: string, name: unknown) => {
      const id = links.get(target + ":" + name);
      if (!id) invalid("yaml", "Missing " + target + " reference: " + name);
      return id;
    };
    const mappings = (record["port-mappings"] ?? []) as Data[];
    let components = 0;
    for (const group of componentNames) {
      const target = templatePath(group);
      const items = [...((record[group] ?? []) as Data[])];
      if (group === "interfaces")
        items.sort((a, b) => Number(!!a.channel_id) - Number(!!b.channel_id));
      for (const item of items) {
        const values = inputData(item, target);
        values[owner] = root.id;
        if (typeof values.color === "string")
          values.color = values.color.toLowerCase();
        if (item.manufacturer)
          values.manufacturer = named(
            inv,
            "dcim/manufacturers",
            item.manufacturer,
          );
        if (item.role)
          values.role = named(inv, "dcim/inventory-item-roles", item.role);
        if (Array.isArray(item.module_bay_types))
          values.module_bay_types = item.module_bay_types.map((name) =>
            named(inv, "dcim/module-bay-types", name),
          );
        if (item.power_port)
          values.power_port = lookup("power-ports", item.power_port);
        if (item.cooling_intake)
          values.cooling_intake = lookup(
            "cooling-intakes",
            item.cooling_intake,
          );
        if (group === "front-ports")
          values.rear_ports = mappings
            .filter((m) => m.front_port === item.name)
            .map((m) => ({
              position: m.front_port_position ?? 1,
              rear_port: lookup("rear-ports", m.rear_port),
              rear_port_position: m.rear_port_position ?? 1,
            }));
        delete values.bridge;
        delete values.parent;
        if (item.channel_id && item.parent)
          values.parent = lookup("interfaces", item.parent);
        const row = inv.save(target, values, undefined, false, metadata(item));
        for (const key of ["bridge", "parent"])
          if (item[key])
            pending.push({ key, name: String(item[key]), target: group, row });
        links.set(group + ":" + item.name, row.id);
        components++;
      }
    }
    for (const { row, key, name, target } of pending)
      inv.save(row.path, { [key]: lookup(target, name) }, row.id, true);
    return {
      id: root.id,
      manufacturer: record.manufacturer,
      model: root.data.model ?? root.data.name,
      slug: root.data.slug,
      components,
    };
  });
}
function exportFields(inv: Inventory, row: Row) {
  const result: Data = { ...row.metadata };
  for (const [key, value] of Object.entries(row.data)) {
    if (
      value == null ||
      value === "" ||
      [
        "device_type",
        "module_type",
        "owner",
        "tags",
        "custom_fields",
        "rear_ports",
        "front_ports",
        "exclude_from_utilization",
      ].includes(key)
    )
      continue;
    if (Array.isArray(value) && !value.length) continue;
    const target = resource(row.path).fields[key]?.relation;
    if (!target) {
      result[key] = value;
      continue;
    }
    const name = (id: unknown) => inv.get(target, Number(id)).data.name;
    result[key] = Array.isArray(value) ? value.map(name) : name(value);
  }
  return result;
}
export function exportDefinition(inv: Inventory, row: Row) {
  const definition = exportFields(inv, row);
  if (row.path === "dcim/module-types" && definition.attributes) {
    definition.attribute_data = definition.attributes;
    delete definition.attributes;
  }
  const owner =
    row.path === "dcim/module-types" ? "module_type" : "device_type";
  const mappings: Data[] = [];
  if (["dcim/device-types", "dcim/module-types"].includes(row.path)) {
    for (const group of componentNames) {
      const rows = inv
        .all(templatePath(group))
        .filter((r) => r.data[owner] === row.id);
      if (!rows.length) continue;
      definition[group] = rows.map((t) => {
        for (const m of (t.data.rear_ports ?? []) as Data[]) {
          mappings.push({
            front_port: t.data.name,
            front_port_position: m.position,
            rear_port: inv.get(templatePath("rear-ports"), Number(m.rear_port))
              .data.name,
            rear_port_position: m.rear_port_position,
          });
        }
        const fields = exportFields(inv, t);
        // The library bay schemas omit the inventory's default enabled flag.
        if (
          (group === "module-bays" || group === "device-bays") &&
          fields.enabled === true
        )
          delete fields.enabled;
        return fields;
      });
    }
  }
  if (mappings.length) definition["port-mappings"] = mappings;
  return stringify(definition, { lineWidth: 0, compat: "yaml-1.1" });
}
