import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { resource } from "../src/catalog.ts";

const browser = (file: string) =>
  import(new URL(`../public/${file}.js`, import.meta.url).href);
const { edit } = await browser("forms");
const { setBranchResolver } = await browser("common");
const tags = "/api/extras/tags/";
const existing = {
  id: 51,
  name: "Test <b>lab</b>",
  slug: "lab",
  object_types: ["dcim.manufacturer"],
};
const other = {
  id: 91,
  name: "Server",
  slug: "server",
  object_types: ["dcim.device"],
};
const saved = { id: 8, name: "Partners", slug: "partners", tags: [existing] };
const original = globalThis.fetch;
let dom: JSDOM;
interface Call {
  path: string;
  method: string;
  body: Record<string, unknown>;
  branch: string | null;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const calls: Call[] = [];
async function open(
  options: {
    editing?: boolean;
    search?: (
      path: string,
      signal?: AbortSignal | null,
    ) => Response | Promise<Response>;
    failure?: boolean;
  } = {},
) {
  dom = new JSDOM('<div id="errors"></div><main id="page-content"></main>', {
    url: "https://test.invalid/dcim/manufacturers/add/",
  });
  const win = dom.window;
  Object.assign(globalThis, {
    document: win.document,
    window: win,
    location: win.location,
  });
  setBranchResolver(() => "abc23456");
  globalThis.fetch = async (url, init) => {
    const path = String(url);
    const call = {
      path,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : {},
      branch: new Headers(init?.headers).get("X-Infralynx-Branch"),
    };
    calls.push(call);
    if (path.startsWith(tags + "?"))
      return (
        options.search?.(path, init?.signal) ??
        Response.json({ count: 2, results: [other, existing], next: null })
      );
    if (path === tags && call.method === "POST")
      return options.failure
        ? Response.json({ slug: ["Already in use."] }, { status: 400 })
        : Response.json({ id: 44, ...call.body }, { status: 201 });
    if (call.method === "GET") return Response.json(saved);
    if (call.method === "PATCH")
      return Response.json(
        { detail: "Simulated validation error" },
        { status: 400 },
      );
    return Response.json({ ...saved, ...call.body });
  };
  await edit(resource("dcim/manufacturers"), options.editing ? "8" : undefined);
}
afterEach(() => {
  calls.length = 0;
  globalThis.fetch = original;
  setBranchResolver();
  dom?.window.close();
  for (const key of ["document", "window", "location"])
    Reflect.deleteProperty(globalThis, key);
});
function find<T extends HTMLElement = HTMLElement>(selector: string) {
  const el = document.querySelector<T>(selector);
  assert.ok(el, selector);
  return el;
}
const input = (selector: string) => find<HTMLInputElement>(selector);
const form = () => find<HTMLFormElement>("#edit-form");
const empty = () => Response.json({ count: 0, results: [], next: null });
async function search(value: string) {
  const query = input("#tag-query");
  query.value = value;
  query.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  find("#tag-search").click();
  await tick();
}
async function saveAnother() {
  form().requestSubmit(find("button[name=_addanother]"));
  await tick();
}

test("optional tags are omitted on untouched objects, even with a pending query", async () => {
  await open();
  input("#id_name").value = "North";
  input("#id_slug").value = "north";
  await search("Lab");
  assert.equal(calls.length, 1);
  await saveAnother();
  assert.deepEqual(calls.at(-1)?.body, { name: "North", slug: "north" });
});
test("tag search respects object types and branch headers, escapes names and sends IDs once", async () => {
  await open();
  input("#id_name").value = "North";
  input("#id_slug").value = "north";
  await search("Lab & local");
  assert.equal(
    new URL(calls[0].path, location.href).searchParams.get("q"),
    "Lab & local",
  );
  assert.equal(document.querySelector("[data-tag-add='91']"), null);
  assert.equal(document.querySelector("#tag-choices b"), null);
  find("[data-tag-add='51']").click();
  assert.equal(input("#id_name").value, "North");
  assert.equal(
    find("[data-tag-remove='51']").getAttribute("aria-label"),
    "Remove " + existing.name,
  );
  assert.equal(document.querySelector("#tag-chips b"), null);
  await search("lab");
  assert.equal(document.querySelector("[data-tag-add='51']"), null);
  assert.ok(find("#tag-new").hidden);
  assert.match(find("#tag-status").textContent, /already selected/);
  assert.ok(calls.every((c) => c.method === "GET"));
  await saveAnother();
  assert.deepEqual(calls.at(-1)?.body.tags, [51]);
  assert.ok(calls.every((c) => c.branch === "abc23456"));
  assert.equal(input("#id_tags").value, "");
  assert.equal(document.querySelector("[data-tag-remove]"), null);
});
test("removing the last tag on edit sends an empty list without deleting the tag", async () => {
  await open({ editing: true });
  assert.equal(calls.length, 1);
  find("[data-tag-remove='51']").click();
  form().requestSubmit();
  await tick();
  assert.equal(calls[1].method, "PATCH");
  assert.deepEqual(calls[1].body, { tags: [] });
});
test("review, Cancel, Escape and Enter do not create tags or submit the object", async () => {
  await open({ search: empty });
  input("#id_name").value = "In progress";
  input("#id_slug").value = "in-progress";
  await search("Réunion #1");
  find("#tag-new").click();
  assert.equal(input("#tag-slug").value, "reunion-1");
  input("#tag-slug").dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  assert.equal(document.activeElement?.id, "tag-confirm");
  form().requestSubmit();
  assert.match(find("#tag-status").textContent, /Confirm or cancel/);
  find("#tag-cancel").click();
  assert.ok(find("#tag-review").hidden);
  await search("Another");
  find("#tag-new").click();
  input("#tag-slug").dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.ok(find("#tag-review").hidden);
  assert.ok(calls.every((c) => c.method === "GET"));
  assert.equal(input("#id_name").value, "In progress");
});
test("only confirmation creates a tag, keeps the draft, and selects the assigned ID", async () => {
  await open({ search: empty });
  input("#id_name").value = "North";
  input("#id_slug").value = "north";
  await search(" Cables & ports ");
  find("#tag-new").click();
  input("#tag-slug").value = "bad slug";
  find("#tag-confirm").click();
  assert.match(find("#tag-error").textContent, /valid tag slug/);
  assert.equal(calls.length, 1);
  input("#tag-slug").value = "custom";
  find("#tag-confirm").click();
  find("#tag-confirm").click();
  await tick();
  assert.deepEqual(calls.slice(1), [
    {
      path: tags,
      method: "POST",
      branch: "abc23456",
      body: { name: "Cables & ports", slug: "custom" },
    },
  ]);
  assert.equal(input("#id_tags").value, "[44]");
  assert.equal(input("#id_name").value, "North");
  assert.equal(input("#id_slug").value, "north");
  assert.equal(document.activeElement?.id, "tag-query");
  await saveAnother();
  assert.deepEqual(calls[2].body, { name: "North", slug: "north", tags: [44] });
});
test("creation errors keep the tag review and object draft available for correction", async () => {
  await open({ editing: true, search: empty, failure: true });
  await search("Test");
  find("#tag-new").click();
  find("#tag-confirm").click();
  await tick();
  assert.equal(find("#tag-review").hidden, false);
  assert.match(find("#tag-error").textContent, /Already in use/);
  assert.equal(input("#id_tags").value, "[51]");
  assert.equal(input("#id_name").value, "Partners");
  assert.equal(find<HTMLButtonElement>("#tag-confirm").disabled, false);
});
test("a canceled search cannot overwrite new results, and failed searches never offer creation", async () => {
  let resolveFirst: (response: Response) => void = () => {};
  const first = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  await open({
    search: (path) =>
      path.includes("q=old")
        ? first
        : Response.json({ detail: "Temporarily unavailable" }, { status: 503 }),
  });
  await search("old");
  await search("new");
  resolveFirst(empty());
  await tick();
  assert.match(find("#tag-error").textContent, /Temporarily unavailable/);
  assert.ok(find("#tag-new").hidden);
  assert.ok(calls.every((c) => c.method === "GET"));
});
test("search paginates locally and a restricted exact match cannot be recreated", async () => {
  await open({
    search: (path) =>
      path.includes("offset=0")
        ? Response.json({
            count: 2,
            results: [existing],
            next: "https://other.invalid/",
          })
        : Response.json({ count: 2, results: [other], next: null }),
  });
  await search("Server");
  assert.ok(find("#tag-new").hidden);
  find("#tag-more").click();
  await tick();
  assert.ok(calls[1].path.startsWith(tags + "?"));
  assert.equal(
    new URL(calls[1].path, location.href).searchParams.get("offset"),
    "1",
  );
  assert.match(find("#tag-status").textContent, /restricted/);
  assert.ok(find("#tag-new").hidden);
});
