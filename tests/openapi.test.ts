import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { catalog, object, resource } from "../src/catalog.ts";
import { openapi } from "../src/openapi.ts";
import { defaultSettings, timeZones } from "../src/settings.ts";
import { Inventory } from "../src/inventory.ts";
import { list, serialize } from "../src/serialize.ts";
import { ipMap } from "../src/ip-map.ts";
import { trace } from "../src/trace.ts";

const spec = openapi("https://inventory.example.test/");
const { paths, components } = spec;

test("Read schemas accept serialized relationships, projections and cursor pages", () => {
  const inv = new Inventory();
  const maker = inv.save("dcim/manufacturers", {
    name: "Example",
    slug: "example",
  });
  const type = inv.save("dcim/device-types", {
    manufacturer: maker.id,
    model: "EX-1",
    slug: "ex-1",
  });
  const prefix = inv.save("ipam/prefixes", { prefix: "192.0.2.0/24" });
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  for (const row of [type, prefix]) {
    const path = "/api/" + row.path + "/";
    const url = new URL(path, spec.servers[0].url);
    const detail = ajv.compile({
      components,
      $ref: "#/components/schemas/" + resource(row.path).model,
    });
    assert.ok(detail(serialize(inv, row, url)), ajv.errorsText(detail.errors));
    const response = paths[path].get?.responses["200"];
    assert.ok(response && "content" in response && response.content);
    const page = ajv.compile({
      components,
      ...response.content["application/json"].schema,
    });
    for (const q of ["?limit=1", "?start=0&brief=1", "?fields=id,display"]) {
      url.search = q;
      assert.ok(
        page(list(inv, resource(row.path), url)),
        ajv.errorsText(page.errors),
      );
    }
    assert.ok(!page({ results: [] }));
  }
});

test("OpenAPI paths, security schemes, operation IDs and local references are consistent", () => {
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.servers[0].url, "https://inventory.example.test");
  assert.deepEqual(Object.keys(components.securitySchemes).sort(), [
    "Bearer",
    "Session",
    "Token",
  ]);
  assert.deepEqual(paths["/health/ready"].get?.security, []);
  assert.deepEqual(paths["/login/"].post?.security, []);
  const ids = new Set<string>();
  for (const [path, item] of Object.entries(paths)) {
    assert.equal(
      path.includes("{id}"),
      Boolean(
        item.parameters?.some(
          (p) => p.in === "path" && p.name === "id" && p.required,
        ),
      ),
      path,
    );
    for (const [method, op] of Object.entries(item)) {
      if (Array.isArray(op)) continue;
      assert.ok(
        op.operationId && !ids.has(op.operationId),
        method + " " + path + " " + op.operationId,
      );
      ids.add(op.operationId);
      assert.ok(
        Object.keys(op.responses).some(
          (code) =>
            code.startsWith("2") ||
            (path.startsWith("/auth/oidc/") && code === "302"),
        ),
        path,
      );
      const params = (op.parameters ?? []).map((p) => p.in + "/" + p.name);
      assert.equal(params.length, new Set(params).size, path);
    }
  }
  function check(value: unknown) {
    if (!value || typeof value !== "object") return;
    if ("$ref" in value) {
      assert.equal(typeof value.$ref, "string");
      const pointer = String(value.$ref);
      assert.ok(pointer.startsWith("#/components/"), pointer);
      let target: unknown = spec;
      for (const key of pointer.slice(2).split("/")) {
        assert.ok(object(target) && Object.hasOwn(target, key), pointer);
        target = target[key];
      }
    }
    for (const child of Object.values(value)) check(child);
  }
  check(spec);
});

test("Authenticated library search and detail use stable hexadecimal IDs and separate YAML from metadata", () => {
  const search = paths["/api/library/"],
    detail = paths["/api/library/{id}/"];
  assert.deepEqual(Object.keys(search).sort(), ["get", "head"]);
  assert.deepEqual(Object.keys(detail).sort(), ["get", "head", "parameters"]);
  for (const op of [search.get, detail.get]) {
    assert.ok(op?.responses["403"] && op.responses["503"]);
    assert.equal(op.security, undefined);
  }
  assert.ok(search.get?.responses["400"] && detail.get?.responses["404"]);
  const queries = new Map(
    search.get.parameters?.map((item) => [item.name, item.schema]),
  );
  assert.equal(queries.get("kind")?.default, "device-types");
  assert.equal(queries.get("q")?.maxLength, 200);
  assert.equal(queries.get("limit")?.default, 25);
  assert.equal(queries.get("limit")?.maximum, 50);
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  const validateResponse = (op: NonNullable<typeof search.get>) => {
    const response = op.responses["200"];
    assert.ok("content" in response && response.content);
    return ajv.compile({
      components,
      ...response.content["application/json"].schema,
    });
  };
  const summary = validateResponse(search.get),
    definition = validateResponse(detail.get);
  const entry = {
    id: "da3ed0e7e16d5394892bc54db6d5ee22",
    kind: "device-types",
    manufacturer: "Eaton",
    model: "Tripp Lite PDUMVR30HVNETLX",
    slug: "eaton-tripp-lite-pdumvr30hvnetlx",
  };
  const yaml = readFileSync(
    new URL("../src/library/fixtures/eaton.yaml", import.meta.url),
    "utf8",
  );
  const pathId = detail.parameters?.find((p) => p.name === "id")?.schema;
  assert.ok(pathId);
  const validId = ajv.compile(pathId);
  assert.ok(
    validId(entry.id) && !validId("1") && !validId(entry.id.toUpperCase()),
  );
  assert.ok(summary({ count: 1, results: [entry] }));
  assert.ok(!summary({ count: 1, results: [{ ...entry, yaml }] }));
  assert.ok(!summary({ count: 51, results: Array(51).fill(entry) }));
  assert.ok(definition({ ...entry, yaml }) && !definition({ ...entry }));
  assert.ok(
    !definition({ ...entry, yaml, id: "123" }) &&
      !definition({ ...entry, yaml, kind: "devices" }),
  );
});

test("Repository sync, catalog browsing, image access and backup use separate contracts", () => {
  const root = "/api/library/repositories/";
  const definitions = root + "definitions/";
  const detail = definitions + "{id}/";
  const archive = root + "archive/";
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  const routes = [
    root,
    definitions,
    detail,
    archive,
    detail + "front/",
    detail + "rear/",
  ];
  for (const path of routes) {
    const item = paths[path];
    assert.ok(
      item.get && item.head && !item.put && !item.patch && !item.delete,
    );
    assert.equal(Boolean(item.post), path === root);
    assert.ok(!item.parameters?.some((p) => p.name === "X-Infralynx-Branch"));
    assert.ok(item.get.responses[403] && item.get.responses[503]);
    assert.equal(item.get.security, undefined);
    const image = path.endsWith("/front/") || path.endsWith("/rear/");
    assert.match(item.get.description ?? "", /authenticated user/i);
    assert.equal("content" in item.head.responses[200], false);
    if (path === archive || image) {
      const success = item.get.responses[200];
      assert.ok("content" in success && success.content);
      assert.deepEqual(
        Object.keys(success.content).sort(),
        image
          ? ["image/jpeg", "image/png", "image/webp"]
          : ["application/gzip"],
      );
      for (const media of Object.values(success.content))
        assert.equal(media.schema.format, "binary");
      if (path === archive) assert.ok(success.headers?.["Content-Disposition"]);
    }
  }
  for (const path of [definitions, archive]) {
    const name = paths[path].get?.parameters?.find((p) => p.name === "name");
    assert.ok(name?.required && name.in === "query");
  }
  assert.equal(
    paths[definitions].get?.parameters?.find((p) => p.name === "q")?.schema
      .maxLength,
    200,
  );
  const sync = paths[root].post;
  assert.ok(sync?.requestBody && sync.responses[202] && !sync.responses[201]);
  assert.match(sync.description ?? "", /operator/i);
  const input = ajv.compile({
    components,
    ...sync.requestBody.content["application/json"].schema,
  });
  const name = "acme/devices";
  for (const revision of ["HEAD", "releases/v1.2", "a".repeat(40)])
    assert.ok(input({ name, revision }));
  for (const body of [
    { name },
    { name, revision: "" },
    { name, revision: "../main" },
    { name, revision: "release//latest" },
    { name, revision: "a".repeat(121) },
    { name, revision: "_development" },
    { name: "owner/.dot", revision: "HEAD" },
    { name: "owner/..", revision: "HEAD" },
    { name: "https://github.com/acme/repo", revision: "HEAD" },
    { name, revision: "main", token: "unexpected" },
  ])
    assert.equal(input(body), false);
  function result(path: string, method: "get" | "post" = "get") {
    const success =
      paths[path][method]?.responses[method === "get" ? 200 : 202];
    assert.ok(success && "content" in success && success.content);
    return ajv.compile({
      components,
      ...success.content["application/json"].schema,
    });
  }
  const read = result(root),
    accepted = result(root, "post");
  const counts = { name, definitions: 30, images: 51 };
  const job = { ...counts, status: "loading" };
  const repo = {
    ...counts,
    revision: "main",
    updated: "2026-01-02T04:30:00Z",
    linked: 47,
  };
  assert.ok(read({ repositories: [repo], job: null }));
  assert.ok(
    read({
      repositories: [repo],
      job: { ...job, status: "failed", error: "Unavailable" },
    }),
  );
  assert.ok(!read({ repositories: [{ ...repo, linked: -1 }], job: null }));
  assert.ok(
    accepted({ job }) &&
      !accepted({ job: null }) &&
      !accepted({ job: { ...job, status: "pending" } }),
  );
  const search = result(definitions),
    get = result(detail);
  const row = {
    id: 41,
    manufacturer: "Maker",
    model: "Switch",
    slug: "switch",
    front: true,
    rear: false,
  };
  const full = { ...row, yaml: "model: Switch" };
  assert.ok(search({ count: 32, results: Array(25).fill(row) }));
  assert.ok(!search({ count: 32, results: Array(26).fill(row) }));
  assert.ok(!search({ count: 1, results: [full] }) && get(full) && !get(row));
  assert.ok(!get({ ...full, id: "41" }) && !get({ ...full, id: 0 }));
});

test("Only device-type YAML imports advertise a repository definition ID", () => {
  const ajv = new Ajv2020({ strict: false });
  for (const kind of [
    "module-types",
    "rack-types",
    "module-bay-types",
    "device-types",
  ]) {
    const route = paths["/api/dcim/" + kind + "/import/"];
    const input = route.post?.requestBody?.content["application/json"].schema;
    assert.ok(input?.properties);
    assert.equal(
      Boolean(input.properties.repository_definition),
      kind === "device-types",
    );
    if (kind === "device-types") {
      const accepts = ajv.compile(input);
      const body = { dry_run: true, yaml: "model: Switch" };
      assert.ok(
        accepts(body) && accepts({ ...body, repository_definition: 7 }),
      );
      for (const value of [null, 0, -1, 1.5, "7"])
        assert.equal(accepts({ ...body, repository_definition: value }), false);
      assert.ok(!accepts({ dry_run: true, repository_definition: 7 }));
      assert.ok(
        !accepts({ ...body, format: "infralynx", repository_definition: 7 }),
      );
      assert.ok(route.parameters?.some((p) => p.name === "X-Infralynx-Branch"));
    }
  }
});

test("Preferences expose two exact projections and settings require an operator", () => {
  const prefs = paths["/api/preferences/"],
    settings = paths["/api/settings/"];
  assert.deepEqual(Object.keys(prefs).sort(), ["get", "head"]);
  assert.deepEqual(Object.keys(settings).sort(), ["get", "head", "patch"]);
  assert.deepEqual(prefs.get?.security, [
    {},
    { Session: [] },
    { Bearer: [] },
    { Token: [] },
  ]);
  assert.deepEqual(prefs.head?.security, prefs.get?.security);
  for (const op of [settings.get, settings.patch]) {
    assert.ok(op?.responses["403"]);
    assert.equal(op.security, undefined);
  }
  assert.ok(settings.patch?.responses["400"]);
  assert.ok(paths["/api/dcim/sites/"].post?.responses["503"]);
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  const successful = (operation: NonNullable<typeof prefs.get>) => {
    const ok = operation.responses["200"];
    assert.ok(ok && "content" in ok && ok.content?.["application/json"]);
    return ajv.compile({
      components,
      ...ok.content["application/json"].schema,
    });
  };
  assert.ok(prefs.get && settings.get && settings.patch.requestBody);
  const view = successful(prefs.get),
    full = successful(settings.get),
    updated = successful(settings.patch);
  const patch = ajv.compile({
    components,
    ...settings.patch.requestBody.content["application/json"].schema,
  });
  const anonymous = { BANNER_LOGIN: "Welcome", AUTH_MODE: "local" };
  const session = {
    ...anonymous,
    BANNER_TOP: "",
    BANNER_BOTTOM: "",
    TIME_ZONE: "UTC",
    DATE_FORMAT: "YYYY-MM-DD",
    MAINTENANCE_MODE: false,
    PAGINATE_COUNT: 50,
    MAX_PAGE_SIZE: 1000,
    BRANCHING_ENABLED: true,
  };
  const operator = {
    ...defaultSettings(),
    ...session,
    SESSION_COOKIE_AGE: 43200,
    ENFORCE_GLOBAL_UNIQUE: false,
  };
  assert.ok(view(anonymous) && view(session) && !view({ ...operator }));
  assert.ok(
    !view({ ...anonymous, AD_USERS: [] }) &&
      !view({ ...session, OIDC_ISSUER: "" }),
  );
  assert.ok(
    !view({ ...anonymous, MAINTENANCE_MODE: true }) &&
      !view({ ...session, SESSION_COOKIE_AGE: 43200 }),
  );
  const expanded = { ...operator, timeZones: [...timeZones] };
  assert.equal(Object.keys(operator).length, 19);
  assert.equal(defaultSettings().BRANCHING_ENABLED, true);
  assert.equal(operator.BRANCH_MAX_DEPTH, 6);
  assert.equal(
    components.schemas.Settings.properties?.BRANCHING_ENABLED.default,
    true,
  );
  assert.equal(
    components.schemas.Settings.properties?.BRANCH_MAX_DEPTH.default,
    6,
  );
  assert.ok(!view({ ...session, BRANCH_MAX_DEPTH: 6 }));
  assert.ok(full(expanded) && updated(operator) && !full({ ...session }));
  assert.ok(!updated({ ...expanded }) && !full({ ...operator }));
  assert.ok(
    patch(operator) &&
      patch({
        AUTH_MODE: "oidc",
        OIDC_CLIENT_ID: "inventory",
        OIDC_ISSUER: "https://id.example.invalid/tenant",
        OIDC_SUBJECTS: ["test-user"],
      }) &&
      patch({
        AUTH_MODE: "ad",
        AD_DOMAIN: "example.invalid",
        AD_URL: "ldaps://directory.example.invalid:636",
        AD_USERS: ["reader"],
      }) &&
      patch({ PAGINATE_COUNT: 1 }) &&
      patch({ BRANCH_MAX_DEPTH: 1 }) &&
      patch({ BRANCH_MAX_DEPTH: 12 }) &&
      patch({ SESSION_COOKIE_AGE: 300 }) &&
      patch({ SESSION_COOKIE_AGE: 2592000 }),
  );
  for (const invalid of [
    {},
    [],
    { UNKNOWN: true },
    { AUTH_MODE: "unknown" },
    { AD_URL: "ldap://directory.example.invalid" },
    { AD_USERS: ["domain\\reader"] },
    { OIDC_ISSUER: "http://id.example.invalid" },
    { OIDC_SUBJECTS: ["same", "same"] },
    { BRANCHING_ENABLED: "true" },
    { BRANCH_MAX_DEPTH: 0 },
    { BRANCH_MAX_DEPTH: 13 },
    { BRANCH_MAX_DEPTH: 1.5 },
    { BRANCH_MAX_DEPTH: "6" },
    { timeZones: ["UTC"] },
    { PAGINATE_COUNT: 0 },
    { MAX_PAGE_SIZE: 1001 },
    { SESSION_COOKIE_AGE: 299 },
    { SESSION_COOKIE_AGE: 2592001 },
    { DATE_FORMAT: "DD-MM-YY" },
    { TIME_ZONE: "" },
    { TIME_ZONE: "Invalid zone" },
    { BANNER_TOP: "tab\tthen\0" },
    { BANNER_LOGIN: "x".repeat(2001) },
    { MAINTENANCE_MODE: "false" },
  ]) {
    assert.equal(patch(invalid), false);
  }
});

test("Browser login uses password providers or the OpenID Connect redirect flow", () => {
  const login = paths["/login/"].post;
  assert.ok(login?.requestBody);
  const input = login.requestBody.content["application/json"].schema;
  assert.deepEqual(input.required, ["username", "password"]);
  assert.deepEqual(input.properties?.provider.enum, ["local", "ad"]);
  assert.equal(input.properties?.password.format, "password");
  for (const step of ["start", "callback"]) {
    const op = paths["/auth/oidc/" + step].get;
    assert.ok(op);
    assert.deepEqual(op.security, []);
    const redirect = op.responses["302"];
    assert.ok("headers" in redirect && redirect.headers?.Location);
    assert.deepEqual(
      op.parameters
        ?.filter((p) => p.in === "query" && p.required)
        .map((p) => p.name),
      step === "start" ? [] : ["code", "state"],
    );
    assert.equal(
      op.parameters?.some((p) => p.in === "cookie" && p.required),
      step === "callback",
    );
  }
});

test("A personal dashboard can start empty and requires unique named widgets on save", () => {
  const route = paths["/api/extras/dashboard/"];
  assert.ok(route.get && route.head && route.put?.requestBody);
  assert.ok(!route.post && !route.patch && !route.delete);
  assert.ok(!route.parameters?.some((p) => p.name === "X-Infralynx-Branch"));
  const success = route.get.responses[200];
  assert.ok("content" in success && success.content);
  const ajv = new Ajv2020({ strict: false });
  const read = ajv.compile({
    components,
    ...success.content["application/json"].schema,
  });
  const save = ajv.compile({
    components,
    ...route.put.requestBody.content["application/json"].schema,
  });
  const empty = { layout: [], config: {} };
  const valid = {
    layout: ["Address space", "DCIM"],
    config: { name: "My dashboard" },
  };
  assert.ok(read(empty) && !save(empty) && read(valid) && save(valid));
  for (const invalid of [
    { ...valid, layout: [] },
    { ...valid, layout: ["DCIM", "DCIM"] },
    { ...valid, layout: ["Unknown"] },
    { ...valid, config: {} },
    { ...valid, config: { name: " " } },
    { ...valid, config: { name: "x".repeat(65) } },
    { ...valid, principal_id: 1 },
  ])
    assert.ok(!save(invalid));
});

test("IP map responses preserve exact IPv6 totals and bound the cell count", () => {
  const route = paths["/api/ipam/map/"];
  assert.deepEqual(
    route.get?.parameters?.map((p) => p.name),
    ["aggregate", "prefix", "range", "vrf"],
  );
  assert.ok(route.head && !route.post && route.get?.responses[404]);
  const success = route.get.responses[200];
  assert.ok("content" in success && success.content);
  const validate = new Ajv2020({ strict: false }).compile({
    components,
    ...success.content["application/json"].schema,
  });
  const inv = new Inventory();
  const url = new URL("/api/ipam/map/", spec.servers[0].url);
  assert.ok(validate(ipMap(inv, url)));
  inv.save("ipam/prefixes", { prefix: "2001:db8::/64" });
  inv.save("ipam/ip-addresses", { address: "2001:db8::1/64" });
  const result = ipMap(inv, url);
  assert.ok(validate(result), JSON.stringify(validate.errors));
  assert.equal(result.total, "18446744073709551616");
  assert.ok(!validate({ ...result, total: 10 }));
  assert.ok(!validate({ ...result, cells: Array(257).fill(result.cells[0]) }));
});

test("Cable traces and paths use unpaginated records and offer SVG for traces", () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const inv = new Inventory();
  const named = (name: string) => ({ name, slug: name.toLowerCase() });
  const site = inv.save("dcim/sites", named("Site"));
  const manufacturer = inv.save("dcim/manufacturers", named("Maker"));
  const type = inv.save("dcim/device-types", {
    manufacturer: manufacturer.id,
    model: "Model",
    slug: "model",
  });
  const role = inv.save("dcim/device-roles", {
    ...named("Switch"),
    color: "336699",
  });
  const device = (name: string) =>
    inv.save("dcim/devices", {
      name,
      site: site.id,
      device_type: type.id,
      role: role.id,
    }).id;
  const source = inv.save("dcim/interfaces", {
    device: device("Alpha"),
    name: "eth0",
    type: "1000base-t",
  });
  const target = inv.save("dcim/rear-ports", {
    device: device("Beta"),
    name: "Rear",
    type: "8p8c",
    positions: 1,
  });
  inv.save("dcim/cables", {
    a_terminations: [{ object_type: "dcim.interface", object_id: source.id }],
    b_terminations: [{ object_type: "dcim.rearport", object_id: target.id }],
  });
  for (const [action, row, expected] of [
    ["trace", source, 6],
    ["paths", target, 4],
  ] as const) {
    const endpoints = Object.entries(paths).filter(([path]) =>
      path.endsWith("/" + action + "/"),
    );
    assert.equal(endpoints.length, expected);
    for (const [, item] of endpoints) {
      assert.ok(item.get && item.head && !item.post && item.get.responses[404]);
      const success = item.get.responses[200];
      assert.ok("content" in success && success.content);
      assert.equal(
        Boolean(success.content["image/svg+xml"]),
        action === "trace",
      );
    }
    const path = "/api/" + row.path + "/{id}/" + action + "/";
    const operation = paths[path].get;
    const success = operation?.responses[200];
    assert.ok(success && "content" in success && success.content);
    const validate = ajv.compile({
      components,
      ...success.content["application/json"].schema,
    });
    const url = new URL(
      path.replace("{id}", String(row.id)),
      spec.servers[0].url,
    );
    const result = trace(inv, url);
    assert.ok(Array.isArray(result) && result.length);
    assert.ok(validate(result), JSON.stringify(validate.errors));
    assert.ok(!validate([[[], []]]));
    if (action === "trace") {
      assert.equal(
        operation?.parameters?.find((p) => p.name === "width")?.schema.default,
        400,
      );
      url.search = "?render=svg";
      assert.match(String(trace(inv, url)), /^<svg /);
    }
  }
});

test("Branch controls and inventory headers keep the main and branch operations distinct", () => {
  const root = "/api/plugins/branching/branches/",
    detail = root + "{id}/";
  const header = "X-Infralynx-Branch";
  for (const [path, item] of Object.entries(paths)) {
    const selected = item.parameters?.find((p) => p.name === header);
    const expected =
      catalog.some((r) => path.startsWith("/api/" + r.path + "/")) ||
      path === "/api/search/" ||
      path === "/api/ipam/map/" ||
      path === "/api/dcim/site-map/" ||
      path.startsWith("/api/dcim/cable-terminations/") ||
      path === "/api/dcim/connected-device/";
    assert.equal(Boolean(selected), expected, path);
    if (selected) assert.ok(selected.in === "header" && !selected.required);
  }
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  const headerSchema = paths["/api/dcim/devices/"].parameters?.find(
    (p) => p.name === header,
  )?.schema;
  assert.ok(headerSchema);
  const branchId = ajv.compile(headerSchema);
  assert.ok(branchId("branch01") && !branchId("MAIN") && !branchId("branch-1"));
  assert.ok(paths[root].get && paths[root].post?.responses["201"]);
  assert.ok(
    paths[detail].get &&
      paths[detail].delete?.responses["204"] &&
      paths[detail + "diff/"].get,
  );
  const input = (path: string) => {
    const schema =
      paths[path].post?.requestBody?.content["application/json"].schema;
    assert.ok(schema);
    return ajv.compile({ components, ...schema });
  };
  const create = input(root);
  assert.ok(
    create({ name: "Test", description: "Review" }) &&
      create({ name: "Test", parent_id: null }) &&
      create({ name: "Test", parent_id: 7 }) &&
      !create({ name: "Test", parent_id: 0 }) &&
      !create({ name: "Test", parent_id: "7" }) &&
      !create({ name: "Test", parent_id: 2147483648 }) &&
      !create({ name: "Main" }) &&
      !create({ name: " " }) &&
      !create({ name: "Test", status: "ready" }),
  );
  const branch = {
    id: 1,
    schema_id: "abc12345",
    parent_id: null,
    parent_name: null,
    depth: 1,
    change_count: 1,
    name: "Test",
    description: "",
    owner: "operator",
    status: "ready",
    created: new Date(0).toISOString(),
    last_updated: new Date(0).toISOString(),
    last_sync: null,
    merged_time: null,
  };
  const validBranch = ajv.compile({ components, ...components.schemas.Branch });
  assert.ok(validBranch(branch));
  assert.ok(
    validBranch({ ...branch, parent_id: 7, parent_name: "Source", depth: 12 }),
  );
  assert.ok(!validBranch({ ...branch, depth: 13 }));
  assert.ok(!validBranch({ ...branch, change_count: -1 }));
  const change = {
    path: "dcim/sites",
    id: 1,
    action: "create",
    fields: ["name"],
    conflicts: [],
    base: null,
    main: null,
    branch: { name: "Site" },
  };
  for (const action of ["sync", "merge", "revert"]) {
    const path = detail + action + "/";
    const operation = paths[path].post;
    assert.ok(operation?.responses["409"] && !paths[path].get);
    const commit = input(path);
    assert.ok(
      commit({ commit: false }) &&
        commit({ commit: true }) &&
        !commit({}) &&
        !commit({ commit: "true" }) &&
        !commit({ commit: false, force: true }),
    );
    const ok = operation.responses["200"];
    assert.ok("content" in ok && ok.content);
    const output = ajv.compile({
      components,
      ...ok.content["application/json"].schema,
    });
    assert.ok(
      output({
        action,
        committed: false,
        count: 1,
        conflicts: 0,
        results: [change],
        branch,
      }),
    );
    assert.ok(
      !output({
        action,
        committed: false,
        count: 1,
        conflicts: 0,
        results: [change],
      }),
    );
  }
});

test("Inventory collections, details, read-only views and action methods reflect their handlers", () => {
  for (const r of catalog) {
    const root = "/api/" + r.path + "/";
    assert.deepEqual(Object.keys(paths[root]).sort(), [
      "delete",
      "get",
      "head",
      "options",
      "parameters",
      "patch",
      "post",
      "put",
    ]);
    assert.deepEqual(Object.keys(paths[root + "{id}/"]).sort(), [
      "delete",
      "get",
      "head",
      "options",
      "parameters",
      "patch",
      "put",
    ]);
    assert.equal(paths[root].get?.operationId, r.operations.get);
    const writable =
      components.schemas["Patched" + r.model + "Request"].properties;
    assert.ok(writable);
    for (const [key, field] of Object.entries(r.fields)) {
      assert.equal(
        Object.hasOwn(writable, key),
        !field.readOnly,
        r.path + " " + key,
      );
    }
  }
  for (const route of [
    "core/object-changes",
    "core/object-types",
    "users/users",
    "dcim/cable-terminations",
  ]) {
    for (const suffix of ["", "{id}/"]) {
      const item = paths["/api/" + route + "/" + suffix];
      assert.ok(
        item.get && !item.post && !item.put && !item.delete && !item.patch,
      );
    }
  }
  assert.ok(paths["/api/plugins/"].get);
  assert.equal(
    paths["/api/dcim/connected-device/"].get?.parameters?.filter(
      (p) => p.required,
    ).length,
    2,
  );
  assert.equal(
    Object.keys(paths).filter((p) => p.includes("/available-")).length,
    5,
  );
  assert.equal(
    Object.keys(paths).filter((p) => p.endsWith("/import/")).length,
    4,
  );
  assert.equal(
    Object.keys(paths).filter((p) => p.endsWith("/export/")).length,
    4,
  );
  assert.ok(!paths["/api/dcim/devices/import/"]);
  const yaml =
    paths["/api/dcim/device-types/{id}/export/"].get?.responses["200"];
  assert.ok(yaml && "content" in yaml && yaml.content?.["application/yaml"]);
});

test("JSON Schema 2020-12 validates required fields, nested lookups, bulk and partial writes", () => {
  const ajv = new Ajv2020({
    strict: false,
    validateFormats: false,
    inlineRefs: false,
  });
  for (const [key, schema] of Object.entries(components.schemas))
    assert.ok(ajv.validateSchema(schema), key);
  function input(
    path: string,
    method: "post" | "put" | "patch" | "delete" = "post",
  ) {
    const schema =
      paths["/api/" + path + "/"][method]?.requestBody?.content[
        "application/json"
      ].schema;
    assert.ok(schema);
    return ajv.compile({
      components: { schemas: components.schemas },
      ...schema,
    });
  }
  const root = "dcim/manufacturers";
  const create = input(root),
    update = input(root, "put"),
    patch = input(root, "patch"),
    remove = input(root, "delete");
  const maker = { name: "Example", slug: "example" };
  assert.ok(create(maker) && create([maker]));
  assert.ok(
    !create([]) &&
      !create({ name: "Example" }) &&
      !create({ ...maker, slug: "has spaces" }),
  );
  assert.ok(
    update([{ ...maker, id: 1 }]) && !update([maker]) && !update([{ id: 1 }]),
  );
  assert.ok(
    patch([{ id: 1, description: "Updated" }]) &&
      !patch([{ description: "Missing ID" }]),
  );
  assert.ok(remove([{ id: 1 }]) && !remove([{ id: 0 }]) && !remove({ id: 1 }));
  const types = input("dcim/device-types");
  const deviceType = { model: "EX-1", slug: "example" };
  assert.ok(
    types({ ...deviceType, manufacturer: 1 }) &&
      types({ ...deviceType, manufacturer: { slug: "example" } }),
  );
  assert.ok(!types({ ...deviceType, manufacturer: {} }));
  const ip = input("ipam/prefixes/{id}/available-ips");
  assert.ok(
    ip({}) && ip([{ prefix_length: 24 }]) && !ip({ prefix_length: 129 }),
  );
  const prefix = input("ipam/prefixes/{id}/available-prefixes");
  assert.ok(prefix({ prefix_length: 26 }) && !prefix({}));
  const vlan = input("ipam/vlan-groups/{id}/available-vlans");
  assert.ok(vlan({ name: "Blue" }) && !vlan({}));
  const load = input("dcim/device-types/import");
  assert.ok(load({ yaml: "{}", dry_run: true }) && !load({ yaml: "{}" }));
  assert.ok(load({ yaml: "{}", dry_run: true, format: "infralynx" }));
});
