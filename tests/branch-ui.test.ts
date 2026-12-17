import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { render } from "../src/ui.ts";
import { catalog } from "../src/catalog.ts";

const browser = (file: string) =>
  import(new URL(`../public/${file}.js`, import.meta.url).href);
const { start } = await browser("app");
const { request, setBranchResolver } = await browser("common");

const base = "/api/plugins/branching/branches/";
const key = "infralynx:branch:operator";
const header = "X-Infralynx-Branch";
const row = {
  id: 7,
  schema_id: "123abc45",
  name: "QA <b>work</b>",
  description: "Inventory changes",
  status: "ready",
  owner: "operator",
  created: "2026-01-01T00:00:00Z",
  last_updated: "2026-01-02T00:00:00Z",
  last_sync: null,
  merged_time: null,
};
const selected = JSON.stringify({ schema_id: row.schema_id, name: row.name });
const original = globalThis.fetch;
let dom: JSDOM;
interface Call {
  method: string;
  path: string;
  branch: string | null;
  body?: Record<string, unknown>;
}
interface Options {
  path?: string;
  operator?: boolean;
  enabled?: boolean;
  raw?: string;
  rows?: (Omit<typeof row, "merged_time"> & {
    merged_time: string | null;
    parent_id?: number | null;
    parent_name?: string | null;
    change_count?: number;
  })[];
  conflict?: boolean;
  maintenance?: boolean;
}
function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  assert.ok(element, selector);
  return element;
}
async function click(selector: string) {
  find(selector).click();
  await new Promise((resolve) => setImmediate(resolve));
}
const button = (name: string) => `[data-branch-action="${name}"]`;
async function openPage(options: Options = {}) {
  const origin = "https://infralynx.test";
  dom = new JSDOM(render(), { url: origin + (options.path ?? "/branches/") });
  const w = dom.window;
  const navigations: string[] = [];
  Object.assign(w, { matchMedia: () => ({ matches: false }) });
  Object.assign(globalThis, {
    window: w,
    document: w.document,
    location: {
      origin,
      pathname: w.location.pathname,
      search: w.location.search,
      replace: (value: string) => navigations.push(value),
    },
    history: w.history,
    sessionStorage: w.sessionStorage,
    localStorage: w.localStorage,
  });
  if (options.raw !== undefined) sessionStorage.setItem(key, options.raw);
  const calls: Call[] = [];
  const rows = options.rows ?? [row];
  globalThis.fetch = async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const branch = new Headers(init?.headers).get(header);
    const body: Record<string, unknown> | undefined = init?.body
      ? JSON.parse(String(init.body))
      : undefined;
    calls.push({ path, method, branch, body });
    if (path === "/api/auth/check/")
      return Response.json({
        username: "operator",
        write: options.operator ?? true,
      });
    if (path === "/api/preferences/")
      return Response.json({
        BRANCHING_ENABLED: options.enabled ?? true,
        DATE_FORMAT: "MM/DD/YYYY",
        TIME_ZONE: "America/Chicago",
        MAINTENANCE_MODE: options.maintenance ?? false,
      });
    if (path === "/api/catalog/") return Response.json(catalog);
    if (path.startsWith("/api/ipam/rirs/?"))
      return Response.json({
        count: 1,
        next: null,
        results: [{ id: 13, name: "Branch registry", slug: "branch-registry" }],
      });
    if (path === base)
      return method === "POST"
        ? Response.json({ ...row, ...body }, { status: 201 })
        : Response.json({ count: rows.length, results: rows });
    if (path === base + "7/")
      return method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json(row);
    if (path.startsWith(base + "7/")) {
      const action = path.split("/").at(-2);
      const conflicts = options.conflict ? ["name"] : [];
      const report = {
        count: 1,
        conflicts: conflicts.length,
        results: [
          {
            path: "dcim/sites",
            id: 12,
            action: "update",
            fields: ["name"],
            conflicts,
            base: { name: "base" },
            main: { name: "main" },
            branch: { name: "<b>proposed</b>" },
          },
        ],
      };
      if (action === "diff") return Response.json(report);
      return Response.json({
        ...report,
        action,
        committed: body?.commit,
        branch: {
          ...row,
          status: action === "merge" && body?.commit ? "merged" : "ready",
        },
      });
    }
    if (path === "/api/dcim/device-types/2/")
      return Response.json({ id: 2, model: "Test", slug: "test" });
    if (path.endsWith("/export/")) return new Response("model: Test");
    return Response.json({ count: 0, results: [] });
  };
  await start();
  return { calls, navigations };
}
afterEach(() => {
  setBranchResolver();
  globalThis.fetch = original;
  dom?.window.close();
  for (const name of [
    "window",
    "document",
    "location",
    "history",
    "sessionStorage",
    "localStorage",
  ])
    Reflect.deleteProperty(globalThis, name);
});

test("operator creates a branch, selects it per tab and explicitly returns to main", async () => {
  const { calls, navigations } = await openPage({ rows: [] });
  find<HTMLInputElement>("#branch-name").value = row.name;
  find<HTMLTextAreaElement>("#branch-description").value = row.description;
  await click("#branch-create");
  assert.deepEqual(calls.at(-1), {
    method: "POST",
    path: base,
    branch: null,
    body: { name: row.name, description: row.description },
  });
  assert.equal(find<HTMLInputElement>("#branch-name").value, "");
  assert.equal(sessionStorage.getItem(key), null);
  assert.equal(document.querySelector("[data-branch-row] b"), null);
  await click(button("select"));
  assert.equal(sessionStorage.getItem(key), selected);
  assert.equal(
    find("[data-branch-row] time").textContent,
    "01/01/2026 18:00:00 America/Chicago",
  );
  assert.equal(localStorage.getItem(key), null);
  assert.ok(find("#branch-banner").textContent.includes(row.name));
  assert.ok(calls.every((c) => c.branch === null));
  await click("#branch-return");
  assert.equal(sessionStorage.getItem(key), null);
  assert.deepEqual(navigations, ["/"]);
});

test("registry settings use the branch inventory and suppress editing in maintenance", async () => {
  const { calls } = await openPage({
    raw: selected,
    path: "/admin/settings/registries/",
    maintenance: true,
  });
  assert.equal(calls.at(-1)?.branch, row.schema_id);
  assert.match(find("#registry-list").textContent, /Branch registry/);
  assert.equal(
    document.querySelector(
      '#page-content a[href$="/edit/"],#page-content a[href$="/add/"]',
    ),
    null,
  );
});
test("RIR pickers load options from the selected branch", async () => {
  const { calls } = await openPage({
    raw: selected,
    path: "/ipam/aggregates/add/",
  });
  assert.equal(calls.at(-1)?.branch, row.schema_id);
  assert.equal(
    find('#id_rir option[value="13"]').textContent,
    "Branch registry",
  );
});
test("only inventory requests carry the active branch, including search and writes", async () => {
  const { calls } = await openPage({ raw: selected, path: "/dcim/sites/" });
  assert.equal(calls.at(-1)?.branch, row.schema_id);
  for (const path of [
    "/api/search/?q=test",
    "/api/dcim/connected-device/",
    "/api/dcim/cable-terminations/",
    "/api/dcim/sites/8/",
    "/api/dcim/device-types/import/",
  ]) {
    await request(path, path.endsWith("import/") ? "POST" : "GET");
    assert.equal(calls.at(-1)?.branch, row.schema_id, path);
  }
  for (const path of [
    "/api/",
    "/api/status/",
    "/api/settings/",
    "/api/auth/check/",
    "/api/preferences/",
    "/api/schema/",
    "/api/catalog/",
    "/api/core/object-changes/",
    "/api/library/?kind=device-types",
    base,
  ]) {
    await request(path);
    assert.equal(calls.at(-1)?.branch, null, path);
  }
  const count = calls.length;
  sessionStorage.removeItem(key);
  await assert.rejects(
    request("/api/dcim/sites/", "POST", { name: "stale" }),
    /selection changed/,
  );
  assert.equal(calls.length, count);
});

test("disabled branching with a stored selection blocks inventory writes instead of targeting main", async () => {
  const { calls } = await openPage({ enabled: false, raw: selected });
  assert.equal(document.querySelector("#branch-list"), null);
  assert.equal(document.querySelector('a[href="/branches/"]'), null);
  assert.ok(find("#branch-return"));
  assert.match(find("#branch-banner").textContent, /unavailable/);
  await assert.rejects(
    request("/api/dcim/sites/", "POST", { name: "draft" }),
    /unavailable/,
  );
  assert.ok(!calls.some((c) => c.path === base || c.method === "POST"));
});

test("operators with a corrupt branch selection must explicitly recover before writing", async () => {
  const { calls } = await openPage({ raw: "invalid" });
  assert.ok(find("#branch-return"));
  await assert.rejects(request("/api/dcim/sites/1/", "DELETE"), /unavailable/);
  assert.ok(calls.every((c) => c.method === "GET"));
});
test("read-only users cannot load branch controls or the API", async () => {
  const { calls } = await openPage({ operator: false });
  assert.match(find("#page-content").textContent, /Access denied/);
  assert.equal(document.querySelector('a[href="/branches/"]'), null);
  assert.ok(!calls.some((c) => c.path === base));
});

test("diff is read-only, sync, merge and revert each require a separate preview", async () => {
  const { calls } = await openPage({ raw: selected });
  await click(button("diff"));
  assert.equal(calls.at(-1)?.method, "GET");
  assert.equal(calls.at(-1)?.path, base + "7/diff/");
  assert.ok(find("#branch-review").textContent.includes("<b>proposed</b>"));
  assert.equal(
    document.querySelector("#branch-review b, #branch-commit"),
    null,
  );
  for (const action of ["sync", "merge", "revert"]) {
    await click(button(action));
    assert.deepEqual(calls.at(-1), {
      method: "POST",
      path: base + "7/" + action + "/",
      body: { commit: false },
      branch: null,
    });
    await click("#branch-commit");
    assert.deepEqual(calls.at(-1), {
      method: "POST",
      path: base + "7/" + action + "/",
      body: { commit: true },
      branch: null,
    });
    assert.equal(document.querySelector("#branch-commit"), null);
    if (action === "merge") {
      assert.equal(document.querySelector(button("select")), null);
      await assert.rejects(
        request("/api/dcim/sites/9/", "PATCH", {}),
        /unavailable/,
      );
    }
  }
  await request("/api/dcim/sites/");
  assert.equal(calls.at(-1)?.branch, row.schema_id);
});

test("conflicts block commits, and deleting a branch requires a separate confirmation", async () => {
  const { calls } = await openPage({ conflict: true });
  await click(button("merge"));
  assert.match(find("#branch-review").textContent, /Conflicting fields/);
  assert.equal(document.querySelector("#branch-commit"), null);
  await click(button("delete"));
  await click("#branch-close");
  assert.ok(
    !calls.some((c) => c.method === "DELETE" || c.body?.commit === true),
  );
  await click(button("delete"));
  await click("#branch-delete-confirm");
  assert.equal(calls.at(-1)?.method, "DELETE");
  assert.equal(calls.at(-1)?.path, base + "7/");
  assert.equal(calls.at(-1)?.branch, null);
  assert.equal(document.querySelector("[data-branch-row]"), null);
});
test("branch history places the newest linked heads first and joins forks to the actual parent", async () => {
  const child = {
    ...row,
    id: 9,
    schema_id: "abcd2345",
    name: "child",
    parent_id: row.id,
    parent_name: row.name,
    change_count: 4,
    created: "2026-01-03T00:00:00Z",
    last_updated: "2026-01-04T00:00:00Z",
  };
  const merged = {
    ...row,
    id: 8,
    schema_id: "abc12345",
    name: "merged",
    status: "merged",
    merged_time: "2026-01-05T00:00:00Z",
  };
  await openPage({ rows: [row, child, merged] });
  const graph = find("#branch-graph");
  const links = [
    ...graph.querySelectorAll<HTMLAnchorElement>(".graph-branch a"),
  ];
  assert.deepEqual(
    links.map((a) => a.hash),
    ["#branch-8", "#branch-9", "#branch-7"],
  );
  assert.ok(
    links.every((a) =>
      document.querySelector(a.hash)?.matches("[data-branch-row]"),
    ),
  );
  assert.equal(graph.querySelectorAll(".history-merge").length, 1);
  assert.equal(
    graph.querySelectorAll('.history-fork[data-source="7"]').length,
    1,
  );
  assert.equal(
    graph.querySelectorAll('.history-fork[data-source="main"]').length,
    2,
  );
  assert.equal(
    graph.querySelectorAll(".history-dot").length,
    graph.querySelectorAll(".history-row").length,
  );
  assert.match(
    find(".graph-branch time").textContent,
    /01\/04\/2026 18:00:00 America\/Chicago/,
  );
  assert.match(graph.textContent, /4 changes/);
  assert.match(graph.textContent, /Forked from QA <b>work<\/b>/);
  assert.equal(graph.querySelector("b"), null);
});
test("a removed source never gains a fabricated line to main", async () => {
  await openPage({
    rows: [
      { ...row, parent_id: 4, parent_name: null, last_updated: row.created },
    ],
  });
  assert.equal(document.querySelector("#branch-graph .history-fork"), null);
  assert.match(
    find("#branch-graph .history-event:last-child").textContent,
    /Main inventory/,
  );
  assert.match(
    find(".graph-branch .history-event").textContent,
    /removed source/,
  );
  assert.equal(document.querySelectorAll(".history-origin").length, 0);
});
test("maintenance prevents branch commits, creation and deletion", async () => {
  const { calls } = await openPage({ maintenance: true });
  assert.equal(
    document.querySelector(
      "#branch-create, [data-branch-action=delete], [data-branch-action=sync], [data-branch-action=merge]",
    ),
    null,
  );
  await click(button("diff"));
  assert.equal(document.querySelector("#branch-commit"), null);
  assert.ok(calls.every((c) => c.method === "GET"));
});
test("branch YAML export uses an authenticated fetch with no direct main link", async () => {
  const { calls } = await openPage({
    path: "/dcim/device-types/2/",
    raw: selected,
  });
  assert.equal(document.querySelector('a[href$="/export/"]'), null);
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  let blob = "";
  try {
    dom.window.HTMLAnchorElement.prototype.click = function () {
      blob = this.href;
    };
    await click("#export-yaml");
    assert.equal(calls.at(-1)?.path, "/api/dcim/device-types/2/export/");
    assert.equal(calls.at(-1)?.branch, row.schema_id);
    assert.match(blob, /^blob:/);
  } finally {
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
    if (blob) URL.revokeObjectURL(blob);
  }
});
