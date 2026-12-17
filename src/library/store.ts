import { createHash } from "node:crypto";
import { createGunzip } from "node:zlib";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { extract } from "tar-stream";
import type { Pool, PoolClient } from "pg";
import { parseLibrary } from "./index.ts";
import { imageExtension, repositoryPath } from "./repository.ts";

export interface Job {
  name: string;
  status: "loading" | "complete" | "failed";
  definitions: number;
  images: number;
  error?: string;
}
const MiB = 1024 * 1024;
const limit = 1450 * MiB;
const decoder = new TextDecoder("utf8", { fatal: true });
export function repoName(name: unknown) {
  if (
    typeof name !== "string" ||
    !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d._-]{1,100}$/i.test(name) ||
    name.split("/")[1].startsWith(".")
  )
    throw Error("Use owner/repository.");
  return name.toLowerCase();
}
export function repoRevision(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,119}$/.test(value) ||
    value.includes("..") ||
    value.includes("//") ||
    value.endsWith("/")
  )
    throw Error("Invalid revision.");
  return value;
}
export function catalogEntry(path: string, data: Buffer) {
  const [folder, vendor, file] = repositoryPath(path).split("/");
  const digest = createHash("sha256").update(data).digest("hex");
  if (folder === "device-types") {
    if (data.length > 2 * MiB) throw Error("Definition too large.");
    const rows = parseLibrary(decoder.decode(data));
    const [row] = rows;
    if (rows.length !== 1 || !row.manufacturer || !row.slug || !row.model)
      throw Error("Expected one device type.");
    return {
      path,
      digest,
      manufacturer: String(row.manufacturer),
      model: String(row.model),
      slug: String(row.slug),
      lookup: (vendor + "/" + row.slug).toLowerCase(),
      mime: null,
    };
  }
  const type = imageExtension(data);
  const match = /^(.+)\.(front|rear)\.[^.]+$/i.exec(file);
  return {
    path,
    digest,
    manufacturer: null,
    model: null,
    slug: null,
    lookup: match
      ? (vendor + "/" + match[1] + "/" + match[2]).toLowerCase()
      : null,
    mime: "image/" + (type === "jpg" ? "jpeg" : type),
  };
}
// No extraction to disk, symbolic links or control over destination filenames.
// Bound the expanded stream too, including ignored files from a source repository.
function bound(bytes: number) {
  let seen = 0;
  return new Transform({
    transform(chunk, _, callback) {
      seen += chunk.length;
      if (seen > bytes) callback(Error("Archive limit exceeded."));
      else callback(null, chunk);
    },
  });
}
export async function readArchive(
  input: Readable,
  gz: boolean,
  insert: (path: string, payload: Buffer) => Promise<void>,
) {
  const unpack = extract();
  let count = 0,
    total = 0;
  const names = new Set<string>();
  const flush = async () => {
    for await (const entry of unpack) {
      const { name, size = 0, type } = entry.header;
      if (++count > 65000) throw Error("Too many entries.");
      const path = name.slice(name.indexOf("/") + 1);
      if (
        type === "directory" ||
        !/^(device-types|elevation-images)\//.test(path) ||
        !/\.(png|jpe?g|webp|ya?ml)$/i.test(path)
      ) {
        entry.resume();
        continue;
      }
      if (
        type !== "file" ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > 16 * MiB ||
        total + size > limit
      )
        throw Error("Invalid repository entry.");
      total += size;
      repositoryPath(path);
      const key = path.toLowerCase();
      if (names.has(key)) throw Error("Duplicate repository path.");
      names.add(key);
      const parts: Buffer[] = [];
      for await (const chunk of entry) {
        if (!Buffer.isBuffer(chunk)) throw Error("Invalid stream.");
        parts.push(chunk);
      }
      const data = Buffer.concat(parts);
      if (data.length !== size) throw Error("Truncated file.");
      await insert(path, data);
    }
  };
  await Promise.all([
    flush().catch((error) => {
      unpack.destroy(error);
      throw error;
    }),
    gz
      ? pipeline(
          input,
          bound(2 * limit),
          createGunzip(),
          bound(2 * limit),
          unpack,
        )
      : pipeline(input, bound(2 * limit), unpack),
  ]);
}
async function save(
  client: PoolClient,
  path: string,
  bytes: Buffer,
  job: Job,
  existing: Map<string, number>,
) {
  const f = catalogEntry(path, bytes);
  await client.query(
    "INSERT INTO infralynx.repository_blobs (digest,payload) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [f.digest, bytes],
  );
  await client.query(
    "INSERT INTO infralynx.repository_files(repo,path,digest,manufacturer,model,slug,lookup,mime,id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::integer,nextval('infralynx.repository_files_id_seq')))",
    [
      job.name,
      f.path,
      f.digest,
      f.manufacturer,
      f.model,
      f.slug,
      f.lookup,
      f.mime,
      f.slug ? existing.get(f.slug) : null,
    ],
  );
  if (f.mime) job.images++;
  else job.definitions++;
  if (import.meta.main && (job.definitions + job.images) % 1000 === 0)
    console.log(job.definitions, "definitions,", job.images, "images");
}
export async function synchronize(
  pool: Pool,
  job: Job,
  revision: string,
  archive?: Readable,
  expected?: [number, number],
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lock = await client.query(
      "SELECT pg_try_advisory_xact_lock(96845113) AS acquired",
    );
    if (!lock.rows[0].acquired) throw Error("A sync is already active.");
    const exists = await client.query(
      "SELECT 1 FROM infralynx.repositories WHERE name=$1",
      [job.name],
    );
    if (!exists.rowCount)
      await client.query(
        "INSERT INTO infralynx.repositories(name,revision) VALUES($1,$2)",
        [job.name, revision],
      );
    const previous = await client.query<{ slug: string; id: number }>(
      "SELECT slug,id FROM infralynx.repository_files WHERE repo=$1 AND slug IS NOT NULL",
      [job.name],
    );
    const existing = new Map(previous.rows.map((r) => [r.slug, r.id]));
    await client.query("DELETE FROM infralynx.repository_files WHERE repo=$1", [
      job.name,
    ]);
    let source = archive;
    if (!source) {
      const response = await fetch(
        "https://codeload.github.com/" +
          repoName(job.name) +
          "/tar.gz/" +
          repoRevision(revision),
        { redirect: "error", signal: AbortSignal.timeout(1800000) },
      );
      if (!response.ok || !response.body)
        throw Error("GitHub download failed.");
      source = Readable.from(
        response.body as unknown as AsyncIterable<Uint8Array>,
      );
    }
    await readArchive(source, !archive, (path, bytes) =>
      save(client, path, bytes, job, existing),
    );
    if (
      !job.definitions ||
      (expected &&
        (job.definitions !== expected[0] || job.images !== expected[1]))
    )
      throw Error("Incomplete repository.");
    const linked = await client.query(
      `WITH pairs AS (
    SELECT d.id, front.id AS front_id, rear.id AS rear_id FROM infralynx.repository_files d
    LEFT JOIN infralynx.repository_files front ON front.repo=d.repo AND front.lookup=d.lookup||'/front'
    LEFT JOIN infralynx.repository_files rear ON rear.repo=d.repo AND rear.lookup=d.lookup||'/rear'
    WHERE d.repo=$1 AND d.slug IS NOT NULL AND (front.id IS NOT NULL OR rear.id IS NOT NULL)
   ) UPDATE infralynx.repository_files f SET front_id=p.front_id,rear_id=p.rear_id FROM pairs p WHERE f.id=p.id
   RETURNING f.front_id,f.rear_id`,
      [job.name],
    );
    const hits = linked.rows.reduce(
      (n, r) => n + Number(Boolean(r.front_id)) + Number(Boolean(r.rear_id)),
      0,
    );
    await client.query(
      "DELETE FROM infralynx.repository_blobs b WHERE NOT EXISTS(SELECT 1 FROM infralynx.repository_files f WHERE f.digest=b.digest)",
    );
    const usage = await client.query(
      "SELECT sum(octet_length(payload)) AS used FROM infralynx.repository_blobs",
    );
    if (Number(usage.rows[0].used) > limit)
      throw Error("Combined library exceeds storage budget.");
    await client.query(
      "UPDATE infralynx.repositories SET revision=$2,updated=now(),definitions=$3,images=$4,linked=$5 WHERE name=$1",
      [job.name, revision, job.definitions, job.images, hits],
    );
    await client.query("COMMIT");
    job.status = "complete";
    if (import.meta.main)
      console.log({
        definitions: job.definitions,
        images: job.images,
        linked: hits,
        bytes: usage.rows[0].used,
      });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
