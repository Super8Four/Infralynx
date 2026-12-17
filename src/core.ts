/** Read models derived from the catalog, operator identities and change log.
 * These views cannot be mutated via the generic inventory CRUD handlers. */
import type { Pool } from "pg";
import {
  ApiError,
  catalog,
  invalid,
  positiveId,
  resources,
  type Data,
} from "./catalog.ts";
import { pagination, pageLinks } from "./pagination.ts";

export type Actor = { username: string; write: boolean; principalId?: number };
function missing(): never {
  throw new ApiError(404, { detail: "Not found." });
}

export async function initializePrincipals(
  pool: Pool,
  username: string,
  reader: boolean,
) {
  // A renamed operator starts with fresh login metadata. Neither old usernames
  // nor permission flags grant access. Those checks are in auth.ts.
  const users = reader ? [username, "reader"] : [username];
  for (const [index, name] of users.entries())
    await pool.query(
      `INSERT INTO infralynx.principals(id,username) VALUES ($1,$2)
      ON CONFLICT (id) DO UPDATE SET username=EXCLUDED.username,date_joined=now(),last_login=NULL
      WHERE principals.username<>EXCLUDED.username`,
      [index + 1, name],
    );
}

type Item = Data & { id: number };
function page(items: Item[], url: URL, id?: number) {
  if (id) return items.find((row) => row.id === id) ?? missing();
  const p = pagination(url);
  const available =
    p.start === undefined
      ? items
      : items
          .filter((row) => row.id >= (p.start ?? 0))
          .sort((a, b) => a.id - b.id);
  const results = available.slice(p.offset, p.offset + p.limit);
  return {
    ...pageLinks(
      url,
      p,
      items.length,
      results.map((r) => r.id),
    ),
    results,
  };
}
export function objectTypes(url: URL, id?: number) {
  const q = url.searchParams;
  const terms = q.get("q")?.toLowerCase();
  const items = catalog
    .map((r, i) => {
      const app_label = r.path.split("/")[0];
      return {
        id: i + 1,
        url: url.origin + "/api/core/object-types/" + (i + 1) + "/",
        display: r.model,
        app_label,
        model: r.model.toLowerCase(),
        model_name: r.model,
      };
    })
    .filter(
      (o) =>
        (!q.has("app_label") || q.getAll("app_label").includes(o.app_label)) &&
        (!q.has("model") || q.getAll("model").includes(o.model)) &&
        (!terms || o.model.includes(terms) || o.app_label.includes(terms)),
    );
  return page(items, url, id);
}
export async function principals(
  pool: Pool,
  url: URL,
  user: Actor,
  id?: number,
) {
  const active = process.env.READ_TOKEN ? [1, 2] : [1];
  const allowed = user.write ? active : [user.principalId ?? 2];
  const { rows } = await pool.query<{
    id: number;
    username: string;
    date_joined: Date;
    last_login: Date | null;
  }>(
    "SELECT id,username,date_joined,last_login FROM infralynx.principals WHERE id=ANY($1::integer[]) OR ($2::boolean AND identity_key IS NOT NULL) ORDER BY id",
    [allowed, user.write],
  );
  const result = rows
    .filter(
      (row) =>
        id ||
        !url.searchParams.has("username") ||
        url.searchParams.getAll("username").includes(row.username),
    )
    .map((row) => ({
      ...row,
      url: url.origin + "/api/users/users/" + row.id + "/",
      display_url: url.origin + "/users/users/" + row.id + "/",
      display: row.username,
      first_name: "",
      last_name: "",
      email: "",
      is_active: true,
      groups: [],
      permissions: [],
    }));
  return page(result, url, id);
}

interface Change {
  id: string;
  action: string;
  actor: string;
  time: Date;
  request_id: string;
  path: string;
  object_id: string;
  before_data: Data | null;
  after_data: Data | null;
}
/** Audit snapshots may include deleted records. Restrict them to operators
 * and apply all filters in PostgreSQL so paging never loads the entire log. */
export async function changes(pool: Pool, url: URL, user: Actor, id?: number) {
  if (!user.write)
    throw new ApiError(403, {
      detail: "You do not have permission to perform this action.",
    });
  const p = pagination(url);
  const conditions: string[] = [];
  const params: unknown[] = [];
  function where(column: string, value: unknown, op = "=") {
    params.push(value);
    conditions.push(column + op + "$" + params.length);
  }
  if (id) where("id", id);
  else {
    if (p.start !== undefined) where("id", p.start, ">=");
    for (const [key, column] of [
      ["action", "action"],
      ["user_name", "actor"],
      ["request_id", "request_id::text"],
      ["changed_object_id", "object_id"],
    ]) {
      const v = url.searchParams.get(key);
      if (v !== null) where(column, column === "object_id" ? positiveId(v) : v);
    }
    const model = url.searchParams.get("changed_object_type");
    if (model) {
      const r = catalog.find(
        (r) => r.path.split("/")[0] + "." + r.model.toLowerCase() === model,
      );
      if (!r) invalid("changed_object_type", "Invalid object type.");
      where("path", r.path);
    }
  }
  const filter = conditions.length ? " WHERE " + conditions.join(" AND ") : "";
  const order =
    p.start !== undefined || url.searchParams.get("ordering") === "id"
      ? "ASC"
      : "DESC";
  // A single statement supplies both page and count from the same snapshot.
  const rows = await pool.query<Change & { total: string }>(
    `
    SELECT c.*, totals.total FROM
      (SELECT count(*) AS total FROM infralynx.changes${filter}) totals
    LEFT JOIN LATERAL
      (SELECT * FROM infralynx.changes${filter} ORDER BY id ${order}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}) c ON true
    ORDER BY c.id ${order}`,
    [...params, id ? 1 : p.limit, id ? 0 : p.offset],
  );
  const results = rows.rows
    .filter((row) => row.id !== null)
    .map((row) => {
      const model = resources.get(row.path)?.model.toLowerCase();
      const data = row.after_data ?? row.before_data ?? {};
      return {
        id: Number(row.id),
        url: url.origin + "/api/core/object-changes/" + row.id + "/",
        time: row.time,
        user_name: row.actor,
        request_id: row.request_id,
        action: {
          value: row.action,
          label: row.action[0].toUpperCase() + row.action.slice(1),
        },
        changed_object_type: row.path.split("/")[0] + "." + model,
        changed_object_id: Number(row.object_id),
        object_repr: String(
          data.name ??
            data.model ??
            data.address ??
            data.prefix ??
            row.object_id,
        ),
        prechange_data: row.before_data,
        postchange_data: row.after_data,
      };
    });
  if (id) return results[0] ?? missing();
  return {
    ...pageLinks(
      url,
      p,
      Number(rows.rows[0]?.total ?? 0),
      results.map((r) => r.id),
    ),
    results,
  };
}
