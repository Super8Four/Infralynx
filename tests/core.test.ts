import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { changes, objectTypes, principals } from "../src/core.ts";
import { ApiError } from "../src/catalog.ts";
const reader = { username: "reader", write: false };
const operator = { username: "admin", write: true };
const base = "https://infralynx.test/api/";

test("Object type IDs survive filtering and return catalog links", () => {
  const url = new URL(base + "core/object-types/?app_label=dcim&model=site");
  const result = objectTypes(url);
  assert.ok("results" in result && Array.isArray(result.results));
  assert.equal(result.results.length, 1);
  const row = result.results[0];
  assert.equal(row.url, base + "core/object-types/" + row.id + "/");
  assert.deepEqual(objectTypes(new URL(row.url), row.id), row);
});
test("Read-only credentials cannot inspect other identities or historical data", async () => {
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      assert.deepEqual(params, [[2], false]);
      return {
        rows: [
          {
            id: 2,
            username: "reader",
            date_joined: new Date(),
            last_login: null,
          },
        ],
      };
    },
  } as unknown as Pool;
  const url = new URL(base + "users/users/");
  await assert.rejects(
    principals(pool, url, reader, 1),
    (e) => e instanceof ApiError && e.status === 404,
  );
  const identity = await principals(pool, url, reader, 2);
  assert.ok("username" in identity);
  assert.equal(identity.username, "reader");
  await assert.rejects(
    changes(pool, url, reader),
    (e) => e instanceof ApiError && e.status === 403,
  );
});
test("Change filters never place client input in a SQL statement", async () => {
  const value = "example%' OR TRUE";
  const url = new URL(base + "core/object-changes/?limit=1");
  url.searchParams.set("user_name", value);
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.ok(!sql.includes(value));
      assert.deepEqual(params, [value, 1, 0]);
      return { rows: [{ id: null, total: "0" }] };
    },
  } as unknown as Pool;
  assert.deepEqual(await changes(pool, url, operator), {
    count: 0,
    previous: null,
    next: null,
    results: [],
  });
});
