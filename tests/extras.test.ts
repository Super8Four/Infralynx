import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog, type Data, resource } from "../src/catalog.ts";
import { Inventory, type Row } from "../src/inventory.ts";
import { list, serialize } from "../src/serialize.ts";

const journal = "extras/journal-entries",
  profiles = "extras/config-context-profiles";
const url = (path: string, suffix = "") =>
  new URL("https://test.example/api/" + path + "/" + suffix);
function fixture() {
  const inv = new Inventory();
  const site = inv.save("dcim/sites", { name: "Site", slug: "site" });
  const data = {
    assigned_object_type: "dcim.site",
    assigned_object_id: site.id,
    comments: "Switch moved.",
  };
  const output = (row: Row, suffix = "") =>
    serialize(inv, row, url(row.path, row.id + "/" + suffix));
  return { inv, site, data, output };
}

test("Journal records preserve their author and use a nested brief target", () => {
  const { inv, site, data, output } = fixture();
  const entry = inv.save(journal, { ...data, created_by: 2 });
  const read = output(entry);
  assert.equal(read.created_by, 1);
  assert.deepEqual(read.kind, { value: "info", label: "Info" });
  assert.equal(
    read.display,
    entry.created.slice(0, 16).replace("T", " ") + " (Info)",
  );
  assert.equal((read.assigned_object as Data).id, site.id);
  assert.equal((read.assigned_object as Data).name, "Site");
  assert.equal(Object.hasOwn(read.assigned_object as Data, "comments"), false);
  assert.deepEqual(Object.keys(output(entry, "?brief=1")).sort(), [
    "created",
    "display",
    "id",
    "url",
  ]);
  const patch = inv.save(
    journal,
    { created_by: 2, kind: "warning" },
    entry.id,
    true,
  );
  assert.equal(output(patch).created_by, 1);
  assert.deepEqual(output(patch).kind, { value: "warning", label: "Warning" });
  const changed = inv.save(
    journal,
    { ...data, comments: "Moved again." },
    entry.id,
  );
  assert.equal(output(changed).comments, "Moved again.");
  assert.equal(output(changed).created, entry.created);
  inv.remove(journal, entry.id);
  assert.equal(inv.all(journal).length, 0);
  assert.equal(inv.get(site.path, site.id), site);
});

test("Journal filters and descending creation order retain the correct object and user IDs", () => {
  const { inv, data } = fixture();
  const old = inv.save(journal, data);
  old.created = "2020-01-02T05:01:00.000Z";
  const latest = inv.save(journal, {
    ...data,
    kind: "danger",
    comments: "Incident.",
  });
  const find = (query: string) =>
    list(inv, resource(journal), url(journal, "?" + query)).results.map(
      (r) => r.id,
    );
  const type = catalog.findIndex((r) => r.path === "dcim/sites") + 1;
  assert.deepEqual(
    find("assigned_object_type_id=" + type + "&created_by_id=1"),
    [latest.id, old.id],
  );
  assert.deepEqual(
    find("kind=danger&assigned_object_type=dcim.site&assigned_object_id=1"),
    [latest.id],
  );
  assert.deepEqual(find("created_before=2021-01-01"), [old.id]);
  assert.deepEqual(find("q=incid"), [latest.id]);
  assert.deepEqual(find("created_by_id=2"), []);
});

test("Journal targets require a supported inventory model and an existing matching row", () => {
  const { inv, site, data, output } = fixture();
  const tag = inv.save("extras/tags", { name: "Tag", slug: "tag" });
  const entry = inv.save(journal, data);
  for (const assigned_object_type of [
    "core.objectchange",
    "users.user",
    "users.owner",
    "extras.journalentry",
    "extras.tag",
    "__proto__",
    "dcim.device",
  ]) {
    assert.throws(() => inv.save(journal, { ...data, assigned_object_type }), {
      status: 400,
    });
    assert.throws(
      () => inv.save(journal, { assigned_object_type }, entry.id, true),
      { status: 400 },
    );
  }
  assert.throws(
    () => inv.save(journal, { assigned_object_id: 987 }, entry.id, true),
    { status: 400 },
  );
  assert.throws(() => inv.save(journal, { ...data, kind: "invalid" }), {
    status: 400,
  });
  assert.throws(() => inv.save(journal, { ...data, comments: "  " }), {
    status: 400,
  });
  assert.equal(
    output({
      ...entry,
      data: {
        ...entry.data,
        assigned_object_type: "extras.tag",
        assigned_object_id: tag.id,
      },
    }).assigned_object,
    null,
  );
  inv.remove(site.path, site.id);
  assert.equal(inv.all(journal).length, 0);
});

test("Config context profiles support local schemas, unique names and CRUD", () => {
  const { inv, data, output } = fixture();
  const profile = inv.save(profiles, { name: "Routing" });
  const schema = {
    type: "object",
    properties: { asn: { type: "integer", minimum: 1 } },
    required: ["asn"],
  };
  assert.equal(output(profile).schema, null);
  assert.equal(output(profile).data_path, "");
  assert.equal(output(profile).data_file, null);
  assert.equal(output(profile).data_source, null);
  assert.equal(output(profile).data_synced, null);
  assert.throws(() => inv.save(profiles, { name: "Routing" }), { status: 400 });
  const updated = inv.save(profiles, { schema }, profile.id, true);
  assert.deepEqual(output(updated).schema, schema);
  const note = inv.save(journal, {
    ...data,
    assigned_object_type: "extras.configcontextprofile",
    assigned_object_id: updated.id,
  });
  assert.equal((output(note).assigned_object as Data).name, "Routing");
  assert.equal(
    Object.hasOwn(output(note).assigned_object as Data, "schema"),
    false,
  );
  const changed = inv.save(
    profiles,
    { name: "New name", schema: null },
    profile.id,
  );
  assert.equal(output(changed).schema, null);
  assert.equal(list(inv, resource(profiles), url(profiles, "?q=new")).count, 1);
  inv.remove(profiles, profile.id);
  assert.equal(inv.all(journal).length, 0);
});

test("Profiles reject invalid schemas and unsupported remote data links without consuming an ID", () => {
  const { inv } = fixture();
  for (const schema of [
    false,
    [],
    { type: "wrong" },
    { required: [1] },
    { properties: { host: { type: "wrong" } } },
    { $schema: "https://example.invalid/schema" },
  ])
    assert.throws(() => inv.save(profiles, { name: "Bad", schema }), {
      status: 400,
    });
  for (const key of ["data_file", "data_source"])
    assert.throws(() => inv.save(profiles, { name: "Bad", [key]: 1 }), {
      status: 400,
    });
  assert.equal(
    inv.save(profiles, {
      name: "Good",
      schema: {
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
      },
    }).id,
    1,
  );
});

test("Existing object-type identifiers remain stable when extras models are appended", () => {
  assert.deepEqual(
    catalog.slice(106, 109).map((r) => r.path),
    ["wireless/wireless-lan-groups", journal, profiles],
  );
});
