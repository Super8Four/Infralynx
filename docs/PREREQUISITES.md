# Inventory prerequisites

Create the records a form refers to in the same inventory or branch. Relationship fields accept an existing positive integer ID or a lookup object that matches exactly one record. A lookup such as `{"name":"North"}` works for a site. For a device type shared across manufacturers, include the manufacturer ID and model, or select the specific device type ID.

## What to create first

| Record | Required inputs | Other checks |
| --- | --- | --- |
| Site | Name and slug | Both are unique. Region, site group, tenant and ASNs are optional existing records. |
| Location | Name, slug and site | A parent location must belong to the same site. Name and slug are unique within a site and parent. |
| Rack type | Manufacturer, model, slug and form factor | Physical dimensions carry over to racks using the type. |
| Rack | Name and site | An optional location must belong to that site. A rack name and facility ID are unique within a specified location. A supplied asset tag is unique across racks. |
| Device type | Manufacturer, model and slug | An imported definition may create its manufacturer. Child types require zero rack units. |
| Device role | Name and slug | Create a role before assigning it to a device. |
| Device | Device type, role and site | Name, rack and cluster are optional. The device inherits the rack location. Rack face is required when a position is set. A virtual chassis requires a member position. |
| Cluster type | Name and slug | Create this before the cluster. |
| Cluster | Name and cluster type | A cluster can be unscoped or scoped to a region, site group, site or location. Use both `scope_type` and `scope_id`. |
| Virtual machine | Name and at least one site, cluster or device | When assigning a clustered host, specify its cluster. A standalone host works without a cluster. |
| Tag | Name and slug | An empty `object_types` list permits all supported taggable models. A nonempty list limits assignments to those models. |

## Placement and changes

Site-scoped clusters require hosts at that site. A location scope further restricts hosts to the specified location. A VM with an explicit site must match the site of its host and any site or location scope on its cluster. A region or site group scope alone does not impose a single site.

Assign a rack and face before specifying a mounting position. Half-unit steps are supported. A zero-height device cannot occupy a unit. Opposite faces can share a unit only when neither device is full depth. Shortening a rack, changing its starting unit or changing its type cannot exclude installed devices. To move an occupied rack across sites or locations, detach affected devices first.

For a primary IP, first create the host and an interface, assign the IP to the interface, then update the host. Choose the matching address family. An outside NAT address can refer to the assigned inside address. A device may also use non-management interfaces on members of its virtual chassis.

## Assign existing tags

Use `tags` to replace the complete set, or use `add_tags` and `remove_tags` for incremental changes. An empty `tags` array clears all assignments. The same tag cannot be added and removed together. Removing tags requires an existing record.

```json
{
  "add_tags": [{ "name": "Reviewed" }],
  "remove_tags": [{ "slug": "pending" }]
}
```

Numeric IDs and nested lookups by ID, name or slug are supported. A plain string is an exact tag name, including a quoted number. Native device-type YAML imports use names, as in `tags: [Reviewed]`. Create any missing tags first. A tag restricted to `dcim.device` cannot be applied to a device type, which uses `dcim.devicetype`. Remove incompatible assignments before narrowing a tag's allowed object types.

Invalid references and conflicting placements return HTTP 400. Deleting a record with protected references returns HTTP 409. Existing data is checked on writes. These validators do not perform a retrospective repair of earlier inventory.

## Reference and verification

The comparison uses NetBox v4.7.7 at `7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e`. Relevant source files in that checkout include `netbox/dcim/models/{sites,racks,devices,mixins}.py`, `netbox/virtualization/models/{clusters,virtualmachines}.py`, `netbox/netbox/api/serializers/features.py` and `netbox/extras/api/serializers_/tags.py`.

Run `node --test tests/relations.test.ts` for focused offline checks. These cover the listed relationships and native YAML import. They do not establish equivalence for every NetBox plug-in, custom validator or cascading update.
