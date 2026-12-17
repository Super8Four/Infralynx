/** Generate a portable read-only archive directly from the pinned Git objects. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import {
  libraryChunkSize,
  libraryCounts,
  libraryRevision,
  type LibraryTuple,
} from "../src/library/browse.ts";
import { parseLibrary, type LibraryKind } from "../src/library/index.ts";

const root = resolve(import.meta.dirname, "..");
const cwd = join(root, ".upstream/devicetype-library");
const out = join(root, "library-data");
const git = (args: string[], input?: string) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    cwd,
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
const digest = (value: Buffer | string) =>
  createHash("sha256").update(value).digest("hex");
const kinds = Object.keys(libraryCounts) as LibraryKind[];
const count = Object.values(libraryCounts).reduce((sum, n) => sum + n, 0);
const revision = git(["rev-parse", "HEAD"]).toString("utf8").trim();
if (revision !== libraryRevision)
  throw Error("Expected device library revision " + libraryRevision);

const entries = git(["ls-tree", "-rz", "--full-tree", revision, "--", ...kinds])
  .toString("utf8")
  .split("\0")
  .filter((line) => /\.ya?ml$/i.test(line))
  .map((line) => {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\r\n\t]+)$/.exec(
      line,
    );
    if (!match) throw Error("Unexpected file type in the definition tree.");
    const [, hash, path] = match;
    const kind = path.split("/")[0] as LibraryKind;
    if (!Object.hasOwn(libraryCounts, kind))
      throw Error("Unexpected library kind.");
    return { hash, path, kind };
  });
for (const kind of kinds)
  if (entries.filter((e) => e.kind === kind).length !== libraryCounts[kind])
    throw Error("Unexpected file count in " + kind);

const batch = git(
  ["cat-file", "--batch"],
  entries.map((e) => e.hash + "\n").join(""),
);
let cursor = 0;
const seen = new Set<string>();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const records = entries.map(({ hash, path, kind }) => {
  const lf = batch.indexOf(10, cursor);
  const header = batch.toString("ascii", cursor, lf).split(" ");
  const length = Number(header[2]);
  if (
    lf < 0 ||
    header[0] !== hash ||
    header[1] !== "blob" ||
    !Number.isSafeInteger(length) ||
    length < 1 ||
    length > 65536
  )
    throw Error("Invalid Git batch header for " + path);
  const bytes = batch.subarray(lf + 1, lf + 1 + length);
  cursor = lf + 1 + length;
  const actual = createHash("sha1")
    .update("blob " + length + "\0")
    .update(bytes)
    .digest("hex");
  if (batch[cursor++] !== 10 || actual !== hash)
    throw Error("Corrupt library blob " + path);
  const yaml = decoder.decode(bytes);
  const rows = parseLibrary(yaml, kind);
  if (rows.length !== 1) throw Error("Expected one definition in " + path);
  const { manufacturer, model, name, slug } = rows[0];
  const title = kind === "module-bay-types" ? name : model;
  if (!manufacturer || !title)
    throw Error("Missing definition identity in " + path);
  const id = digest(path).slice(0, 32);
  if (seen.has(id)) throw Error("Library ID collision.");
  seen.add(id);
  const row: LibraryTuple = [
    id,
    kind,
    String(manufacturer),
    String(title),
    String(slug ?? ""),
  ];
  return {
    row,
    yaml,
    key: [kind, manufacturer, title, id].join("\0").toLowerCase(),
  };
});
if (cursor !== batch.length || records.length !== count)
  throw Error("Incomplete definition batch.");
records.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const temp = mkdtempDisposableSync(join(root, ".library-build-"));
try {
  let compressed = 0;
  function pack(file: string, value: unknown) {
    const bytes = gzipSync(JSON.stringify(value), { level: 9 });
    writeFileSync(join(temp.path, file), bytes);
    compressed += bytes.length;
    return digest(bytes);
  }
  const index = pack(
    "index.json.gz",
    records.map((item) => item.row),
  );
  const chunks: string[] = [];
  for (let i = 0; i < count; i += libraryChunkSize)
    chunks.push(
      pack(
        "chunk-" + chunks.length + ".json.gz",
        records.slice(i, i + libraryChunkSize).map((item) => item.yaml),
      ),
    );
  const manifest = {
    format: 1,
    source: "https://github.com/netbox-community/devicetype-library",
    revision,
    license: "CC0-1.0",
    licenseFile: "licenses/devicetype-library-CC0.txt",
    attribution: "NetBox Device Type Library contributors",
    idAlgorithm:
      "First 32 lowercase hex digits of SHA-256 of the UTF-8 Git path",
    counts: libraryCounts,
    chunkSize: libraryChunkSize,
    indexSha256: index,
    chunkSha256: chunks,
  };
  writeFileSync(
    join(temp.path, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  mkdirSync(out, { recursive: true });
  const files = readdirSync(temp.path);
  if (
    lstatSync(out).isSymbolicLink() ||
    readdirSync(out).some(
      (f) => !files.includes(f) || !lstatSync(join(out, f)).isFile(),
    )
  )
    throw Error(
      "Expected library-data to contain only regular generated files.",
    );
  // Install the manifest last. A partial copy cannot silently return mismatched files.
  for (const file of [
    ...files.filter((f) => f !== "manifest.json"),
    "manifest.json",
  ])
    renameSync(join(temp.path, file), join(out, file));
  console.log(
    JSON.stringify({
      revision,
      count,
      chunks: chunks.length,
      compressed,
      indexSha256: index,
    }),
  );
} finally {
  temp.remove();
}
