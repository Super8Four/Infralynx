import assert from "node:assert/strict";
import { test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { catalog } from "../src/catalog.ts";
import { Inventory } from "../src/inventory.ts";
import { openapi } from "../src/openapi.ts";

const { paths, components } = openapi("https://inventory.example.test");
function request(
  path: string,
  method: "post" | "put" | "patch",
): (body: unknown) => boolean {
  const schema =
    paths["/api/" + path + "/"][method]?.requestBody?.content[
      "application/json"
    ].schema;
  assert.ok(schema);
  return new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  }).compile({ components, ...schema });
}

test("Only taggable request models advertise write-only tag deltas", () => {
  for (const r of catalog) {
    const input =
      components.schemas["Patched" + r.model + "Request"].properties;
    const output = components.schemas[r.model].properties;
    assert.ok(input && output);
    const acceptsTags = !!(
      r.fields.tags?.relation === "extras/tags" && !r.fields.tags.readOnly
    );
    for (const key of ["add_tags", "remove_tags"]) {
      assert.equal(Object.hasOwn(input, key), acceptsTags, r.path);
      if (acceptsTags) {
        assert.equal(input[key].type, "array");
        assert.equal(input[key].writeOnly, true);
      }
      assert.equal(Object.hasOwn(output, key), false, r.path);
    }
  }
});

test("POST, PUT and PATCH tag requests match inventory replacement and delta rules", () => {
  const path = "dcim/sites";
  const create = request(path, "post");
  const update = request(path + "/{id}", "put");
  const patch = request(path + "/{id}", "patch");
  const bulk = request(path, "patch");
  const inv = new Inventory();
  const old = inv.save("extras/tags", { name: "Old", slug: "old" });
  const next = inv.save("extras/tags", { name: "Next", slug: "next" });
  const named = { name: "Site", slug: "site" };
  const initial = { ...named, add_tags: ["Old"] };
  assert.ok(create(initial) && create([initial]));
  const site = inv.save(path, initial);
  assert.deepEqual(site.data.tags, [old.id]);
  const delta = {
    add_tags: [{ slug: "next" }],
    remove_tags: [{ name: "Old" }],
  };
  assert.ok(
    !create({ ...named, ...delta }) && !create([{ ...named, ...delta }]),
  );
  assert.ok(update({ ...named, ...delta }) && !update(delta) && patch(delta));
  assert.ok(bulk([{ ...delta, id: site.id }]) && !bulk([delta]));
  assert.deepEqual(inv.save(path, delta, site.id, true).data.tags, [next.id]);
  assert.ok(
    patch({ tags: [old.id, "Next", { id: next.id }] }) && patch({ tags: [] }),
  );
  for (const invalid of [
    { tags: [], add_tags: [1] },
    { tags: [1], remove_tags: [2] },
    { add_tags: null },
    { add_tags: 1 },
    { add_tags: [{}] },
    { remove_tags: [false] },
    { tags: [0] },
    { tags: [""] },
  ]) {
    assert.ok(!patch(invalid), JSON.stringify(invalid));
    assert.throws(() => inv.save(path, invalid, site.id, true), {
      status: 400,
    });
  }
});

test("IP allocation accepts tag additions and blocks removals on creation", () => {
  const allocate = request("ipam/prefixes/{id}/available-ips", "post");
  assert.ok(allocate({ add_tags: ["Approved"] }));
  assert.ok(allocate([{ tags: [{ slug: "approved" }] }]));
  assert.ok(!allocate([{ remove_tags: [1] }]));
  assert.ok(!allocate({ tags: [1], add_tags: [2] }));
});
