import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { sessionActor, linkIdentity } from "../src/identity.ts";
import { defaultSettings, type Settings } from "../src/settings.ts";

const settings: Settings = {
  ...defaultSettings(),
  AUTH_MODE: "ad",
  AD_USERS: ["Admin"],
  AD_DOMAIN: "directory.example.test",
  AD_URL: "ldaps://directory.example.test",
};
test("An external namesake of the operator is always read-only, including on session renewal", async () => {
  const pool = {
    query: async (query: string, values: string[]) => {
      assert.match(query, /ON CONFLICT \(identity_key\)/);
      assert.equal(values[0], "ad:admin");
      assert.match(values[1], /^[a-f0-9]{64}$/);
      return { rows: [{ id: 3 }] };
    },
  } as unknown as Pool;
  const actor = await linkIdentity(pool, settings, {
    provider: "ad",
    subject: "admin",
    write: false,
  });
  assert.deepEqual(actor, {
    username: "ad:admin",
    principalId: 3,
    write: false,
  });
  const cache = JSON.stringify({
    epoch: "1",
    provider: "ad",
    subject: "admin",
    principalId: 3,
    write: true,
  });
  assert.deepEqual(sessionActor(cache, "admin", settings, "1"), actor);
  assert.equal(sessionActor(cache, "admin", settings, "2"), undefined);
  assert.equal(
    sessionActor(cache, "admin", { ...settings, AD_USERS: [] }, "1"),
    undefined,
  );
  assert.equal(sessionActor(cache, "admin", defaultSettings(), "1"), undefined);
  assert.deepEqual(sessionActor("admin", "admin", settings, "2"), {
    username: "admin",
    write: true,
  });
});
test("Invalid or unavailable external identities cannot create or resume a session", async () => {
  const pool = {
    query: async () => assert.fail("Called SQL before authorization"),
  } as unknown as Pool;
  await assert.rejects(
    linkIdentity(pool, settings, {
      provider: "oidc",
      subject: "admin",
      write: false,
    }),
    { status: 403 },
  );
  for (const raw of [
    null,
    "",
    "error",
    "null",
    '{"principalId":1}',
    JSON.stringify({
      epoch: "1",
      provider: "ad",
      subject: "admin",
      principalId: 2,
    }),
  ])
    assert.equal(sessionActor(raw, "admin", settings, "1"), undefined);
});
