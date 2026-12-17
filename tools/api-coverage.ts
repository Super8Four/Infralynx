// Offline route audit. There is no network listener, session store or database connection.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import Fastify from "fastify";
import type { Pool } from "pg";
import { branches } from "../src/branches.ts";
import { api } from "../src/api.ts";
import { ApiError, catalog, object } from "../src/catalog.ts";
import { openapi } from "../src/openapi.ts";

const source = ".upstream/netbox/contrib/openapi.json";
const output = "docs/inventory/api-coverage.json";
const read = (file: string) =>
  readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const upstreamText = read(source);
const hash = sha256(upstreamText);
assert.equal(
  hash,
  "5758103b8978b69950fac33986bd5a52b069efe52474b7c91674064dfe50f2fd",
  "Unexpected NetBox schema. Review the pin before regenerating.",
);
const upstream: unknown = JSON.parse(upstreamText);
assert(
  object(upstream) &&
    object(upstream.info) &&
    upstream.info.version === "4.7.7",
);
const origin = "https://offline.invalid";
const local = openapi(origin);
const methods = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
] as const;
type Method = (typeof methods)[number];
interface Entry {
  method: Method;
  path: string;
  operationId: string;
  queries: string[];
  requestTypes: string[];
}
function index(schema: unknown) {
  assert(object(schema) && object(schema.paths));
  const entries = new Map<string, Entry>();
  for (const [path, operations] of Object.entries(schema.paths)) {
    assert(object(operations));
    for (const method of methods) {
      const op = operations[method.toLowerCase()];
      if (!op) continue;
      assert(object(op) && typeof op.operationId === "string");
      const params = [operations.parameters, op.parameters].flatMap((p) =>
        Array.isArray(p) ? p : [],
      );
      const queries = params
        .filter((p) => object(p) && p.in === "query")
        .map((p) => String(p.name));
      const requestTypes =
        object(op.requestBody) && object(op.requestBody.content)
          ? Object.keys(op.requestBody.content).sort()
          : [];
      const key = method + " " + path.replace(/\{[^/{}]+\}/g, "{}");
      assert(!entries.has(key), "Duplicate normalized operation " + key);
      entries.set(key, {
        method,
        path,
        operationId: op.operationId,
        queries,
        requestTypes,
      });
    }
  }
  return entries;
}
const baseline = index(upstream);
const published = index(local);
const bootstrap = read("src/main.ts");
assert(
  /app\.all\(\s*["']\/api\/\*["']/.test(bootstrap) &&
    /\bapi\(\s*pool,\s*user,\s*req,\s*reply,\s*url\b/.test(bootstrap),
);
// Explicit Fastify registrations take precedence over the /api/* dispatcher.
// Keep them out of the synthetic inventory requests, including settings writes.
const explicit = new Set<string>();
for (const match of bootstrap.matchAll(
  /app\.(get|post|patch|put|delete|options|head)\(\s*["']([^"']+)["']/g,
)) {
  const method = match[1].toUpperCase();
  explicit.add(method + " " + match[2]);
  if (method === "GET") explicit.add("HEAD " + match[2]);
}
// Settings and preferences are served inside the Fastify wildcard before api().
// Derive their static evidence from the branch, read guard, handler and Allow list.
const inline = new Set<string>();
const compact = bootstrap.replace(/\s+/g, " ");
for (const path of ["/api/preferences/", "/api/settings/"]) {
  const index = compact.lastIndexOf('url.pathname === "' + path + '"');
  if (index < 0) continue;
  const branch = compact
    .slice(index)
    .split(/(?:const settings = await|return withPolicy)/)[0];
  const allow = branch
    .match(/\.header\(\s*"Allow",\s*"([^"]+)"/)?.[1]
    .split(/,\s*/);
  if (!allow) continue;
  assert(
    /const read = req.method === "GET" \|\| req.method === "HEAD"/.test(
      compact,
    ),
  );
  for (const method of allow) {
    if (method === "PATCH")
      assert(/req.method === "PATCH"\) return updateSettings\(/.test(branch));
    else
      assert(
        (method === "GET" || method === "HEAD") &&
          /if\s*\(!?read\)/.test(branch),
      );
    inline.add(method + " " + path);
  }
}
const noStorage: Pick<Pool, "connect" | "query"> = {
  connect: () => {
    throw transaction;
  },
  query: () => {
    throw query;
  },
};
const transaction = Symbol("transaction"),
  query = Symbol("query");
const libraryId = sha256(
  "device-types/Eaton/Tripp-Lite-PDUMVR30HVNETLX.yaml",
).slice(0, 32);
const librarySearch =
  "/api/library/?kind=device-types&q=PDUMVR30HVNETLX&limit=25";
const repositories = "/api/library/repositories/";
const outcomes = {
  transaction:
    "The API dispatcher requested an inventory transaction. Execution stopped before a connection.",
  query:
    "A computed handler requested a SQL query. Execution stopped before a connection.",
  returned:
    "The dispatcher returned an in-memory result. No response payload is retained.",
  library:
    "The dispatcher resolved the bundled Eaton definition by search or stable ID. No YAML is retained.",
  repositoryRejected:
    "The repository sync handler rejected a deliberately invalid name and revision with HTTP 400. No sync was started.",
  registered:
    "Static Fastify registration in src/main.ts, including automatic HEAD for GET. No handler invoked.",
  inline:
    "Static path and method branch in src/main.ts before inventory dispatch. No handler invoked.",
  notFound: "Dispatcher returned 404 for the synthetic request.",
  methodDenied: "Dispatcher returned 405 for the synthetic request.",
};
type Probe = keyof typeof outcomes;
const app = Fastify({ logger: false });
app.all("/api/*", async (req, reply) => {
  let result: Probe;
  try {
    const data: unknown = req.url.startsWith("/api/plugins/branching/")
      ? await branches(
          noStorage as Pool,
          { username: "offline", write: true },
          req.method,
          new URL(req.url, origin),
          req.body,
        )
      : await api(
          noStorage as Pool,
          { username: "offline", write: true },
          req,
          reply,
          new URL(req.url, origin),
        );
    if (
      req.url === librarySearch ||
      req.url === "/api/library/" + libraryId + "/"
    ) {
      assert(object(data));
      if (req.url === librarySearch) {
        assert(
          Array.isArray(data.results) &&
            data.results.some(
              (entry) => object(entry) && entry.id === libraryId,
            ),
        );
      } else {
        assert(
          data.id === libraryId &&
            typeof data.yaml === "string" &&
            data.yaml.includes("PDUMVR30HVNETLX"),
        );
      }
      result = "library";
    } else result = "returned";
  } catch (error) {
    if (error === transaction) result = "transaction";
    else if (error === query) result = "query";
    else if (
      req.method === "POST" &&
      req.url === repositories &&
      error instanceof ApiError &&
      error.status === 400
    )
      result = "repositoryRejected";
    else if (error instanceof ApiError && error.status === 404)
      result = "notFound";
    else if (error instanceof ApiError && error.status === 405)
      result = "methodDenied";
    else throw error;
  }
  return reply.header("x-coverage", result).code(204).send();
});
const fixture: Record<string, Record<string, unknown>> = {
  "device-types": {
    model: "Sample",
    slug: "sample",
    u_height: 1,
    is_full_depth: true,
  },
  "module-types": { model: "Sample" },
  "rack-types": {
    model: "Sample",
    slug: "sample",
    form_factor: "4-post-frame",
    width: 19,
    u_height: 42,
    starting_unit: 1,
  },
  "module-bay-types": { name: "Sample", slug: "sample" },
};
async function dispatch({ method, path }: Entry): Promise<Probe> {
  if (explicit.has(method + " " + path)) return "registered";
  if (inline.has(method + " " + path)) return "inline";
  assert(path.startsWith("/api/"), "Missing Fastify route " + path);
  let url =
    path === "/api/library/"
      ? librarySearch
      : path === "/api/library/{id}/"
        ? "/api/library/" + libraryId + "/"
        : path.replace(/\{[^/{}]+\}/g, "1");
  if (
    path === repositories + "definitions/" ||
    path === repositories + "archive/"
  )
    url += "?name=offline%2Ffixture";
  let body: unknown;
  if (path.endsWith("/import/") && method === "POST")
    body = {
      dry_run: true,
      yaml: JSON.stringify({
        manufacturer: "Example",
        ...fixture[path.split("/")[3]],
      }),
    };
  else if (
    method === "POST" ||
    method === "PUT" ||
    method === "PATCH" ||
    method === "DELETE"
  )
    body = path.endsWith("}/") || method === "POST" ? {} : [{ id: 1 }];
  if (path.startsWith("/api/plugins/branching/") && method === "POST")
    body = path.endsWith("/branches/")
      ? { name: "offline" }
      : { commit: false };
  if (path === "/api/extras/dashboard/" && method === "PUT")
    body = { layout: ["Address space"], config: { name: "Offline" } };
  // Only probe input rejection. A valid sync would attempt a public download.
  if (path === repositories && method === "POST")
    body = { name: "invalid repository", revision: ".." };
  const res = await app.inject({
    method,
    url,
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          payload: JSON.stringify(body),
        }),
  });
  const result = res.headers["x-coverage"];
  if (path === repositories && method === "POST")
    assert.equal(result, "repositoryRejected", "Repository sync validation");
  assert(
    typeof result === "string" && Object.hasOwn(outcomes, result),
    "Unclassified handler result for " + method + " " + path,
  );
  return result as Probe;
}
async function compare(key: string) {
  const source = baseline.get(key),
    target = published.get(key);
  const candidate = target ?? source;
  assert(candidate);
  const dispatchResult = await dispatch(candidate);
  const routed =
    dispatchResult !== "notFound" && dispatchResult !== "methodDenied";
  const classification = source
    ? routed
      ? target
        ? "matched"
        : "routed-undocumented"
      : target
        ? "documented-unreachable"
        : "missing"
    : routed
      ? "local-only"
      : "documented-unreachable";
  const queryGaps =
    source && target
      ? source.queries.filter((name) => !target.queries.includes(name)).length
      : undefined;
  const formatGaps =
    source && target
      ? source.requestTypes.filter(
          (type) => !target.requestTypes.includes(type),
        )
      : [];
  return {
    key,
    classification,
    dispatch: dispatchResult,
    netbox: source && { path: source.path, operationId: source.operationId },
    infralynx: target && { path: target.path, operationId: target.operationId },
    ...(queryGaps ? { queryNamesAbsentFromLocalSchema: queryGaps } : {}),
    ...(formatGaps.length
      ? { requestMediaAbsentFromLocalSchema: formatGaps }
      : {}),
  };
}
const rows: Awaited<ReturnType<typeof compare>>[] = [];
try {
  for (const key of [
    ...new Set([...baseline.keys(), ...published.keys()]),
  ].sort())
    rows.push(await compare(key));
} finally {
  await app.close();
}
function totals(set: typeof rows) {
  const matched = set.filter((r) => r.classification === "matched").length;
  const netbox = set.filter((r) => r.netbox).length;
  const documented = set.filter((r) => r.infralynx).length;
  return {
    netbox,
    documented,
    matched,
    unmatchedNetBox: netbox - matched,
    localOnly: set.filter((r) => r.classification === "local-only").length,
    routedUndocumented: set.filter(
      (r) => r.classification === "routed-undocumented",
    ).length,
    documentedUnreachable: set.filter(
      (r) => r.classification === "documented-unreachable",
    ).length,
  };
}
const apiRows = rows.filter((row) => row.key.includes(" /api/"));
const core = apiRows.filter(
  (r) => !r.key.startsWith("HEAD ") && !r.key.startsWith("OPTIONS "),
);
const categories = [...new Set(apiRows.map((r) => r.key.split("/")[2]))].sort();
const summary = {
  catalogCollections: catalog.length,
  netboxPathCount: new Set([...baseline.values()].map((v) => v.path)).size,
  localPathCount: Object.keys(local.paths).length,
  all: totals(rows),
  api: totals(apiRows),
  apiExcludingHeadAndOptions: totals(core),
  byMethod: Object.fromEntries(
    methods
      .filter((m) => rows.some((r) => r.key.startsWith(m + " ")))
      .map((m) => [m, totals(rows.filter((r) => r.key.startsWith(m + " ")))]),
  ),
  apiExcludingHeadAndOptionsByFirstSegment: Object.fromEntries(
    categories.map((c) => [
      c || "(root)",
      totals(core.filter((r) => r.key.split("/")[2] === c)),
    ]),
  ),
  matchedWithQueryDocumentationDifferences: rows.filter(
    (r) => r.classification === "matched" && r.queryNamesAbsentFromLocalSchema,
  ).length,
  matchedWithRequestMediaDifferences: rows.filter(
    (r) =>
      r.classification === "matched" && r.requestMediaAbsentFromLocalSchema,
  ).length,
};
const report = {
  baseline: {
    file: source,
    release: "4.7.7",
    revision: "7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e",
    sha256LF: hash,
  },
  comparison:
    "Union of both OpenAPI operation sets. Match HTTP method and case-sensitive path, replacing each brace-delimited parameter with {}. Preserve trailing slashes. Match requires a local declaration and dispatch evidence.",
  limits:
    "In-memory dispatcher only. A synthetic write-capable actor bypasses HTTP authentication. No SQL, application transaction, data mutation, network listener or deployed responses. Query and media counts describe declarations only. No conclusion about behavior, validation, permissions, response contracts or full API parity.",
  outcomes,
  summary,
  operations: rows,
};
const text = JSON.stringify(report, null, 2) + "\n";
if (process.argv.includes("--check"))
  assert(
    read(output) === text,
    "Regenerate " + output + " using node tools/api-coverage.ts",
  );
else writeFileSync(output, text);
console.log(JSON.stringify(summary, null, 2));
if (summary.all.documentedUnreachable || summary.all.routedUndocumented)
  process.exitCode = 1;
