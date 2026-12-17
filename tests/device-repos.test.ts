import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";

const browser = (file: string) =>
  import(new URL(`../public/${file}.js`, import.meta.url).href);
const { deviceRepos } = await browser("device-repos");
const { setBranchResolver } = await browser("common");
const { settingsPage } = await browser("settings");
const base = "/api/library/repositories/";
const inventory = "/api/dcim/device-types/import/";
const first = {
  name: "acme/racks",
  revision: "v1",
  definitions: 38,
  images: 36,
  linked: 21,
  updated: "2026-01-02T04:30:00Z",
};
const second = { ...first, name: "lab/switches" };
const record = {
  id: 94,
  manufacturer: "Test <b>lab</b>",
  model: "SW01",
  slug: "sw01",
  front: true,
  rear: true,
};
const yaml = "model: SW01\nmanufacturer: Test <script>alert(0)</script>\n";
const loading = {
  name: first.name,
  status: "loading",
  definitions: 0,
  images: 4,
};
const catalog = { repositories: [first, second], job: null };
interface Call {
  url: string;
  method: string;
  branch: string | null;
  body: Record<string, unknown>;
}
let dom: JSDOM;
let poll: (() => Promise<void>) | undefined;
const calls: Call[] = [];
const original = globalThis.fetch;
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function open(write = true, reply?: (call: Call) => unknown) {
  dom = new JSDOM('<div id="page-content"></div>', {
    url: "https://inventory.test/admin/settings/device-library/",
  });
  const win = dom.window;
  Object.assign(globalThis, {
    document: win.document,
    window: win,
    location: win.location,
  });
  Object.assign(win, {
    setTimeout: (fn: () => Promise<void>, ms: number) => {
      assert.equal(ms, 2500);
      poll = fn;
      return 1;
    },
    clearTimeout: () => {
      poll = undefined;
    },
  });
  setBranchResolver((url: string) =>
    url === inventory ? "123abc45" : undefined,
  );
  globalThis.fetch = async (url, init) => {
    const call: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      branch: new Headers(init?.headers).get("X-Infralynx-Branch"),
      body: init?.body ? JSON.parse(String(init.body)) : {},
    };
    calls.push(call);
    const value = await reply?.(call);
    if (value !== undefined)
      return value instanceof Response ? value : Response.json(value);
    if (call.url === base)
      return Response.json(call.method === "POST" ? { job: loading } : catalog);
    if (call.url.startsWith(base + "definitions/?"))
      return Response.json({ count: 40, results: [record] });
    if (call.url === base + "definitions/94/")
      return Response.json({ ...record, yaml });
    if (call.url === inventory)
      return Response.json({
        count: 1,
        dry_run: call.body.dry_run,
        results: [{ ...record, id: 41, components: 8 }],
      });
    throw Error("Unexpected request " + call.url);
  };
  await deviceRepos(write, {
    DATE_FORMAT: "MM/DD/YYYY",
    TIME_ZONE: "America/Chicago",
  });
}
function find<T extends HTMLElement = HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);
  assert.ok(node, selector);
  return node;
}
const input = (selector: string) => find<HTMLInputElement>(selector);
const select = () => find<HTMLSelectElement>("#repository-select");
async function click(selector: string) {
  find(selector).click();
  await tick();
}
function changeRepo() {
  select().value = second.name;
  select().dispatchEvent(new dom.window.Event("change"));
}
async function view() {
  input("#definition-query").value = "ap & rack";
  await click("#definition-search");
  await click("[data-definition]");
}
afterEach(() => {
  globalThis.fetch = original;
  setBranchResolver();
  calls.length = 0;
  poll = undefined;
  dom.window.close();
  for (const name of ["document", "window", "location"])
    Reflect.deleteProperty(globalThis, name);
});

test("device library settings show per-repository backup, local time, counts and safe image previews", async () => {
  await open();
  assert.equal(settingsPage(location.pathname)?.id, "device-library");
  assert.equal(calls.length, 1);
  assert.match(
    find("#repository-info time").textContent,
    /01\/01\/2026 22:30:00 America\/Chicago/,
  );
  assert.match(find(".repo-metrics").textContent, /Matched images21/);
  changeRepo();
  const backup = new URL(find<HTMLAnchorElement>("#repo-backup").href);
  assert.equal(backup.origin, location.origin);
  assert.equal(backup.pathname, base + "archive/");
  assert.equal(backup.searchParams.get("name"), second.name);
  await view();
  const search = new URL(calls[1].url, location.origin);
  assert.equal(search.searchParams.get("q"), "ap & rack");
  assert.equal(search.searchParams.get("name"), second.name);
  assert.match(find("#definition-count").textContent, /1 of 40/);
  assert.equal(
    document.querySelector(
      "#definition-detail script,#definition-title b,#definition-results b",
    ),
    null,
  );
  assert.equal(find("#definition-detail pre").textContent, yaml);
  assert.deepEqual(
    [...document.querySelectorAll("#definition-detail img")].map((x) =>
      x.getAttribute("src"),
    ),
    [base + "definitions/94/front/", base + "definitions/94/rear/"],
  );
  assert.ok(calls.every((c) => c.method === "GET" && c.branch === null));
  await click("#definition-back");
  assert.equal(document.activeElement?.getAttribute("data-definition"), "94");
});
test("sync requires a fresh explicit review and polls progress until the catalog is replaced", async () => {
  let refreshed = false;
  await open(true, (call) =>
    call.url === base && call.method === "GET" && refreshed
      ? {
          repositories: [{ ...first, revision: "next" }, second],
          job: { ...loading, status: "complete", definitions: 70 },
        }
      : undefined,
  );
  input("#repo-name").value = first.name;
  input("#repo-revision").value = "HEAD";
  await click("#repo-review");
  assert.equal(find("#repo-confirmation").hidden, false);
  await click("#repo-cancel");
  assert.equal(find("#repo-confirmation").hidden, true);
  await click("#repo-review");
  input("#repo-revision").value = "feature/layout";
  input("#repo-revision").dispatchEvent(
    new dom.window.Event("input", { bubbles: true }),
  );
  assert.equal(find("#repo-confirmation").hidden, true);
  await click("#repo-review");
  assert.equal(calls.length, 1);
  await click("#repo-confirm");
  assert.deepEqual(calls[1], {
    method: "POST",
    url: base,
    branch: null,
    body: { name: first.name, revision: "feature/layout" },
  });
  assert.match(find("#repo-status").textContent, /4 images/);
  assert.ok(find<HTMLFieldSetElement>("#repo-sync-fields").disabled);
  assert.ok(poll);
  refreshed = true;
  await poll();
  assert.match(find("#repo-status").textContent, /Sync complete/);
  assert.match(find("#repository-info").textContent, /next/);
  assert.equal(select().options.length, 2);
  assert.equal(poll, undefined);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});
test("sync rejects URLs and token-style input locally and cannot queue an unreviewed request", async () => {
  await open();
  for (const value of [
    "https://example.test/repo",
    "user:token@github.test/repo",
    "repo/..",
    "repo/.hidden",
  ]) {
    input("#repo-name").value = value;
    await click("#repo-review");
    assert.match(find("#errors").textContent, /owner\/repository/);
  }
  input("#repo-name").value = "owner/repository";
  assert.equal(input("#repo-revision").maxLength, 120);
  for (const ref of [".hidden", "branch//child", "branch/", "r".repeat(121)]) {
    input("#repo-revision").value = ref;
    await click("#repo-review");
    assert.match(find("#errors").textContent, /commit SHA/);
  }
  input("#repo-revision").value = "HEAD";
  await click("#repo-confirm");
  assert.equal(calls.length, 1);
});
test("sync can resume status checks after a transient failure, escapes errors and preserves the installed catalog", async () => {
  let attempt = 0;
  await open(true, () => {
    if (++attempt === 1) return { ...catalog, job: loading };
    if (attempt === 2)
      return Response.json({ detail: "Unavailable" }, { status: 503 });
    return {
      ...catalog,
      job: { ...loading, status: "failed", error: "Unable to fetch <img>" },
    };
  });
  assert.ok(poll);
  await poll();
  assert.equal(find("#repo-refresh").hidden, false);
  await click("#repo-refresh");
  assert.match(find("#repo-status").textContent, /Unable to fetch <img>/);
  assert.equal(document.querySelector("#repo-status img"), null);
  assert.equal(select().options.length, 2);
  assert.ok(calls.every((c) => c.method === "GET"));
});
test("device type import requires dry run and explicit confirmation on the same branch", async () => {
  await open();
  await view();
  assert.equal(document.querySelector("#definition-import"), null);
  await click("#definition-preview");
  assert.match(find("#definition-summary").textContent, /8 components/);
  assert.deepEqual(calls.at(-1), {
    url: inventory,
    method: "POST",
    branch: "123abc45",
    body: { yaml, repository_definition: 94, dry_run: true },
  });
  await click("#definition-import");
  assert.deepEqual(calls.at(-1), {
    url: inventory,
    method: "POST",
    branch: "123abc45",
    body: { yaml, repository_definition: 94, dry_run: false },
  });
  assert.equal(
    find("#definition-summary a").getAttribute("href"),
    "/dcim/device-types/41/",
  );
  assert.equal(document.querySelector("#definition-import"), null);
  assert.equal(calls.filter((c) => c.method === "POST").length, 2);
});
test("changing repositories drops the preview and prevents stale imports", async () => {
  await open();
  await view();
  await click("#definition-preview");
  changeRepo();
  assert.equal(
    document.querySelector(
      "#definition-import,#definition-title,[data-definition]",
    ),
    null,
  );
  assert.equal(input("#definition-query").value, "");
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
});
test("late search results from the previous repository cannot replace the current selection", async () => {
  const pending = Promise.withResolvers<Response>();
  await open(true, (call) =>
    call.url.startsWith(base + "definitions/?") ? pending.promise : undefined,
  );
  await click("#definition-search");
  changeRepo();
  pending.resolve(Response.json({ count: 1, results: [record] }));
  await tick();
  assert.equal(select().value, second.name);
  assert.equal(document.querySelector("[data-definition]"), null);
});
test("failed or multi-record dry runs do not enable commit", async () => {
  await open(true, (call) =>
    call.url === inventory
      ? { count: 2, dry_run: true, results: [record, record] }
      : undefined,
  );
  await view();
  await click("#definition-preview");
  assert.equal(document.querySelector("#definition-import"), null);
  assert.match(find("#errors").textContent, /Expected one device type/);
});
test("read-only library permits search and backups without sync or import controls", async () => {
  await open(false);
  await view();
  assert.ok(find("#repo-backup"));
  assert.ok(find("#definition-detail pre"));
  assert.equal(
    document.querySelector(
      "#repo-sync,#repo-review,#definition-action,#definition-import",
    ),
    null,
  );
  assert.ok(calls.every((c) => c.method === "GET"));
});
test("empty library disables browsing until an installation is available", async () => {
  await open(true, () => ({ repositories: [], job: null }));
  assert.match(find("#repository-info").textContent, /No repositories/);
  assert.ok(find<HTMLFieldSetElement>("#repo-catalog").disabled);
  assert.equal(document.querySelector("#repo-backup"), null);
  assert.ok(find("#repo-review"));
});
