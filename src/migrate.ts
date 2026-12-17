import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { database } from "./database.ts";
const folder = new URL("../migrations/", import.meta.url);
const pool = database();

// A new pod can start before the service route to PostgreSQL is usable.
// Retry only connection establishment. Replaying a failed migration or a
// commit with an unknown outcome would hide a genuine deployment error.
async function migrationConnection() {
  const transient = new Set([
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "57P03",
  ]);
  for (let attempt = 0; ; attempt++) {
    try {
      return await pool.connect();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !transient.has(code) || attempt >= 6) throw error;
      console.warn("Waiting for PostgreSQL before migration", code);
      await delay(Math.min(500 * 2 ** attempt, 5000));
    }
  }
}
try {
  const client = await migrationConnection();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(96845112)");
    await client.query("CREATE SCHEMA IF NOT EXISTS infralynx");
    await client.query(
      "CREATE TABLE IF NOT EXISTS infralynx.migrations(name text PRIMARY KEY,digest text NOT NULL,applied timestamptz DEFAULT now())",
    );
    for (const name of (await readdir(folder))
      .filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f))
      .sort()) {
      const sql = await readFile(new URL(name, folder), "utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      const known = (
        await client.query(
          "SELECT digest FROM infralynx.migrations WHERE name=$1",
          [name],
        )
      ).rows[0];
      if (known) {
        if (known.digest !== hash)
          throw Error("Migration checksum changed: " + name);
        continue;
      }
      await client.query(sql);
      await client.query(
        "INSERT INTO infralynx.migrations(name,digest) VALUES($1,$2)",
        [name, hash],
      );
      console.log("Applied", name);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
