import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import {
  definitions,
  importDefinitions,
  exportDefinition,
} from "../src/importer.ts";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Pool } from "pg";
import { branches, withBranch } from "../src/branches.ts";
import { type Snapshot, transact, selectedBranch } from "../src/database.ts";
import type { Inventory, Row } from "../src/inventory.ts";
import type { Data } from "../src/catalog.ts";

const actor = { username: "operator", write: true };
const base = "https://test.invalid/api/plugins/branching/branches/";
const manufacturers = "dcim/manufacturers";
const named = (name: string) => ({ name, slug: name.toLowerCase() });
type SavedBranch = {
  id: number;
  schema_id: string;
  name: string;
  description: string;
  owner: string;
  parent_id: number | null;
  parent_name: string | null;
  depth: number;
  change_count: number;
  created: Date;
  last_updated: Date;
  last_sync: Date | null;
  merged_time: Date | null;
  status: string;
  base: Snapshot;
  snapshot: Snapshot;
  undo_before: Snapshot | null;
  undo_after: Snapshot | null;
};
type Report = {
  count: number;
  conflicts: number;
  committed: boolean;
  results: {
    path: string;
    id: number;
    action: string;
    fields: string[];
    conflicts: string[];
  }[];
  branch: SavedBranch;
};

function countChanges(row: SavedBranch) {
  const values = (s: Snapshot) =>
    new Map(s.rows.map((r) => [r.path + ":" + r.id, [r.data, r.metadata]]));
  const a = values(row.undo_before ?? row.base);
  const b = values(row.undo_after ?? row.snapshot);
  return [...new Set([...a.keys(), ...b.keys()])].filter(
    (k) => !isDeepStrictEqual(a.get(k), b.get(k)),
  ).length;
}

// A SQL boundary fixture with isolated transaction copies. Fail on unexpected
// queries, main writes without a lock, or a branch change leaking to the audit log.
function fixture() {
  let state = {
    objects: new Map<string, Row>(),
    branches: new Map<number, SavedBranch>(),
    sequences: new Map<string, number>(),
    audit: [] as Data[],
    id: 0,
  };
  const options = { failMerge: false };
  const sql: string[] = [];
  const pool = {
    connect: async () => {
      let tx = structuredClone(state);
      let write = false;
      let locked = false;
      return {
        release: () => {},
        query: async (text: string, args: unknown[] = []) => {
          sql.push(text);
          const rows = (values: unknown[] = []) => ({
            rowCount: values.length,
            rows: structuredClone(values),
          });
          const json = (n: number) => JSON.parse(String(args[n]));
          if (text.startsWith("BEGIN")) {
            write = text === "BEGIN";
            return rows();
          }
          if (text.includes("pg_advisory_xact_lock")) {
            assert.equal(write, true);
            locked = true;
            tx = structuredClone(state);
            return rows();
          }
          if (text === "ROLLBACK") return rows();
          if (text === "COMMIT") {
            if (write) state = tx;
            return rows();
          }
          if (text.startsWith("SELECT")) {
            if (text.includes("FROM infralynx.objects"))
              return rows(
                [...tx.objects.values()].map((r) => ({
                  ...r,
                  id: String(r.id),
                  created: new Date(r.created),
                  last_updated: new Date(r.last_updated),
                })),
              );
            if (text.includes("FROM infralynx.sequences"))
              return rows(
                [...tx.sequences.entries()].map(([path, last_id]) => ({
                  path,
                  last_id,
                })),
              );
            if (text.includes("FROM infralynx.branches"))
              return rows(
                [...tx.branches.values()].filter(
                  (b) =>
                    !args.length ||
                    (text.includes("WHERE schema_id") ? b.schema_id : b.id) ===
                      args[0],
                ),
              );
          }
          assert.ok(locked, text);
          if (text.startsWith("INSERT INTO infralynx.branches")) {
            if (
              [...tx.branches.values()].some(
                (b) => b.name.toLowerCase() === String(args[1]).toLowerCase(),
              )
            )
              throw { code: "23505" };
            const b: SavedBranch = {
              id: ++tx.id,
              schema_id: String(args[0]),
              name: String(args[1]),
              description: String(args[2]),
              owner: String(args[3]),
              status: "ready",
              base: json(4),
              snapshot: json(5),
              parent_id: args[6] as number | null,
              parent_name: args[7] as string | null,
              depth: Number(args[8]),
              change_count: 0,
              undo_before: null,
              undo_after: null,
              created: new Date(),
              last_updated: new Date(),
              last_sync: null,
              merged_time: null,
            };
            b.change_count = countChanges(b);
            tx.branches.set(b.id, b);
            return rows([b]);
          }
          if (text.startsWith("DELETE FROM infralynx.branches"))
            return rows(tx.branches.delete(Number(args[0])) ? [{}] : []);
          if (text.startsWith("UPDATE infralynx.branches")) {
            if (text.includes("WHERE schema_id")) {
              const b = [...tx.branches.values()].find(
                (item) => item.schema_id === args[1],
              );
              if (b?.status !== "ready") return rows();
              b.snapshot = json(0);
              b.change_count = countChanges(b);
              return rows([b]);
            }
            const b = tx.branches.get(Number(args[0]));
            assert.ok(b);
            if (text.includes("SET base=")) {
              b.base = json(1);
              b.snapshot = json(2);
              b.last_sync = new Date();
            } else if (text.includes("SET status='merged'")) {
              if (options.failMerge)
                throw Error("simulated branch write error");
              b.status = "merged";
              b.undo_before = json(1);
              b.undo_after = json(2);
              b.merged_time = new Date();
            } else if (text.includes("SET status='ready'")) {
              b.status = "ready";
              b.undo_after = null;
              b.undo_before = null;
              b.merged_time = null;
            } else assert.fail(text);
            b.change_count = countChanges(b);
            return rows([b]);
          }
          if (text.startsWith("INSERT INTO infralynx.sequences")) {
            for (const [path, id] of Object.entries(json(0)))
              tx.sequences.set(
                path,
                Math.max(Number(id), tx.sequences.get(path) ?? 0),
              );
            return rows();
          }
          if (text.startsWith("INSERT INTO infralynx.changes")) {
            tx.audit.push(...json(0));
            return rows();
          }
          if (text.startsWith("INSERT INTO infralynx.objects")) {
            for (const r of json(0)) tx.objects.set(r.path + ":" + r.id, r);
            return rows();
          }
          if (text.startsWith("DELETE FROM infralynx.objects")) {
            for (const r of json(0)) tx.objects.delete(r.path + ":" + r.id);
            return rows();
          }
          assert.fail("Unrecognized SQL: " + text);
        },
      };
    },
  } as unknown as Pool;
  const call = (
    method: string,
    suffix = "",
    body?: unknown,
    maxDepth?: number,
  ) => branches(pool, actor, method, new URL(base + suffix), body, maxDepth);
  async function create(
    name = "Proposal",
    parent_id?: number | null,
    maxDepth?: number,
  ) {
    const result = await call(
      "POST",
      "",
      {
        name,
        description: "Offline fixture",
        parent_id,
      },
      maxDepth,
    );
    assert.equal(result.status, 201);
    return result.body as SavedBranch;
  }
  function execute<T>(
    branch: SavedBranch | undefined,
    write: boolean,
    run: (inv: Inventory) => T,
    dry = false,
  ) {
    return withBranch(branch?.schema_id, actor, () =>
      transact(pool, actor.username, write, run, dry),
    );
  }
  const main = <T>(f: (inv: Inventory) => T) => execute(undefined, true, f);
  const edit = <T>(b: SavedBranch, f: (inv: Inventory) => T, dry = false) =>
    execute(b, true, f, dry);
  const read = (b?: SavedBranch) =>
    execute(b, false, (inv) => inv.all(manufacturers));
  const apply = async (b: SavedBranch, action: string, commit: boolean) => {
    const reply = await call("POST", b.id + "/" + action + "/", { commit });
    assert.equal(reply.status, 200);
    return reply.body as Report;
  };
  const diff = async (b: SavedBranch) =>
    (await call("GET", b.id + "/diff/")).body as Report;
  return {
    pool,
    sql,
    options,
    state: () => state,
    create,
    call,
    main,
    edit,
    read,
    apply,
    diff,
  };
}

test("Branch controls are operator-only and return metadata without snapshots", async () => {
  const f = fixture();
  await assert.rejects(
    branches(f.pool, { ...actor, write: false }, "GET", new URL(base)),
    { status: 403 },
  );
  const b = await f.create();
  assert.match(b.schema_id, /^[a-z0-9]{8}$/);
  assert.equal(b.status, "ready");
  assert.ok(!Object.hasOwn(b, "base") && !Object.hasOwn(b, "snapshot"));
  assert.deepEqual((await f.call("GET")).body, { count: 1, results: [b] });
  assert.deepEqual((await f.call("GET", "1/")).body, b);
  await assert.rejects(f.create("PROPOSAL"), { status: 409 });
  await assert.rejects(f.create("Main"), { status: 400 });
  await assert.rejects(f.call("POST", "1/merge/", { commit: "true" }), {
    status: 400,
  });
  await assert.rejects(f.call("GET", "1/sync/"), { status: 405 });
  await assert.rejects(f.apply(b, "revert", true), { status: 409 });
  assert.equal((await f.call("DELETE", "1/")).status, 204);
  await assert.rejects(f.read(b), { status: 404 });
  await assert.rejects(f.call("GET", "1/"), { status: 404 });
});

test("Malformed, unknown, nested and unauthorized branch selections never fall back to main", async () => {
  const f = fixture();
  for (const id of [
    "",
    null,
    "junk",
    "1234/567",
    "12345678,99999999",
    ["12345678"],
  ])
    assert.throws(() => withBranch(id, actor, () => assert.fail()), {
      status: 400,
    });
  assert.throws(
    () =>
      withBranch("12345678", { ...actor, write: false }, () => assert.fail()),
    { status: 403 },
  );
  const b = await f.create();
  await withBranch(b.schema_id, actor, async () => {
    assert.throws(() => withBranch(undefined, actor, () => assert.fail()), {
      status: 409,
    });
    await assert.rejects(f.call("GET"), { status: 400 });
    await assert.rejects(
      transact(f.pool, "someone else", true, () => assert.fail()),
      { status: 403 },
    );
  });
  await assert.rejects(f.read({ ...b, schema_id: "zzzzzzzz" }), {
    status: 404,
  });
  assert.equal(selectedBranch(), undefined);
});

test("Simultaneous async operations resolve only their selected snapshot and reserve distinct IDs", async () => {
  const f = fixture();
  const a = await f.create("A"),
    b = await f.create("B");
  const one = await f.edit(a, (i) => i.save(manufacturers, named("First")));
  const two = await f.edit(b, (i) => i.save(manufacturers, named("Second")));
  const three = await f.main((i) => i.save(manufacturers, named("Third")));
  assert.deepEqual([one.id, two.id, three.id], [1, 2, 3]);
  assert.equal(f.state().audit.length, 1);
  const names = await Promise.all(
    [a, b, undefined].map((b) =>
      withBranch(b?.schema_id, actor, async () => {
        await setImmediate();
        assert.equal(selectedBranch(), b?.schema_id);
        return transact(f.pool, actor.username, false, (i) =>
          i.all(manufacturers).map((r) => r.data.name),
        );
      }),
    ),
  );
  assert.deepEqual(names, [["First"], ["Second"], ["Third"]]);
  assert.equal(selectedBranch(), undefined);
  await f.edit(a, (i) => i.save(manufacturers, named("Preview")), true);
  assert.equal((await f.read(a)).length, 1);
  assert.equal(f.state().sequences.get(manufacturers), 3);
  await f.apply(a, "merge", true);
  await f.apply(b, "merge", true);
  assert.deepEqual((await f.read()).map((r) => r.id).sort(), [1, 2, 3]);
});

test("Three-way sync, merge and revert preserve disjoint fields and later unrelated changes", async () => {
  const f = fixture();
  await f.main((i) => i.save(manufacturers, named("Original")));
  const b = await f.create();
  await f.edit(b, (i) =>
    i.save(manufacturers, { description: "Proposal" }, 1, true),
  );
  await f.main((i) => i.save(manufacturers, { name: "Current" }, 1, true));
  const diff = await f.diff(b);
  assert.equal(diff.count, 1);
  assert.deepEqual(diff.results[0].fields, ["description"]);
  assert.equal((await f.apply(b, "sync", false)).committed, false);
  assert.equal((await f.read(b))[0].data.name, "Original");
  assert.equal((await f.apply(b, "sync", true)).committed, true);
  assert.equal((await f.read(b))[0].data.name, "Current");
  assert.equal((await f.apply(b, "merge", false)).conflicts, 0);
  assert.equal((await f.read())[0].data.description, "");
  assert.equal((await f.apply(b, "merge", true)).branch.status, "merged");
  await assert.rejects(f.read(b), { status: 409 });
  assert.equal((await f.read())[0].data.description, "Proposal");
  await f.main((i) => i.save(manufacturers, { name: "Later" }, 1, true));
  assert.equal((await f.apply(b, "revert", false)).count, 1);
  assert.equal((await f.read())[0].data.description, "Proposal");
  assert.equal((await f.apply(b, "revert", true)).branch.status, "ready");
  const [row] = await f.read();
  assert.equal(row.data.name, "Later");
  assert.equal(row.data.description, "");
  assert.equal((await f.read(b))[0].data.description, "Proposal");
});

test("Overlaps are reported in dry runs and always rechecked before committing", async () => {
  const f = fixture();
  await f.main((i) => i.save(manufacturers, named("Original")));
  const b = await f.create();
  await f.edit(b, (i) => i.save(manufacturers, { name: "Mine" }, 1, true));
  assert.equal((await f.apply(b, "merge", false)).conflicts, 0);
  await f.main((i) => i.save(manufacturers, { name: "Other" }, 1, true));
  assert.deepEqual((await f.diff(b)).results[0].conflicts, ["name"]);
  for (const action of ["merge", "sync"]) {
    assert.equal((await f.apply(b, action, false)).conflicts, 1);
    await assert.rejects(f.apply(b, action, true), { status: 409 });
  }
  assert.equal((await f.read())[0].data.name, "Other");
  assert.equal((await f.read(b))[0].data.name, "Mine");
  // A converging edit is already present in main. Revert must not undo it.
  await f.edit(b, (i) => i.save(manufacturers, { name: "Other" }, 1, true));
  await f.apply(b, "merge", true);
  assert.equal((await f.apply(b, "revert", true)).count, 0);
  assert.equal((await f.read())[0].data.name, "Other");
});

test("A revert will not erase edits made after the merge", async () => {
  const f = fixture(),
    b = await f.create();
  const row = await f.edit(b, (i) => i.save(manufacturers, named("First")));
  await f.apply(b, "merge", true);
  await f.main((i) =>
    i.save(manufacturers, { description: "Keep" }, row.id, true),
  );
  assert.deepEqual((await f.apply(b, "revert", false)).results[0].conflicts, [
    "delete",
  ]);
  await assert.rejects(f.apply(b, "revert", true), { status: 409 });
  assert.equal((await f.read())[0].data.description, "Keep");
});

test("Merge blocks uniqueness collisions and new links to a deleted parent", async () => {
  const f = fixture();
  await f.main((i) => i.save(manufacturers, named("Existing")));
  const b = await f.create();
  await f.edit(b, (i) => i.remove(manufacturers, 1));
  await f.main((i) =>
    i.save("dcim/device-types", {
      manufacturer: 1,
      model: "Model",
      slug: "model",
    }),
  );
  assert.deepEqual((await f.diff(b)).results[0].conflicts, ["integrity"]);
  await assert.rejects(f.apply(b, "merge", true), { status: 409 });
  const c = await f.create("Other");
  await f.edit(c, (i) => i.save(manufacturers, named("Duplicate")));
  await f.main((i) => i.save(manufacturers, named("Duplicate")));
  await assert.rejects(f.apply(c, "merge", true), { status: 409 });
  assert.equal((await f.read()).length, 2);
});

test("Concurrent cable assignments on main and a branch conflict before merge or sync", async () => {
  const f = fixture();
  await f.main((inv) => {
    const maker = inv.save(manufacturers, named("Maker"));
    const type = inv.save("dcim/device-types", {
      manufacturer: maker.id,
      model: "Panel",
      slug: "panel",
    });
    const role = inv.save("dcim/device-roles", {
      ...named("Switch"),
      color: "225599",
    });
    const site = inv.save("dcim/sites", named("Site"));
    const device = inv.save("dcim/devices", {
      name: "Node",
      device_type: type.id,
      role: role.id,
      site: site.id,
    });
    for (const name of ["one", "two", "three"])
      inv.save("dcim/interfaces", {
        device: device.id,
        name,
        type: "1000base-t",
      });
  });
  const branch = await f.create();
  const connect = (target: number) => (inv: Inventory) =>
    inv.save("dcim/cables", {
      a_terminations: [{ object_type: "dcim.interface", object_id: 1 }],
      b_terminations: [{ object_type: "dcim.interface", object_id: target }],
    });
  await f.edit(branch, connect(2));
  await f.main(connect(3));
  assert.deepEqual((await f.diff(branch)).results[0].conflicts, ["integrity"]);
  for (const action of ["merge", "sync"] as const)
    await assert.rejects(f.apply(branch, action, true), { status: 409 });
});

test("An interrupted merge rolls back both main changes and the audit trail", async () => {
  const f = fixture(),
    b = await f.create();
  await f.edit(b, (i) => i.save(manufacturers, named("First")));
  f.options.failMerge = true;
  await assert.rejects(
    f.apply(b, "merge", true),
    /simulated branch write error/,
  );
  assert.equal(f.sql.at(-1), "ROLLBACK");
  assert.equal(f.state().audit.length, 0);
  assert.equal((await f.read()).length, 0);
  assert.equal((await f.read(b)).length, 1);
});

test("A device library import, its templates and metadata survive merge and revert", async () => {
  const f = fixture(),
    b = await f.create();
  const yaml = readFileSync(
    new URL("../src/library/fixtures/eaton.yaml", import.meta.url),
    "utf8",
  );
  const [result] = await f.edit(b, (i) =>
    importDefinitions(i, definitions(yaml, "device-types", false)),
  );
  const exportType = (i: Inventory) =>
    exportDefinition(i, i.get("dcim/device-types", result.id));
  const exported = await f.edit(b, exportType);
  assert.equal((await f.read()).length, 0);
  assert.ok(result.components > 0);
  const merge = await f.apply(b, "merge", true);
  assert.equal(merge.count, result.components + 2);
  assert.equal((await f.diff(b)).conflicts, 0);
  assert.equal(await f.main(exportType), exported);
  await f.apply(b, "revert", true);
  assert.equal(f.state().objects.size, 0);
  assert.equal(await f.edit(b, exportType), exported);
});

test("Deleting and restoring a branch object preserves identity and unrelated records", async () => {
  const f = fixture();
  const first = await f.main((i) => i.save(manufacturers, named("First")));
  const b = await f.create();
  await f.edit(b, (i) => i.remove(manufacturers, first.id));
  await f.main((i) => i.save(manufacturers, named("Second")));
  await f.apply(b, "merge", true);
  assert.deepEqual(
    (await f.read()).map((r) => r.id),
    [2],
  );
  await f.apply(b, "revert", true);
  assert.deepEqual(
    (await f.read()).find((r) => r.id === first.id),
    first,
  );
  assert.equal((await f.read()).length, 2);
});

test("An out-of-band ID collision cannot overwrite a main record", async () => {
  const f = fixture(),
    b = await f.create();
  const row = await f.edit(b, (i) => i.save(manufacturers, named("Branch")));
  f.state().objects.set(manufacturers + ":" + row.id, {
    ...row,
    data: { ...row.data, ...named("Main") },
  });
  assert.deepEqual((await f.diff(b)).results[0].conflicts, ["id"]);
  await assert.rejects(f.apply(b, "merge", true), { status: 409 });
  assert.equal((await f.read())[0].data.name, "Main");
});

test("Child snapshots include inherited work, merge into main and leave the parent untouched", async () => {
  const f = fixture();
  await f.main((i) => i.save(manufacturers, named("Shared")));
  const parent = await f.create("Design", null);
  assert.deepEqual(
    [parent.depth, parent.parent_id, parent.parent_name, parent.change_count],
    [1, null, null, 0],
  );
  await f.edit(parent, (i) =>
    i.save(manufacturers, { description: "Parent" }, 1, true),
  );
  await f.edit(parent, (i) => i.save(manufacturers, named("Inherited")));
  await f.main((i) =>
    i.save(manufacturers, { comments: "Main change" }, 1, true),
  );
  const child = await f.create("Deployment", parent.id);
  assert.deepEqual(
    [child.depth, child.parent_id, child.parent_name, child.change_count],
    [2, parent.id, "Design", 2],
  );
  assert.equal((await f.read(child))[0].data.comments, "");
  await f.edit(child, (i) => i.save(manufacturers, named("Child")));
  await f.edit(parent, (i) => i.save(manufacturers, named("LaterParent")));
  const previous = structuredClone(f.state().branches.get(parent.id));
  assert.equal((await f.diff(child)).count, 3);
  const merged = await f.apply(child, "merge", true);
  assert.equal(merged.branch.change_count, 3);
  assert.ok(merged.branch.merged_time);
  const main = await f.read();
  assert.deepEqual(
    main.map((r) => r.data.name),
    ["Shared", "Inherited", "Child"],
  );
  assert.equal(main[0].data.description, "Parent");
  assert.equal(main[0].data.comments, "Main change");
  assert.deepEqual(f.state().branches.get(parent.id), previous);
  const restored = await f.apply(child, "revert", true);
  assert.equal(restored.branch.status, "ready");
  assert.equal((await f.read()).length, 1);
  assert.equal((await f.read())[0].data.comments, "Main change");
  assert.deepEqual(f.state().branches.get(parent.id), previous);
});

test("Lineage survives deletion, and sync takes main changes without reading the old parent", async () => {
  const f = fixture(),
    parent = await f.create("Root");
  await f.edit(parent, (i) => i.save(manufacturers, named("Ancestor")));
  const child = await f.create("Child", parent.id);
  const grand = await f.create("Grandchild", child.id);
  await f.call("DELETE", child.id + "/");
  const details = (await f.call("GET", grand.id + "/")).body as SavedBranch;
  assert.deepEqual(
    [details.parent_id, details.parent_name, details.depth],
    [child.id, "Child", 3],
  );
  await f.main((i) => i.save(manufacturers, named("NewMain")));
  const synced = await f.apply(grand, "sync", true);
  assert.equal(synced.branch.change_count, 1);
  assert.deepEqual(
    (await f.read(grand)).map((r) => r.data.name),
    ["Ancestor", "NewMain"],
  );
  assert.deepEqual(
    (await f.read(parent)).map((r) => r.data.name),
    ["Ancestor"],
  );
  await f.apply(grand, "merge", true);
  assert.equal((await f.read()).length, 2);
});

test("Invalid IDs, merged parents and depth overflow never create a child", async () => {
  const f = fixture(),
    root = await f.create("Root");
  await assert.rejects(f.create("Absent", 9999), { status: 404 });
  for (const value of [0, -1, 1.5, "1", {}, true])
    await assert.rejects(
      f.call("POST", "", { name: "Invalid", parent_id: value }),
      { status: 400 },
    );
  for (const max of [0, 2.5, 13])
    await assert.rejects(f.create("Invalid", root.id, max), { status: 400 });
  await assert.rejects(f.create("Over", root.id, 1), { status: 409 });
  let last = root;
  for (let depth = 2; depth <= 6; depth++)
    last = await f.create("B" + depth, last.id);
  await assert.rejects(f.create("Seven", last.id), { status: 409 });
  assert.equal((await f.create("Seven", last.id, 12)).depth, 7);
  await f.apply(root, "merge", true);
  await assert.rejects(f.create("Invalid", root.id), { status: 409 });
  assert.equal(f.state().branches.size, 7);
});

test("An inherited overlap with main is detected even if it predates the child's creation", async () => {
  const f = fixture();
  await f.main((i) => i.save(manufacturers, named("Initial")));
  const parent = await f.create();
  await f.edit(parent, (i) =>
    i.save(manufacturers, { name: "Proposal" }, 1, true),
  );
  await f.main((i) => i.save(manufacturers, { name: "Changed" }, 1, true));
  const child = await f.create("Child", parent.id);
  assert.deepEqual((await f.diff(child)).results[0].conflicts, ["name"]);
  await assert.rejects(f.apply(child, "merge", true), { status: 409 });
  assert.equal((await f.read())[0].data.name, "Changed");
});

test("Already merged identical inherited creates are not re-applied or undone by the child", async () => {
  const f = fixture(),
    parent = await f.create();
  await f.edit(parent, (i) => i.save(manufacturers, named("Common")));
  const child = await f.create("Child", parent.id);
  await f.edit(child, (i) => i.save(manufacturers, named("Child")));
  await f.apply(parent, "merge", true);
  const applied = await f.apply(child, "merge", true);
  assert.equal(applied.branch.change_count, 1);
  await f.apply(child, "revert", true);
  assert.deepEqual(
    (await f.read()).map((r) => r.data.name),
    ["Common"],
  );
});
