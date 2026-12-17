import { catalog, invalid, type Data, type Resource } from "./catalog.ts";
import type { Inventory } from "./inventory.ts";

const typeFor = (r: Resource) =>
  r.path.split("/")[0] + "." + r.model.toLowerCase();
const tagged = new Map(
  catalog
    .filter((r) => r.fields.tags?.relation === "extras/tags")
    .map((r) => [typeFor(r), r.path]),
);

export function checkTagTypes(inv: Inventory, data: Data, id: number) {
  const types = data.object_types;
  if (
    !Array.isArray(types) ||
    types.some((t) => typeof t !== "string" || !tagged.has(t))
  )
    invalid("object_types", "Choose object types that support tags.");
  const allowed = new Set(types);
  data.object_types = [...allowed];
  if (!allowed.size || !inv.maybe("extras/tags", id)) return;
  for (const [type, path] of tagged) {
    if (
      !allowed.has(type) &&
      inv
        .all(path)
        .some(
          (row) => Array.isArray(row.data.tags) && row.data.tags.includes(id),
        )
    )
      invalid(
        "object_types",
        "Remove this tag from existing " +
          type +
          " records before restricting it.",
      );
  }
}

// netbox/api/serializers/features.py TaggableModelSerializer. Store only IDs,
// even for named YAML imports or nested API references.
export function tagAssignments(
  inv: Inventory,
  r: Resource,
  input: Data,
  data: Data,
  creating: boolean,
  lookup: (field: string, value: unknown) => number,
) {
  function ids(field: string, values: unknown) {
    if (!Array.isArray(values)) invalid(field, "Expected a list of tags.");
    return new Set(
      values.map((entry: unknown) => {
        // Native YAML tags are names, including quoted numbers. Only actual
        // numbers and explicit ID objects may select a tag by identifier.
        const ref = typeof entry === "string" ? { name: entry } : entry;
        const id = lookup(field, ref);
        const allowed = inv.get("extras/tags", id).data.object_types;
        if (
          field !== "remove_tags" &&
          Array.isArray(allowed) &&
          allowed.length &&
          !allowed.includes(typeFor(r))
        )
          invalid(field, "This tag cannot be applied to " + typeFor(r) + ".");
        return id;
      }),
    );
  }
  const result = ids("tags", data.tags);
  const add = ids(
    "add_tags",
    Object.hasOwn(input, "add_tags") ? input.add_tags : [],
  );
  const remove = ids(
    "remove_tags",
    Object.hasOwn(input, "remove_tags") ? input.remove_tags : [],
  );
  if (Object.hasOwn(input, "tags") && (add.size || remove.size))
    invalid("tags", "Use tags alone or supply add_tags and remove_tags.");
  if (creating && remove.size)
    invalid("remove_tags", "Cannot remove tags when creating a new object.");
  for (const id of remove) {
    if (add.has(id))
      invalid("remove_tags", "Cannot add and remove the same tag.");
    result.delete(id);
  }
  return [...new Set([...result, ...add])];
}

const racks = "dcim/racks",
  devices = "dcim/devices",
  locations = "dcim/locations",
  clusters = "virtualization/clusters",
  vms = "virtualization/virtual-machines";
const rackFields = [
  "form_factor",
  "width",
  "u_height",
  "starting_unit",
  "desc_units",
  "outer_width",
  "outer_height",
  "outer_depth",
  "outer_unit",
  "mounting_depth",
  "weight",
  "weight_unit",
  "max_weight",
  "cooling_capability",
  "cooling_capacity",
];
export function copyRackType(rack: Data, type: Data) {
  let changed = false;
  for (const key of rackFields)
    if (Object.hasOwn(type, key) && rack[key] !== type[key]) {
      rack[key] = type[key];
      changed = true;
    }
  return changed;
}

function checkRack(inv: Inventory, id: number, rack: Data) {
  for (const { data: device } of inv.all(devices)) {
    if (device.rack !== id) continue;
    if (device.site !== rack.site)
      invalid(
        "site",
        "Move the installed devices before changing the rack site.",
      );
    if (device.location !== rack.location)
      invalid(
        "location",
        "Move the installed devices before changing the rack location.",
      );
    if (device.position == null) continue;
    const start = Number(rack.starting_unit);
    if (Number(device.position) < start)
      invalid(
        rack.rack_type ? "rack_type" : "starting_unit",
        "Rack numbering excludes an installed device.",
      );
    const height = inv.get("dcim/device-types", Number(device.device_type)).data
      .u_height;
    if (
      Number(device.position) + Number(height) >
      start + Number(rack.u_height)
    )
      invalid(
        rack.rack_type ? "rack_type" : "u_height",
        "The rack must fit all installed devices.",
      );
  }
}

function scope(inv: Inventory, cluster: Data) {
  switch (cluster.scope_type) {
    case "dcim.location":
      return {
        site: inv.get(locations, Number(cluster.scope_id)).data.site,
        location: cluster.scope_id,
      };
    case "dcim.site":
      return { site: cluster.scope_id, location: null };
    case "dcim.region":
    case "dcim.sitegroup":
    case null:
    case undefined:
      return { site: null, location: null };
    default:
      invalid(
        "scope_type",
        "Choose a region, site group, site or location for this cluster.",
      );
  }
}

function checkCluster(inv: Inventory, cluster: Data, id: number) {
  const { site, location } = scope(inv, cluster);
  if (
    site &&
    inv
      .all(clusters)
      .some(
        (row) =>
          row.id !== id &&
          row.data.name === cluster.name &&
          scope(inv, row.data).site === site,
      )
  )
    invalid("name", "A cluster with this name already exists at this site.");
  if (!inv.maybe(clusters, id) || !site) return;
  if (
    inv
      .all(devices)
      .some(
        ({ data: d }) =>
          d.cluster === id &&
          (d.site !== site || (location && d.location !== location)),
      )
  )
    invalid(
      "scope",
      "The new scope excludes a device assigned to this cluster.",
    );
  if (
    inv
      .all(vms)
      .some(({ data: d }) => d.cluster === id && d.site && d.site !== site)
  )
    invalid(
      "scope",
      "The new scope excludes a virtual machine assigned to this cluster.",
    );
}

function checkHost(vm: Data, host: Data) {
  if (vm.site && vm.site !== host.site)
    invalid("site", "The host must belong to the selected site.");
  if (host.cluster && !vm.cluster)
    invalid("cluster", "Select the host device's cluster.");
  if (vm.cluster && vm.cluster !== host.cluster)
    invalid("device", "The host is not assigned to the selected cluster.");
}

function checkAddresses(inv: Inventory, d: Data, id: number, vm: boolean) {
  function assigned(address: Data) {
    if (
      address.assigned_object_type !==
      (vm ? "virtualization.vminterface" : "dcim.interface")
    )
      return false;
    const iface = inv.maybe(
      vm ? "virtualization/interfaces" : "dcim/interfaces",
      Number(address.assigned_object_id),
    )?.data;
    if (!iface) return false;
    if (vm) return iface.virtual_machine === id;
    return (
      iface.device === id ||
      (d.virtual_chassis &&
        !iface.mgmt_only &&
        inv.maybe(devices, Number(iface.device))?.data.virtual_chassis ===
          d.virtual_chassis)
    );
  }
  for (const key of ["primary_ip4", "primary_ip6", "oob_ip"]) {
    if (!d[key]) continue;
    const address = inv.get("ipam/ip-addresses", Number(d[key])).data;
    if (
      key !== "oob_ip" &&
      String(address.address).includes(":") !== (key === "primary_ip6")
    )
      invalid(key, "Select an address from the correct IP family.");
    if (
      !assigned(address) &&
      !(
        address.nat_inside &&
        assigned(inv.get("ipam/ip-addresses", Number(address.nat_inside)).data)
      )
    )
      invalid(
        key,
        "Select an IP address assigned to an interface on this host.",
      );
  }
}

function checkDevice(inv: Inventory, d: Data, id: number) {
  if (d.rack) {
    const rack = inv.get(racks, Number(d.rack)).data;
    if (rack.site !== d.site)
      invalid("rack", "Rack must belong to the selected site.");
    if (d.location && d.location !== rack.location)
      invalid("rack", "Rack must belong to the selected location.");
    if (rack.location) d.location = rack.location;
  }
  const type = inv.get("dcim/device-types", Number(d.device_type)).data;
  if (!inv.maybe(devices, id)) {
    if (!d.platform) d.platform = type.default_platform;
    if (!d.airflow && type.airflow) d.airflow = type.airflow;
    if (!d.cooling_method && type.cooling_method)
      d.cooling_method = type.cooling_method;
  }
  if (d.face && type.subdevice_role === "child")
    invalid("face", "Child devices cannot have a rack face.");
  if (d.platform) {
    const maker = inv.get("dcim/platforms", Number(d.platform)).data
      .manufacturer;
    if (maker && maker !== type.manufacturer)
      invalid(
        "platform",
        "The platform is restricted to another manufacturer.",
      );
  }
  if (d.cluster) {
    const { site, location } = scope(
      inv,
      inv.get(clusters, Number(d.cluster)).data,
    );
    if (site && site !== d.site)
      invalid("cluster", "The assigned cluster belongs to a different site.");
    if (location && location !== d.location)
      invalid(
        "cluster",
        "The assigned cluster belongs to a different location.",
      );
  }
  if (d.virtual_chassis && d.vc_position == null)
    invalid("vc_position", "Specify the virtual chassis position.");
  if (inv.maybe(devices, id))
    for (const { data: vm } of inv.all(vms))
      if (vm.device === id) checkHost(vm, d);
  checkAddresses(inv, d, id, false);
}

// Check the normalized IDs on both create and edit. Reverse checks stop
// parent edits from invalidating existing assignments.
export function checkPlacement(
  inv: Inventory,
  r: Resource,
  d: Data,
  id: number,
) {
  if (
    (r.model === "Rack" || r.model === "Device") &&
    d.location &&
    inv.get(locations, Number(d.location)).data.site !== d.site
  )
    invalid("location", "Location must belong to the selected site.");
  switch (r.model) {
    case "Location": {
      const prior = inv.maybe(locations, id);
      if (
        prior &&
        prior.data.site !== d.site &&
        (inv.all(locations).some((row) => row.data.parent === id) ||
          [racks, devices].some((path) =>
            inv.all(path).some((row) => row.data.location === id),
          ) ||
          inv
            .all(clusters)
            .some(
              (row) =>
                row.data.scope_type === "dcim.location" &&
                row.data.scope_id === id,
            ))
      )
        invalid(
          "site",
          "Move dependent records before changing this location's site.",
        );
      break;
    }
    case "Rack":
      if (d.rack_type)
        copyRackType(d, inv.get("dcim/rack-types", Number(d.rack_type)).data);
      if (inv.maybe(racks, id)) checkRack(inv, id, d);
      break;
    case "RackType":
      if (inv.maybe(r.path, id))
        for (const row of inv.all(racks)) {
          if (row.data.rack_type !== id) continue;
          const rack = { ...row.data };
          if (copyRackType(rack, d)) checkRack(inv, row.id, rack);
        }
      break;
    case "Device":
      checkDevice(inv, d, id);
      break;
    case "Cluster":
      checkCluster(inv, d, id);
      break;
    case "VirtualMachine":
      if (!d.site && !d.cluster && !d.device)
        invalid(
          "non_field_errors",
          "Assign the virtual machine to a site, cluster or device.",
        );
      if (d.site && d.cluster) {
        const { site } = scope(inv, inv.get(clusters, Number(d.cluster)).data);
        if (site && site !== d.site)
          invalid("cluster", "The selected cluster belongs to another site.");
      }
      if (d.device) checkHost(d, inv.get(devices, Number(d.device)).data);
      checkAddresses(inv, d, id, true);
      break;
  }
}
