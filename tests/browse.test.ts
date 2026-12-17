import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { type LibraryKind, parseLibrary } from "../src/library/index.ts";
import {
  browseLibrary,
  libraryChunkSize,
  libraryCounts,
  libraryRevision,
  type LibraryTuple,
} from "../src/library/browse.ts";

type Summary = {
  id: string;
  kind: LibraryKind;
  manufacturer: string;
  model: string;
  slug: string;
};
const read = (path = "") =>
  browseLibrary(new URL("https://test.invalid/api/library/" + path));
const list = async (query = "") =>
  (await read("?" + query)) as { count: number; results: Summary[] };
const detail = async (id: string) =>
  (await read(id + "/")) as Summary & { yaml: string };
const sha = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");

test("The offline library contains precisely the pinned 20,051 Git blobs and no images", () => {
  const root = new URL("../library-data/", import.meta.url);
  const file = (name: string) => readFileSync(new URL(name, root));
  const meta = JSON.parse(file("manifest.json").toString("utf8"));
  assert.equal(meta.revision, libraryRevision);
  assert.equal(meta.license, "CC0-1.0");
  assert.deepEqual(meta.counts, libraryCounts);
  assert.equal(meta.chunkSize, libraryChunkSize);
  const packed = file("index.json.gz");
  assert.equal(sha(packed), meta.indexSha256);
  const index: LibraryTuple[] = JSON.parse(gunzipSync(packed).toString("utf8"));
  assert.equal(index.length, 20051);
  const files = ["manifest.json", "index.json.gz"];
  const blobs: string[] = [];
  for (let i = 0; i < meta.chunkSha256.length; i++) {
    const name = "chunk-" + i + ".json.gz";
    files.push(name);
    const chunk = file(name);
    assert.equal(sha(chunk), meta.chunkSha256[i]);
    const values: string[] = JSON.parse(gunzipSync(chunk).toString("utf8"));
    assert.equal(
      values.length,
      Math.min(libraryChunkSize, index.length - i * libraryChunkSize),
    );
    for (const yaml of values) {
      const hash = createHash("sha1")
        .update("blob " + Buffer.byteLength(yaml) + "\0")
        .update(yaml)
        .digest("hex");
      blobs.push(index[blobs.length][0] + ":" + hash);
    }
  }
  assert.deepEqual(readdirSync(root).sort(), files.sort());
  assert.equal(blobs.length, index.length);
  // Independently derived from docs/inventory/library.jsonl by pairing the
  // truncated SHA-256 of each YAML path with its original Git blob ID.
  assert.equal(
    sha(blobs.sort().join("\n")),
    "2768fe437257867e050dbc684193171c40c307daebb53dd88fcc963742aef24b",
  );
});

test("Browse counts are untruncated, results are capped, and search is case-insensitive", async () => {
  const page = await list();
  assert.equal(page.count, 17758);
  assert.equal(page.results.length, 25);
  assert.equal((await list("limit=1000")).results.length, 50);
  const result = await list("q=BASE%202n%20ip&limit=1");
  const record = result.results[0];
  assert.deepEqual(record, {
    id: sha("device-types/2N/2n-ip-base.yaml").slice(0, 32),
    kind: "device-types",
    manufacturer: "2N",
    model: "2N IP Base",
    slug: "2n-2n-ip-base",
  });
  record.model = "changed";
  assert.equal((await detail(record.id)).model, "2N IP Base");
  assert.deepEqual(await list("q=zzzz-unavailable-model-zzzz"), {
    count: 0,
    results: [],
  });
});

test("All four library kinds return importable YAML with matching identity and stable keys", async () => {
  for (const [kind, count] of Object.entries(libraryCounts)) {
    const page = await list("kind=" + kind + "&limit=1");
    assert.equal(page.count, count);
    const summary = page.results[0];
    assert.equal(summary.kind, kind);
    assert.match(summary.id, /^[0-9a-f]{32}$/);
    assert.equal(typeof summary.slug, "string");
    const { yaml, ...record } = await detail(summary.id);
    assert.deepEqual(record, summary);
    const [row] = parseLibrary(yaml, summary.kind);
    assert.equal(String(row.manufacturer), summary.manufacturer);
    assert.equal(String(row.model ?? row.name), summary.model);
    assert.equal(String(row.slug ?? ""), summary.slug);
  }
});

test("Library rejects invalid filters and file-shaped paths without returning internal details", async () => {
  for (const query of [
    "kind=__proto__",
    "kind=constructor",
    "kind=other",
    "limit=0",
    "limit=1.5",
    "limit=-1",
    "q=" + "a".repeat(201),
  ])
    await assert.rejects(list(query), { status: 400 });
  for (const path of [
    "..%2Fmanifest.json/",
    "%2e%2e%5c.env/",
    "chunk-0.json.gz/",
    "a/b/",
    "0".repeat(32) + "/",
    "A".repeat(32) + "/",
    "f".repeat(31) + "/",
  ])
    await assert.rejects(read(path), {
      status: 404,
      body: { detail: "Not found." },
    });
});
