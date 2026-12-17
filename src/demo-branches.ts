/** Create a small fork-and-merge history for the disposable demo installation.
 * Never adopt an existing branch or modify any operator-owned inventory. */
import { database, transact, withBranch } from "./database.ts";
import { branches } from "./branches.ts";
import { object } from "./catalog.ts";
import { getSettings } from "./settings.ts";

const actor = { username: "infralynx-demo", write: true };
if (process.env.ALLOW_DEMO_SEED !== "true")
  throw Error("Enable the optional demo seed explicitly.");
const pool = database();
try {
  const settings = await getSettings(pool);
  const root = "http://localhost/api/plugins/branching/branches/";
  const action = async (method: string, path: string, body?: unknown) =>
    (
      await branches(
        pool,
        actor,
        method,
        new URL(path, root),
        body,
        settings.BRANCH_MAX_DEPTH,
      )
    ).body;
  const list = await action("GET", "");
  if (
    !object(list) ||
    list.count !== 0 ||
    settings.MAINTENANCE_MODE ||
    !settings.BRANCHING_ENABLED ||
    settings.BRANCH_MAX_DEPTH < 2
  ) {
    console.log("Branch examples skipped.");
  } else {
    async function fork(
      name: string,
      description: string,
      slug: string,
      color: string,
      parent_id?: number,
    ) {
      const b = await action("POST", "", {
        name,
        description,
        parent_id: parent_id ?? null,
      });
      if (
        !object(b) ||
        typeof b.id !== "number" ||
        typeof b.schema_id !== "string"
      )
        throw Error("Missing new branch.");
      await withBranch(b.schema_id, actor, () =>
        transact(pool, actor.username, true, (inv) => {
          inv.save("extras/tags", {
            name: "Demo · " + name,
            slug: "demo-" + slug,
            color,
            description,
          });
        }),
      );
      return b.id;
    }
    const parent = await fork(
      "Harbor expansion",
      "Prepare network labels for the Glass Harbor site.",
      "harbor",
      "428cba",
    );
    await fork(
      "Guest access",
      "Review the guest network before rollout.",
      "guest",
      "c12d53",
      parent,
    );
    const released = await fork(
      "Rack audit",
      "Mark racks for the next inventory cycle.",
      "audit",
      "318f9b",
    );
    await action("POST", released + "/merge/", { commit: true });
    await fork(
      "Fiber migration",
      "Review the second uplink at Amber Glen.",
      "fiber",
      "8278be",
    );
    console.log(
      "Created four demo branches including a fork and a completed merge.",
    );
  }
} finally {
  await pool.end();
}
