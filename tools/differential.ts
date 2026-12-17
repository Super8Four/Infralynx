// Run only against dedicated, synthetic installations. Do not follow redirects with credentials.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const collection = "/api/dcim/manufacturers/";
const secretKeys =
  /token|password|secret|cookie|authorization|api[_-]?key|pepper/i;
const writes = process.env.ALLOW_TEST_WRITES === "true";
const slug = `il-${randomUUID()}`;
const fixture = { name: slug, slug, description: "isolated comparison" };
interface Outcome {
  name: string;
  statuses: number[];
  ms: (number | undefined)[];
  bytes: (number | null)[];
  exact: boolean;
  differences: string[];
}
interface Side {
  url: string;
  authorization: string;
  id: number | null;
  cleanup: "none" | "pending" | "unknown" | "deleted" | "unconfirmed";
}
type Manufacturer = {
  id: number;
  slug: string;
  name: string;
  description?: string;
};
type Payload = {
  count?: number;
  results?: Manufacturer[];
  description?: string;
};
interface Result {
  status: number;
  type?: string;
  body?: Payload;
  bytes?: number;
  ms?: number;
  apiVersion?: string | null;
  location?: string | null;
}
type Validator = (result: Result, side: Side) => boolean;
interface Options {
  method?: string;
  body?: unknown;
  anonymous?: boolean;
  valid?: Validator;
}
const outcomes: Outcome[] = [];
const started = Date.now();

function config(prefix: "BASE" | "TARGET"): Side {
  const url = new URL(process.env[`${prefix}_URL`] ?? "");
  assert(
    ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
  );
  const token = process.env[`${prefix}_TOKEN`]?.trim();
  assert(token && !/[\r\n]/.test(token));
  const authorization = /^(?:Bearer|Token) \S+$/i.test(token)
    ? token
    : `Bearer ${token}`;
  return {
    url: url.href.replace(/\/$/, ""),
    authorization,
    id: null,
    cleanup: "none",
  };
}
function sameRecord(value: unknown): value is Manufacturer {
  const item = value as Manufacturer | null;
  return (
    item?.slug === slug &&
    item.name === fixture.name &&
    Number.isSafeInteger(item.id) &&
    item.id > 0
  );
}
function mediaType(response: Response) {
  return (
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ??
    ""
  );
}
async function request(
  side: Side,
  path: string,
  method = "GET",
  body?: unknown,
  anonymous = false,
): Promise<Result> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Language": "en",
  };
  if (!anonymous) headers.Authorization = side.authorization;
  if (body) headers["Content-Type"] = "application/json";
  const then = performance.now();
  try {
    assert(method === "GET" || writes);
    const response = await fetch(side.url + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
      redirect: "manual",
    });
    const text = await response.text();
    const type = mediaType(response);
    const parsed = text && type.endsWith("json") ? JSON.parse(text) : text;
    return {
      status: response.status,
      type,
      body: parsed,
      bytes: Buffer.byteLength(text),
      ms: Math.round(performance.now() - then),
      apiVersion: response.headers.get("api-version"),
      location: response.headers.get("location"),
    };
  } catch {
    // URL, response text and exceptions may contain sensitive data.
    return { status: 0, ms: Math.round(performance.now() - then) };
  }
}
function canonical(
  value: unknown,
  side: Pick<Side, "url" | "id">,
  key = "",
  fixtureField = false,
): unknown {
  if (Array.isArray(value)) return value.map((v) => canonical(v, side));
  if (value && typeof value === "object") {
    const owned = sameRecord(value) && value.id === side.id;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, canonical(v, side, k, owned)]),
    );
  }
  if (typeof value === "string" && value.startsWith(`${side.url}/`)) {
    const url = value.slice(side.url.length);
    if (
      side.id &&
      (url === `${collection + side.id}/` ||
        url === `/dcim/manufacturers/${side.id}/`)
    ) {
      return `${url.slice(0, -String(side.id).length - 1)}{id}/`;
    }
    return url;
  }
  if (fixtureField && key === "id" && value === side.id) return "{id}";
  if (
    fixtureField &&
    ["created", "last_updated"].includes(key) &&
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) &&
    Date.parse(value) >= started - 60000 &&
    Date.parse(value) <= Date.now() + 60000
  ) {
    return value.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?/, "{time}");
  }
  return value;
}
// Record paths and differences without request or response values.
function changed(
  a: unknown,
  b: unknown,
  path = "$",
  output: string[] = [],
): string[] {
  if (isDeepStrictEqual(a, b) || output.length >= 8) return output;
  if (
    a &&
    b &&
    typeof a === "object" &&
    typeof b === "object" &&
    Array.isArray(a) === Array.isArray(b)
  ) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const safe =
        !secretKeys.test(k) && /^[a-zA-Z0-9_.-]{1,48}$/.test(k)
          ? k
          : "[redacted]";
      changed(Reflect.get(a, k), Reflect.get(b, k), `${path}.${safe}`, output);
      if (output.length >= 8) break;
    }
  } else output.push(path);
  return output;
}
function comparison(response: Result) {
  const { status, type, body, apiVersion, location } = response;
  return { status, type, body, apiVersion, location };
}
function record(
  name: string,
  sides: Side[],
  responses: Result[],
  expected: number[],
  valid: Validator = () => true,
) {
  const statuses = responses.map((r) => r.status);
  const raw = responses.map(comparison);
  const normalized = raw.map((r, i) => canonical(r, sides[i]));
  const differences = changed(normalized[0], normalized[1]);
  if (!statuses.every((s) => expected.includes(s)))
    differences.push("unexpected-status");
  if (!responses.every((r, i) => valid(r, sides[i])))
    differences.push("unexpected-body");
  outcomes.push({
    name,
    statuses,
    ms: responses.map((r) => r.ms),
    bytes: responses.map((r) => r.bytes ?? null),
    exact: isDeepStrictEqual(raw[0], raw[1]),
    differences,
  });
}

async function run(sides: Side[]) {
  async function pair(
    name: string,
    path: string | ((side: Side) => string),
    expected = [200],
    options: Options = {},
  ) {
    const results = await Promise.all(
      sides.map((s) =>
        request(
          s,
          typeof path === "function" ? path(s) : path,
          options.method,
          options.body,
          options.anonymous,
        ),
      ),
    );
    if (options.method === "POST") {
      for (const [i, r] of results.entries()) {
        if (r.status === 201 && sameRecord(r.body)) {
          sides[i].id = r.body.id;
          sides[i].cleanup = "pending";
        } else if (
          !r.status ||
          r.status >= 500 ||
          (r.status >= 200 && r.status < 300)
        ) {
          sides[i].cleanup = "unknown";
        }
      }
    }
    record(name, sides, results, expected, options.valid);
    return results;
  }
  await pair("root", "/api/");
  await pair("dcim", "/api/dcim/");
  await pair("status", "/api/status/");
  await pair("unauthenticated", "/api/authentication-check/", [401, 403], {
    anonymous: true,
  });
  await pair("authenticated", "/api/authentication-check/");
  await pair("sites", "/api/dcim/sites/?limit=1");
  await pair("types", "/api/dcim/device-types/?limit=1");
  await pair("prefixes", "/api/ipam/prefixes/?limit=1");
  await pair("negative-start", `${collection}?start=-1`, [400]);
  await pair("start-offset", `${collection}?start=0&offset=0`, [400]);
  await pair("start-ordering", `${collection}?start=0&ordering=name`, [400]);
  const filtered = `${collection}?slug=${slug}`;
  const empty = (r: Result) =>
    r.status === 200 &&
    r.body?.count === 0 &&
    Array.isArray(r.body.results) &&
    !r.body.results.length;
  const before = await pair("empty-filter", filtered, [200], { valid: empty });
  if (!writes) return;
  if (!before.every(empty)) throw new Error("precondition");
  const detail = (s: Side) => `${collection + s.id}/`;
  const ours = (r: Result, s: Side) => sameRecord(r.body) && r.body.id === s.id;
  try {
    await pair("create", collection, [201], {
      method: "POST",
      body: fixture,
      valid: ours,
    });
    if (sides.some((s) => !s.id)) return;
    const reads = await pair("read", detail, [200], { valid: ours });
    if (!reads.every((r, i) => r.status === 200 && ours(r, sides[i]))) return;
    const update = { description: "updated in isolation" };
    await pair("patch", detail, [200], {
      method: "PATCH",
      body: update,
      valid: (r, s) => ours(r, s) && r.body?.description === update.description,
    });
    await pair("filtered-readback", filtered, [200], {
      valid: (r, s) =>
        r.body?.count === 1 &&
        sameRecord(r.body.results?.[0]) &&
        r.body.results[0].id === s.id &&
        r.body.results[0].description === update.description,
    });
  } finally {
    // Independently recheck the identity on each service before any DELETE, even if one failed.
    const cleanup = await Promise.all(
      sides.map(async (s) => {
        if (!s.id) return { status: 0 };
        const check = await request(s, detail(s));
        if (check.status !== 200 || !ours(check, s)) return { status: 0 };
        const result = await request(s, detail(s), "DELETE");
        if (result.status === 204) s.cleanup = "deleted";
        return result;
      }),
    );
    record("delete", sides, cleanup, [204]);
    if (sides.every((s) => s.cleanup === "deleted")) {
      const after = await pair("after-delete", detail, [404]);
      after.forEach((r, i) => {
        if (r.status !== 404) sides[i].cleanup = "unconfirmed";
      });
    }
  }
}
function selfTest() {
  const side = { url: "http://reference:8000", id: 7 };
  assert(sameRecord({ ...fixture, id: 7 }));
  assert(!sameRecord({ ...fixture, id: 0 }));
  assert(!sameRecord({ ...fixture, name: "other", id: 7 }));
  assert.equal(
    canonical(`${side.url + collection}7/`, side),
    `${collection}{id}/`,
  );
  assert.equal(canonical(`${side.url}x/`, side), `${side.url}x/`);
  assert.equal(
    Reflect.get(canonical({ ...fixture, id: 7 }, side) as object, "id"),
    "{id}",
  );
  assert.equal(Reflect.get(canonical({ id: 7 }, side) as object, "id"), 7);
  assert.deepEqual(changed({ a: [1], b: null }, { a: ["1"] }), [
    "$.a.0",
    "$.b",
  ]);
  assert.deepEqual(changed({ secret: "a" }, { secret: "b" }), ["$.[redacted]"]);
  assert.deepEqual(changed({ a: [1] }, { a: [1] }), []);
  console.log("Offline differential assertions passed");
}
if (process.argv[2] === "--self-test") selfTest();
else {
  let sides: Side[] = [];
  let executionError = false;
  try {
    sides = [config("BASE"), config("TARGET")];
    assert.notEqual(sides[0].url, sides[1].url);
    await run(sides);
  } catch {
    executionError = true;
  }
  const cleanup = sides.map((s) => s.cleanup);
  const cleanupError = cleanup.some((c) => !["none", "deleted"].includes(c));
  const failures = outcomes.filter((o) => o.differences.length > 0);
  executionError ||=
    cleanupError || outcomes.some((o) => o.statuses.includes(0));
  const summary = {
    writes,
    executionError,
    total: outcomes.length,
    matched: outcomes.length - failures.length,
    failed: failures.length,
    exact: outcomes.filter((o) => o.exact && !o.differences.length).length,
    cleanup,
    ...(writes && { slug }),
    cases: outcomes,
  };
  console.log(JSON.stringify(summary));
  process.exitCode = executionError ? 2 : failures.length ? 1 : 0;
}
