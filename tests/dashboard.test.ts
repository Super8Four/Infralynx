import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import type { FastifyReply, FastifyRequest } from "fastify";
import { api } from "../src/api.ts";
import {
  dashboardInput,
  dashboardSettings,
  widgets,
} from "../src/dashboards.ts";

const operator = { username: "operator", write: true };
const viewer = { username: "reader", write: false };
const input = { layout: ["DCIM", "IPAM"], config: { name: "  Overview " } };
const saved = { layout: input.layout, config: { name: "Overview" } };
const empty = { layout: [], config: {} };

// Verify the SQL parameter boundaries and model a per-principal JSON round trip.
function storage() {
  const byUser = new Map<number, unknown>();
  const pool = {
    async query(sql: string, [id, layout, config]: [number, string?, string?]) {
      if (sql.startsWith("SELECT")) {
        assert.match(sql, /WHERE principal_id=\$1/);
        return { rows: byUser.has(id) ? [byUser.get(id)] : [] };
      }
      assert.match(sql, /ON CONFLICT\(principal_id\) DO UPDATE/);
      assert.ok(layout && config);
      byUser.set(id, {
        layout: JSON.parse(layout),
        config: JSON.parse(config),
      });
      return { rows: [] };
    },
  } as unknown as Pool;
  return { pool, byUser };
}

test("Dashboard names are trimmed and widget order survives validation", () => {
  assert.deepEqual(dashboardInput(input), saved);
  const all = {
    layout: [...widgets].reverse(),
    config: { name: "界".repeat(64) },
  };
  assert.deepEqual(dashboardInput(all), all);
  for (const body of [
    undefined,
    null,
    [],
    1,
    {},
    empty,
    { layout: [] },
    { ...saved, principal_id: 2 },
    { ...saved, layout: [] },
    { ...saved, layout: "DCIM" },
    { ...saved, layout: ["IPAM", "IPAM"] },
    { ...saved, layout: [3] },
    { ...saved, layout: ["script"] },
    { ...saved, config: [] },
    { ...saved, config: { name: "Example", principal_id: 2 } },
    ...[undefined, null, 1, "", " \n ", "abc\0", "\udc00", "x".repeat(65)].map(
      (name) => ({ ...saved, config: { name } }),
    ),
  ])
    assert.throws(() => dashboardInput(body), { status: 400 });
});

test("Dashboard reads and replacements stay scoped to the authenticated principal", async () => {
  const { pool, byUser } = storage();
  const another = { ...operator, principalId: 31 };
  const read = (actor: typeof operator, method = "GET") =>
    dashboardSettings(pool, actor, method, { principal_id: 1 });
  assert.deepEqual(await read(operator), empty);
  assert.deepEqual(
    await dashboardSettings(pool, operator, "PUT", input),
    saved,
  );
  assert.deepEqual(await read(operator, "HEAD"), saved);
  assert.deepEqual(await read(viewer), empty);
  assert.deepEqual(await read(another), empty);
  const replacement = {
    layout: ["Bookmarks"],
    config: { name: "Favorite links" },
  };
  await dashboardSettings(pool, another, "PUT", input);
  await dashboardSettings(pool, another, "PUT", replacement);
  assert.deepEqual(await read(operator), saved);
  assert.deepEqual(await read(another), replacement);
  assert.deepEqual([...byUser.keys()], [1, 31]);
  await assert.rejects(dashboardSettings(pool, viewer, "PUT", input), {
    status: 403,
  });
  await assert.rejects(
    dashboardSettings(pool, another, "PUT", { ...saved, principal_id: 1 }),
    { status: 400 },
  );
  for (const method of ["PATCH", "POST", "DELETE", "OPTIONS"])
    await assert.rejects(dashboardSettings(pool, operator, method, input), {
      status: 405,
    });
  assert.deepEqual(await read(another), replacement);
});

test("The dashboard API routes GET, HEAD and PUT independently of inventory", async () => {
  const { pool } = storage();
  const call = (method: string, body?: unknown, actor = operator) =>
    api(
      pool,
      actor,
      { method, body } as FastifyRequest,
      {} as FastifyReply,
      new URL("https://example.invalid/api/extras/dashboard/"),
    );
  assert.deepEqual(await call("GET"), empty);
  assert.deepEqual(await call("PUT", input), saved);
  assert.deepEqual(await call("HEAD"), saved);
  assert.deepEqual(await call("GET"), saved);
  await assert.rejects(call("PUT"), { status: 400 });
  await assert.rejects(call("PUT", input, viewer), { status: 403 });
  await assert.rejects(call("DELETE"), { status: 405 });
});
