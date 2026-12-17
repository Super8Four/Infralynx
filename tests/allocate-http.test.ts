import { test } from "node:test";
import assert from "node:assert/strict";
import fastify from "fastify";
import type { Pool } from "pg";
import { api } from "../src/api.ts";
import { ApiError } from "../src/catalog.ts";
import { Inventory } from "../src/inventory.ts";

function fixtures() {
  const inv = new Inventory();
  const rir = inv.save("ipam/rirs", { name: "Local", slug: "local" });
  const parents = [
    inv.save("ipam/asn-ranges", {
      name: "Lab",
      slug: "lab",
      rir: rir.id,
      start: 64000,
      end: 64001,
    }),
    inv.save("ipam/vlan-groups", { name: "Campus", slug: "campus" }),
    inv.save("ipam/prefixes", { prefix: "192.0.2.0/24" }),
    inv.save("ipam/ip-ranges", {
      start_address: "2001:db8::/127",
      end_address: "2001:db8::1/127",
    }),
  ];
  const rows = [rir, ...parents].map((row) => ({
    ...row,
    created: new Date(row.created),
    last_updated: new Date(row.last_updated),
  }));
  // Supply a fixed database snapshot to the real API handler without a listening socket or database.
  const statements: string[] = [];
  const pool = {
    connect: async () => ({
      query: async (text: string) => {
        statements.push(text);
        return { rows: text.includes("FROM infralynx.objects") ? rows : [] };
      },
      release: () => {
        statements.push("release");
      },
    }),
  } as unknown as Pool;
  const app = fastify();
  app.setErrorHandler((error, _, reply) => {
    if (error instanceof ApiError)
      return reply.code(error.status).send(error.body);
    throw error;
  });
  app.all("/api/*", (req, reply) =>
    api(
      pool,
      { username: "test", write: req.headers["x-readonly"] !== "true" },
      req,
      reply,
      new URL(req.url, "https://test.invalid"),
    ),
  );
  return { app, statements };
}

test("HTTP allocation GET and POST routes handle single and array payloads", async (t) => {
  const { app, statements } = fixtures();
  t.after(() => app.close());
  const cases = [
    {
      path: "asn-ranges/1/available-asns",
      field: "asn",
      first: 64000,
      payload: {},
    },
    {
      path: "vlan-groups/1/available-vlans",
      field: "vid",
      first: 1,
      payload: { name: "Storage" },
    },
    {
      path: "prefixes/1/available-prefixes",
      field: "prefix",
      first: "192.0.2.0/24",
      payload: { prefix_length: 26 },
    },
    {
      path: "ip-ranges/1/available-ips",
      field: "address",
      first: "2001:db8::/127",
      payload: {},
    },
  ];
  for (const { path, field, first, payload } of cases) {
    const url = "/api/ipam/" + path + "/?limit=1";
    const page = await app.inject({ url });
    assert.equal(page.statusCode, 200);
    assert.equal(page.json().length, 1);
    assert.equal(page.json()[0][field], first);
    const result = await app.inject({ url, method: "POST", payload });
    assert.equal(result.statusCode, 201);
    assert.equal(
      result.json()[field],
      field === "prefix" ? "192.0.2.0/26" : first,
    );
    const batch = await app.inject({ url, method: "POST", payload: [payload] });
    assert.equal(batch.statusCode, 201);
    assert.equal(batch.json()[0][field], result.json()[field]);
  }
  assert.equal(
    statements.filter((v) => v.includes("pg_advisory_xact_lock")).length,
    8,
  );
  assert.equal(
    statements.filter((v) => v.includes("INSERT INTO infralynx.objects"))
      .length,
    8,
  );
});

test("HTTP allocation routes reject unauthorized, invalid and exhausted requests", async (t) => {
  const { app, statements } = fixtures();
  t.after(() => app.close());
  const url = "/api/ipam/asn-ranges/1/available-asns/";
  assert.equal(
    (
      await app.inject({
        url,
        method: "POST",
        payload: {},
        headers: { "x-readonly": "true" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ url, method: "PATCH", payload: {} })).statusCode,
    405,
  );
  assert.equal(
    (
      await app.inject({
        url: url.replace("available-asns", "available-vlans"),
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ url, method: "POST", payload: [] })).statusCode,
    400,
  );
  assert.equal(
    (await app.inject({ url, method: "POST", payload: [{}, {}, {}] }))
      .statusCode,
    409,
  );
  assert.equal(
    (await app.inject({ url: url.replace("/1/", "/5/") })).statusCode,
    404,
  );
  assert(!statements.some((s) => s.includes("INSERT INTO")));
  assert(statements.includes("ROLLBACK"));
});

test("VLAN group bounds and ASN range are validated before storage", () => {
  const inv = new Inventory(),
    group = "ipam/vlan-groups";
  const base = { name: "Lab", slug: "lab" };
  for (const vid_ranges of [
    [],
    [[1]],
    [[1, 2, 3]],
    [[1, "2"]],
    [[1, 2.3]],
    [[3, 2]],
    [[0, 1]],
    [[1, 4095]],
    [
      [2, 4],
      [1, 2],
    ],
  ]) {
    assert.throws(() => inv.save(group, { ...base, vid_ranges }), ApiError);
  }
  assert.deepEqual(inv.save(group, base).data.vid_ranges, [[1, 4094]]);
  const rir = inv.save("ipam/rirs", base);
  assert.throws(
    () =>
      inv.save("ipam/asn-ranges", { ...base, rir: rir.id, start: 1, end: 1 }),
    ApiError,
  );
});
test("VLAN group site scope and inclusive intervals restrict ordinary VLAN creates", () => {
  const inv = new Inventory();
  const site = inv.save("dcim/sites", { name: "North", slug: "north" });
  const other = inv.save("dcim/sites", { name: "South", slug: "south" });
  const base = {
    name: "Lab",
    slug: "lab",
    scope_type: "dcim.site",
    vid_ranges: [
      [100, 110],
      [500, 500],
    ],
  };
  assert.throws(() => inv.save("ipam/vlan-groups", base), ApiError);
  const group = inv.save("ipam/vlan-groups", { ...base, scope_id: site.id });
  inv.save("ipam/vlan-groups", { ...base, scope_id: other.id });
  const input = { site: site.id, group: group.id, name: "Test", vid: 500 };
  assert.throws(() => inv.save("ipam/vlans", { ...input, vid: 111 }), ApiError);
  assert.throws(
    () => inv.save("ipam/vlans", { ...input, site: other.id }),
    ApiError,
  );
  assert.equal(inv.save("ipam/vlans", input).data.vid, 500);
});
