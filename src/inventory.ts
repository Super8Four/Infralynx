import { policy } from "./request-policy.ts";
import {
  ApiError,
  catalog,
  type Data,
  type Resource,
  invalid,
  object,
  positiveId,
  resource,
} from "./catalog.ts";
import { componentNames, templatePath } from "./components.ts";
import { validate } from "./validate.ts";
import { parseAddress } from "./ipam.ts";
import {
  checkPlacement,
  checkTagTypes,
  copyRackType,
  tagAssignments,
} from "./prerequisites.ts";

export interface Row {
  path: string;
  id: number;
  data: Data;
  metadata: Data;
  created: string;
  last_updated: string;
}
type Change = {
  action: "create" | "update" | "delete";
  path: string;
  id: number;
  old?: Row;
  current_row?: Row;
};

function keysFor(r: Resource, d: Data) {
  const groups: Record<string, string[][]> = {
    ConfigContextProfile: [["name"]],
    DeviceType: [
      ["manufacturer", "model"],
      ["manufacturer", "slug"],
    ],
    ModuleType: [["manufacturer", "model"]],
    RackType: [["manufacturer", "model"], ["slug"]],
    Platform: [
      ["manufacturer", "name"],
      ["manufacturer", "slug"],
    ],
    ModuleTypeProfile: [["name"]],
    DeviceRole: [
      ["parent", "name"],
      ["parent", "slug"],
    ],
    Region: [
      ["parent", "name"],
      ["parent", "slug"],
    ],
    SiteGroup: [
      ["parent", "name"],
      ["parent", "slug"],
    ],
    Location: [
      ["site", "parent", "name"],
      ["site", "parent", "slug"],
    ],
    Device: [
      ["site", "tenant", "name"],
      ["asset_tag"],
      ["virtual_chassis", "vc_position"],
    ],
    VirtualMachine: d.cluster
      ? [["cluster", "tenant", "name"]]
      : d.device
        ? [["cluster", "device", "tenant", "name"]]
        : [],
    Rack: d.location
      ? [["asset_tag"], ["location", "name"], ["location", "facility_id"]]
      : [["asset_tag"]],
    Cluster: d.group ? [["group", "name"]] : [],
    VLANGroup: [
      ["scope_type", "scope_id", "name"],
      ["scope_type", "scope_id", "slug"],
    ],
    VLAN: d.group
      ? [
          ["group", "vid"],
          ["group", "name"],
        ]
      : [],
    ASN: [["asn"]],
    VRF: [["rd"]],
    RouteTarget: [["name"]],
    Circuit: [["provider", "cid"]],
    ProviderAccount: [["provider", "account"]],
    ProviderNetwork: [["provider", "name"]],
    VirtualCircuit: [["provider_network", "cid"]],
    VMInterface: [["virtual_machine", "name"]],
    VirtualDisk: [["virtual_machine", "name"]],
    Module: [["module_bay"], ["asset_tag"]],
    InventoryItem: [["device", "parent", "name"], ["asset_tag"]],
    PowerPanel: [["site", "name"]],
    PowerFeed: [["power_panel", "name"]],
    VirtualChassis: [["name"]],
  };
  if (groups[r.model]) return groups[r.model];
  if (r.path.endsWith("-templates") && r.fields.device_type)
    return [
      [
        d.device_type ? "device_type" : "module_type",
        ...(r.model === "InventoryItemTemplate" ? ["parent"] : []),
        "name",
      ],
    ];
  if (r.fields.device && r.fields.name) return [["device", "name"]];
  return r.fields.slug && r.fields.name ? [["name"], ["slug"]] : [];
}
function sameKey(keys: string[], a: Data, b: Data, model: string) {
  const v = a[keys[keys.length - 1]];
  return (
    v !== null &&
    v !== "" &&
    v !== undefined &&
    keys.every((k) =>
      (model === "Device" || model === "VirtualMachine") && k === "name"
        ? String(a[k]).toLowerCase() === String(b[k]).toLowerCase()
        : a[k] === b[k],
    )
  );
}
const typedPaths = new Map(
  catalog.map((r) => [
    r.path.split("/")[0] + "." + r.model.toLowerCase(),
    r.path,
  ]),
);
const cableSides = ["a_terminations", "b_terminations"] as const;
const cableTargets = new Map(
  [...typedPaths].filter(([, path]) => {
    const { fields } = resource(path);
    return fields.cable && fields.cable_end;
  }),
);

// NetBox 4.7.7 dcim/constants.py and dcim/models/cables.py. A cable
// termination is unique across both ends and across all other cables.
function compatible(a: string, b: string) {
  const pair = (left: string[], right: string[]) =>
    (left.includes(a) && right.includes(b)) ||
    (left.includes(b) && right.includes(a));
  const data = ["Interface", "CircuitTermination", "FrontPort", "RearPort"];
  return (
    pair(data, data) ||
    pair(["ConsolePort"], ["ConsoleServerPort"]) ||
    pair(["ConsolePort", "ConsoleServerPort"], ["FrontPort", "RearPort"]) ||
    pair(["PowerPort"], ["PowerOutlet", "PowerFeed"])
  );
}
function cannotCable(model: string, data: Data) {
  if (data.mark_connected) return true;
  if (model !== "Interface") return false;
  const type = String(data.type);
  return (
    data.channel_id != null ||
    type.startsWith("ieee802.") ||
    [
      "channel",
      "virtual",
      "lag",
      "bridge",
      "other-wireless",
      "gsm",
      "cdma",
      "lte",
      "4g",
      "5g",
    ].includes(type)
  );
}
function cableReferences(cable: Row, path: string, id: number) {
  return cableSides.filter((side) => {
    const ends = cable.data[side];
    return (
      Array.isArray(ends) &&
      ends.some(
        (end) =>
          object(end) &&
          typeof end.object_type === "string" &&
          cableTargets.get(end.object_type) === path &&
          (end.object_id === id || end.object_id === String(id)),
      )
    );
  });
}
function polymorphic(r: Resource) {
  return Object.keys(r.fields).filter(
    (key) =>
      key.endsWith("_type") &&
      r.fields[key.slice(0, -4) + "id"] &&
      !r.fields[key].readOnly,
  );
}
function references(row: Row, target: Row) {
  const keys: string[] = [];
  if (row.path === "dcim/cables")
    keys.push(...cableReferences(row, target.path, target.id));
  for (const key of polymorphic(resource(row.path))) {
    if (
      typedPaths.get(String(row.data[key])) === target.path &&
      row.data[key.slice(0, -4) + "id"] === target.id
    )
      keys.push(key);
  }
  for (const [key, field] of Object.entries(resource(row.path).fields)) {
    if (field.readOnly || field.relation !== target.path) continue;
    const value = row.data[key];
    if (
      value === target.id ||
      (Array.isArray(value) && value.includes(target.id))
    )
      keys.push(key);
  }
  if (
    row.path.replace("/front-", "/rear-") === target.path &&
    Array.isArray(row.data.rear_ports) &&
    row.data.rear_ports.some((v) => v.rear_port === target.id)
  )
    keys.push("rear_ports");
  return keys;
}

/** A transaction-local view of inventory. All mutations use this boundary, including import and allocation. */
export class Inventory {
  private tables = new Map<string, Map<number, Row>>();
  ids: Map<string, number>;
  changes: Change[] = [];
  constructor(rows: Row[] = [], ids = new Map<string, number>()) {
    this.ids = ids;
    for (const row of rows) {
      this.table(row.path).set(row.id, row);
      this.ids.set(row.path, Math.max(this.ids.get(row.path) ?? 0, row.id));
    }
  }
  private table(path: string) {
    let table = this.tables.get(path);
    if (!table) {
      table = new Map();
      this.tables.set(path, table);
    }
    return table;
  }
  all(path: string) {
    return [...this.table(path).values()];
  }
  maybe(path: string, id: number) {
    return this.table(path).get(id);
  }
  get(path: string, id: number) {
    const row = this.maybe(path, id);
    if (!row)
      throw new ApiError(404, {
        detail: "No " + resource(path).model + " matches the given query.",
      });
    return row;
  }
  private resolve(path: string, key: string, value: unknown): number {
    if (object(value)) {
      const entries = Object.entries(value);
      if (
        !entries.length ||
        entries.some(
          ([k]) => k !== "id" && !Object.hasOwn(resource(path).fields, k),
        )
      )
        invalid(key, "Invalid related object attributes.");
      const rows = this.all(path).filter((row) =>
        entries.every(([k, v]) => (k === "id" ? row.id : row.data[k]) === v),
      );
      if (rows.length !== 1)
        invalid(
          key,
          rows.length
            ? "Multiple objects match the provided attributes."
            : "Related object not found using the provided attributes.",
        );
      return rows[0].id;
    }
    if (
      (typeof value !== "number" && typeof value !== "string") ||
      !/^\d+$/.test(String(value)) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < 1
    )
      invalid(key, "Supply a positive ID or related object attributes.");
    const id = Number(value);
    if (!this.maybe(path, id))
      invalid(
        key,
        "Related object not found using the provided numeric ID: " + id,
      );
    return id;
  }
  private checkCable(data: Data, id: number) {
    const occupied = new Set<string>();
    for (const cable of this.all("dcim/cables")) {
      if (cable.id === id) continue;
      for (const side of cableSides) {
        const ends = cable.data[side];
        if (!Array.isArray(ends)) continue;
        for (const end of ends) {
          if (
            object(end) &&
            typeof end.object_type === "string" &&
            (typeof end.object_id === "number" ||
              typeof end.object_id === "string")
          )
            occupied.add(end.object_type + ":" + end.object_id);
        }
      }
    }
    const creating = !this.maybe("dcim/cables", id);
    const connectors = [
      ...String(data.profile ?? "").matchAll(/(\d+)c\d+p/g),
    ].map((m) => Number(m[1]));
    const models = cableSides.map((side, index) => {
      const ends = data[side];
      if (!Array.isArray(ends) || (creating && !ends.length))
        invalid(side, "Specify both cable ends when creating a cable.");
      const maximum = connectors[index] ?? connectors[0];
      if (maximum && ends.length > maximum)
        invalid(side, "Too many terminations for this cable profile.");
      let model: string | undefined;
      data[side] = ends.map((end) => {
        if (!object(end) || typeof end.object_type !== "string")
          invalid(side, "Supply a termination object type and ID.");
        const path = cableTargets.get(end.object_type);
        if (!path) invalid(side, "Unsupported cable termination type.");
        const target = this.maybe(path, positiveId(end.object_id));
        if (!target) invalid(side, "Cable termination not found.");
        const kind = resource(path).model;
        if (model && model !== kind)
          invalid(side, "All terminations on one end must be the same type.");
        model = kind;
        if (cannotCable(kind, target.data))
          invalid(side, "This object cannot accept a cable.");
        const key = end.object_type + ":" + target.id;
        if (occupied.has(key))
          invalid(side, "A termination can only be connected once.");
        occupied.add(key);
        return { object_type: end.object_type, object_id: target.id };
      });
      return model;
    });
    if (models[0] && models[1] && !compatible(models[0], models[1]))
      invalid("non_field_errors", "Incompatible cable termination types.");
  }
  private check(r: Resource, d: Data, id: number, input: unknown) {
    if (r.model === "Tag") checkTagTypes(this, d, id);
    if (r.fields.tags?.relation === "extras/tags" && object(input)) {
      d.tags = tagAssignments(
        this,
        r,
        input,
        d,
        !this.maybe(r.path, id),
        (field, value) => this.resolve("extras/tags", field, value),
      );
    }
    if (r.model === "Cable") this.checkCable(d, id);
    if (
      r.fields.cable &&
      r.fields.cable_end &&
      this.maybe(r.path, id) &&
      cannotCable(r.model, d) &&
      this.all("dcim/cables").some(
        (cable) => cableReferences(cable, r.path, id).length,
      )
    )
      invalid(
        "non_field_errors",
        "Disconnect the cable before changing this termination.",
      );
    for (const key of polymorphic(r)) {
      const idKey = key.slice(0, -4) + "id";
      if (!d[key] && d[idKey] == null) continue;
      if (!d[key]) invalid(key, "This field cannot be null.");
      if (d[idKey] == null) invalid(idKey, "This field cannot be null.");
      if (
        r.model === "JournalEntry" &&
        !r.fields[key].choices?.some((c) => c.value === d[key])
      )
        invalid(key, "Journaling is not supported for this object type.");
      const path = typedPaths.get(String(d[key]));
      if (!path || !this.maybe(path, Number(d[idKey])))
        invalid(idKey, "Related object not found.");
    }
    for (const [key, f] of Object.entries(r.fields)) {
      const value = d[key];
      if (key === "tags" && f.relation === "extras/tags") continue;
      if (!f.relation || f.readOnly || value == null) continue;
      if (Array.isArray(value)) {
        if (f.type !== "array")
          invalid(key, "Expected a single related object.");
        const relation = f.relation;
        d[key] = Array.from(
          new Set(value.map((v) => this.resolve(relation, key, v))),
        );
      } else {
        const other = this.resolve(f.relation, key, value);
        d[key] = other;
        if (f.relation === r.path) {
          let next: number | undefined = other;
          const seen = new Set([id]);
          while (next) {
            if (seen.has(next))
              invalid(key, "A circular reference is not permitted.");
            seen.add(next);
            next = this.get(r.path, next).data[key] as number | undefined;
          }
        }
        if (
          ["bridge", "power_port", "cooling_intake", "parent", "lag"].includes(
            key,
          )
        ) {
          const target = this.get(f.relation, other);
          for (const scope of [
            "device_type",
            "module_type",
            "device",
            "site",
            "virtual_machine",
          ]) {
            if (d[scope] && target.data[scope] !== d[scope])
              invalid(
                key,
                "Related object must belong to the same " +
                  scope.replace("_", " ") +
                  ".",
              );
          }
        }
      }
    }
    if (r.model === "VLANGroup" && d.scope_type) {
      const scopes = new Map([
        ["dcim.region", "dcim/regions"],
        ["dcim.sitegroup", "dcim/site-groups"],
        ["dcim.site", "dcim/sites"],
        ["dcim.location", "dcim/locations"],
        ["dcim.rackgroup", "dcim/rack-groups"],
        ["dcim.rack", "dcim/racks"],
        ["virtualization.clustergroup", "virtualization/cluster-groups"],
        ["virtualization.cluster", "virtualization/clusters"],
      ]);
      const path = scopes.get(String(d.scope_type));
      if (!path) invalid("scope_type", "Invalid VLAN group scope type.");
      if (!this.maybe(path, Number(d.scope_id)))
        invalid(
          "scope_id",
          "Related object not found using the provided numeric ID: " +
            d.scope_id,
        );
    }
    if (r.model === "VLAN" && d.group) {
      const group = this.get("ipam/vlan-groups", Number(d.group)).data;
      const ranges = group.vid_ranges as [number, number][];
      if (
        ranges?.length &&
        !ranges.some(([lo, hi]) => lo <= Number(d.vid) && Number(d.vid) <= hi)
      ) {
        const text = ranges
          .map(([lo, hi]) => (lo === hi ? String(lo) : `${lo}-${hi}`))
          .join(",");
        invalid(
          "vid",
          `VID must be in ranges ${text} for VLANs in group ${group.name}`,
        );
      }
      if (d.site) {
        const site = this.get("dcim/sites", Number(d.site));
        if (group.scope_type === "dcim.site" && group.scope_id !== d.site) {
          const scope = this.get("dcim/sites", Number(group.scope_id));
          invalid(
            "non_field_errors",
            `VLAN is assigned to group ${group.name} (scope: ${scope.data.name}); cannot also assign to site ${site.data.name}.`,
          );
        }
        if (
          group.scope_type === "dcim.sitegroup" &&
          group.scope_id !== site.data.group
        ) {
          const scope = this.get("dcim/site-groups", Number(group.scope_id));
          invalid(
            "non_field_errors",
            `The assigned site ${site.data.name} is not a member of the assigned group ${group.name} (scope: ${scope.data.name}).`,
          );
        }
      }
    }
    if (d.channel_id && d.parent) {
      const parent = this.get(r.path, Number(d.parent));
      if (
        !parent.data.channels ||
        Number(d.channel_id) > Number(parent.data.channels)
      )
        invalid(
          "channel_id",
          "Channel ID exceeds the available channels on the parent.",
        );
      if (
        this.all(r.path).some(
          (row) =>
            row.id !== id &&
            row.data.parent === d.parent &&
            row.data.channel_id === d.channel_id,
        )
      )
        invalid("channel_id", "This channel is already in use.");
    }
    for (const keys of keysFor(r, d)) {
      if (
        this.all(r.path).some(
          (x) => x.id !== id && sameKey(keys, d, x.data, r.model),
        )
      ) {
        if (keys.length === 1)
          invalid(
            keys[0],
            r.model.toLowerCase() +
              " with this " +
              keys[0] +
              " already exists.",
          );
        invalid(
          "non_field_errors",
          "The fields " + keys.join(", ") + " must make a unique set.",
        );
      }
    }
    if (
      r.model === "DeviceBayTemplate" &&
      this.get("dcim/device-types", Number(d.device_type)).data
        .subdevice_role !== "parent"
    )
      invalid("device_type", "Device type must be a parent.");
    if (
      r.model === "DeviceType" &&
      d.subdevice_role !== "parent" &&
      this.all("dcim/device-bay-templates").some(
        (row) => row.data.device_type === id,
      )
    )
      invalid(
        "subdevice_role",
        "Must delete all device bay templates associated with this device before declassifying it as a parent device.",
      );
    checkPlacement(this, r, d, id);
    if (r.model === "Device") {
      const type = this.get("dcim/device-types", Number(d.device_type)).data;
      if (d.position) this.checkMount(id, d, type);
    }
    if (r.model === "DeviceType") {
      for (const row of this.all("dcim/devices").filter(
        (x) => x.data.device_type === id && x.data.position,
      ))
        this.checkMount(row.id, row.data, d);
    }
    if (r.model === "Aggregate") {
      const a = parseAddress(d.prefix, "prefix");
      if (
        this.all(r.path).some((row) => {
          const b = parseAddress(row.data.prefix, "prefix");
          return (
            row.id !== id &&
            a.bits === b.bits &&
            a.network <= b.last &&
            b.network <= a.last
          );
        })
      )
        invalid("prefix", "Aggregates cannot overlap.");
    }
    if (
      ["Prefix", "IPAddress"].includes(r.model) &&
      (d.vrf
        ? this.get("ipam/vrfs", Number(d.vrf)).data.enforce_unique
        : policy().ENFORCE_GLOBAL_UNIQUE)
    ) {
      const key = r.model === "Prefix" ? "prefix" : "address";
      const equal = (v: unknown) =>
        r.model === "Prefix" ? String(v) : String(v).split("/")[0];
      if (
        this.all(r.path).some(
          (x) =>
            x.id !== id &&
            x.data.vrf === d.vrf &&
            equal(x.data[key]) === equal(d[key]),
        )
      )
        invalid(key, "Duplicate " + key + " found in this routing table.");
    }
    if (r.model === "FrontPortTemplate" || r.model === "FrontPort") {
      const positions = new Set<number>();
      const bound = new Set(
        this.all(r.path)
          .filter((x) => x.id !== id)
          .flatMap((x) =>
            ((x.data.rear_ports ?? []) as Data[]).map(
              (v) => v.rear_port + ":" + v.rear_port_position,
            ),
          ),
      );
      for (const mapping of (d.rear_ports ?? []) as Data[]) {
        if (!object(mapping)) invalid("rear_ports", "Expected a port mapping.");
        const rear = this.get(
          r.path.replace("/front-", "/rear-"),
          positiveId(mapping.rear_port),
        );
        const pos = positiveId(mapping.position ?? 1),
          rearPos = positiveId(mapping.rear_port_position ?? 1);
        if (
          positions.has(pos) ||
          pos > Number(d.positions) ||
          rearPos > Number(rear.data.positions)
        )
          invalid("rear_ports", "Invalid or duplicate port position.");
        for (const key of ["device", "device_type", "module_type"])
          if (d[key] !== rear.data[key])
            invalid(
              "rear_ports",
              "The rear port must belong to the same object.",
            );
        positions.add(pos);
        const mappingId = rear.id + ":" + rearPos;
        if (bound.has(mappingId))
          invalid("rear_ports", "This rear port position is already mapped.");
        bound.add(mappingId);
        mapping.position = pos;
        mapping.rear_port_position = rearPos;
      }
    }
  }
  private checkMount(id: number, d: Data, type: Data) {
    const rack = this.get("dcim/racks", Number(d.rack)).data;
    const start = Number(d.position),
      end = start + Number(type.u_height);
    if (
      !type.u_height ||
      start < Number(rack.starting_unit) ||
      end > Number(rack.starting_unit) + Number(rack.u_height)
    )
      invalid("position", "Device does not fit within this rack.");
    for (const other of this.all("dcim/devices")) {
      const o = other.data;
      if (other.id === id || o.rack !== d.rack || !o.position) continue;
      const size =
        o.device_type === d.device_type
          ? type
          : this.get("dcim/device-types", Number(o.device_type)).data;
      if (
        (o.face === d.face || type.is_full_depth || size.is_full_depth) &&
        start < Number(o.position) + Number(size.u_height) &&
        end > Number(o.position)
      )
        invalid("position", "Rack position is occupied.");
    }
  }
  save(
    path: string,
    input: unknown,
    id?: number,
    partial = false,
    metadata?: Data,
  ): Row {
    const r = resource(path),
      old = id === undefined ? undefined : this.get(path, id);
    const data = validate(r, input, old?.data, partial);
    const number = id ?? (this.ids.get(path) ?? 0) + 1;
    this.check(r, data, number, input);
    const now = new Date().toISOString();
    const row = {
      path,
      id: number,
      data,
      metadata: metadata ?? old?.metadata ?? {},
      created: old?.created ?? now,
      last_updated: now,
    };
    this.table(path).set(number, row);
    if (!old) this.ids.set(path, number);
    this.changes.push({
      action: old ? "update" : "create",
      path,
      id: number,
      old,
      current_row: row,
    });
    if (!old && r.model === "Device") this.instantiate(row);
    if (old && r.model === "RackType") {
      for (const rack of this.all("dcim/racks")) {
        if (rack.data.rack_type !== number) continue;
        const values = { ...rack.data };
        if (copyRackType(values, data)) this.save(rack.path, {}, rack.id, true);
      }
    }
    return row;
  }
  private instantiate(device: Row) {
    const links = new Map<string, number>();
    const later: { path: string; id: number; key: string; ref: string }[] = [];
    for (const name of componentNames) {
      const path = "dcim/" + name;
      for (const t of this.all(templatePath(name)).filter(
        (t) => t.data.device_type === device.data.device_type,
      )) {
        const body: Data = { device: device.id };
        for (const [key, v] of Object.entries(t.data)) {
          const f = resource(path).fields[key];
          if (!f || f.readOnly || v == null || v === "") continue;
          const relation = resource(t.path).fields[key]?.relation;
          if (relation?.endsWith("-templates")) continue;
          if (key === "rear_ports" && Array.isArray(v))
            body[key] = v.map((m) => ({
              ...m,
              rear_port: links.get(
                templatePath("rear-ports") + ":" + m.rear_port,
              ),
            }));
          else body[key] = v;
        }
        if (t.data.channel_id && t.data.parent)
          body.parent = links.get(t.path + ":" + t.data.parent);
        const row = this.save(path, body);
        links.set(t.path + ":" + t.id, row.id);
        for (const [key, f] of Object.entries(resource(t.path).fields)) {
          if (f.relation?.endsWith("-templates") && t.data[key])
            later.push({
              path,
              id: row.id,
              key,
              ref: f.relation + ":" + t.data[key],
            });
        }
      }
    }
    for (const item of later) {
      const target = links.get(item.ref);
      if (!target)
        invalid(item.key, "A related template is outside this device type.");
      this.save(item.path, { [item.key]: target }, item.id, true);
    }
  }
  remove(path: string, id: number) {
    const target = this.get(path, id);
    const deleting = new Set<Row>([target]);
    if (
      ["dcim/devices", "dcim/device-types", "dcim/module-types"].includes(path)
    ) {
      const owner =
        path === "dcim/devices"
          ? "device"
          : path === "dcim/device-types"
            ? "device_type"
            : "module_type";
      for (const name of componentNames) {
        for (const row of this.all(
          owner === "device" ? "dcim/" + name : templatePath(name),
        ))
          if (row.data[owner] === id) deleting.add(row);
      }
    }
    // The upstream JournalingMixin uses GenericRelation, so deleting the
    // parent also removes its journal entries, including component cascades.
    for (const entry of this.all("extras/journal-entries")) {
      const owner = typedPaths.get(String(entry.data.assigned_object_type));
      const parent =
        owner && this.maybe(owner, Number(entry.data.assigned_object_id));
      if (parent && deleting.has(parent)) deleting.add(entry);
    }
    for (const table of this.tables.values()) {
      for (const row of table.values()) {
        if (deleting.has(row)) continue;
        for (const deleted of deleting) {
          const keys = references(row, deleted);
          if (keys.length)
            throw new ApiError(409, {
              detail:
                "This object is referenced by " +
                row.path +
                " #" +
                row.id +
                ".",
            });
        }
      }
    }
    for (const old of deleting) {
      this.changes.push({ action: "delete", path: old.path, id: old.id, old });
      this.table(old.path).delete(old.id);
    }
  }
}
