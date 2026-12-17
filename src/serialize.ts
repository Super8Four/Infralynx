import {
  type Data,
  type Resource,
  catalog,
  resource,
  object,
} from "./catalog.ts";
import type { Inventory, Row } from "./inventory.ts";
import { pagination, pageLinks } from "./pagination.ts";
import { parseAddress } from "./ipam.ts";

// Adapted from NetBox 4.7.7 Meta.brief_fields and Meta.ordering.
// OpenAPI describes nested brief shapes, which sometimes lack annotated list counts.
const briefFields: Record<string, string> = {
  CircuitType: "id url display name slug description circuit_count",
  Circuit: "id url display provider cid description",
  CircuitTermination:
    "id url display circuit term_side description cable _occupied",
  CircuitGroupAssignment:
    "id url display group member_type member_id member priority",
  VirtualCircuitType:
    "id url display name slug description virtual_circuit_count",
  VirtualCircuit: "id url display provider_network cid description",
  VirtualCircuitTermination:
    "id url display virtual_circuit role interface description",
  Provider: "id url display name slug description circuit_count",
  CoolingSource: "id url display name description coolingfeed_count",
  CoolingFeed: "id url display name description",
  VirtualDeviceContext: "id url display name identifier device description",
  Module: "id url display device module_bay module_type description",
  ConsolePortTemplate: "id url display name description",
  ConsoleServerPortTemplate: "id url display name description",
  PowerOutletTemplate: "id url display name description",
  CoolingOutflowTemplate: "id url display name description",
  InterfaceTemplate: "id url display name description",
  RearPortTemplate: "id url display name description",
  FrontPortTemplate: "id url display name description",
  ModuleBayTemplate: "id url display name enabled description",
  DeviceBayTemplate: "id url display name enabled description",
  InventoryItemTemplate: "id url display name description _depth",
  ConsoleServerPort: "id url display device name description cable _occupied",
  ConsolePort: "id url display device name description cable _occupied",
  PowerOutlet: "id url display device name description cable _occupied",
  CoolingOutflow: "id url display device name description",
  RearPort: "id url display device name description cable _occupied",
  FrontPort: "id url display device name description cable _occupied",
  ModuleBay:
    "id url display installed_module name enabled description _occupied",
  DeviceBay: "id url display device name enabled description _occupied",
  InventoryItem: "id url display device name description _depth",
  PowerPanel: "id url display name description powerfeed_count",
  PowerFeed: "id url display name description cable _occupied",
  RackGroup: "id url display name slug description rack_count",
  RackRole: "id url display name slug description rack_count",
  Rack: "id url display name description device_count",
  RackReservation: "id url display status user description units",
  InventoryItemRole: "id url display name slug description inventoryitem_count",
  Site: "id url display name description slug",
  SavedFilter: "id url display name slug description",
  RIR: "id url display name slug description aggregate_count",
  ASNRange: "id url display name description",
  FHRPGroupAssignment:
    "id url display group interface_type interface_id priority",
  Aggregate: "id url display family prefix description",
  Prefix: "id url display family prefix description _depth",
  IPRange: "id url display family start_address end_address description",
  IPAddress: "id url display family address description",
  Role: "id url display name slug description prefix_count vlan_count asn_count",
  ServiceTemplate: "id url display name port_mappings description",
  Service: "id url display name port_mappings description",
  VLANGroup: "id url display name slug description vlan_count",
  VRF: "id url display name rd description prefix_count",
  ContactAssignment: "id url display contact role priority",
  ClusterType: "id url display name slug description cluster_count",
  ClusterGroup: "id url display name slug description cluster_count",
  Cluster: "id url display name description virtualmachine_count",
  VMInterface: "id url display virtual_machine name description",
  VirtualDisk: "id url display virtual_machine name description size",
  TunnelGroup: "id url display name slug description tunnel_count",
  TunnelTermination: "id url display",
};
const modelOrder: Record<string, string> = {
  WirelessLANGroup: "sort_path",
  Circuit: "provider provider_account cid",
  CircuitGroupAssignment: "group member_type member_id priority id",
  CircuitTermination: "circuit term_side",
  ProviderAccount: "provider account",
  ProviderNetwork: "provider name",
  VirtualCircuit: "provider_network provider_account cid",
  VirtualCircuitTermination: "virtual_circuit role id",
  Cable: "id",
  CoolingSource: "site name",
  CoolingFeed: "cooling_source name",
  DeviceType: "manufacturer model",
  DeviceRole: "sort_path",
  Platform: "sort_path id",
  MACAddress: "mac_address id",
  Interface: "device _name",
  ModuleBay: "sort_path id",
  InventoryItemTemplate: "device_type__id parent__id name id",
  ModuleBayType: "manufacturer name",
  ModuleType: "profile manufacturer model",
  Module: "module_bay",
  PowerPanel: "site name",
  PowerFeed: "power_panel name",
  RackType: "manufacturer model",
  Rack: "site location name id",
  RackReservation: "created id",
  Region: "sort_path",
  SiteGroup: "sort_path",
  Location: "site sort_path",
  SavedFilter: "weight name",
  JournalEntry: "-created -id",
  Tag: "weight name",
  ASN: "asn",
  FHRPGroupAssignment: "-priority id",
  Aggregate: "prefix id",
  Role: "weight name",
  Prefix: "vrf prefix id",
  IPRange: "vrf start_address id",
  IPAddress: "address id",
  Service: "name id",
  VLAN: "site group vid id",
  VLANTranslationRule: "policy local_vid",
  VRF: "name rd id",
  ContactGroup: "sort_path id",
  ContactAssignment: "contact priority role id",
  TenantGroup: "sort_path",
  VMInterface: "virtual_machine _name",
  VirtualDisk: "virtual_machine name",
  L2VPN: "name identifier",
  L2VPNTermination: "l2vpn id",
  TunnelTermination: "tunnel role id",
};
const byModel = new Map(catalog.map((r) => [r.model.toLowerCase(), r]));
const objectType = (r: Resource) =>
  `${r.path.split("/")[0]}.${r.model.toLowerCase()}`;
const typed = new Map(catalog.map((r) => [objectType(r), r.path]));
const names = new Intl.Collator("en", { numeric: true });
const array = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v == null ? [] : [v];

function rangeDisplay(d: Data): string {
  const [first, mask] = String(d.start_address).split("/");
  const last = String(d.end_address).split("/")[0];
  const sep = first.includes(":") ? ":" : ".";
  const left = first.split(sep),
    right = last.split(sep);
  let offset = 0;
  if (first !== last)
    while (left[offset] === right[offset] && offset < left.length) offset++;
  return `${first}-${right.slice(offset).join(sep)}/${mask}`;
}
export function display(row: Row): string {
  const d = row.data;
  switch (row.path) {
    case "extras/journal-entries": {
      const kind = resource(row.path).fields.kind.choices?.find(
        (c) => c.value === d.kind,
      )?.label;
      return (
        row.created.slice(0, 16).replace("T", " ") +
        " (" +
        (kind ?? "Info") +
        ")"
      );
    }
    case "ipam/vrfs":
      return d.rd ? `${d.name} (${d.rd})` : String(d.name);
    case "ipam/vlans":
      return `${d.name} (${d.vid})`;
    case "ipam/ip-ranges":
      return rangeDisplay(d);
    case "ipam/asn-ranges":
      return `${d.name} (${d.start}-${d.end})`;
    case "ipam/asns": {
      const n = Number(d.asn);
      return `AS${n}${n >= 65536 ? ` (${Math.floor(n / 65536)}.${n % 65536})` : ""}`;
    }
    case "dcim/racks":
      return d.facility_id ? `${d.name} (${d.facility_id})` : String(d.name);
    case "dcim/cables":
      return String(d.label || `#${row.id}`);
    case "dcim/devices":
      return d.name && d.asset_tag
        ? `${d.name} (${d.asset_tag})`
        : String(d.name || `{${row.id}}`);
    case "circuits/provider-accounts":
      return d.name ? `${d.account} (${d.name})` : String(d.account);
    case "vpn/l2vpns":
      return d.identifier ? `${d.name} (${d.identifier})` : String(d.name);
  }
  if (d.name && d.label && (d.device || d.device_type || d.module_type))
    return `${d.name} (${d.label})`;
  return String(
    d.name ||
      d.model ||
      d.cid ||
      d.prefix ||
      d.address ||
      d.mac_address ||
      d.slug ||
      `#${row.id}`,
  );
}

function fields(r: Resource, url: URL, nested: boolean) {
  const brief = briefFields[r.model]?.split(" ") ?? r.brief;
  const q = url.searchParams;
  const include = q.getAll("fields").at(-1),
    omit = q.getAll("omit").at(-1);
  if (nested) return r.brief.length ? r.brief : brief;
  if (include) return include.split(",");
  if (omit)
    return Object.keys(r.fields).filter((k) => !omit.split(",").includes(k));
  return q.getAll("brief").at(-1) && brief.length
    ? brief
    : Object.keys(r.fields);
}

type Network = ReturnType<typeof parseAddress>;
function includesNetwork(outer: Network, inner: Network) {
  return (
    outer.family === inner.family &&
    outer.network <= inner.network &&
    outer.last >= inner.last
  );
}
function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  if (
    (typeof a === "bigint" && typeof b === "bigint") ||
    (typeof a === "number" && typeof b === "number")
  )
    return a < b ? -1 : 1;
  return names.compare(String(a), String(b));
}

// Keep indexes local to one serialization, never across transactions or users.
class View {
  inv: Inventory;
  url: URL;
  base: string;
  private indexes = new Map<string, Map<unknown, Row[]>>();
  private networks = new Map<Row, Network>();
  private links?: Map<Row, { cable: Row; end: string; peers: Row[] }>;
  constructor(inv: Inventory, url: URL) {
    this.inv = inv;
    this.url = url;
    const api = url.pathname.indexOf("/api/");
    this.base = url.origin + (api < 0 ? "" : url.pathname.slice(0, api));
  }

  private linked(path: string, field: string, id: unknown) {
    const key = `${path}:${field}`;
    let index = this.indexes.get(key);
    if (!index) {
      index = new Map();
      for (const candidate of this.inv.all(path)) {
        for (const v of array(candidate.data[field])) {
          const entries = index.get(v) ?? [];
          entries.push(candidate);
          index.set(v, entries);
        }
      }
      this.indexes.set(key, index);
    }
    return index.get(id) ?? [];
  }
  network(row: Row) {
    let result = this.networks.get(row);
    if (!result) {
      result = parseAddress(
        row.data.prefix ?? row.data.address ?? row.data.start_address,
        "address",
      );
      this.networks.set(row, result);
    }
    return result;
  }
  private endpoints(cable: Row, side: string): Row[] {
    return array(cable.data[`${side}_terminations`]).flatMap((entry) => {
      if (!object(entry)) return [];
      const path = typed.get(String(entry.object_type));
      const row = path && this.inv.maybe(path, Number(entry.object_id));
      return row ? [row] : [];
    });
  }
  private connection(row: Row) {
    if (!this.links) {
      this.links = new Map();
      for (const cable of this.inv.all("dcim/cables")) {
        const a = this.endpoints(cable, "a"),
          b = this.endpoints(cable, "b");
        // Profiled cables require connector-position maps. Do not infer a peer from the opposite end alone.
        for (const node of a)
          this.links.set(node, {
            cable,
            end: "A",
            peers: cable.data.profile ? [] : b,
          });
        for (const node of b)
          this.links.set(node, {
            cable,
            end: "B",
            peers: cable.data.profile ? [] : a,
          });
      }
    }
    return this.links.get(row);
  }
  private directPeers(row: Row) {
    return (
      this.connection(row)?.peers.filter(
        (peer) => resource(peer.path).fields.connected_endpoints,
      ) ?? []
    );
  }
  private ancestry(row: Row) {
    const seen = new Set([row.id]),
      chain = [row];
    let parent = row.data.parent;
    while (typeof parent === "number" && !seen.has(parent)) {
      const next = this.inv.maybe(row.path, parent);
      if (!next) break;
      seen.add(parent);
      chain.push(next);
      parent = next.data.parent;
    }
    return chain;
  }
  private prefixHierarchy(row: Row, depth: boolean) {
    const current = this.network(row);
    const related = this.inv
      .all(row.path)
      .filter((v) => v.data.vrf === row.data.vrf)
      .map((v) => this.network(v));
    if (depth)
      return new Set(
        related
          .filter((p) => p.mask < current.mask && includesNetwork(p, current))
          .map((p) => p.mask),
      ).size;
    return related.filter(
      (p) => p.mask > current.mask && includesNetwork(current, p),
    ).length;
  }
  private count(row: Row, r: Resource, key: string): number {
    const id = row.id;
    if (key === "unit_count") return array(row.data.units).length;
    if (key === "tagged_items")
      return catalog
        .filter((c) => c.fields.tags?.relation === r.path)
        .reduce((n, c) => n + this.linked(c.path, "tags", id).length, 0);
    if (key === "prefix_count" && r.path.startsWith("dcim/"))
      return this.linked("ipam/prefixes", "scope_id", id).filter(
        (v) => v.data.scope_type === objectType(r),
      ).length;
    if (key === "count_ipaddresses")
      return this.linked("ipam/ip-addresses", "assigned_object_id", id).filter(
        (v) => v.data.assigned_object_type === objectType(r),
      ).length;
    if (key === "count_fhrp_groups")
      return this.linked(
        "ipam/fhrp-group-assignments",
        "interface_id",
        id,
      ).filter((v) => v.data.interface_type === objectType(r)).length;
    if (r.model === "ASNRange")
      return this.inv
        .all("ipam/asns")
        .filter(
          (v) =>
            Number(v.data.asn) >= Number(row.data.start) &&
            Number(v.data.asn) <= Number(row.data.end),
        ).length;
    if (r.model === "Site" && key === "circuit_count")
      return this.linked(
        "circuits/circuit-terminations",
        "termination_id",
        id,
      ).filter((v) => v.data.termination_type === "dcim.site").length;
    if (r.model === "CircuitGroup")
      return this.linked("circuits/circuit-group-assignments", "group", id)
        .length;
    const overrides: Record<string, string> = {
      VirtualChassis: "device",
      OwnerGroup: "owner",
      Tunnel: "tunneltermination",
    };
    let model = overrides[r.model] ?? key.slice(0, -6).replaceAll("_", "");
    if (model === "interface" && r.model === "VirtualMachine")
      model = "vminterface";
    const target = byModel.get(model);
    if (!target) return 0;
    const field = Object.keys(target.fields).find(
      (k) =>
        target.fields[k].relation === row.path && !target.fields[k].readOnly,
    );
    return field ? this.linked(target.path, field, id).length : 0;
  }
  private label(row: Row) {
    const d = row.data;
    const ref = (path: string, id: unknown) => this.inv.maybe(path, Number(id));
    const name = (path: string, id: unknown) => {
      const item = ref(path, id);
      return item ? display(item) : "";
    };
    if (row.path === "dcim/devices" && !d.name) {
      const suffix = ` (${d.asset_tag || row.id})`;
      if (d.virtual_chassis)
        return `${name("dcim/virtual-chassis", d.virtual_chassis)}:${d.vc_position}${d.asset_tag ? suffix : ""}`;
      const type = ref("dcim/device-types", d.device_type);
      if (type)
        return `${name("dcim/manufacturers", type.data.manufacturer)} ${display(type)}${suffix}`;
    }
    if (row.path === "dcim/modules")
      return `${String(ref("dcim/module-bays", d.module_bay)?.data.name)}: ${name("dcim/module-types", d.module_type)} (${row.id})`;
    if (row.path === "dcim/rack-reservations")
      return `Reservation for rack ${name("dcim/racks", d.rack)}`;
    if (row.path === "circuits/circuit-terminations")
      return `${name("circuits/circuits", d.circuit)}: Termination ${d.term_side}`;
    if (row.path === "ipam/vlan-translation-rules")
      return `${d.local_vid} -> ${d.remote_vid} (${name("ipam/vlan-translation-policies", d.policy)})`;
    return display(row);
  }
  private raw(row: Row, r: Resource, key: string): unknown {
    const photo = row.metadata.repository;
    if (
      row.path === "dcim/device-types" &&
      (key === "front_image" || key === "rear_image") &&
      photo &&
      typeof photo === "object" &&
      "id" in photo &&
      typeof photo.id === "number"
    ) {
      const side = key === "front_image" ? "front" : "rear";
      if ((photo as Record<string, unknown>)[side] === true)
        return (
          "/api/library/repositories/definitions/" + photo.id + "/" + side + "/"
        );
    }
    const d = row.data,
      id = row.id;
    const linked = (path: string, field: string) =>
      this.linked(path, field, id);
    if (
      key.endsWith("_count") ||
      key.startsWith("count_") ||
      key === "tagged_items"
    )
      return this.count(row, r, key);
    switch (key) {
      case "id":
      case "created":
      case "last_updated":
        return row[key];
      case "url":
        return `${this.base}/api/${row.path}/${id}/`;
      case "display_url":
        return `${this.base}/${row.path}/${id}/`;
      case "display":
        return this.label(row);
      case "data_path":
        return d.data_path ?? "";
      case "family":
        return this.network(row).family;
      case "size":
        if (r.model === "IPRange")
          return Number(
            parseAddress(d.end_address, "end_address").value -
              this.network(row).value +
              1n,
          );
        break;
      case "children":
        return this.prefixHierarchy(row, false);
      case "_depth":
        return r.model === "Prefix"
          ? this.prefixHierarchy(row, true)
          : this.ancestry(row).length - 1;
      case "primary_ip":
        return d.primary_ip6 ?? d.primary_ip4 ?? null;
      case "mac_address":
        if (d.primary_mac_address)
          return (
            this.inv.maybe("dcim/mac-addresses", Number(d.primary_mac_address))
              ?.data.mac_address ?? null
          );
        break;
      case "cable":
        return this.connection(row)?.cable.id ?? null;
      case "cable_end":
        return this.connection(row)?.end ?? null;
      case "link_peers_type":
      case "connected_endpoints_type": {
        const peer =
          key === "link_peers_type"
            ? this.connection(row)?.peers[0]
            : this.directPeers(row)[0];
        return peer ? objectType(resource(peer.path)) : null;
      }
      case "connected_endpoints_reachable":
        return (
          this.directPeers(row).length > 0 &&
          this.connection(row)?.cable.data.status === "connected"
        );
      case "is_module_compatible":
      case "is_bay_compatible": {
        const mod =
          r.model === "Module" ? row : linked("dcim/modules", "module_bay")[0];
        if (!mod) return true;
        const bay =
          r.model === "ModuleBay"
            ? row
            : this.inv.maybe("dcim/module-bays", Number(mod.data.module_bay));
        const type = this.inv.maybe(
          "dcim/module-types",
          Number(mod.data.module_type),
        );
        const allowed = array(bay?.data.module_bay_types),
          fits = array(type?.data.module_bay_types);
        return (
          !allowed.length ||
          !fits.length ||
          allowed.some((value) => fits.includes(value))
        );
      }
      case "l2vpn_termination":
        return (
          linked("vpn/l2vpn-terminations", "assigned_object_id").find(
            (v) => v.data.assigned_object_type === objectType(r),
          )?.id ?? null
        );
      case "utilization": {
        const size = Number(this.raw(row, r, "total_vlan_ids"));
        if (!size) return null;
        const result = (
          (this.count(row, r, "vlan_count") * 100) /
          size
        ).toFixed(2);
        return result.endsWith("0") ? result.slice(0, -1) : result;
      }
      case "config_context":
        return d.local_context_data ?? {};
      case "nat_outside":
        return linked(row.path, "nat_inside").map((v) => v.id);
      case "members":
        return linked("dcim/devices", "virtual_chassis").map((v) => v.id);
      case "rules":
        return linked("ipam/vlan-translation-rules", "policy").map((v) => v.id);
      case "bridge_interfaces":
        return linked(row.path, "bridge").map((v) => v.id);
      case "installed_module":
        return linked("dcim/modules", "module_bay")[0]?.id ?? null;
      case "parent_device":
        return (
          linked("dcim/device-bays", "installed_device")[0]?.data.device ?? null
        );
      case "mac_addresses":
        return linked("dcim/mac-addresses", "assigned_object_id")
          .filter((v) => v.data.assigned_object_type === objectType(r))
          .map((v) => v.id);
      case "is_primary":
        return (
          linked("dcim/interfaces", "primary_mac_address").length +
            linked("virtualization/interfaces", "primary_mac_address").length >
          0
        );
      case "_occupied":
        return Boolean(
          d.mark_connected ||
          d.installed_device ||
          (r.fields.cable && this.connection(row)) ||
          (r.model === "ModuleBay" &&
            linked("dcim/modules", "module_bay").length),
        );
      case "allocated_vcpus":
      case "allocated_memory":
      case "allocated_disk":
        return linked("virtualization/virtual-machines", "cluster").reduce(
          (sum, v) => sum + Number(v.data[key.slice(10)] || 0),
          0,
        );
      case "vid_ranges":
        if (r.model === "VLANGroup" && !array(d.vid_ranges).length)
          return [[1, 4094]];
        break;
      case "total_vlan_ids":
        return array(this.raw(row, r, "vid_ranges")).reduce<number>(
          (n, range) =>
            Array.isArray(range)
              ? n + Number(range[1]) - Number(range[0]) + 1
              : n,
          0,
        );
    }
    return d[key] ?? (r.fields[key]?.type === "array" ? [] : null);
  }

  private nested(path: string, id: unknown, seen: Set<Row>): Data | null {
    const row = this.inv.maybe(path, Number(id));
    return row && !seen.has(row) ? this.project(row, seen) : null;
  }
  project(row: Row, parents = new Set<Row>()): Data {
    const r = resource(row.path),
      result: Data = {};
    const seen = new Set(parents);
    seen.add(row);
    const selected = new Set(fields(r, this.url, parents.size > 0));
    for (const [key, field] of Object.entries(r.fields)) {
      if (!selected.has(key)) continue;
      const value = this.raw(row, r, key);
      const path = typed.get(String(row.data[`${key}_type`]));
      if (key === "a_terminations" || key === "b_terminations") {
        result[key] = this.endpoints(row, key[0]).map((peer) => ({
          object_type: objectType(resource(peer.path)),
          object_id: peer.id,
          object: this.nested(peer.path, peer.id, seen),
        }));
      } else if (key === "link_peers" || key === "connected_endpoints") {
        const peers =
          key === "link_peers"
            ? (this.connection(row)?.peers ?? [])
            : this.directPeers(row);
        result[key] =
          key === "connected_endpoints" && !peers.length
            ? null
            : peers
                .map((peer) => this.nested(peer.path, peer.id, seen))
                .filter(Boolean);
      } else if (
        r.model === "JournalEntry" &&
        key === "assigned_object" &&
        !r.fields.assigned_object_type.choices?.some(
          (c) => c.value === row.data.assigned_object_type,
        )
      )
        result[key] = null;
      else if (field.readOnly && path && row.data[`${key}_id`])
        result[key] = this.nested(path, row.data[`${key}_id`], seen);
      else if (value == null) result[key] = null;
      else if (key === "family") result[key] = { value, label: `IPv${value}` };
      else if (field.choiceObject)
        result[key] =
          value === ""
            ? null
            : {
                value,
                label:
                  field.choices?.find((c) => c.value === value)?.label ?? "",
              };
      else if (field.relation) {
        const target = field.relation;
        result[key] = Array.isArray(value)
          ? value.map((id) => this.nested(target, id, seen)).filter(Boolean)
          : this.nested(target, value, seen);
      } else if (key === "rear_ports" && Array.isArray(value)) {
        result[key] = value.map((item) =>
          object(item)
            ? {
                position: item.position,
                rear_port: item.rear_port,
                rear_port_position: item.rear_port_position,
              }
            : item,
        );
      } else result[key] = value;
    }
    return result;
  }

  private search(row: Row, r: Resource, query: string) {
    const text = query.toLowerCase().trim();
    if (!text) return true;
    const keys =
      r.model === "DeviceType"
        ? ["model", "part_number", "description", "comments"]
        : [
            "name",
            "description",
            "comments",
            "label",
            "model",
            "serial",
            "asset_tag",
            "part_number",
            "facility",
            "facility_id",
            "prefix",
            "address",
            "dns_name",
            "mac_address",
            "cid",
            "asn",
            "vid",
            "rd",
          ];
    if (
      keys.some((k) =>
        String(row.data[k] ?? "")
          .toLowerCase()
          .includes(text),
      )
    )
      return true;
    if (row.data.manufacturer) {
      const vendor = this.inv.maybe(
        "dcim/manufacturers",
        Number(row.data.manufacturer),
      );
      if (
        String(vendor?.data.name ?? "")
          .toLowerCase()
          .includes(text)
      )
        return true;
    }
    return false;
  }
  matches(row: Row, r: Resource, key: string, values: string[]): boolean {
    if (!values.length) return true;
    if (key === "q") return this.search(row, r, values.at(-1) ?? "");
    if (r.model === "JournalEntry") {
      if (key === "assigned_object_type_id")
        return values.some((v) => {
          const target = catalog[Number(v) - 1];
          return target && objectType(target) === row.data.assigned_object_type;
        });
      if (key === "created_by")
        return (
          row.data.created_by === 1 &&
          values.includes(process.env.ADMIN_USERNAME || "admin")
        );
      if (key === "created_after" || key === "created_before") {
        const time = Date.parse(values.at(-1) ?? "");
        return key === "created_after"
          ? Date.parse(row.created) >= time
          : Date.parse(row.created) <= time;
      }
    }
    const [base, suffix = ""] = key.split("__");
    const aliases: Record<string, string> = {
      tag: "tags",
      tag_id: "tags_id",
      asn_id: "asns_id",
      device_role: "role",
      device_role_id: "role_id",
    };
    const param =
      Object.hasOwn(aliases, base) && !Object.hasOwn(r.fields, base)
        ? aliases[base]
        : base;
    const byId = param.endsWith("_id") && !Object.hasOwn(r.fields, param);
    const name = byId ? param.slice(0, -3) : param;
    const negate = suffix.startsWith("n");
    const op = negate ? suffix.slice(1) : suffix;
    let actual: unknown;
    if (
      ["parent", "within", "within_include", "contains"].includes(name) &&
      r.fields.family
    ) {
      const p = this.network(row);
      const match = values.some((v) => {
        const other = parseAddress(v, key);
        if (name === "contains") return includesNetwork(p, other);
        if (name === "parent" && r.model === "IPAddress")
          return (
            p.family === other.family &&
            p.value >= other.network &&
            p.value <= other.last
          );
        return (
          includesNetwork(other, p) &&
          (name !== "within" || other.mask < p.mask)
        );
      });
      return negate ? !match : match;
    }
    if (name === "mask_length" && r.fields.family)
      actual = this.network(row).mask;
    else if (name.startsWith("cf_") && object(row.data.custom_fields))
      actual = row.data.custom_fields[name.slice(3)];
    else if (name === "manufacturer" && r.model === "Device") {
      const type = this.inv.maybe(
        "dcim/device-types",
        Number(row.data.device_type),
      );
      const id = type?.data.manufacturer;
      actual = byId
        ? id
        : this.inv.maybe("dcim/manufacturers", Number(id))?.data.slug;
    } else if (["has_front_image", "has_rear_image"].includes(name))
      actual = Boolean(row.data[name.slice(4)]);
    else if (Object.hasOwn(r.fields, name)) {
      actual = this.raw(row, r, name);
      const target = r.fields[name].relation;
      if (target && !byId) {
        actual = array(actual).map((id) => {
          const d = this.inv.maybe(target, Number(id))?.data;
          return d?.slug ?? d?.name ?? d?.model ?? id;
        });
      }
    } else {
      const counter = `${name.slice(0, -1) + (r.model.endsWith("Type") ? "_template" : "")}_count`;
      if (!name.endsWith("s") || !Object.hasOwn(r.fields, counter)) return true;
      actual = this.count(row, r, counter) > 0;
    }
    const match = (v: string) =>
      v === "null"
        ? actual == null || (Array.isArray(actual) && !actual.length)
        : array(actual).some((a) => matchValue(a, v, op));
    const found = name === "tags" ? values.every(match) : values.some(match);
    return negate ? !found : found;
  }
  private sortKey(row: Row, r: Resource, key: string): unknown[] {
    if (key === "sort_path")
      return this.ancestry(row)
        .reverse()
        .map((p) => p.data.name);
    if (key === "_name") key = "name";
    if (key.endsWith("__id")) return [row.data[key.slice(0, -4)]];
    if (
      ["address", "prefix", "start_address"].includes(key) &&
      r.fields.family
    ) {
      const p = this.network(row);
      return [p.family, p.value, p.mask];
    }
    const id = this.raw(row, r, key);
    const path = r.fields[key]?.relation;
    if (path && typeof id === "number") {
      const other = this.inv.maybe(path, id);
      if (other) return [display(other), id];
    }
    return [id];
  }
  order(rows: Row[], r: Resource, cursor: boolean) {
    const requested =
      this.url.searchParams
        .getAll("ordering")
        .at(-1)
        ?.split(",")
        .map((v) => v.trim())
        .filter((v) => Object.hasOwn(r.fields, v.replace(/^-/, ""))) ?? [];
    const defaults =
      modelOrder[r.model] ??
      (r.fields.device
        ? "device _name"
        : r.fields.device_type
          ? "device_type module_type _name"
          : "name");
    const keys = cursor
      ? ["id"]
      : requested.length
        ? requested
        : defaults.split(" ");
    rows.sort((a, b) => {
      for (const input of keys) {
        const key = input.replace(/^-/, "");
        const left = this.sortKey(a, r, key),
          right = this.sortKey(b, r, key);
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
          const diff =
            i >= left.length
              ? -1
              : i >= right.length
                ? 1
                : compare(left[i], right[i]);
          if (diff) return input.startsWith("-") ? -diff : diff;
        }
      }
      return a.id - b.id;
    });
  }
}

function matchValue(a: unknown, value: string, op: string) {
  if (typeof a === "boolean")
    return a
      ? /^(true|1|yes|on)$/i.test(value)
      : /^(false|0|no|off)$/i.test(value);
  const s = String(a),
    l = s.toLowerCase(),
    v = value.toLowerCase();
  const delta = compare(a, typeof a === "number" ? Number(value) : value);
  switch (op) {
    case "ic":
      return l.includes(v);
    case "ie":
      return l === v;
    case "isw":
      return l.startsWith(v);
    case "iew":
      return l.endsWith(v);
    case "empty":
      return (s === "") === (v === "true" || v === "1");
    case "gt":
      return delta > 0;
    case "gte":
      return delta >= 0;
    case "lt":
      return delta < 0;
    case "lte":
      return delta <= 0;
    default:
      return typeof a === "number" ? a === Number(value) : s === value;
  }
}

export function serialize(inv: Inventory, row: Row, url: URL): Data {
  return new View(inv, url).project(row);
}
export function list(
  inv: Inventory,
  r: Resource,
  url: URL,
): {
  count: number | null;
  next: string | null;
  previous: string | null;
  results: Data[];
} {
  const page = pagination(url);
  const view = new View(inv, url);
  const reserved = new Set([
    "limit",
    "offset",
    "ordering",
    "start",
    "brief",
    "fields",
    "omit",
    "format",
    "exclude",
    "include",
  ]);
  const params = new Map<string, string[]>();
  for (const [key, value] of url.searchParams) {
    if (!value || reserved.has(key)) continue;
    const entries = params.get(key) ?? [];
    entries.push(value);
    params.set(key, entries);
  }
  const rows = inv.all(r.path).filter((row) => {
    if (page.start !== undefined && row.id < page.start) return false;
    for (const [key, values] of params)
      if (!view.matches(row, r, key, values)) return false;
    return true;
  });
  view.order(rows, r, page.start !== undefined);
  const slice = rows.slice(
    page.offset,
    page.limit ? page.offset + page.limit : undefined,
  );
  return {
    ...pageLinks(
      url,
      page,
      rows.length,
      slice.map((row) => row.id),
    ),
    results: slice.map((row) => view.project(row)),
  };
}
