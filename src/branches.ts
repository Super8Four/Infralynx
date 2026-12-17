import { randomBytes } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { Pool, PoolClient } from "pg";
import {
  ApiError,
  catalog,
  invalid,
  object,
  resource,
  type Data,
} from "./catalog.ts";
import { Inventory, type Row } from "./inventory.ts";
import {
  type BranchActor,
  type Snapshot,
  persistMain,
  readMain,
  restore,
  selectedBranch,
  snapshot,
  transaction,
} from "./database.ts";
export { withBranch } from "./database.ts";

type Action = "sync" | "merge" | "revert";
type Branch = {
  id: number;
  schema_id: string;
  name: string;
  description: string;
  owner: string;
  parent_id: number | null;
  parent_name: string | null;
  depth: number;
  change_count: number;
  status: "ready" | "merged";
  created: Date;
  last_updated: Date;
  last_sync: Date | null;
  merged_time: Date | null;
};
type Stored = Branch & {
  base: Snapshot;
  snapshot: Snapshot;
  undo_before: Snapshot | null;
  undo_after: Snapshot | null;
};
type Response = { status: number; body?: unknown };
type Difference = {
  path: string;
  id: number;
  action: "create" | "update" | "delete";
  fields: string[];
  conflicts: string[];
  base: Data | null;
  main: Data | null;
  branch: Data | null;
};
const columns =
  "id,schema_id,name,description,status,owner,created,last_updated,last_sync,merged_time,parent_id,parent_name,depth,change_count";
const table = "infralynx.branches";
const identity = (row: Row) => row.path + ":" + row.id;
const index = (inv: Inventory) =>
  new Map(snapshot(inv).rows.map((r) => [identity(r), r]));
const types = new Map(
  catalog.map((r) => [
    r.path.split("/")[0] + "." + r.model.toLowerCase(),
    r.path,
  ]),
);
const changed = (a: Row | undefined, b: Row | undefined) =>
  !same(a?.data, b?.data) || !same(a?.metadata, b?.metadata);

function related(row: Row) {
  const refs: string[] = [];
  const add = (path: string | undefined, id: unknown) => {
    if (path && typeof id === "number") refs.push(path + ":" + id);
  };
  const fields = resource(row.path).fields;
  for (const [key, value] of Object.entries(row.data)) {
    const f = fields[key];
    if (!f || f.readOnly || value == null) continue;
    if (f.relation)
      for (const id of Array.isArray(value) ? value : [value])
        add(f.relation, id);
    if (key.endsWith("_type"))
      add(types.get(String(value)), row.data[key.slice(0, -4) + "id"]);
    if (key === "rear_ports" && Array.isArray(value))
      for (const mapping of value)
        if (object(mapping))
          add(row.path.replace("/front-", "/rear-"), mapping.rear_port);
    if (
      (key === "a_terminations" || key === "b_terminations") &&
      Array.isArray(value)
    )
      for (const end of value)
        if (object(end)) add(types.get(String(end.object_type)), end.object_id);
  }
  return refs;
}

// Recheck the final graph, including unchanged rows pointing at a modified or
// removed parent. The validation copy must never produce changes in the target.
function checkIntegrity(
  final: Map<string, Row>,
  diff: Map<string, Difference>,
) {
  const probe = new Inventory(structuredClone([...final.values()]));
  function conflict(key: string) {
    const item = diff.get(key);
    if (item && !item.conflicts.includes("integrity"))
      item.conflicts.push("integrity");
  }
  for (const [key, row] of final) {
    const refs = related(row);
    const affected = refs.filter((k) => diff.has(k));
    if (!diff.has(key) && !affected.length) continue;
    try {
      if (refs.some((k) => !final.has(k)))
        throw new ApiError(409, { detail: "Missing related object." });
      probe.save(row.path, {}, row.id, true);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      conflict(key);
      for (const dependency of affected) conflict(dependency);
    }
  }
}

function deltaSnapshot(rows: Row[]): Snapshot {
  return { rows, ids: {} };
}

// Apply only fields changed in source since the common base. An array, object
// or import metadata payload is a single field, never recursively spliced.
function plan(
  base: Inventory,
  source: Inventory,
  target: Inventory,
  action: Action,
  historical = false,
) {
  const original = index(base),
    proposed = index(source),
    final = index(target);
  const changes = new Map<string, Difference>();
  const pending: Inventory["changes"] = [];
  const before: Row[] = [],
    after: Row[] = [];
  const time = new Date().toISOString();
  for (const key of new Set([...original.keys(), ...proposed.keys()])) {
    const a = original.get(key),
      b = proposed.get(key),
      c = final.get(key);
    if (!changed(a, b)) continue;
    const row = b ?? a;
    if (!row) continue;
    const fields = [
      ...new Set([
        ...Object.keys(a?.data ?? {}),
        ...Object.keys(b?.data ?? {}),
      ]),
    ]
      .filter((field) => !same(a?.data[field], b?.data[field]))
      .sort();
    const meta = !same(a?.metadata, b?.metadata);
    if (
      meta &&
      (Object.keys(a?.metadata ?? {}).length ||
        Object.keys(b?.metadata ?? {}).length)
    )
      fields.push("metadata");
    const item: Difference = {
      path: row.path,
      id: row.id,
      action: !a ? "create" : !b ? "delete" : "update",
      fields,
      conflicts: [],
      base: a?.data ?? null,
      main: (action === "sync" ? b : c)?.data ?? null,
      branch: (action === "sync" ? c : b)?.data ?? null,
    };
    changes.set(key, item);
    let result = b;
    if (!a) {
      // A common ancestor can introduce an identical creation into both
      // descendants. Only accept a matching committed identity and payload.
      if (c && (c.created !== b?.created || changed(b, c)))
        item.conflicts.push("id");
    } else if (!b) {
      if (c && (changed(a, c) || a.created !== c.created))
        item.conflicts.push("delete");
    } else if (!c) {
      item.conflicts.push("delete");
    } else {
      if (a.created !== c.created) item.conflicts.push("id");
      const data = { ...c.data };
      for (const field of fields) {
        if (field === "metadata") continue;
        if (
          !same(a.data[field], c.data[field]) &&
          !same(b.data[field], c.data[field])
        )
          item.conflicts.push(field);
        if (Object.hasOwn(b.data, field)) data[field] = b.data[field];
        else delete data[field];
      }
      if (
        meta &&
        !same(a.metadata, c.metadata) &&
        !same(b.metadata, c.metadata)
      )
        item.conflicts.push("metadata");
      result = {
        ...c,
        data,
        metadata: meta ? b.metadata : c.metadata,
        last_updated: time,
      };
    }
    if (item.conflicts.length || !changed(c, result)) continue;
    if (c) before.push(c);
    if (result) {
      after.push(result);
      final.set(key, result);
    } else final.delete(key);
    pending.push({
      action: item.action,
      path: row.path,
      id: row.id,
      old: c,
      current_row: result,
    });
  }
  const results = [...changes.values()];
  if (!historical && results.length && !results.some((r) => r.conflicts.length))
    checkIntegrity(final, changes);
  const conflicts = results.filter((r) => r.conflicts.length).length;
  const inventory = new Inventory([...final.values()], new Map(target.ids));
  inventory.changes.push(...pending);
  return {
    inventory,
    before: deltaSnapshot(before),
    after: deltaSnapshot(after),
    report: { count: results.length, conflicts, results },
  };
}

function details(row: Branch) {
  const {
    id,
    schema_id,
    name,
    description,
    status,
    owner,
    created,
    last_updated,
    last_sync,
    merged_time,
  } = row;
  return {
    id,
    schema_id,
    name,
    description,
    status,
    owner,
    parent_id: row.parent_id,
    parent_name: row.parent_name,
    depth: row.depth,
    change_count: row.change_count,
    created: created.toISOString(),
    last_updated: last_updated.toISOString(),
    last_sync: last_sync?.toISOString() ?? null,
    merged_time: merged_time?.toISOString() ?? null,
  };
}
function missing(): never {
  throw new ApiError(404, { detail: "Branch not found." });
}
function denied(): never {
  throw new ApiError(405, { detail: "Method not allowed." });
}
function conflict(detail: string): never {
  throw new ApiError(409, { detail });
}

async function create(
  client: PoolClient,
  user: BranchActor,
  input: unknown,
  maxDepth: number,
) {
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 12)
    invalid("maxDepth", "Branch depth must be between 1 and 12.");
  if (
    !object(input) ||
    Object.keys(input).some(
      (key) => !["name", "description", "parent_id"].includes(key),
    )
  )
    invalid(
      "non_field_errors",
      "Expected a name with optional description and parent_id.",
    );
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const description = input.description === undefined ? "" : input.description;
  if (
    !name ||
    name.length > 100 ||
    !name.isWellFormed() ||
    name.includes("\0") ||
    name.toLowerCase() === "main"
  )
    invalid(
      "name",
      "Enter a unique name of up to 100 characters other than main.",
    );
  if (
    typeof description !== "string" ||
    description.length > 200 ||
    !description.isWellFormed() ||
    description.includes("\0")
  )
    invalid("description", "Use up to 200 characters.");
  let parent:
    | Pick<Stored, "id" | "name" | "depth" | "status" | "base" | "snapshot">
    | undefined;
  let base: string, state: string;
  if (input.parent_id != null) {
    const id = input.parent_id;
    if (
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      id > 2147483647
    )
      invalid("parent_id", "Supply a positive branch ID or null.");
    parent = (
      await client.query<NonNullable<typeof parent>>(
        "SELECT id,name,depth,status,base,snapshot FROM " +
          table +
          " WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!parent) return missing();
    if (parent.status !== "ready")
      return conflict("Only a ready branch can be a parent.");
    if (parent.depth >= maxDepth)
      return conflict("The maximum branch depth is " + maxDepth + ".");
    // Inherit the parent's divergence point from main as well as its working
    // state. Replacing the base with current main could overwrite newer edits.
    base = JSON.stringify(snapshot(restore(parent.base)));
    state = JSON.stringify(snapshot(restore(parent.snapshot)));
  } else {
    base = state = JSON.stringify(snapshot(await readMain(client, true)));
  }
  const { rows } = await client.query<Branch>(
    "INSERT INTO " +
      table +
      " (schema_id,name,description,owner,base,snapshot,parent_id,parent_name,depth) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9) RETURNING " +
      columns,
    [
      randomBytes(4).toString("hex"),
      name,
      description,
      user.username,
      base,
      state,
      parent?.id ?? null,
      parent?.name ?? null,
      (parent?.depth ?? 0) + 1,
    ],
  );
  return details(rows[0]);
}

async function operate(
  client: PoolClient,
  user: BranchActor,
  row: Stored,
  action: Action,
  commit: boolean,
  diff: boolean,
) {
  if (!diff && row.status !== (action === "revert" ? "merged" : "ready"))
    return conflict(
      action === "revert"
        ? "Only a merged branch can be reverted."
        : "This branch is not ready.",
    );
  // A merged diff describes what was actually committed. Replaying the branch
  // against today's main would mislabel its own creations as ID conflicts.
  if (diff && row.status === "merged") {
    const previous = restore(row.undo_before);
    return plan(previous, restore(row.undo_after), previous, "merge", true)
      .report;
  }
  const main = await readMain(client, !diff);
  const base = restore(action === "revert" ? row.undo_after : row.base);
  const work = restore(action === "revert" ? row.undo_before : row.snapshot);
  const { inventory, before, after, report } =
    action === "sync"
      ? plan(base, main, work, action)
      : plan(base, work, main, action);
  if (diff) return report;
  let current: Branch = row;
  if (commit) {
    if (report.conflicts)
      throw new ApiError(409, {
        detail: "Resolve conflicting changes before committing.",
        ...report,
        committed: false,
        action,
        branch: details(row),
      });
    if (action === "sync") {
      current = (
        await client.query<Branch>(
          "UPDATE " +
            table +
            " SET base=$2::jsonb,snapshot=$3::jsonb,last_sync=now(),last_updated=now() WHERE id=$1 RETURNING " +
            columns,
          [
            row.id,
            JSON.stringify(snapshot(main)),
            JSON.stringify(snapshot(inventory)),
          ],
        )
      ).rows[0];
    } else {
      await persistMain(client, inventory, user.username);
      if (action === "merge") {
        current = (
          await client.query<Branch>(
            "UPDATE " +
              table +
              " SET status='merged',merged_time=now(),last_updated=now(),undo_before=$2::jsonb,undo_after=$3::jsonb WHERE id=$1 RETURNING " +
              columns,
            [row.id, JSON.stringify(before), JSON.stringify(after)],
          )
        ).rows[0];
      } else {
        current = (
          await client.query<Branch>(
            "UPDATE " +
              table +
              " SET status='ready',merged_time=NULL,last_updated=now(),undo_before=NULL,undo_after=NULL WHERE id=$1 RETURNING " +
              columns,
            [row.id],
          )
        ).rows[0];
      }
    }
  }
  return { ...report, action, committed: commit, branch: details(current) };
}

export async function branches(
  pool: Pool,
  user: BranchActor,
  method: string,
  url: URL,
  body?: unknown,
  maxDepth = 6,
): Promise<Response> {
  if (!user.write)
    throw new ApiError(403, { detail: "Operator access is required." });
  if (selectedBranch())
    throw new ApiError(400, { detail: "Branch controls require main." });
  const match =
    /^\/api\/plugins\/branching\/branches\/(?:([1-9]\d*)\/(?:(diff|sync|merge|revert)\/)?)?$/.exec(
      url.pathname,
    );
  if (!match) return missing();
  const id = match[1] ? Number(match[1]) : undefined;
  if (id !== undefined && (!Number.isSafeInteger(id) || id > 2147483647))
    return missing();
  const action = match[2];
  const read = method === "GET" || method === "HEAD";
  const operation =
    action === "sync" || action === "merge" || action === "revert";
  if (operation && method !== "POST") return denied();
  if (
    operation &&
    (!object(body) ||
      typeof body.commit !== "boolean" ||
      Object.keys(body).length !== 1)
  )
    invalid("commit", "Supply a boolean commit value.");
  const commit = operation && object(body) && body.commit === true;
  try {
    return await transaction(
      pool,
      !read,
      async (client): Promise<Response> => {
        if (!id) {
          if (method === "POST")
            return {
              status: 201,
              body: await create(client, user, body, maxDepth),
            };
          if (!read) return denied();
          const { rows } = await client.query<Branch>(
            "SELECT " + columns + " FROM " + table + " ORDER BY id",
          );
          return {
            status: 200,
            body: { count: rows.length, results: rows.map(details) },
          };
        }
        if (!action && method === "DELETE") {
          const removed = await client.query(
            "DELETE FROM " + table + " WHERE id=$1",
            [id],
          );
          if (!removed.rowCount) return missing();
          return { status: 204 };
        }
        if (!read && !operation) return denied();
        const { rows } = await client.query<Stored>(
          "SELECT " +
            columns +
            (action ? ",base,snapshot,undo_before,undo_after" : "") +
            " FROM " +
            table +
            " WHERE id=$1" +
            (read ? "" : " FOR UPDATE"),
          [id],
        );
        const row = rows[0];
        if (!row) return missing();
        if (!action) return { status: 200, body: details(row) };
        const chosen = operation ? action : "merge";
        return {
          status: 200,
          body: await operate(
            client,
            user,
            row,
            chosen,
            commit,
            action === "diff",
          ),
        };
      },
      operation && !commit,
    );
  } catch (e) {
    if (object(e) && e.code === "23505")
      return conflict("A branch name or inventory key already exists.");
    throw e;
  }
}
