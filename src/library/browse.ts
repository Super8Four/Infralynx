import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { ApiError, invalid, object } from "../catalog.ts";
import type { LibraryKind } from "./index.ts";

export const libraryRevision = "bdb50c3783d392308ebba5384b179e4ec15dc523";
export const libraryCounts = {
  "device-types": 17758,
  "module-types": 2132,
  "rack-types": 155,
  "module-bay-types": 6,
} as const satisfies Record<LibraryKind, number>;
export const libraryChunkSize = 256;
export type LibraryTuple = [
  id: string,
  kind: LibraryKind,
  manufacturer: string,
  model: string,
  slug: string,
];

const base = new URL("../../library-data/", import.meta.url);
const unzip = promisify(gunzip);
const total = Object.values(libraryCounts).reduce((n, m) => n + m, 0);
const isHash = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const isKind = (v: unknown): v is LibraryKind =>
  typeof v === "string" && Object.hasOwn(libraryCounts, v);

// File names are internal constants or an ordinal computed from the validated
// index order. Never resolve a request path, query string or manifest-supplied filename.
async function bytes(name: string, max: number) {
  const path = new URL(name, base);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > max) throw Error("Invalid library file");
  return readFile(path);
}
async function unpack(name: string, hash: string): Promise<unknown> {
  const compressed = await bytes(name, 4 * 1024 * 1024);
  if (createHash("sha256").update(compressed).digest("hex") !== hash)
    throw Error("Library checksum mismatch");
  const raw = await unzip(compressed, { maxOutputLength: 8 * 1024 * 1024 });
  return JSON.parse(raw.toString("utf8"));
}
function identity([id, kind, manufacturer, model, slug]: LibraryTuple) {
  return { id, kind, manufacturer, model, slug };
}
function isTuple(v: unknown): v is LibraryTuple {
  return (
    Array.isArray(v) &&
    v.length === 5 &&
    v.every((field) => typeof field === "string") &&
    /^[a-f0-9]{32}$/.test(v[0]) &&
    isKind(v[1]) &&
    !!v[2] &&
    !!v[3]
  );
}
async function index() {
  if (!(await lstat(base)).isDirectory()) throw Error("Invalid library root");
  const meta: unknown = JSON.parse(
    (await bytes("manifest.json", 32768)).toString("utf8"),
  );
  if (
    !object(meta) ||
    meta.format !== 1 ||
    meta.revision !== libraryRevision ||
    meta.chunkSize !== libraryChunkSize ||
    !isHash(meta.indexSha256) ||
    !Array.isArray(meta.chunkSha256) ||
    meta.chunkSha256.length !== Math.ceil(total / libraryChunkSize) ||
    !meta.chunkSha256.every(isHash)
  )
    throw Error("Invalid library manifest");
  const rows = await unpack("index.json.gz", meta.indexSha256);
  if (!Array.isArray(rows) || rows.length !== total || !rows.every(isTuple))
    throw Error("Invalid library index");
  const positions = new Map(rows.map((r, i) => [r[0], i]));
  if (positions.size !== total) throw Error("Duplicate library IDs");
  for (const [kind, count] of Object.entries(libraryCounts)) {
    if (rows.filter((r) => r[1] === kind).length !== count)
      throw Error("Incomplete library index");
  }
  const search = rows.map(([, , manufacturer, model, slug]) =>
    [manufacturer, model, slug].join(" ").toLowerCase(),
  );
  return { rows, positions, search, hashes: meta.chunkSha256 };
}
let pending: ReturnType<typeof index> | undefined;
function unavailable(): never {
  throw new ApiError(503, { detail: "Device library data is unavailable." });
}
function missing(): never {
  throw new ApiError(404, { detail: "Not found." });
}
async function load() {
  pending ??= index().catch(() => {
    pending = undefined;
    return unavailable();
  });
  return pending;
}
async function definition(id: string) {
  const { rows, positions, hashes } = await load();
  const pos = positions.get(id);
  if (pos === undefined) return missing();
  const chunk = Math.floor(pos / libraryChunkSize);
  try {
    const values = await unpack("chunk-" + chunk + ".json.gz", hashes[chunk]);
    if (
      !Array.isArray(values) ||
      values.length !==
        Math.min(libraryChunkSize, total - chunk * libraryChunkSize)
    )
      return unavailable();
    const yaml = values[pos % libraryChunkSize];
    if (typeof yaml !== "string" || !yaml) return unavailable();
    return { ...identity(rows[pos]), yaml };
  } catch {
    return unavailable();
  }
}

/** Called only after the application has authenticated a GET request. */
export async function browseLibrary(url: URL): Promise<unknown> {
  const path = /^\/api\/library\/(?:([a-f0-9]{32})\/)?$/.exec(url.pathname);
  if (!path) return missing();
  if (path[1]) return definition(path[1]);
  const param = (name: string) => url.searchParams.getAll(name).at(-1);
  const kind = param("kind") ?? "device-types";
  if (!isKind(kind)) invalid("kind", "Unknown library definition kind.");
  const q = param("q") ?? "";
  if (q.length > 200) invalid("q", "Use at most 200 characters.");
  const terms = [
    ...new Set(q.toLowerCase().trim().split(/\s+/).filter(Boolean)),
  ];
  const size = param("limit") ?? "25";
  if (
    !/^\d+$/.test(size) ||
    !Number.isSafeInteger(Number(size)) ||
    Number(size) < 1
  )
    invalid("limit", "Enter a positive integer.");
  const limit = Math.min(Number(size), 50);
  const { rows, search } = await load();
  const results: ReturnType<typeof identity>[] = [];
  let count = 0;
  for (const [i, row] of rows.entries()) {
    if (row[1] !== kind || !terms.every((term) => search[i].includes(term)))
      continue;
    count++;
    if (results.length < limit) results.push(identity(row));
  }
  return { count, results };
}
