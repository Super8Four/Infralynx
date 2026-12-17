import type { Pool } from "pg";
import { invalid, object, ApiError } from "./catalog.ts";
import type { Actor } from "./core.ts";

export const widgets = new Set([
  "Address space",
  "Site map",
  "Organization",
  "IPAM",
  "DCIM",
  "Circuits",
  "Virtualization",
  "Bookmarks",
]);
export function dashboardInput(body: unknown) {
  if (
    !object(body) ||
    !Array.isArray(body.layout) ||
    !object(body.config) ||
    Object.keys(body).some((k) => !["layout", "config"].includes(k))
  )
    invalid("layout", "Supply a layout and configuration.");
  const { layout, config } = body;
  if (
    !layout.length ||
    layout.some((item) => typeof item !== "string" || !widgets.has(item)) ||
    new Set(layout).size !== layout.length
  )
    invalid(
      "layout",
      "Choose at least one dashboard widget. Each widget may appear once.",
    );
  if (
    typeof config.name !== "string" ||
    !config.name.trim() ||
    config.name.length > 64 ||
    !config.name.isWellFormed() ||
    config.name.includes("\0") ||
    Object.keys(config).some((key) => key !== "name")
  )
    invalid("config", "Enter a dashboard name up to 64 characters.");
  return { layout, config: { name: config.name.trim() } };
}

/** A layout is personal metadata. Never accept a principal ID from the body. */
export async function dashboardSettings(
  pool: Pool,
  actor: Actor,
  method: string,
  body: unknown,
) {
  const id = actor.principalId ?? (actor.write ? 1 : 2);
  if (method === "GET" || method === "HEAD") {
    const { rows } = await pool.query(
      "SELECT layout,config FROM infralynx.dashboards WHERE principal_id=$1",
      [id],
    );
    return rows[0] ?? { layout: [], config: {} };
  }
  if (method !== "PUT") throw new ApiError(405, { detail: "Use GET or PUT." });
  if (!actor.write) throw new ApiError(403, { detail: "Read-only access." });
  const values = dashboardInput(body);
  await pool.query(
    `INSERT INTO infralynx.dashboards(principal_id,layout,config) VALUES($1,$2::jsonb,$3::jsonb)
   ON CONFLICT(principal_id) DO UPDATE SET layout=EXCLUDED.layout,config=EXCLUDED.config,updated_at=now()`,
    [id, JSON.stringify(values.layout), JSON.stringify(values.config)],
  );
  return values;
}
