import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, type Data, resource } from "../src/catalog.ts";
import { Inventory, type Row } from "../src/inventory.ts";
import { list, serialize, display } from "../src/serialize.ts";

const makers = "dcim/manufacturers";
const types = "dcim/device-types";
const sites = "dcim/sites";
const devices = "dcim/devices";
const templates = "dcim/interface-templates";
const interfaces = "dcim/interfaces";
const networks = "ipam/prefixes";
const addresses = "ipam/ip-addresses";
const origin = "https://inventory.example.com/nb/";
function query(inv: Inventory, path: string, search = "") {
  return list(inv, resource(path), new URL(`${origin}api/${path}/?${search}`));
}
function output(inv: Inventory, row: Row, search = "") {
  return serialize(
    inv,
    row,
    new URL(`${origin}api/${row.path}/${row.id}/?${search}`),
  );
}
function named(name: string) {
  return { name, slug: name.toLowerCase() };
}
function vendorFixture() {
  const inv = new Inventory();
  const manufacturer = inv.save(makers, named("Acme"));
  const type = inv.save(types, {
    manufacturer: manufacturer.id,
    model: "Edge Router",
    slug: "edge-router",
    airflow: "front-to-rear",
    u_height: 1.5,
  });
  const port = inv.save(templates, {
    device_type: type.id,
    name: "mgmt0",
    type: "1000base-t",
    mgmt_only: true,
  });
  return { inv, manufacturer, type, port };
}
function deviceFixture() {
  const base = vendorFixture(),
    { inv, type } = base;
  const site = inv.save(sites, named("West"));
  const role = inv.save("dcim/device-roles", {
    ...named("Router"),
    color: "2196f3",
  });
  const device = inv.save(devices, {
    name: "edge1",
    role: role.id,
    site: site.id,
    device_type: type.id,
  });
  return { ...base, site, role, device };
}
test("Manufacturer projection preserves public base path, timestamps and schema defaults", () => {
  const inv = new Inventory();
  const maker = inv.save(makers, named("Acme"), undefined, false, {
    private: "not public",
  });
  assert.deepEqual(output(inv, maker), {
    id: maker.id,
    url: `${origin}api/dcim/manufacturers/1/`,
    display_url: `${origin}dcim/manufacturers/1/`,
    display: "Acme",
    name: "Acme",
    slug: "acme",
    description: "",
    owner: null,
    comments: "",
    tags: [],
    custom_fields: {},
    created: maker.created,
    last_updated: maker.last_updated,
    devicetype_count: 0,
    moduletype_count: 0,
    inventoryitem_count: 0,
    platform_count: 0,
  });
});
test("Device types serialize brief manufacturers, labeled choices, blank choices and fractional units", () => {
  const { inv, type, manufacturer } = vendorFixture();
  const data = output(inv, type);
  assert.equal(data.display, "Edge Router");
  assert.deepEqual(data.manufacturer, output(inv, manufacturer, "brief=1"));
  assert.deepEqual(data.airflow, {
    value: "front-to-rear",
    label: "Front to rear",
  });
  assert.equal(data.cooling_method, null);
  assert.equal(data.u_height, 1.5);
  assert.equal(type.data.manufacturer, manufacturer.id);
  assert.equal(type.data.airflow, "front-to-rear");
});
test("Templates and instantiated components use separate counters and relation filters", () => {
  const { inv, type, manufacturer, device, site } = deviceFixture();
  assert.equal(output(inv, manufacturer).devicetype_count, 1);
  assert.equal(output(inv, type).interface_template_count, 1);
  assert.equal(output(inv, type).device_count, 1);
  assert.equal(output(inv, site).device_count, 1);
  assert.equal(output(inv, device).interface_count, 1);
  assert.equal(
    query(inv, templates, `device_type_id=${type.id}&name=mgmt0`).count,
    1,
  );
  assert.equal(query(inv, interfaces, "device_id=999&name=mgmt0").count, 0);
  const found = query(inv, interfaces, `device_id=${device.id}&name=mgmt0`);
  assert.equal(found.count, 1);
  assert.equal(found.results[0].mgmt_only, true);
  assert.deepEqual(found.results[0].device, output(inv, device, "brief=1"));
});
test("Fields take precedence over omit and brief, and private or unknown attributes stay hidden", () => {
  const { inv, type } = vendorFixture();
  assert.deepEqual(
    output(
      inv,
      type,
      "fields=slug,id,foo,metadata,__proto__&omit=slug&brief=1",
    ),
    { id: type.id, slug: type.data.slug },
  );
  assert.deepEqual(output(inv, type, "fields=unknown"), {});
  const omitted = output(inv, type, "omit=id,slug&brief=true");
  assert(!Object.hasOwn(omitted, "id"));
  assert(!Object.hasOwn(omitted, "slug"));
  assert(Object.hasOwn(omitted, "comments"));
});
test("List brief fields can include counters omitted in nested serializers", () => {
  const inv = new Inventory();
  const role = inv.save("dcim/rack-roles", {
    ...named("Core"),
    color: "aabbcc",
  });
  const site = inv.save(sites, named("West"));
  const rack = inv.save("dcim/racks", {
    name: "R1",
    site: site.id,
    role: role.id,
    facility_id: "22",
  });
  assert.equal(output(inv, role, "brief=1").rack_count, 1);
  const data = output(inv, rack);
  assert.equal(data.display, "R1 (22)");
  assert.deepEqual(data.width, { value: 19, label: "19 inches" });
  assert(!Object.hasOwn(data.role as Data, "rack_count"));
});
test("Device type filters cover slugs, numeric relations, choices and free text", () => {
  const { inv } = vendorFixture();
  assert.equal(
    query(inv, types, "manufacturer=acme&u_height=1.5&airflow=front-to-rear")
      .count,
    1,
  );
  assert.equal(query(inv, types, "manufacturer=nothing").count, 0);
  assert.equal(query(inv, types, "q=AcMe").count, 1);
  assert.equal(query(inv, types, "interfaces=true").count, 1);
  assert.equal(
    query(inv, types, "manufacturer_id=1&interface_template_count__gt=0").count,
    1,
  );
  assert.equal(
    query(inv, types, "model__ic=edge&manufacturer__n=acme").count,
    0,
  );
});
test("Repeated scalar parameters combine with OR, field clauses with AND", () => {
  const inv = new Inventory();
  for (const name of ["Beta", "Alpha", "Gamma"]) inv.save(makers, named(name));
  assert.deepEqual(
    query(inv, makers, "slug=gamma&slug=beta&fields=slug").results,
    [{ slug: "beta" }, { slug: "gamma" }],
  );
  assert.deepEqual(
    query(inv, makers, "slug=gamma&slug=beta&name__isw=g&fields=id").results,
    [{ id: 3 }],
  );
  assert.equal(query(inv, makers, "name__iew=TA").count, 1);
});
test("Tag filters require every tag and return only brief references", () => {
  const inv = new Inventory();
  const tags = ["Edge", "Router"].map((name) =>
    inv.save("extras/tags", { ...named(name), color: "cccccc" }),
  );
  const one = inv.save(makers, {
    ...named("Acme"),
    tags: tags.map((t) => t.id),
  });
  inv.save(makers, { ...named("Other"), tags: [tags[0].id] });
  assert.deepEqual(
    query(inv, makers, "tag=edge&tag=router&fields=id").results,
    [{ id: one.id }],
  );
  assert.deepEqual(
    output(inv, one).tags,
    tags.map((t) => output(inv, t, "brief=1")),
  );
  assert.equal(output(inv, tags[0]).tagged_items, 2);
});
test("Offset pagination preserves sort and selection and removes zero offset", () => {
  const inv = new Inventory();
  for (const name of ["Beta", "Alpha", "Gamma"]) inv.save(makers, named(name));
  const page = query(
    inv,
    makers,
    "fields=name&limit=1&ordering=-name&offset=1",
  );
  assert.equal(page.count, 3);
  assert.deepEqual(page.results, [{ name: "Beta" }]);
  assert.equal(
    page.next,
    `${origin}api/dcim/manufacturers/?fields=name&limit=1&offset=2&ordering=-name`,
  );
  assert.equal(
    page.previous,
    `${origin}api/dcim/manufacturers/?fields=name&limit=1&ordering=-name`,
  );
  assert.equal(query(inv, makers, "offset=3").results.length, 0);
});
test("Cursor is inclusive, ordered by primary key, and advances after full final page", () => {
  const inv = new Inventory();
  for (const name of ["Gamma", "Beta", "Alpha"]) inv.save(makers, named(name));
  const page = query(inv, makers, "start=2&limit=2&fields=id");
  assert.deepEqual(page, {
    results: [{ id: 2 }, { id: 3 }],
    count: null,
    previous: null,
    next: `${origin}api/dcim/manufacturers/?fields=id&limit=2&start=4`,
  });
  assert.deepEqual(query(inv, makers, "start=4"), {
    results: [],
    count: null,
    next: null,
    previous: null,
  });
});
test("Conflicting cursor parameters and malformed cursors return API validation errors", () => {
  const inv = new Inventory();
  for (const search of [
    "start=0&ordering=id",
    "start=0&offset=0",
    "start=-1",
    "start=a",
  ])
    assert.throws(
      () => query(inv, makers, search),
      (e) => e instanceof ApiError && e.status === 400 && Array.isArray(e.body),
    );
});
test("IPv4 and IPv6 prefix hierarchy respects VRFs and address families", () => {
  const inv = new Inventory();
  const vrf = inv.save("ipam/vrfs", { name: "Private", rd: "65000:1" });
  const parent = inv.save(networks, { prefix: "10.0.0.0/8" });
  const child = inv.save(networks, { prefix: "10.10.0.0/16" });
  const leaf = inv.save(networks, { prefix: "10.10.12.0/24" });
  inv.save(networks, { prefix: "10.10.0.0/16", vrf: vrf.id });
  inv.save(networks, { prefix: "2001:db8::/32" });
  assert.equal(output(inv, parent).children, 2);
  assert.equal(output(inv, child)._depth, 1);
  assert.equal(output(inv, leaf)._depth, 2);
  assert.deepEqual(output(inv, parent).family, { value: 4, label: "IPv4" });
  assert.equal(query(inv, networks, "family=6").count, 1);
  assert.equal(query(inv, networks, "within=10.0.0.0/8&vrf_id=null").count, 2);
  assert.equal(query(inv, networks, "mask_length=16").count, 2);
  assert.equal(display(vrf), "Private (65000:1)");
});
test("Prefix scope and site counters use the polymorphic relation type as well as ID", () => {
  const inv = new Inventory();
  const site = inv.save(sites, named("North"));
  const region = inv.save("dcim/regions", named("West"));
  const prefix = inv.save(networks, {
    prefix: "10.0.0.0/24",
    scope_type: "dcim.site",
    scope_id: site.id,
  });
  assert.deepEqual(output(inv, prefix).scope, output(inv, site, "brief=1"));
  assert.equal(output(inv, site).prefix_count, 1);
  assert.equal(output(inv, region).prefix_count, 0);
});
test("IP parent search uses host value, ordering is numeric, and range size is inclusive", () => {
  const inv = new Inventory();
  for (const address of ["10.0.0.12/16", "10.0.0.2/16", "10.0.1.5/24"])
    inv.save(addresses, { address });
  assert.deepEqual(
    query(inv, addresses, "parent=10.0.0.0/24&fields=address").results,
    [{ address: "10.0.0.2/16" }, { address: "10.0.0.12/16" }],
  );
  const range = inv.save("ipam/ip-ranges", {
    start_address: "10.0.0.4/24",
    end_address: "10.0.0.11/24",
  });
  assert.equal(output(inv, range).size, 8);
  assert.equal(display(range), "10.0.0.4-11/24");
});
test("Nested name trees sort parent before children and do not expose unrelated attributes", () => {
  const inv = new Inventory();
  const path = "dcim/regions";
  const root = inv.save(path, named("West"));
  const child = inv.save(path, { ...named("Austin"), parent: root.id });
  const sibling = inv.save(path, named("East"));
  assert.deepEqual(query(inv, path, "fields=id,_depth").results, [
    { id: sibling.id, _depth: 0 },
    { id: root.id, _depth: 0 },
    { id: child.id, _depth: 1 },
  ]);
  assert.equal((output(inv, child).parent as Data).slug, "west");
});
test("Counters are recomputed after an inventory change", () => {
  const { inv, manufacturer } = vendorFixture();
  assert.equal(output(inv, manufacturer).devicetype_count, 1);
  inv.save(types, {
    manufacturer: manufacturer.id,
    model: "Router Two",
    slug: "rt-2",
  });
  assert.equal(output(inv, manufacturer).devicetype_count, 2);
});

test("Module bay compatibility compares both constraints and treats empty types as unrestricted", () => {
  const { inv, device, manufacturer } = deviceFixture();
  const small = inv.save("dcim/module-bay-types", named("Small"));
  const large = inv.save("dcim/module-bay-types", named("Large"));
  const bay = inv.save("dcim/module-bays", {
    name: "A",
    device: device.id,
    module_bay_types: [small.id],
  });
  assert.equal(output(inv, bay).is_module_compatible, true);
  const type = inv.save("dcim/module-types", {
    model: "Line Card",
    manufacturer: manufacturer.id,
    module_bay_types: [large.id],
  });
  const mod = inv.save("dcim/modules", {
    device: device.id,
    module_bay: bay.id,
    module_type: type.id,
  });
  assert.equal(output(inv, bay).is_module_compatible, false);
  assert.equal(output(inv, mod).is_bay_compatible, false);
  assert.equal(output(inv, bay)._occupied, true);
  const updated = inv.save(
    type.path,
    { module_bay_types: [small.id, large.id] },
    type.id,
    true,
  );
  assert.equal(output(inv, updated).module_count, 1);
  assert.equal(output(inv, mod).is_bay_compatible, true);
});

test("Unprofiled cable peers, ends and active reachability use the selected inventory", () => {
  const { inv, device } = deviceFixture();
  const first = inv.all(interfaces)[0];
  const second = inv.save(interfaces, {
    name: "port2",
    type: "1000base-t",
    device: device.id,
  });
  assert.equal(output(inv, first).connected_endpoints, null);
  assert.equal(output(inv, first).connected_endpoints_reachable, false);
  const term = (r: Row) => ({ object_type: "dcim.interface", object_id: r.id });
  const cable = inv.save("dcim/cables", {
    a_terminations: [term(first)],
    b_terminations: [term(second)],
    status: "connected",
  });
  const data = output(inv, first);
  assert.equal(data.cable_end, "A");
  assert.equal(output(inv, second).cable_end, "B");
  assert.equal(data._occupied, true);
  assert.equal(data.link_peers_type, "dcim.interface");
  assert.equal(data.connected_endpoints_reachable, true);
  assert.equal((data.link_peers as Data[])[0].id, second.id);
  assert.equal(
    (output(inv, cable).a_terminations as Data[])[0].object_id,
    first.id,
  );
  inv.save(cable.path, { status: "planned" }, cable.id, true);
  assert.equal(output(inv, first).connected_endpoints_reachable, false);
});

test("VLAN capacity uses inclusive ranges and utilization counts group members only", () => {
  const inv = new Inventory();
  const group = inv.save("ipam/vlan-groups", {
    ...named("Lab"),
    vid_ranges: [
      [1, 3],
      [10, 14],
    ],
  });
  inv.save("ipam/vlans", { name: "Management", vid: 1, group: group.id });
  inv.save("ipam/vlans", { name: "Other", vid: 4 });
  const data = output(inv, group);
  assert.equal(data.vlan_count, 1);
  assert.equal(data.total_vlan_ids, 8);
  assert.equal(data.utilization, "12.5");
});

test("Port mappings retain numeric rear port keys and only declared fields", () => {
  const { inv, type } = vendorFixture();
  const ports = { device_type: type.id, type: "8p8c", positions: 1 };
  const rear = inv.save("dcim/rear-port-templates", { ...ports, name: "R1" });
  const mapping = { position: 1, rear_port: rear.id, rear_port_position: 1 };
  const front = inv.save("dcim/front-port-templates", {
    ...ports,
    name: "F1",
    rear_ports: [{ ...mapping, extra: true }],
  });
  assert.deepEqual(output(inv, front).rear_ports, [mapping]);
});
