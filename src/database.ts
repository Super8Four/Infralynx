import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { Inventory, type Row } from "./inventory.ts";
import { ApiError, object, resources } from "./catalog.ts";

export type BranchActor = { username: string; write: boolean };
const selection = new AsyncLocalStorage<{ schema: string; username: string }>();
export function selectedBranch() {
  return selection.getStore()?.schema;
}

// Only an absent header selects main. A malformed, unknown or inactive branch
// must never fall back to an operation on the production inventory.
export function withBranch<T>(
  header: unknown,
  actor: BranchActor,
  run: () => T,
): T {
  if (selectedBranch() !== undefined)
    throw new ApiError(409, {
      detail: "Nested branch selection is not allowed.",
    });
  if (header === undefined) return run();
  if (!actor.write)
    throw new ApiError(403, { detail: "Operator access is required." });
  if (typeof header !== "string" || !/^[a-z0-9]{8}$/.test(header))
    throw new ApiError(400, { detail: "Invalid X-Infralynx-Branch header." });
  return selection.run({ schema: header, username: actor.username }, run);
}

export type Snapshot = { rows: Row[]; ids: Record<string, number> };
export function snapshot(inv: Inventory): Snapshot {
  return {
    rows: [...inv.ids.keys()].flatMap((path) => inv.all(path)),
    ids: Object.fromEntries(inv.ids),
  };
}
export function restore(value: unknown): Inventory {
  const damaged = (): never => {
    throw new ApiError(503, { detail: "Branch inventory is unavailable." });
  };
  if (!object(value) || !Array.isArray(value.rows) || !object(value.ids))
    return damaged();
  const ids = new Map<string, number>();
  for (const [path, id] of Object.entries(value.ids)) {
    if (
      !resources.has(path) ||
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id < 1
    )
      return damaged();
    ids.set(path, id);
  }
  const keys = new Set<string>();
  const rows: Row[] = [];
  for (const row of value.rows) {
    if (
      !object(row) ||
      typeof row.path !== "string" ||
      !resources.has(row.path) ||
      typeof row.id !== "number" ||
      !Number.isSafeInteger(row.id) ||
      row.id < 1 ||
      !object(row.data) ||
      !object(row.metadata) ||
      typeof row.created !== "string" ||
      typeof row.last_updated !== "string"
    )
      return damaged();
    const key = row.path + ":" + row.id;
    if (keys.has(key)) return damaged();
    keys.add(key);
    rows.push({
      path: row.path,
      id: row.id,
      data: row.data,
      metadata: row.metadata,
      created: row.created,
      last_updated: row.last_updated,
    });
  }
  return new Inventory(rows, ids);
}
export function database() {
  if (!process.env.PGDATABASE && !process.env.DATABASE_URL)
    throw Error("Set PGDATABASE or DATABASE_URL");
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 8,
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
    application_name: "infralynx",
  });
  pool.on("error", () => console.error("PostgreSQL connection interrupted"));
  return pool;
}
export async function transaction<T>(
  pool: pg.Pool,
  write: boolean,
  fn: (client: pg.PoolClient) => Promise<T>,
  dryRun = false,
) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query(
      write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    // Serialize inventory mutations, including allocation, before reading their snapshots.
    if (write) await client.query("SELECT pg_advisory_xact_lock(96845112)");
    const result = await fn(client);
    await client.query(dryRun ? "ROLLBACK" : "COMMIT");
    return result;
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw e;
  } finally {
    client.release(discard);
  }
}
async function sequences(client: pg.PoolClient) {
  const { rows } = await client.query<{ path: string; last_id: string }>(
    "SELECT path,last_id FROM infralynx.sequences",
  );
  return new Map(rows.map((row) => [row.path, Number(row.last_id)]));
}
export async function readMain(client: pg.PoolClient, write: boolean) {
  const { rows } = await client.query(
    "SELECT path,id::text,data,metadata,created,last_updated FROM infralynx.objects ORDER BY path,id::bigint",
  );
  const objects: Row[] = rows.map((row) => ({
    ...row,
    id: Number(row.id),
    created: row.created.toISOString(),
    last_updated: row.last_updated.toISOString(),
  }));
  return new Inventory(objects, write ? await sequences(client) : new Map());
}
async function reserve(client: pg.PoolClient, ids: Map<string, number>) {
  if (!ids.size) return;
  await client.query(
    `INSERT INTO infralynx.sequences AS s SELECT key,value::bigint FROM jsonb_each_text($1::jsonb)
 ON CONFLICT(path) DO UPDATE SET last_id=GREATEST(s.last_id,excluded.last_id)`,
    [JSON.stringify(Object.fromEntries(ids))],
  );
}
export async function persistMain(
  client: pg.PoolClient,
  inventory: Inventory,
  actor: string,
) {
  if (!inventory.changes.length) return;
  const requestId = randomUUID();
  const delta = JSON.stringify(inventory.changes);
  await client.query(
    `INSERT INTO infralynx.changes(action,actor,request_id,path,object_id,before_data,after_data)
 SELECT action,$2,$3,path,id,old->'data',current_row->'data' FROM jsonb_to_recordset($1::jsonb)
 AS x(action text,path text,id bigint,old jsonb,current_row jsonb)`,
    [delta, actor, requestId],
  );
  const changed = [
    ...new Map(inventory.changes.map((c) => [c.path + ":" + c.id, c])).values(),
  ];
  const deleted = changed.filter((c) => c.action === "delete");
  if (deleted.length)
    await client.query(
      `DELETE FROM infralynx.objects o USING jsonb_to_recordset($1::jsonb) AS x(path text,id bigint)
 WHERE o.path=x.path AND o.id=x.id`,
      [JSON.stringify(deleted)],
    );
  const saved = changed.flatMap((c) => (c.current_row ? [c.current_row] : []));
  if (saved.length)
    await client.query(
      `INSERT INTO infralynx.objects
 SELECT * FROM jsonb_populate_recordset(NULL::infralynx.objects,$1::jsonb)
 ON CONFLICT(path,id) DO UPDATE SET data=excluded.data,metadata=excluded.metadata,last_updated=excluded.last_updated`,
      [JSON.stringify(saved)],
    );
  await reserve(client, inventory.ids);
}
export async function transact<T>(
  pool: pg.Pool,
  actor: string,
  write: boolean,
  fn: (inventory: Inventory) => T,
  dryRun = false,
) {
  const branch = selection.getStore();
  if (branch && branch.username !== actor)
    throw new ApiError(403, { detail: "Branch actor mismatch." });
  return transaction(
    pool,
    write,
    async (client) => {
      let inv: Inventory;
      if (branch) {
        const { rows } = await client.query<{
          status: string;
          snapshot: unknown;
        }>(
          "SELECT status,snapshot FROM infralynx.branches WHERE schema_id=$1" +
            (write ? " FOR UPDATE" : ""),
          [branch.schema],
        );
        if (!rows.length)
          throw new ApiError(404, { detail: "Branch not found." });
        if (rows[0].status !== "ready")
          throw new ApiError(409, { detail: "This branch is not ready." });
        inv = restore(rows[0].snapshot);
        // Share high water marks, never object data. Two branches and main can
        // independently create records without allocating the same identity.
        if (write)
          for (const [path, id] of await sequences(client))
            inv.ids.set(path, Math.max(id, inv.ids.get(path) ?? 0));
      } else inv = await readMain(client, write);
      const result = await fn(inv);
      if (write && !dryRun && inv.changes.length) {
        if (branch) {
          const changed = new Map<string, number>();
          for (const c of inv.changes)
            if (c.action === "create")
              changed.set(c.path, inv.ids.get(c.path) ?? c.id);
          await reserve(client, changed);
          const saved = await client.query(
            "UPDATE infralynx.branches SET snapshot=$1::jsonb,last_updated=now() WHERE schema_id=$2 AND status='ready'",
            [JSON.stringify(snapshot(inv)), branch.schema],
          );
          if (saved.rowCount !== 1)
            throw new ApiError(409, {
              detail: "The branch changed while saving.",
            });
        } else await persistMain(client, inv, actor);
      }
      return result;
    },
    dryRun,
  );
}
