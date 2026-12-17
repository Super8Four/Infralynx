// Run explicitly inside the isolated infralynx-test namespace, never as a unit test.
import { randomBytes } from "node:crypto";
import { test, type TestContext } from "node:test";

type RecordBody = Record<string, unknown>;
interface Row extends RecordBody {
  id?: number;
  results?: Row[];
  count?: number;
  slug?: string;
  address?: string;
}
interface RequestOptions {
  body?: unknown;
  method?: string;
  headers?: Record<string, string>;
  status?: number | number[];
  raw?: boolean;
}
type Raw = { response: Response; text: string };

const {
  TARGET_URL,
  TARGET_TOKEN,
  READ_TOKEN,
  ADMIN_PASSWORD,
  ALLOW_TEST_WRITES,
} = process.env;
if (TARGET_URL !== "http://infralynx:3000" || ALLOW_TEST_WRITES !== "true")
  throw new Error(
    "Refusing to run outside the explicitly enabled test service.",
  );
if (
  !TARGET_TOKEN ||
  !READ_TOKEN ||
  !ADMIN_PASSWORD ||
  TARGET_TOKEN === READ_TOKEN
)
  throw new Error(
    "Missing test credentials or identical read and write credentials.",
  );

const nonce = randomBytes(10).toString("hex");
const owner = `smoke-${nonce}`;
const admin = { authorization: `Bearer ${TARGET_TOKEN}` };
const reader = { authorization: `Token ${READ_TOKEN}` };
const xhr = { "X-Requested-With": "XMLHttpRequest" };
const dcim = "/api/dcim/";
const types = `${dcim}device-types/`;
const makers = `${dcim}manufacturers/`;
const sites = `${dcim}sites/`;
const prefixes = "/api/ipam/prefixes/";
const ips = "/api/ipam/ip-addresses/";
const auth = "/api/auth/check/";
const settingsPath = "/api/settings/";
const preferencesPath = "/api/preferences/";
const publicKeys = ["BANNER_LOGIN", "AUTH_MODE"];
const sessionKeys = [
  ...publicKeys,
  "BRANCHING_ENABLED",
  "BANNER_TOP",
  "BANNER_BOTTOM",
  "TIME_ZONE",
  "DATE_FORMAT",
  "MAINTENANCE_MODE",
  "PAGINATE_COUNT",
  "MAX_PAGE_SIZE",
];
const settingsKeys = [
  ...sessionKeys,
  "AD_URL",
  "AD_DOMAIN",
  "AD_USERS",
  "OIDC_ISSUER",
  "OIDC_CLIENT_ID",
  "OIDC_SUBJECTS",
  "timeZones",
  "BRANCH_MAX_DEPTH",
  "SESSION_COOKIE_AGE",
  "ENFORCE_GLOBAL_UNIQUE",
];

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

function exactSettings(row: RecordBody, keys: string[]) {
  check(
    row &&
      Object.keys(row).length === keys.length &&
      keys.every((key) => Object.hasOwn(row, key)),
    "Unexpected settings fields for this access level.",
  );
}

// Only fixed path and status information is reported on a failed request.
// Neither headers nor request/response bodies should reach the test logs.
function request(
  path: string,
  options: RequestOptions & { raw: true },
): Promise<Raw>;
function request<T = Row>(
  path: string,
  options?: RequestOptions & { raw?: false },
): Promise<T>;
async function request(
  path: string,
  {
    body,
    method = body === undefined ? "GET" : "POST",
    headers = admin,
    status = 200,
    raw = false,
  }: RequestOptions = {},
): Promise<unknown> {
  const label = `${method} ${path.split("?")[0]}`;
  let response: Response;
  let text: string;
  try {
    response = await fetch(TARGET_URL + path, {
      method,
      headers:
        body === undefined
          ? headers
          : { ...headers, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    text = await response.text();
  } catch {
    throw new Error(`${label} failed or timed out during transport.`);
  }
  const statuses = Array.isArray(status) ? status : [status];
  check(
    statuses.includes(response.status),
    `${label} expected ${statuses.join(" or ")}, received ${response.status}`,
  );
  if (raw) return { response, text };
  if (!text || response.status === 404) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} expected a JSON response.`);
  }
}

function validId(row: Row) {
  check(
    typeof row?.id === "number" && Number.isSafeInteger(row.id) && row.id > 0,
    "Expected a positive integer ID.",
  );
  return row.id;
}
function named(name: string) {
  return { name, slug: name };
}
function idOf(value: unknown) {
  return typeof value === "number" ? value : (value as Row | null)?.id;
}
async function list(
  path: string,
  query: Record<string, string>,
): Promise<Row[]> {
  const page = await request(`${path}?${new URLSearchParams(query)}`);
  check(
    Array.isArray(page?.results) && Number.isInteger(page.count),
    `Invalid paginated list for ${path}`,
  );
  return page.results;
}

// A failed negative test could still have persisted a row. Register cleanup
// before sending a request. Delete only known IDs or exact nonce matches and
// verify ownership again on a detail GET immediately before each DELETE.
function scope(t: TestContext) {
  const cleanup: Array<() => Promise<void>> = [];
  t.after(async () => {
    const failures: string[] = [];
    for (const remove of cleanup.reverse()) {
      try {
        await remove();
      } catch (err) {
        failures.push(
          err instanceof Error ? err.message : "Unexpected cleanup failure.",
        );
      }
    }
    check(
      !failures.length,
      `Cleanup failed for ${owner} — ${failures.join(", ")}`,
    );
  });
  async function remove(
    path: string,
    id: number,
    field: string,
    marker: string,
  ) {
    const detail = `${path + id}/`;
    const row = await request<Row | null>(detail, { status: [200, 404] });
    if (row === null) return;
    check(
      validId(row) === id && row[field] === marker && marker.includes(nonce),
      `Refusing to delete an unverified record at ${detail}`,
    );
    await request(detail, { method: "DELETE", status: 204 });
    await request(detail, { status: 404, raw: true });
  }
  function track(path: string, field: string, marker: string) {
    check(marker.includes(nonce), "Missing test ownership marker.");
    let id: number | undefined;
    cleanup.push(async () => {
      if (id) return remove(path, id, field, marker);
      const found = await list(path, { [field]: marker });
      for (const row of found) {
        if (row[field] === marker)
          await remove(path, validId(row), field, marker);
      }
    });
    return (row: Row) => {
      id = validId(row);
      return row as Row & { id: number };
    };
  }
  async function create<T extends RecordBody>(
    path: string,
    body: T,
    field = "slug",
  ) {
    const capture = track(path, field, body[field] as string);
    const row = capture(await request(path, { body, status: 201 }));
    check(
      row[field] === body[field],
      `Created row lost test marker at ${path}`,
    );
    return row as Row & T & { id: number };
  }
  return { track, create };
}

await test("Readiness and both token schemes", async () => {
  await request("/health/ready", { headers: {}, raw: true });
  for (const headers of [
    admin,
    { authorization: `Token ${TARGET_TOKEN}` },
    reader,
  ]) {
    const identity = await request(auth, { headers });
    check(
      typeof identity?.username === "string" && identity.username.length > 0,
      "Expected an authenticated username.",
    );
  }
});

await test("Every catalog collection lists, describes its fields and appears in OpenAPI", async () => {
  type Collection = { path: string; name: string; fields: RecordBody };
  const catalog = await request<Collection[]>("/api/catalog/", {
    headers: reader,
  });
  const schema = await request<{
    openapi: string;
    paths: Record<string, RecordBody>;
  }>("/api/schema/", { headers: reader });
  check(Array.isArray(catalog) && catalog.length > 0, "Missing API catalog.");
  check(
    schema?.openapi?.startsWith("3.1.") && schema.paths,
    "Expected an OpenAPI 3.1 document.",
  );
  check(
    schema.paths[preferencesPath]?.get &&
      schema.paths[settingsPath]?.get &&
      schema.paths[settingsPath]?.patch,
    "OpenAPI is missing the settings or preferences routes.",
  );
  check(
    schema.paths["/api/library/"]?.get &&
      schema.paths["/api/library/{id}/"]?.get,
    "OpenAPI is missing the library search or detail route.",
  );
  const seen = new Set<string>();
  const failures: string[] = [];
  let pages = 0;
  let options = 0;
  // Sequential and bounded to the first record to keep Pi load low.
  for (const entry of catalog) {
    check(
      /^[a-z0-9-]+\/[a-z0-9-]+$/.test(entry.path) && !seen.has(entry.path),
      "Invalid or duplicate catalog path.",
    );
    seen.add(entry.path);
    const path = `/api/${entry.path}/`;
    if (
      !schema.paths[path]?.get ||
      !schema.paths[path]?.options ||
      !schema.paths[path + "{id}/"]?.get
    )
      failures.push("schema " + path);
    try {
      const page = await request(path + "?limit=1", { headers: reader });
      check(
        typeof page.count === "number" &&
          Number.isSafeInteger(page.count) &&
          page.count >= 0 &&
          Array.isArray(page.results) &&
          page.results.length === Math.min(page.count, 1) &&
          page.previous === null &&
          (page.count > 1 ? typeof page.next === "string" : page.next === null),
        "Invalid page.",
      );
      if (page.results.length) validId(page.results[0]);
      pages++;
    } catch {
      failures.push("GET " + path);
    }
    try {
      const meta = await request<{
        name: string;
        actions: { POST?: RecordBody };
      }>(path, { method: "OPTIONS" });
      const fields = meta.actions.POST;
      check(
        meta.name === entry.name &&
          fields &&
          Object.keys(fields).length === Object.keys(entry.fields).length &&
          Object.keys(entry.fields).every((name) =>
            Object.hasOwn(fields, name),
          ),
        "Invalid collection metadata.",
      );
      options++;
    } catch {
      failures.push("OPTIONS " + path);
    }
  }
  console.log(
    `OpenAPI ${schema.openapi}, ${seen.size} catalog resources, ${pages} lists, ${options} OPTIONS checks passed.`,
  );
  check(!failures.length, "Catalog sweep failed for " + failures.join(", "));
});

await test("Invalid and absent API credentials are rejected", async () => {
  const invalidHeaders: Record<string, string>[] = [
    {},
    { authorization: `Bearer invalid-${nonce}` },
  ];
  for (const headers of invalidHeaders)
    await request(auth, { headers, status: [401, 403], raw: true });
});

await test("Read-only credentials can list and cannot create", async (t) => {
  const { track } = scope(t);
  const slug = `${owner}-denied`;
  const read = await request(makers, { headers: reader });
  check(
    Array.isArray(read?.results),
    "Expected a readable manufacturers list.",
  );
  track(makers, "slug", slug);
  await request(makers, {
    headers: reader,
    body: named(slug),
    status: 403,
    raw: true,
  });
  check((await list(makers, { slug })).length === 0, "Denied write persisted.");
});

await test("Public preferences are limited and rejected settings updates preserve the operator snapshot", async () => {
  const before = await request(settingsPath);
  exactSettings(before, settingsKeys);
  check(
    [
      "BANNER_TOP",
      "BANNER_BOTTOM",
      "BANNER_LOGIN",
      "TIME_ZONE",
      "DATE_FORMAT",
    ].every((key) => typeof before[key] === "string") &&
      ["MAINTENANCE_MODE", "ENFORCE_GLOBAL_UNIQUE"].every(
        (key) => typeof before[key] === "boolean",
      ) &&
      ["PAGINATE_COUNT", "MAX_PAGE_SIZE", "SESSION_COOKIE_AGE"].every((key) =>
        Number.isSafeInteger(before[key]),
      ) &&
      Number(before.PAGINATE_COUNT) >= 1 &&
      Number(before.PAGINATE_COUNT) <= Number(before.MAX_PAGE_SIZE) &&
      Number(before.MAX_PAGE_SIZE) <= 1000 &&
      Number(before.SESSION_COOKIE_AGE) >= 300 &&
      Number(before.SESSION_COOKIE_AGE) <= 2592000,
    "Unexpected operator settings types or ranges.",
  );
  const publicView = await request(preferencesPath, { headers: {} });
  exactSettings(publicView, publicKeys);
  check(
    before.BANNER_LOGIN === publicView.BANNER_LOGIN,
    "Unexpected public banner.",
  );
  const readerView = await request(preferencesPath, { headers: reader });
  exactSettings(readerView, sessionKeys);
  check(
    sessionKeys.every((key) => readerView[key] === before[key]),
    "Read-only preferences differ from settings.",
  );
  // Never submit a valid setting change, even when testing authorization.
  const invalid = { PAGINATE_COUNT: 0 };
  for (const headers of [{}, reader]) {
    await request(settingsPath, { headers, status: 403, raw: true });
    await request(settingsPath, {
      headers: { ...headers, ...xhr },
      method: "PATCH",
      body: invalid,
      status: 403,
      raw: true,
    });
  }
  for (const body of [
    invalid,
    { UNRECOGNIZED_SETTING: true },
    { MAINTENANCE_MODE: "invalid" },
    { AUTH_MODE: "unrecognized" },
    { BRANCHING_ENABLED: "true" },
    { TIME_ZONE: "America/Chicagoo" },
    { timeZones: ["UTC"] },
    { OIDC_CLIENT_SECRET: "rejected" },
  ]) {
    await request(settingsPath, {
      method: "PATCH",
      body,
      status: 400,
      raw: true,
    });
  }
  const after = await request(settingsPath);
  exactSettings(after, settingsKeys);
  check(
    settingsKeys.every(
      (key) => JSON.stringify(before[key]) === JSON.stringify(after[key]),
    ),
    "Settings changed during rejection checks.",
  );
});

await test("Admin cookie authenticates, expands preferences and is revoked on logout", async (t) => {
  const { response } = await request("/login/", {
    body: { username: "admin", password: ADMIN_PASSWORD },
    headers: xhr,
    status: [200, 204],
    raw: true,
  });
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  check(cookie.length > 0, "Login did not set a session cookie.");
  let active = true;
  async function logout() {
    await request("/logout/", {
      method: "POST",
      headers: { ...xhr, cookie },
      status: [200, 204],
      raw: true,
    });
    active = false;
  }
  t.after(async () => {
    if (active) await logout();
  });
  const identity = await request(auth, { headers: { cookie } });
  check(
    identity?.username === "admin",
    "Session did not resolve to the admin user.",
  );
  const sessionView = await request(preferencesPath, { headers: { cookie } });
  exactSettings(sessionView, sessionKeys);
  const operatorView = await request(settingsPath, { headers: { cookie } });
  exactSettings(operatorView, settingsKeys);
  check(
    sessionKeys.every((key) => sessionView[key] === operatorView[key]),
    "Session preferences differ from operator settings.",
  );
  await logout();
  await request(auth, { headers: { cookie }, status: [401, 403], raw: true });
  exactSettings(
    await request(preferencesPath, { headers: { cookie } }),
    publicKeys,
  );
});

await test("An invalid bulk member rolls back all manufacturers", async (t) => {
  const { track } = scope(t);
  const slug = `${owner}-bulk`;
  track(makers, "slug", slug);
  await request(makers, {
    body: [named(slug), { name: `${owner}-missing-slug` }],
    status: 400,
  });
  check(
    (await list(makers, { slug })).length === 0,
    "The valid first row survived a rejected batch.",
  );
});

await test("Device type, role and site produce a device with a cloned interface", async (t) => {
  const { create, track } = scope(t);
  const manufacturer = await create(makers, named(`${owner}-maker`));
  const site = await create(sites, named(`${owner}-site`));
  const role = await create(`${dcim}device-roles/`, {
    ...named(`${owner}-role`),
    color: "2196f3",
  });
  const type = await create(types, {
    manufacturer: manufacturer.id,
    model: `${owner}-router`,
    slug: `${owner}-router`,
    u_height: 1.5,
    is_full_depth: false,
  });
  check(
    idOf(type.manufacturer) === manufacturer.id &&
      Number(type.u_height) === 1.5,
    "Manufacturer or half-unit height changed.",
  );
  const name = `${owner}-management`;
  await create(
    `${dcim}interface-templates/`,
    { device_type: type.id, name, type: "1000base-t", mgmt_only: true },
    "name",
  );
  const saveDevice = track(`${dcim}devices/`, "name", `${owner}-device`);
  const saveInterface = track(`${dcim}interfaces/`, "name", name);
  const device = saveDevice(
    await request(`${dcim}devices/`, {
      body: {
        name: `${owner}-device`,
        device_type: type.id,
        role: role.id,
        site: site.id,
      },
      status: 201,
    }),
  );
  const read = await request(`${dcim}devices/${device.id}/`);
  check(
    idOf(read?.site) === site.id &&
      idOf(read?.role) === role.id &&
      idOf(read?.device_type) === type.id,
    "Device lost a required relation.",
  );
  const matches = await list(`${dcim}interfaces/`, {
    device_id: String(device.id),
    name,
  });
  check(
    matches.length === 1,
    "Expected one instantiated management interface.",
  );
  const cloned = saveInterface(matches[0]);
  check(
    cloned.name === name &&
      idOf(cloned.device) === device.id &&
      cloned.mgmt_only === true,
    "Cloned interface does not match its template or device.",
  );
});

await test("Bundled Eaton library YAML previews 28 components without changing inventory", async () => {
  interface Item {
    id: string;
    kind: string;
    manufacturer: string;
    model: string;
    slug: string;
  }
  const search = "/api/library/?kind=device-types&q=PDUMVR30HVNETLX&limit=25";
  const slug = "eaton-tripp-lite-pdumvr30hvnetlx";
  await request(search, { headers: {}, status: 403, raw: true });
  const library = await request<{ count: number; results: Item[] }>(search, {
    headers: reader,
  });
  check(
    Number.isSafeInteger(library.count) &&
      library.count > 0 &&
      Array.isArray(library.results) &&
      library.results.length === Math.min(library.count, 25),
    "Unexpected bundled library result count.",
  );
  const entry = library.results.find((item) => item.slug === slug);
  check(
    entry &&
      /^[0-9a-f]{32}$/.test(entry.id) &&
      entry.kind === "device-types" &&
      entry.manufacturer === "Eaton" &&
      entry.model === "Tripp Lite PDUMVR30HVNETLX" &&
      !Object.hasOwn(entry, "yaml"),
    "Eaton library entry missing or malformed.",
  );
  const path = "/api/library/" + entry.id + "/";
  const detail = await request<Item & { yaml: string }>(path, {
    headers: reader,
  });
  check(
    detail.id === entry.id &&
      detail.kind === entry.kind &&
      detail.slug === entry.slug &&
      detail.manufacturer === entry.manufacturer &&
      detail.model === entry.model &&
      typeof detail.yaml === "string" &&
      detail.yaml.includes(entry.model) &&
      detail.yaml.includes(slug),
    "Eaton library detail differs from its search result.",
  );
  const before = await list(types, { slug });
  const preview = await request(types + "import/", {
    body: { yaml: detail.yaml, dry_run: true },
  });
  const row = preview.results?.[0];
  check(
    preview.dry_run === true &&
      preview.count === 1 &&
      preview.results?.length === 1 &&
      row?.manufacturer === entry.manufacturer &&
      row.model === entry.model &&
      row.slug === slug &&
      row.components === 28,
    "Eaton device type preview returned unexpected model or components.",
  );
  const after = await list(types, { slug });
  check(
    after.length === before.length &&
      before.every((row, i) => row.id === after[i].id),
    "Eaton preview changed the set of matching inventory records.",
  );
});

await test("Library preview leaves no rows and commit round-trips through YAML export", async (t) => {
  const { track, create } = scope(t);
  const manufacturer = await create(makers, named(`${owner}-vendor`));
  const slug = `${owner}-import`;
  const port = `${owner}-uplink`;
  const yaml = [
    "---",
    `manufacturer: ${manufacturer.name}`,
    `model: ${slug}`,
    `slug: ${slug}`,
    "u_height: 1",
    "is_full_depth: false",
    "interfaces:",
    `  - name: ${port}`,
    "    type: 1000base-t",
    "    mgmt_only: true",
    "",
  ].join("\n");
  const saveType = track(types, "slug", slug);
  const savePort = track(`${dcim}interface-templates/`, "name", port);
  const preview = await request(`${types}import/`, {
    body: { yaml, dry_run: true },
  });
  check(
    preview?.count === 1 && preview.results?.[0]?.slug === slug,
    "Dry-run result lost the requested slug.",
  );
  check(
    (await list(types, { slug })).length === 0,
    "Dry-run persisted a device type.",
  );
  check(
    (await list(`${dcim}interface-templates/`, { name: port })).length === 0,
    "Dry-run persisted a template.",
  );
  const commit = await request(`${types}import/`, {
    body: { yaml, dry_run: false },
    status: 201,
  });
  check(
    commit?.count === 1 && commit.results?.[0]?.slug === slug,
    "Import did not return one requested device type.",
  );
  const row = saveType(commit.results[0]);
  const persisted = await request(`${types + row.id}/`);
  check(
    persisted?.model === slug &&
      idOf(persisted.manufacturer) === manufacturer.id,
    "Import persisted incorrect manufacturer or model.",
  );
  const templates = await list(`${dcim}interface-templates/`, {
    device_type_id: String(row.id),
    name: port,
  });
  check(
    templates.length === 1 && idOf(templates[0].device_type) === row.id,
    "Expected one persisted interface template.",
  );
  savePort(templates[0]);
  const { text } = await request(`${types + row.id}/export/`, { raw: true });
  check(
    text.includes("interfaces:") &&
      text.includes(slug) &&
      text.includes(port) &&
      text.includes(manufacturer.name),
    "YAML export lost a component or identity.",
  );
});

await test("IPv6 available-ips omits subnet-router anycast and allocated addresses", async (t) => {
  const { create, track } = scope(t);
  const base = `2001:db8:1${nonce.slice(0, 3)}:1${nonce.slice(3, 6)}:1${nonce.slice(6, 9)}::`;
  const cidr = `${base}/126`;
  const prefix = await create(
    prefixes,
    { prefix: cidr, description: `${owner}-network` },
    "description",
  );
  check(
    prefix.prefix === cidr,
    "Created prefix differs from the requested /126.",
  );
  const path = `${prefixes + prefix.id}/available-ips/`;
  const before = await request<Row[]>(path);
  check(
    Array.isArray(before) &&
      before.length === 3 &&
      before.every((entry, i) => entry.address === `${base + (i + 1)}/126`),
    "Expected available IPv6 host addresses 1, 2 and 3.",
  );
  const description = `${owner}-ip`;
  const capture = track(ips, "description", description);
  const allocated = capture(
    await request(path, { body: { description }, status: 201 }),
  );
  check(
    allocated.address === before[0].address &&
      allocated.description === description,
    "The next IPv6 address or allocation metadata differed.",
  );
  const after = await request<Row[]>(path);
  check(
    Array.isArray(after) &&
      after.length === 2 &&
      after[0].address === before[1].address &&
      after[1].address === before[2].address,
    "Allocated address still available or a free address disappeared.",
  );
});

await test("Time zone options and disabled sign-in routes are enforced on the server", async () => {
  const settings = await request(settingsPath);
  const zones = settings.timeZones;
  check(
    Array.isArray(zones) &&
      zones.includes("UTC") &&
      zones.includes("America/Chicago") &&
      zones.length === new Set(zones).size,
    "Time zone list is missing or contains duplicates.",
  );
  console.log("Available time zones", zones.length);
  if (settings.AUTH_MODE === "local") {
    await request("/auth/oidc/start", { headers: {}, status: 403, raw: true });
    await request("/auth/oidc/callback", {
      headers: {},
      status: 403,
      raw: true,
    });
    await request("/login/", {
      headers: xhr,
      body: { provider: "ad", username: owner, password: "synthetic" },
      status: 403,
      raw: true,
    });
  }
});

await test("Branching rejects stale requests and isolates, synchronizes, merges and reverts synthetic changes", async (t) => {
  const path = "/api/plugins/branching/branches/";
  const original = await request(settingsPath);
  const toggle = async (value: boolean) =>
    request(settingsPath, {
      method: "PATCH",
      body: { BRANCHING_ENABLED: value },
    });
  const slug = owner + "-branch";
  const { track } = scope(t);
  const mark = track(makers, "slug", slug);
  const headers = { ...admin, "X-Infralynx-Branch": "noactive" };
  if (!original.BRANCHING_ENABLED) {
    await request(path, { status: 404, raw: true });
    await request(makers, {
      headers,
      body: named(slug),
      status: 409,
      raw: true,
    });
    check(
      !(await list(makers, { slug })).length,
      "Disabled branch request wrote to main.",
    );
  }
  let endpoint = "";
  try {
    if (!original.BRANCHING_ENABLED) await toggle(true);
    await request(path, { headers: reader, status: 403, raw: true });
    const branch = await request(path, { body: { name: owner }, status: 201 });
    endpoint = path + validId(branch) + "/";
    check(
      typeof branch.schema_id === "string" && branch.status === "ready",
      "Branch did not become ready.",
    );
    headers["X-Infralynx-Branch"] = branch.schema_id;
    await request(settingsPath, { headers, status: 400, raw: true });
    await request(makers, {
      headers: { ...headers, ...reader },
      status: 403,
      raw: true,
    });
    const maker = mark(
      await request(makers, { headers, body: named(slug), status: 201 }),
    );
    const detail = makers + maker.id + "/";
    await request(detail, { status: 404, raw: true });
    check(
      (
        await request(detail, {
          headers: { ...admin, "X-NetBox-Branch": branch.schema_id },
        })
      ).slug === slug,
      "Alias did not resolve branch.",
    );
    check(
      (await request(endpoint + "diff/")).count === 1,
      "Expected one change.",
    );
    const action = (name: string, commit: boolean) =>
      request(endpoint + name + "/", { body: { commit } });
    check((await action("sync", true)).committed, "Sync failed.");
    const preview = await action("merge", false);
    check(
      preview.count === 1 &&
        preview.committed === false &&
        preview.conflicts === 0,
      "Preview failed.",
    );
    await request(detail, { status: 404, raw: true });
    check((await action("merge", true)).committed, "Merge failed.");
    check((await request(detail)).slug === slug, "Missing merged object.");
    await request(detail, { headers, status: 409, raw: true });
    check(
      (await action("revert", false)).committed === false,
      "Revert preview failed.",
    );
    check(
      (await request(detail)).slug === slug,
      "Revert preview modified main.",
    );
    check((await action("revert", true)).committed, "Revert failed.");
    await request(detail, { status: 404, raw: true });
    check(
      (await request(detail, { headers })).slug === slug,
      "Revert did not restore branch.",
    );
    await request(endpoint, { method: "DELETE", status: 204 });
    endpoint = "";
    await request(detail, { headers, status: 404, raw: true });
  } finally {
    try {
      if (endpoint) {
        const row = await request(endpoint, { status: [200, 404] });
        if (row?.name === owner)
          await request(endpoint, { method: "DELETE", status: 204 });
      }
    } finally {
      if (!original.BRANCHING_ENABLED) await toggle(false);
    }
  }
  check(
    (await request(settingsPath)).BRANCHING_ENABLED ===
      original.BRANCHING_ENABLED,
    "Branching setting not restored.",
  );
});

await test("Registry list supports the installed public registries and private-use presets", async () => {
  const page = await request("/api/ipam/rirs/?limit=1000", { headers: reader });
  check(Array.isArray(page.results), "Missing registry choices.");
  const members = new Set(page.results.map((r) => r.slug));
  const builtIn = [
    "afrinic",
    "apnic",
    "arin",
    "lacnic",
    "ripe-ncc",
    "iana",
    "rfc-1918",
    "rfc-4193",
    "rfc-6598",
    "rfc-6996",
  ];
  check(
    builtIn.every((s) => members.has(s)),
    "A baseline registry was not present in the test inventory.",
  );
  check(
    /^\d+\.\d+\.\d+-alpha\.\d+$/.test(
      String((await request("/api/status/"))["infralynx-version"]),
    ),
    "Version missing.",
  );
  console.log("Registry choices", page.count);
});
