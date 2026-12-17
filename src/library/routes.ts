import { createGzip } from "node:zlib";
import { pack } from "tar-stream";
import { pipeline } from "node:stream/promises";
import type { FastifyReply } from "fastify";
import type { Pool } from "pg";
import { ApiError, object, positiveId } from "../catalog.ts";
import { repoName, repoRevision, synchronize, type Job } from "./store.ts";

let current: Job | null = null;
const missing = () =>
  new ApiError(404, { detail: "Repository item not found." });
const invalid = () =>
  new ApiError(400, { detail: "Provide owner/repo and a valid revision." });
const columns =
  "id,manufacturer,model,slug,(front_id IS NOT NULL) AS front,(rear_id IS NOT NULL) AS rear";
export async function definition(pool: Pool, id: number) {
  const result = await pool.query(
    "SELECT " +
      columns +
      ",convert_from(payload,'UTF8') AS yaml FROM infralynx.repository_files JOIN infralynx.repository_blobs USING(digest) WHERE id=$1 AND slug IS NOT NULL",
    [id],
  );
  if (!result.rowCount) throw missing();
  return result.rows[0] as {
    id: number;
    yaml: string;
    front: boolean;
    rear: boolean;
  };
}

// Read pages of file metadata under one snapshot. Backpressure on each entry
// keeps a complete backup from accumulating in application memory.
async function archive(pool: Pool, name: string, reply: FastifyReply) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const files = await client.query(
      "SELECT path,digest FROM infralynx.repository_files WHERE repo=$1 ORDER BY path",
      [name],
    );
    if (!files.rowCount) throw missing();
    const tar = pack(),
      compressed = createGzip({ level: 1 });
    reply
      .type("application/gzip")
      .header(
        "Content-Disposition",
        'attachment; filename="infralynx-device-library.tar.gz"',
      );
    void pipeline(tar, compressed).catch(() => tar.destroy());
    void (async () => {
      try {
        for (const { path, digest } of files.rows) {
          if (compressed.destroyed) throw Error("Download interrupted.");
          const data = await client.query(
            "SELECT payload FROM infralynx.repository_blobs WHERE digest=$1",
            [digest],
          );
          const payload: Buffer = data.rows[0].payload;
          await new Promise<void>((resolve, reject) =>
            tar.entry(
              {
                name: "library/" + path,
                size: payload.length,
                mode: 0o644,
                mtime: new Date(0),
              },
              payload,
              (error) => (error ? reject(error) : resolve()),
            ),
          );
        }
        tar.finalize();
        await client.query("COMMIT");
      } catch {
        tar.destroy();
        compressed.destroy();
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    })().catch(() => compressed.destroy());
    return compressed;
  } catch (error) {
    await client.query("ROLLBACK");
    client.release();
    throw error;
  }
}

export async function repositoryApi(
  pool: Pool,
  url: URL,
  method: string,
  body: unknown,
  reply: FastifyReply,
) {
  const path = url.pathname.slice("/api/library/repositories/".length);
  if (!path && method === "POST") {
    if (!object(body)) throw invalid();
    let name: string, revision: string;
    try {
      name = repoName(body.name);
      revision = repoRevision(body.revision);
    } catch {
      throw invalid();
    }
    if (current?.status === "loading")
      throw new ApiError(409, {
        detail: "A device library import is already running.",
      });
    const job: Job = { name, status: "loading", definitions: 0, images: 0 };
    current = job;
    void synchronize(pool, job, revision).catch(() => {
      job.status = "failed";
      job.error =
        "Import failed. Check the public repository, revision, supported files and storage limits. Previous catalog retained.";
    });
    reply.code(202);
    return { job };
  }
  if (method !== "GET")
    throw new ApiError(405, { detail: "Method not allowed." });
  if (!path)
    return {
      repositories: (
        await pool.query(
          "SELECT name,revision,definitions,images,linked,updated FROM infralynx.repositories ORDER BY name",
        )
      ).rows,
      job: current,
    };
  if (path === "archive/" || path === "definitions/") {
    let name: string;
    try {
      name = repoName(url.searchParams.get("name"));
    } catch {
      throw invalid();
    }
    if (path === "archive/") return archive(pool, name, reply);
    const q = (url.searchParams.get("q") ?? "").trim();
    if (q.length > 200)
      throw new ApiError(400, {
        detail: "Search is limited to 200 characters.",
      });
    const result = await pool.query(
      "SELECT " +
        columns +
        ",count(*) OVER()::integer AS total FROM infralynx.repository_files WHERE repo=$1 AND slug IS NOT NULL AND position(lower($2) in lower(manufacturer||' '||model||' '||slug))>0 ORDER BY manufacturer,model,id LIMIT 25",
      [name, q],
    );
    return {
      count: result.rows[0]?.total ?? 0,
      results: result.rows.map(({ total: _, ...row }) => row),
    };
  }
  const match = /^definitions\/([1-9]\d*)\/(?:(front|rear)\/)?$/.exec(path);
  if (!match) throw missing();
  const id = positiveId(match[1]);
  if (!match[2]) return definition(pool, id);
  const image = await pool.query(
    `SELECT f.mime,b.payload FROM infralynx.repository_files d JOIN infralynx.repository_files f ON f.id=${match[2] === "front" ? "d.front_id" : "d.rear_id"} JOIN infralynx.repository_blobs b ON b.digest=f.digest WHERE d.id=$1`,
    [id],
  );
  if (!image.rowCount) throw missing();
  reply.type(image.rows[0].mime).header("X-Content-Type-Options", "nosniff");
  return image.rows[0].payload as Buffer;
}
