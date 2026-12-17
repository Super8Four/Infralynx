import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { Inventory, type Row } from "../src/inventory.ts";
import type { Data } from "../src/catalog.ts";
import { initializeRegistries, registryDefaults } from "../src/registries.ts";
import { registrySuggestions } from "../client/registry-defaults.ts";

const path = "ipam/rirs";

// Run the real seed, validation and persistence logic with an in-memory
// transaction boundary. A failure after writing markers must roll back both.
function fixture(existing: Data[] = [], previous: Data[] = []) {
  const inv = new Inventory();
  for (const entry of existing) inv.save(path, entry);
  let state = {
    markers: new Set<string>(),
    rows: inv.all(path),
    last: existing.length,
    audits: [] as string[],
  };
  let pending = state;
  const sql: string[] = [];
  const options = { fail: false };
  const client = {
    async query(statement: string, args: unknown[] = []) {
      sql.push(statement);
      if (statement === "BEGIN") pending = structuredClone(state);
      else if (statement === "ROLLBACK") pending = state;
      else if (statement === "COMMIT") state = pending;
      else if (statement.includes("pg_advisory_xact_lock")) return { rows: [] };
      else if (
        statement.startsWith("INSERT INTO infralynx.registry_defaults")
      ) {
        assert.ok(sql.at(-2)?.includes("pg_advisory_xact_lock"));
        assert.match(statement, /ON CONFLICT \(slug\) DO NOTHING/);
        const rows = (args[0] as string[])
          .filter((s) => !pending.markers.has(s))
          .map((slug) => ({ slug }));
        for (const { slug } of rows) pending.markers.add(slug);
        return { rows };
      } else if (statement.includes("FROM infralynx.changes")) {
        assert.deepEqual(args, [path]);
        return { rows: previous };
      } else if (statement.includes("FROM infralynx.objects")) {
        return {
          rows: pending.rows.map((row) => ({
            ...row,
            created: new Date(row.created),
            last_updated: new Date(row.last_updated),
          })),
        };
      } else if (statement.includes("FROM infralynx.sequences")) {
        return { rows: pending.last ? [{ path, last_id: pending.last }] : [] };
      } else if (statement.startsWith("INSERT INTO infralynx.changes")) {
        const changes = JSON.parse(String(args[0])) as {
          action: string;
          path: string;
        }[];
        for (const c of changes) {
          assert.equal(c.action, "create");
          assert.equal(c.path, path);
          pending.audits.push(String(args[1]));
        }
      } else if (statement.startsWith("INSERT INTO infralynx.objects")) {
        const rows = JSON.parse(String(args[0])) as Row[];
        for (const row of rows) {
          assert.equal(row.path, path);
          assert.ok(!pending.rows.some((r) => r.id === row.id));
          pending.rows.push(row);
        }
      } else if (statement.startsWith("INSERT INTO infralynx.sequences")) {
        if (options.fail) throw Error("sequence unavailable");
        pending.last = JSON.parse(String(args[0]))[path];
      } else assert.fail(statement);
      return { rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return {
    run: () => initializeRegistries(pool),
    state: () => state,
    sql,
    options,
  };
}

test("Registry bootstrap creates only public and special-purpose authorities once", async () => {
  const f = fixture();
  const count = registryDefaults.length;
  assert.equal(await f.run(), count);
  const { rows, last, audits, markers } = f.state();
  assert.equal(rows.length, count);
  assert.equal(markers.size, count);
  assert.equal(last, count);
  assert.equal(new Set(rows.map((row) => row.data.name)).size, count);
  assert.deepEqual(audits, Array(count).fill("infralynx-bootstrap"));
  assert.deepEqual(
    rows.filter((row) => !row.data.is_private).map((row) => row.data.name),
    ["AFRINIC", "APNIC", "ARIN", "LACNIC", "RIPE NCC", "IANA"],
  );
  for (const number of [
    1918, 4193, 6598, 6996, 5737, 3849, 9637, 5398, 3927, 4291, 2544, 5180,
    6666,
  ]) {
    const entry = rows.find((row) => row.data.slug === "rfc-" + number);
    assert.equal(entry?.data.name, "RFC " + number);
    assert.equal(entry.data.is_private, true);
    assert.ok(entry.data.description);
  }
  rows.splice(0, 1);
  rows[0].data = {
    ...rows[0].data,
    name: "Renamed registry",
    slug: "renamed",
    is_private: true,
  };
  const edited = structuredClone(f.state());
  assert.equal(await f.run(), 0);
  assert.deepEqual(f.state(), edited);
  assert.equal(
    f.sql.filter((s) => s.includes("FROM infralynx.objects")).length,
    1,
  );
});

test("Upgrades preserve registries matched by name, slug, previous values or legacy spelling", async () => {
  const existing = [
    {
      name: "arin",
      slug: "company-arin",
      description: "Do not edit",
      is_private: true,
    },
    { name: "Internal", slug: "apnic" },
    { name: "RIPE", slug: "old-ripe" },
    { name: "Private", slug: "RFC1918" },
    { name: "Custom", slug: "other" },
  ];
  const f = fixture(existing, [
    { name: "AFRINIC", slug: "old" },
    { name: "Former", slug: "lacnic" },
  ]);
  const before = structuredClone(f.state().rows);
  f.state().last = 77;
  assert.equal(await f.run(), registryDefaults.length - 6);
  assert.deepEqual(f.state().rows.slice(0, before.length), before);
  assert.equal(f.state().rows[before.length].id, 78);
  assert.equal(f.state().markers.size, registryDefaults.length);
  assert.equal(await f.run(), 0);
});

test("An interrupted bootstrap rolls back its markers, rows and audit trail and retries", async () => {
  const f = fixture();
  const empty = structuredClone(f.state());
  f.options.fail = true;
  await assert.rejects(f.run(), /sequence unavailable/);
  assert.equal(f.sql.at(-1), "ROLLBACK");
  assert.deepEqual(f.state(), empty);
  f.options.fail = false;
  assert.equal(await f.run(), registryDefaults.length);
  assert.equal(f.sql.at(-1), "COMMIT");
});

test("Optional address and ASN suggestions are valid only when explicitly submitted", async () => {
  const f = fixture();
  await f.run();
  const inv = new Inventory(f.state().rows);
  const aggregate = "ipam/aggregates",
    asns = "ipam/asn-ranges";
  assert.equal(inv.all(aggregate).length + inv.all(asns).length, 0);
  for (const { kind, rir, ...fields } of registrySuggestions) {
    const registry = inv.all(path).find((r) => r.data.slug === rir);
    assert.ok(registry?.data.is_private);
    inv.save(kind === "aggregate" ? aggregate : asns, {
      ...fields,
      rir: registry.id,
    });
  }
  assert.deepEqual(
    inv.all(aggregate).map((r) => r.data.prefix),
    [
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "fc00::/7",
      "100.64.0.0/10",
    ],
  );
  assert.deepEqual(
    inv.all(asns).map((r) => [r.data.start, r.data.end]),
    [
      [64512, 65534],
      [4200000000, 4294967294],
    ],
  );
  assert.equal(inv.all("ipam/asns").length, 0);
});
