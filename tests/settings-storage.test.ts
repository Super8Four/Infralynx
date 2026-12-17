import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { ApiError } from "../src/catalog.ts";
import {
  defaultSettings,
  timeZones,
  getSettings,
  updateSettings,
} from "../src/settings.ts";

const operator = process.env.ADMIN_USERNAME || "admin";

// An isolated row with transaction-local writes. Hold a simulated row lock across
// awaits to detect accidental read/modify/write races and missing FOR UPDATE.
function fixture(initial: unknown = {}) {
  let value = initial;
  let lock = Promise.resolve();
  const history: { sql: string; args: unknown[] }[] = [];
  const state = {
    failWrite: false,
    failRollback: false,
    releases: [] as boolean[],
  };
  const read = () => ({ rows: [{ overrides: structuredClone(value) }] });
  const pool = {
    query: async (sql: string) => {
      history.push({ sql, args: [] });
      return read();
    },
    connect: async () => {
      let unlock: (() => void) | undefined;
      let pending: unknown;
      return {
        query: async (sql: string, args: unknown[] = []) => {
          history.push({ sql, args });
          if (sql.endsWith("FOR UPDATE")) {
            const previous = lock;
            lock = new Promise<void>((resolve) => {
              unlock = resolve;
            });
            await previous;
            return read();
          }
          if (sql.startsWith("UPDATE ")) {
            if (state.failWrite) throw Error("write failed");
            pending = JSON.parse(String(args[0]));
          }
          if (sql === "COMMIT") {
            value = pending;
            unlock?.();
          }
          if (sql === "ROLLBACK") {
            unlock?.();
            if (state.failRollback) throw Error("rollback failed");
          }
          return { rows: [] };
        },
        release: (discard: boolean) => {
          state.releases.push(discard);
        },
      };
    },
  } as unknown as Pool;
  return { pool, state, history, stored: () => value };
}

test("Settings defaults expose only the supported controls and never persist environment values", async () => {
  const { pool, stored } = fixture();
  const result = await getSettings(pool);
  assert.deepEqual(result, {
    AUTH_MODE: "local",
    AD_URL: "",
    AD_DOMAIN: "",
    AD_USERS: [],
    OIDC_ISSUER: "",
    OIDC_CLIENT_ID: "",
    OIDC_SUBJECTS: [],
    BRANCHING_ENABLED: true,
    BRANCH_MAX_DEPTH: 6,
    PAGINATE_COUNT: 50,
    MAX_PAGE_SIZE: 1000,
    BANNER_TOP: "",
    BANNER_BOTTOM: "",
    BANNER_LOGIN: "",
    MAINTENANCE_MODE: false,
    TIME_ZONE: "UTC",
    DATE_FORMAT: "YYYY-MM-DD",
    SESSION_COOKIE_AGE: 43200,
    ENFORCE_GLOBAL_UNIQUE: process.env.ENFORCE_GLOBAL_UNIQUE === "true",
  });
  result.BANNER_TOP = "local";
  assert.deepEqual(await getSettings(pool), defaultSettings());
  await updateSettings(pool, { BANNER_LOGIN: "Hello" }, operator);
  assert.deepEqual(stored(), { BANNER_LOGIN: "Hello" });
});

test("Storage uses bound parameters and permits mixed controls at their exact boundaries", async () => {
  const { pool, history, state } = fixture();
  const changes = {
    BANNER_TOP: "x".repeat(2000),
    BANNER_BOTTOM: "Break\nhere\t'",
    BANNER_LOGIN: "Maintenance",
    PAGINATE_COUNT: 1,
    MAX_PAGE_SIZE: 1,
    TIME_ZONE: "America/Chicago",
    MAINTENANCE_MODE: true,
    DATE_FORMAT: "DD/MM/YYYY",
    SESSION_COOKIE_AGE: 300,
    ENFORCE_GLOBAL_UNIQUE: true,
  };
  const result = await updateSettings(pool, changes, operator);
  assert.deepEqual(result, { ...defaultSettings(), ...changes });
  assert.deepEqual(await getSettings(pool), result);
  const write = history.find((e) => e.sql.startsWith("UPDATE "));
  assert.ok(write);
  assert.equal(write.args[1], operator);
  assert.equal(write.sql.includes(changes.BANNER_BOTTOM), false);
  const patch = {
    PAGINATE_COUNT: 1000,
    MAX_PAGE_SIZE: 1000,
    SESSION_COOKIE_AGE: 2592000,
    DATE_FORMAT: "MM/DD/YYYY",
    MAINTENANCE_MODE: false,
  };
  assert.deepEqual(await updateSettings(pool, patch, operator), {
    ...defaultSettings(),
    ...changes,
    ...patch,
  });
  assert.deepEqual(state.releases, [false, false]);
});

test("Malformed settings, unknown keys and non-operators cannot reach the database", async () => {
  const { pool, history } = fixture();
  await assert.rejects(
    updateSettings(pool, { BANNER_TOP: "X" }, operator + "-reader"),
    { status: 403 },
  );
  for (const patch of [
    null,
    false,
    [],
    {},
    1,
    { MAX_PAGE_SIZE: "25" },
    { MAX_PAGE_SIZE: 1001 },
    { PAGINATE_COUNT: 0 },
    { PAGINATE_COUNT: 1.1 },
    { MAINTENANCE_MODE: "false" },
    { ENFORCE_GLOBAL_UNIQUE: 0 },
    { TIME_ZONE: "Not/AZone" },
    { TIME_ZONE: "+09:00" },
    { TIME_ZONE: "america/chicago" },
    { timeZones: ["UTC"] },
    { AUTH_MODE: "passwordless" },
    { AD_USERS: "admin" },
    { OIDC_CLIENT_SECRET: "disallowed" },
    { BRANCHING_ENABLED: 1 },
    { BRANCH_MAX_DEPTH: 13 },
    { BRANCH_MAX_DEPTH: 0 },
    { DATE_FORMAT: "mm/dd/yy" },
    { SESSION_COOKIE_AGE: 299 },
    { SESSION_COOKIE_AGE: 2592001 },
    { BANNER_TOP: "a".repeat(2001) },
    { BANNER_LOGIN: "\0" },
    { BANNER_BOTTOM: "\ud800" },
    { BANNER_LOGIN: {} },
    { SECRET_KEY: "never echoed" },
    { BANNER_TOP: "valid", ADMIN_PASSWORD: "never echoed" },
    JSON.parse('{"__proto__":{}}') as unknown,
  ]) {
    await assert.rejects(
      updateSettings(pool, patch, operator),
      (e) =>
        e instanceof ApiError &&
        e.status === 400 &&
        !e.message.includes("never echoed"),
    );
  }
  assert.equal(history.length, 0);
});

test("Conflicting patch rolls back and concurrent disjoint patches preserve both changes", async () => {
  const { pool, stored, history } = fixture({
    PAGINATE_COUNT: 40,
    MAX_PAGE_SIZE: 80,
  });
  await assert.rejects(updateSettings(pool, { MAX_PAGE_SIZE: 39 }, operator), {
    status: 400,
  });
  assert.equal(history.at(-1)?.sql, "ROLLBACK");
  assert.deepEqual(stored(), { PAGINATE_COUNT: 40, MAX_PAGE_SIZE: 80 });
  await Promise.all([
    updateSettings(pool, { BANNER_TOP: "Top" }, operator),
    updateSettings(pool, { BANNER_BOTTOM: "Bottom" }, operator),
  ]);
  assert.deepEqual(stored(), {
    PAGINATE_COUNT: 40,
    MAX_PAGE_SIZE: 80,
    BANNER_TOP: "Top",
    BANNER_BOTTOM: "Bottom",
  });
});

test("Corrupt records are never returned and rollback failure discards the connection", async () => {
  const { pool } = fixture({
    BANNER_LOGIN: "Okay",
    PRIVATE_KEY: "never echoed",
  });
  await assert.rejects(
    getSettings(pool),
    (e) =>
      e instanceof ApiError &&
      e.status === 503 &&
      !e.message.includes("never echoed"),
  );
  const failing = fixture();
  failing.state.failWrite = true;
  failing.state.failRollback = true;
  await assert.rejects(
    updateSettings(failing.pool, { MAX_PAGE_SIZE: 80 }, operator),
    /write failed/,
  );
  assert.deepEqual(failing.state.releases, [true]);
  assert.deepEqual(failing.stored(), {});
});

test("The picker and storage use the same set of valid named time zones", async () => {
  const { pool } = fixture();
  assert.ok(timeZones.includes("America/Chicago") && timeZones.includes("UTC"));
  assert.equal(timeZones.length, new Set(timeZones).size);
  for (const zone of timeZones)
    assert.doesNotThrow(
      () => new Intl.DateTimeFormat("en", { timeZone: zone }),
    );
  assert.equal(
    (await updateSettings(pool, { TIME_ZONE: "America/Chicago" }, operator))
      .TIME_ZONE,
    "America/Chicago",
  );
  await assert.rejects(
    updateSettings(pool, { TIME_ZONE: "america/chicago" }, operator),
    { status: 400 },
  );
  assert.equal((await getSettings(pool)).TIME_ZONE, "America/Chicago");
});
test("Enabling external login requires a complete configuration and revokes previous external sessions", async () => {
  const { pool, history } = fixture();
  await assert.rejects(updateSettings(pool, { AUTH_MODE: "ad" }, operator), {
    status: 400,
  });
  assert.equal((await getSettings(pool)).AUTH_MODE, "local");
  const directory = {
    AUTH_MODE: "ad",
    AD_URL: "ldaps://dc.example.test",
    AD_DOMAIN: "example.test",
    AD_USERS: ["Alice"],
  };
  const saved = await updateSettings(pool, directory, operator);
  assert.equal(saved.AUTH_MODE, "ad");
  assert.equal(
    history.findLast((c) => c.sql.startsWith("UPDATE "))?.args[2],
    1,
  );
  await updateSettings(pool, { BRANCHING_ENABLED: true }, operator);
  assert.equal(
    history.findLast((c) => c.sql.startsWith("UPDATE "))?.args[2],
    0,
  );
  await assert.rejects(updateSettings(pool, { AD_USERS: [] }, operator), {
    status: 400,
  });
  assert.deepEqual((await getSettings(pool)).AD_USERS, ["Alice"]);
});
