import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { render } from "../src/ui.ts";
import { catalog, resource } from "../src/catalog.ts";

// Exercise the shipped browser modules in an isolated document. No HTTP
// listener, browser process, database or network is used for these tests.
const browser = (file: string) =>
  import(new URL(`../public/${file}.js`, import.meta.url).href);
const { start } = await browser("app");
const { list } = await browser("inventory");
const { page } = await browser("common");
const { edit } = await browser("forms");

const normalFetch = globalThis.fetch;
const normalFormData = globalThis.FormData;
function find<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
) {
  const element = root.querySelector<T>(selector);
  assert.ok(element, selector);
  return element;
}
let dom: JSDOM;
interface Call {
  url: string;
  method: string;
  body: Record<string, unknown>;
  headers: Headers;
}
const calls: Call[] = [];
function setup(
  path: string,
  response: (call: Call) => unknown,
  writer = true,
  desktop = false,
  authMode = "local",
) {
  dom = new JSDOM(render(), { url: "https://infralynx.test" + path });
  const w = dom.window;
  Object.assign(w, {
    matchMedia: (query: string) => ({
      matches: desktop && query === "(min-width: 992px)",
    }),
  });
  const globals = {
    window: w,
    document: w.document,
    location: w.location,
    history: w.history,
    localStorage: w.localStorage,
    sessionStorage: w.sessionStorage,
    FormData: w.FormData,
  };
  Object.assign(globalThis, globals);
  globalThis.fetch = async (url, options) => {
    const call = {
      url: String(url),
      method: options?.method ?? "GET",
      headers: new Headers(options?.headers),
      body: options?.body ? JSON.parse(String(options.body)) : {},
    };
    calls.push(call);
    if (call.url === "/api/auth/check/" && path !== "/login/")
      return Response.json({ username: "forest", write: writer });
    if (call.url === "/api/preferences/")
      return Response.json({ BANNER_LOGIN: "", AUTH_MODE: authMode });
    if (call.url === "/api/catalog/") return Response.json(catalog);
    const payload = response(call);
    return payload instanceof Response ? payload : Response.json(payload);
  };
  return w.document;
}
const emptyPage = { count: 0, next: null, previous: null, results: [] };
afterEach(() => {
  globalThis.fetch = normalFetch;
  globalThis.FormData = normalFormData;
  dom?.window.close();
  for (const key of [
    "window",
    "document",
    "location",
    "history",
    "sessionStorage",
    "localStorage",
  ])
    Reflect.deleteProperty(globalThis, key);
  calls.length = 0;
});

test("all local stylesheet references and shell assets resolve without a remote CDN", () => {
  const html = new JSDOM(render());
  for (const element of html.window.document.querySelectorAll(
    "script[src],link[href]",
  )) {
    const path =
      element.getAttribute("src") ?? element.getAttribute("href") ?? "";
    assert.match(path, /^\/static\//);
    assert.ok(
      existsSync(
        new URL(path, "http://localhost").pathname.replace(
          /^\/static/,
          "public",
        ),
      ),
      path,
    );
  }
  for (const name of ["infralynx", "infralynx-external", "ui"]) {
    const css = readFileSync(`public/${name}.css`, "utf8");
    for (const [, url] of css.matchAll(/url\(["']?([^"'()?#]+)[^)]*\)/g)) {
      if (!url.startsWith("data:")) assert.ok(existsSync("public/" + url), url);
    }
  }
  html.window.close();
});
test("login form submits same-origin JSON, labels identify both inputs and error text is escaped", async () => {
  const doc = setup("/login/", () =>
    Response.json({ detail: "<b>Denied</b>" }, { status: 401 }),
  );
  await start();
  assert.equal(doc.title, "Log In | Infralynx");
  assert.ok(
    doc.querySelector(
      '.lynx-brand img[src="/static/infralynx-dark.svg"][alt="Infralynx"]',
    ),
  );
  assert.doesNotMatch(doc.body.textContent ?? "", /netbox/i);
  assert.equal(doc.documentElement.dataset.bsTheme, "dark");
  assert.doesNotMatch(doc.body.textContent ?? "", /community/i);
  const form = doc.forms[0];
  for (const key of ["username", "password"]) {
    const control = find<HTMLInputElement>(form, `input[name=${key}]`);
    assert.equal(control.labels?.length, 1);
    assert.ok(control.required);
    control.value = key;
  }
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[2].method, "POST");
  assert.equal(calls[2].headers.get("x-requested-with"), "XMLHttpRequest");
  assert.deepEqual(calls[2].body, {
    provider: "local",
    username: "username",
    password: "password",
  });
  assert.equal(
    doc.querySelector("[role=alert] .message")?.textContent,
    "<b>Denied</b>",
  );
  assert.equal(doc.querySelector("b"), null);
});
test("Active Directory login explicitly chooses a provider and clears the password on switch", async () => {
  const doc = setup(
    "/login/",
    () => Response.json({ detail: "Denied." }, { status: 401 }),
    true,
    false,
    "ad",
  );
  await start();
  const provider = find<HTMLSelectElement>(doc, "#login-provider");
  assert.equal(provider.value, "local");
  assert.equal(doc.querySelector("#login-sso"), null);
  const password = find<HTMLInputElement>(doc, "#id_password");
  password.value = "unused";
  provider.value = "ad";
  provider.dispatchEvent(new dom.window.Event("change"));
  assert.equal(password.value, "");
  find<HTMLInputElement>(doc, "#id_username").value = "reader";
  password.value = "test";
  doc.forms[0].requestSubmit();
  await nextTick();
  assert.equal(calls.at(-1)?.url, "/login/");
  assert.deepEqual(calls.at(-1)?.body, {
    provider: "ad",
    username: "reader",
    password: "test",
  });
});
test("AD credentials are blocked over HTTP even if the disabled option is selected", async () => {
  const doc = setup(
    "/login/",
    () => Response.json({ detail: "Denied." }, { status: 401 }),
    true,
    false,
    "ad",
  );
  dom.reconfigure({ url: "http://infralynx.test/login/" });
  await start();
  assert.equal(
    find<HTMLOptionElement>(doc, "#login-provider option[value=ad]").disabled,
    true,
  );
  find<HTMLSelectElement>(doc, "#login-provider").value = "ad";
  find<HTMLInputElement>(doc, "#id_username").value = "reader";
  find<HTMLInputElement>(doc, "#id_password").value = "test";
  doc.forms[0].requestSubmit();
  await nextTick();
  assert.ok(calls.every((c) => c.method === "GET"));
  assert.match(find(doc, "#errors").textContent, /requires HTTPS/);
});
test("SSO over HTTP shows a warning and offers only the local form", async () => {
  const doc = setup(
    "/login/",
    () => Response.json({ detail: "Denied." }, { status: 401 }),
    true,
    false,
    "oidc",
  );
  dom.reconfigure({ url: "http://infralynx.test/login/" });
  await start();
  assert.equal(doc.querySelector('a[href="/auth/oidc/start"]'), null);
  assert.match(doc.body.textContent, /SSO requires HTTPS/);
  assert.ok(find(doc, "#id_password"));
  assert.ok(calls.every((call) => call.method === "GET"));
});
test("SSO is a same-origin link with an independent local login form", async () => {
  const doc = setup(
    "/login/",
    () => Response.json({ detail: "Denied." }, { status: 401 }),
    true,
    false,
    "oidc",
  );
  await start();
  assert.equal(
    find(doc, "#login-sso").getAttribute("href"),
    "/auth/oidc/start",
  );
  assert.equal(doc.querySelector("#login-provider"), null);
  assert.deepEqual(
    calls.map((c) => c.url),
    ["/api/auth/check/", "/api/preferences/"],
  );
  find<HTMLInputElement>(doc, "#id_username").value = "operator";
  find<HTMLInputElement>(doc, "#id_password").value = "test";
  doc.forms[0].requestSubmit();
  await nextTick();
  assert.equal(calls.at(-1)?.url, "/login/");
  assert.deepEqual(calls.at(-1)?.body, {
    provider: "local",
    username: "operator",
    password: "test",
  });
});
test("navigation starts with Dashboard, Settings expands, and README opens inside the application", async () => {
  const doc = setup("/readme/", () => emptyPage);
  await start();
  assert.equal(find(doc, "#dashboard-link").getAttribute("href"), "/");
  const actions = doc.querySelectorAll("#sidebar-menu .nav-link");
  assert.equal(actions[0].id, "dashboard-link");
  assert.equal(actions[1].textContent?.trim(), "Organization");
  assert.equal(
    find(doc, "#settings-toggle").getAttribute("aria-expanded"),
    "false",
  );
  find(doc, "#settings-toggle").click();
  assert.equal(
    find(doc, "#settings-toggle").getAttribute("aria-expanded"),
    "true",
  );
  assert.deepEqual(
    [...doc.querySelectorAll("#settings-menu a")].map(
      (link) => link.textContent,
    ),
    [
      "Display",
      "Inventory",
      "Branching",
      "Sessions",
      "Banners",
      "Sign-in method",
      "Registries",
      "Device library",
    ],
  );
  assert.equal(
    find(doc, "footer #readme-link").getAttribute("href"),
    "/readme/",
  );
  assert.ok(find(doc, "main #readme"));
  assert.equal(doc.querySelector("a[target]"), null);
  dom.reconfigure({ url: "https://infralynx.test/dcim/device-types/import/" });
  await start();
  assert.ok(find(doc, 'a[href^="https://github.com/"]'));
  assert.equal(doc.querySelector("a[target]"), null);
});
test("site dashboard draws only located sites and keeps unplaced records accessible", async () => {
  const summary = {
    address: "",
    region: "",
    status: "active",
    devices: 3,
    racks: 1,
    locations: 2,
    prefixes: 1,
    clusters: 1,
  };
  const doc = setup("/", ({ url }) =>
    url === "/api/dcim/site-map/"
      ? {
          sites: [
            { ...summary, id: 1, name: "No coordinates", point: null },
            {
              ...summary,
              id: 2,
              name: "Synthetic campus",
              point: { latitude: 0, longitude: 0, precision: "coordinates" },
            },
          ],
        }
      : emptyPage,
  );
  await start();
  assert.equal(doc.querySelectorAll("#site-map [data-site]").length, 1);
  assert.ok(find(doc, '#site-map [data-site="2"]'));
  assert.match(find(doc, ".site-top").textContent, /1 of 2 sites mapped/);
  assert.equal(
    find(doc, '#pin-detail a[href="/dcim/devices/?site_id=2"] b').textContent,
    "3",
  );
  const selector = find<HTMLSelectElement>(doc, "#site-selector");
  selector.value = "1";
  selector.dispatchEvent(new dom.window.Event("change"));
  assert.match(find(doc, "#pin-detail").textContent, /No verified location/);
  assert.equal(doc.querySelector("#pin-detail .site-google"), null);
  assert.ok(find(doc, '#pin-detail a[href="/dcim/sites/1/edit/"]'));
});
test("home counts come from the API, menu links cover each exposed collection, theme and dashboard controls persist", async () => {
  const doc = setup("/", () => ({ ...emptyPage, count: 31 }));
  await start();
  assert.equal(
    doc.querySelector('[data-path="dcim/device-types"]')?.textContent,
    "31",
  );
  for (const r of catalog)
    assert.ok(
      doc.querySelector(`#sidebar-menu a[href="${page(r.path)}"]`),
      r.path,
    );
  assert.equal(
    doc.querySelector("aside .lynx-brand")?.textContent?.trim(),
    "Infralynx",
  );
  assert.doesNotMatch(doc.body.textContent ?? "", /netbox/i);
  const button = find<HTMLButtonElement>(doc, "button[aria-label=Devices]");
  button.click();
  assert.equal(button.getAttribute("aria-expanded"), "true");
  find<HTMLButtonElement>(doc, ".color-mode-toggle").click();
  assert.equal(doc.documentElement.dataset.bsTheme, "light");
  assert.equal(
    dom.window.localStorage.getItem("infralynx-color-mode"),
    "light",
  );
  find<HTMLButtonElement>(doc, "#unlock_dashboard").click();
  find<HTMLInputElement>(doc, '[value="Bookmarks"]').click();
  find<HTMLButtonElement>(doc, "#save_dashboard").click();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.doesNotMatch(find(doc, "#dashboard").textContent, /Bookmarks/);
});
test("desktop home renders with no active menu and no dialog", async () => {
  const doc = setup("/", () => emptyPage, true, true);
  await start();
  assert.equal(doc.querySelector(".dropdown-item.active"), null);
  assert.equal(doc.querySelector("dialog"), null);
  assert.equal(
    doc.querySelector("#dashboard [data-path='dcim/devices']")?.textContent,
    "0",
  );
  assert.equal(
    find(doc, "header input[name=q]").getAttribute("aria-label"),
    "Search Infralynx",
  );
  assert.equal(
    find(doc, ".navbar-toggler").getAttribute("aria-expanded"),
    "false",
  );
});

function pressSlash(target: Element) {
  const event = new dom.window.KeyboardEvent("keydown", {
    key: "/",
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

test("slash focuses desktop search, preserving input and dialog keystrokes", async () => {
  const doc = setup("/", () => emptyPage, true, true);
  await start();
  const desktopSearch = find(doc, "header input[name=q]");
  assert.equal(pressSlash(doc.body), true);
  assert.equal(doc.activeElement, desktopSearch);
  assert.equal(pressSlash(desktopSearch), false);
  const notes = doc.createElement("textarea");
  doc.body.append(notes);
  notes.focus();
  assert.equal(pressSlash(notes), false);
  assert.equal(doc.activeElement, notes);
  const modal = doc.createElement("dialog");
  modal.open = true;
  doc.body.append(modal);
  assert.equal(pressSlash(doc.body), false);
  assert.equal(doc.activeElement, notes);
});

test("slash opens mobile navigation and focuses its search field", async () => {
  const doc = setup("/", () => emptyPage);
  await start();
  const toggle = find(doc, ".navbar-toggler");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  for (let i = 0; i < 2; i++) {
    assert.equal(pressSlash(doc.body), true);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(doc.activeElement, find(doc, "aside input[name=q]"));
  }
});

const explorerPath = "/api/schema/swagger-ui/";
const siteSchema = {
  openapi: "3.1.0",
  info: { title: "Infralynx", version: "1.0" },
  paths: {
    "/api/dcim/sites/{id}/": {
      get: {
        summary: "Read site",
        parameters: [{ name: "q", in: "query", schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Site",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Site" },
              },
            },
          },
        },
      },
      patch: {
        summary: "Edit site",
        requestBody: { required: true },
        responses: { "200": { description: "Saved" } },
      },
    },
    "https://external.invalid/api/": {
      get: { summary: "External", responses: {} },
    },
    "/api/../other/": { get: { summary: "Traversal", responses: {} } },
  },
  components: {
    schemas: {
      Site: {
        type: "object",
        properties: {
          name: { type: "string" },
          parent: { $ref: "#/components/schemas/Site" },
        },
      },
    },
  },
};

test("REST explorer searches operations and renders referenced models without executing writes", async () => {
  const doc = setup(explorerPath, () => siteSchema);
  await start();
  assert.equal(doc.title, "REST API explorer | Infralynx");
  assert.ok(
    doc.querySelector(
      'footer a[aria-label="REST API explorer"][href="/api/schema/swagger-ui/"]',
    ),
  );
  assert.equal(calls[3].url, "/api/schema/");
  const skip = find(doc, 'a#skip-to-operation[href="#operation"]');
  assert.equal(find(doc, "#operation").tabIndex, -1);
  skip.click();
  assert.equal(doc.activeElement, find(doc, "#operation"));
  const first = find(doc, "#operations button");
  first.focus();
  first.click();
  assert.equal(doc.activeElement, find(doc, "#operation"));
  assert.match(find(doc, "#operation").textContent, /Referenced definitions/);
  assert.match(find(doc, "#operation").textContent, /"parent"/);
  const search = find<HTMLInputElement>(doc, "#operation-search");
  for (const query of ["PATCH edit", "external", "traversal", "unknown"]) {
    search.value = query;
    search.dispatchEvent(new dom.window.Event("input"));
    assert.equal(doc.querySelector("#try-get"), null);
    if (query === "PATCH edit") {
      assert.match(find(doc, "#operation").textContent, /Request body/);
      assert.match(find(doc, "#operation").textContent, /Saved/);
    }
  }
  assert.equal(find(doc, "#operation-count").textContent, "0 of 4 operations");
  assert.equal(calls.length, 4);
});

test("REST explorer submits explicit same-origin GET requests and treats responses as text", async () => {
  const doc = setup(explorerPath, (call) =>
    call.url === "/api/schema/" ? siteSchema : { name: "<b>Site</b>" },
  );
  await start();
  const form = find<HTMLFormElement>(doc, "#try-get");
  const id = find<HTMLInputElement>(form, "[data-path]");
  id.value = "../outside";
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 4);
  id.value = "42";
  find<HTMLInputElement>(form, "[data-query]").value = "test&limit=0";
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)?.method, "GET");
  assert.equal(calls.at(-1)?.url, "/api/dcim/sites/42/?q=test%26limit%3D0");
  assert.equal(doc.querySelector("#get-response b"), null);
  assert.match(find(doc, "#get-response").textContent, /<b>Site<\/b>/);
});

test("list uses NetBox page offsets, supports sorting, filters and active menu while escaping object labels", async () => {
  const doc = setup(
    "/dcim/device-types/?page=2&per_page=25&sort=-model&q=sw",
    () => ({
      count: 26,
      results: [
        {
          id: 2,
          display: "Switch",
          manufacturer: { id: 4, display: "Test" },
          model: '<img onerror="fail">',
          u_height: 1,
          is_full_depth: true,
        },
      ],
    }),
  );
  await start();
  const query = new URL(calls[3].url, dom.window.location.origin).searchParams;
  assert.equal(query.get("offset"), "25");
  assert.equal(query.get("limit"), "25");
  assert.equal(query.get("ordering"), "-model");
  assert.equal(query.get("q"), "sw");
  assert.ok(doc.querySelector('a[href="/dcim/manufacturers/4/"]'));
  assert.equal(doc.querySelector("#object_list img"), null);
  assert.equal(
    doc.querySelector('th[aria-sort="descending"]')?.textContent?.trim(),
    "Device Type",
  );
  assert.match(find(doc, "#object_list").textContent, /Showing 26-26 of 26/);
  assert.ok(
    doc.querySelector('.dropdown-item.active a[href="/dcim/device-types/"]'),
  );
  find<HTMLButtonElement>(doc, "#filters-form-tab").click();
  assert.ok(doc.getElementById("object-list")?.hidden);
  assert.equal(
    doc.querySelector("#filters-form-tab")?.getAttribute("aria-selected"),
    "true",
  );
});
test("read-only users cannot reach import or mutation controls", async () => {
  const doc = setup("/dcim/device-types/", () => emptyPage, false);
  await start();
  assert.equal(
    doc.querySelector("a[href$='/add/'], a[href$='/import/']"),
    null,
  );
  dom.reconfigure({ url: "https://infralynx.test/dcim/device-types/import/" });
  await start();
  assert.equal(doc.querySelector("#import-form"), null);
});
const customRegistry = {
  id: 714,
  name: "Custom <b>RIR</b>",
  slug: "custom",
  description: "Local <script>test</script>",
  is_private: true,
};
const sampleRegistries = [
  { id: 321, name: "RFC1918", slug: "rfc_1918" },
  { id: 901, name: "RFC 6996", slug: "rfc-6996" },
  customRegistry,
];

function registryPage(call: Call) {
  assert.match(call.url, /^\/api\/ipam\/rirs\/\?/);
  const offset = Number(
    new URL(call.url, location.origin).searchParams.get("offset"),
  );
  return {
    ...emptyPage,
    count: sampleRegistries.length,
    results: sampleRegistries.slice(offset, offset + 2),
    next: offset === 0 ? "https://outside.test/untrusted" : null,
  };
}

test("registry settings use every page of current IPAM records, escape content and link to existing forms", async () => {
  const doc = setup("/admin/settings/registries/", registryPage);
  await start();
  assert.equal(
    find(doc, '#settings-menu [aria-current="page"]').textContent,
    "Registries",
  );
  assert.equal(doc.querySelectorAll("#registry-list li").length, 3);
  assert.equal(
    doc.querySelector("#registry-list script,#registry-list b"),
    null,
  );
  assert.equal(
    find(doc, '#registry-list a[href="/ipam/rirs/714/"]').textContent,
    customRegistry.name,
  );
  assert.ok(find(doc, '#registry-list a[href="/ipam/rirs/714/edit/"]'));
  assert.ok(find(doc, '#page-content a[href="/ipam/rirs/add/"]'));
  assert.equal(doc.querySelector("#settings-form"), null);
  assert.ok(calls.every((c) => c.method === "GET"));
});

test("registry settings are restricted to operators", async () => {
  const doc = setup("/admin/settings/registries/", registryPage, false);
  await start();
  assert.equal(doc.querySelector("#registry-list, #settings-toggle"), null);
  assert.equal(find(doc, "#page-content h1").textContent, "Access denied");
  assert.ok(calls.every((c) => !c.url.startsWith("/api/ipam/rirs/")));
});

function choosePreset(doc: Document, key: string) {
  const picker = find<HTMLSelectElement>(doc, "#registry-preset");
  picker.value = key;
  picker.dispatchEvent(new dom.window.Event("change"));
}

test("aggregate preset resolves legacy RIR names, leaves custom options and manual fields editable, and never autosaves", async () => {
  const doc = setup("/ipam/aggregates/add/?rir=714", registryPage);
  await start();
  const registry = find<HTMLSelectElement>(doc, "select#id_rir");
  const prefix = find<HTMLInputElement>(doc, "#id_prefix");
  assert.equal(registry.labels?.length, 1);
  assert.equal(registry.value, "714");
  assert.equal(registry.selectedOptions[0].textContent, customRegistry.name);
  assert.equal(registry.options.length, 4);
  assert.ok(
    find<HTMLOptionElement>(doc, '#registry-preset option[value="fc00::/7"]')
      .disabled,
  );
  choosePreset(doc, "10.0.0.0/8");
  assert.equal(registry.value, "321");
  assert.equal(prefix.value, "10.0.0.0/8");
  registry.value = "714";
  registry.dispatchEvent(new dom.window.Event("input"));
  assert.equal(find<HTMLSelectElement>(doc, "#registry-preset").value, "");
  prefix.value = "198.51.100.0/24";
  assert.ok(find<HTMLFormElement>(doc, "#edit-form").checkValidity());
  assert.ok(calls.every((c) => c.method === "GET"));
});

test("both private ASN presets resolve real IDs and keep custom text, including the upper 32-bit boundary", async () => {
  const doc = setup("/ipam/asn-ranges/add/", (call) =>
    call.method === "POST"
      ? Response.json({ detail: "Simulated rejection" }, { status: 400 })
      : registryPage(call),
  );
  await start();
  const value = (id: string) => find<HTMLInputElement>(doc, "#id_" + id).value;
  choosePreset(doc, "private-16-bit-asns");
  assert.equal(value("start"), "64512");
  assert.equal(value("end"), "65534");
  assert.equal(value("name"), "Private 16-bit ASNs");
  find<HTMLInputElement>(doc, "#id_description").value = "Keep this note";
  choosePreset(doc, "private-32-bit-asns");
  assert.equal(value("start"), "4200000000");
  assert.equal(value("end"), "4294967294");
  assert.equal(value("slug"), "private-32-bit-asns");
  assert.equal(value("name"), "Private 32-bit ASNs");
  assert.equal(value("description"), "Keep this note");
  assert.equal(value("rir"), "901");
  assert.ok(calls.every((c) => c.method === "GET"));
  const form = find<HTMLFormElement>(doc, "#edit-form");
  assert.ok(form.checkValidity());
  form.requestSubmit();
  await nextTick();
  const post = calls.at(-1);
  assert.equal(post?.url, "/api/ipam/asn-ranges/");
  assert.equal(post?.body.start, 4200000000);
  assert.equal(post?.body.end, 4294967294);
  assert.equal(post?.body.rir, 901);
  assert.equal(post?.body["registry-preset"], undefined);
});

test("a failed registry lookup retains the original manual ID field without guessing an authority", async () => {
  const doc = setup("/ipam/aggregates/add/", () =>
    Response.json({ detail: "Unavailable" }, { status: 503 }),
  );
  await start();
  assert.ok(find(doc, 'input#id_rir[data-relation="ipam/rirs"]'));
  assert.equal(doc.querySelector("#registry-preset"), null);
  assert.match(
    find(doc, "#edit-form").textContent,
    /Could not load registries/,
  );
});

test("add device type offers slug regeneration, numeric relationship lookup and editable defaults", async () => {
  const doc = setup("/dcim/device-types/add/", ({ method }) =>
    method === "POST"
      ? Response.json({ model: ["Duplicate."] }, { status: 400 })
      : emptyPage,
  );
  await start();
  const form = find<HTMLFormElement>(doc, "#edit-form");
  assert.equal(find(doc, "#edit-actions").parentElement, form);
  assert.equal(
    form.querySelector(".sticky-actions, [data-sticky-position]"),
    null,
  );
  find<HTMLInputElement>(doc, "#id_manufacturer").value = "12 · Vendor";
  find<HTMLInputElement>(doc, "#id_model").value = "Example #A.1";
  find<HTMLButtonElement>(doc, ".reslug").click();
  assert.equal(
    doc.querySelector<HTMLInputElement>("#id_slug")?.value,
    "example-a-1",
  );
  assert.equal(
    doc.querySelector<HTMLInputElement>("#id_is_full_depth")?.checked,
    true,
  );
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[3]?.url, "/api/dcim/device-types/");
  assert.equal(calls[3]?.body.manufacturer, 12);
  assert.equal(calls[3]?.body.u_height, 1);
  assert.match(find(doc, "#errors").textContent, /Duplicate/);
});
test("patch sends changed fields only, including explicit false", async () => {
  const doc = setup("/dcim/device-types/7/edit/", (call) =>
    call.method === "GET"
      ? {
          id: 7,
          manufacturer: { id: 1, display: "Vendor" },
          model: "Example",
          slug: "x",
          is_full_depth: true,
        }
      : Response.json({ detail: "Rejected" }, { status: 400 }),
  );
  await start();
  find<HTMLInputElement>(doc, "#id_is_full_depth").click();
  find<HTMLFormElement>(doc, "#edit-form").requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)?.method, "PATCH");
  assert.deepEqual(calls.at(-1)?.body, { is_full_depth: false });
});
test("device type detail links to component templates and exports YAML", async () => {
  const doc = setup("/dcim/device-types/4/", () => ({
    id: 4,
    manufacturer: { id: 1, display: "Vendor" },
    model: "S",
    slug: "s",
    interface_template_count: 5,
  }));
  await start();
  assert.ok(
    doc.querySelector('a[href="/dcim/interface-templates/?device_type_id=4"]'),
  );
  assert.ok(doc.querySelector('a[href="/api/dcim/device-types/4/export/"]'));
  assert.ok(doc.querySelector('a[href="/dcim/device-types/4/delete/"]'));
  find<HTMLButtonElement>(doc, "#bookmark").click();
  assert.equal(
    doc.querySelector("#bookmark")?.getAttribute("aria-pressed"),
    "true",
  );
});
const libraryEntry = {
  id: "1234567890abcdef1234567890abcdef",
  manufacturer: "Vendor",
  model: "<b>A&B</b>",
  slug: "vendor-ab",
};
const yaml = 'manufacturer: Vendor\nmodel: "<b>A&B</b>"\n';
const nextTick = () => new Promise((resolve) => setImmediate(resolve));
for (const kind of [
  "device-types",
  "module-types",
  "module-bay-types",
  "rack-types",
]) {
  test(`offline ${kind} search waits for an explicit search and loads editable YAML without importing`, async () => {
    const entry = { ...libraryEntry, kind };
    const doc = setup(`/dcim/${kind}/import/`, ({ url }) =>
      url.startsWith("/api/library/?")
        ? { count: 40, results: [entry] }
        : { ...entry, yaml },
    );
    await start();
    find(doc, "#library-panel-tab").click();
    const input = find<HTMLInputElement>(doc, "#library-query");
    input.value = " A&B ";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    assert.equal(
      calls.filter((call) => call.url.startsWith("/api/library/")).length,
      0,
    );
    find<HTMLFormElement>(doc, "#library-search").requestSubmit();
    await nextTick();
    assert.equal(
      calls.at(-1)?.url,
      `/api/library/?kind=${kind}&q=A%26B&limit=25`,
    );
    assert.match(find(doc, "#library-status").textContent, /1 of 40/);
    assert.equal(doc.querySelector("#library-results b"), null);
    assert.equal(
      find(doc, "#library-results strong").textContent,
      "Vendor <b>A&B</b>",
    );
    find(doc, "#library-results button").click();
    await nextTick();
    assert.equal(calls.at(-1)?.url, `/api/library/${entry.id}/`);
    assert.ok(calls.every((call) => call.method === "GET"));
    const editor = find<HTMLTextAreaElement>(doc, "#import-form-data");
    assert.equal(editor.value, yaml);
    assert.equal(doc.activeElement, editor);
    assert.equal(find(doc, "#import-form").hidden, false);
    assert.equal(find(doc, "#library-panel").hidden, true);
    assert.equal(
      find<HTMLButtonElement>(doc, "#import-form [name=preview]").disabled,
      false,
    );
  });
}
test("library selection protects drafts, then resets CSV controls and stale previews on confirmation", async () => {
  const entry = { ...libraryEntry, kind: "device-types" };
  const doc = setup("/dcim/device-types/import/", ({ url }) =>
    url.startsWith("/api/library/?")
      ? { count: 1, results: [entry] }
      : { ...entry, yaml },
  );
  await start();
  const editor = find<HTMLTextAreaElement>(doc, "#import-form-data");
  const format = find<HTMLSelectElement>(doc, "#import-form-format");
  const summary = find(doc, "#import-form [role=status]");
  editor.value = "model\nDraft";
  format.value = "csv";
  format.dispatchEvent(new dom.window.Event("change"));
  summary.textContent = "Old preview";
  find(doc, "#library-panel-tab").click();
  find<HTMLFormElement>(doc, "#library-search").requestSubmit();
  await nextTick();
  assert.equal(
    calls.at(-1)?.url,
    "/api/library/?kind=device-types&q=&limit=25",
  );
  dom.window.confirm = () => false;
  find(doc, "#library-results button").click();
  await nextTick();
  assert.equal(editor.value, "model\nDraft");
  assert.equal(format.value, "csv");
  assert.equal(summary.textContent, "Old preview");
  dom.window.confirm = () => true;
  find(doc, "#library-results button").click();
  await nextTick();
  assert.equal(editor.value, yaml);
  assert.equal(format.value, "yaml");
  assert.equal(summary.textContent, "");
  assert.equal(find(doc, "#import-form [data-delimiter]").hidden, true);
  assert.ok(calls.every((call) => call.method === "GET"));
});
test("empty and unavailable library results keep the editor intact", async () => {
  const doc = setup("/dcim/device-types/import/", ({ url }) =>
    url.includes("q=offline")
      ? Response.json({ detail: "Library unavailable." }, { status: 503 })
      : emptyPage,
  );
  await start();
  const editor = find<HTMLTextAreaElement>(doc, "#import-form-data");
  editor.value = "model: Draft";
  find(doc, "#library-panel-tab").click();
  const form = find<HTMLFormElement>(doc, "#library-search");
  form.requestSubmit();
  await nextTick();
  assert.match(find(doc, "#library-status").textContent, /No matching/);
  find<HTMLInputElement>(doc, "#library-query").value = "offline";
  form.requestSubmit();
  await nextTick();
  assert.match(find(doc, "#errors").textContent, /Library unavailable/);
  assert.equal(find(doc, "#library-status").textContent, "");
  assert.equal(editor.value, "model: Draft");
});
test("library rejects invalid identifiers and mismatched definitions", async () => {
  const entry = { ...libraryEntry, kind: "module-types" };
  const doc = setup("/dcim/module-types/import/", ({ url }) =>
    url.startsWith("/api/library/?")
      ? { count: 2, results: [{ ...entry, id: "../settings" }, entry] }
      : { ...entry, kind: "rack-types", yaml },
  );
  await start();
  find(doc, "#library-panel-tab").click();
  find<HTMLFormElement>(doc, "#library-search").requestSubmit();
  await nextTick();
  const before = calls.length;
  find(doc, "#library-results li:first-child button").click();
  await nextTick();
  assert.equal(calls.length, before);
  assert.match(find(doc, "#errors").textContent, /Invalid library identifier/);
  find(doc, "#library-results li:last-child button").click();
  await nextTick();
  assert.match(find(doc, "#errors").textContent, /definition is unavailable/);
  assert.equal(find<HTMLTextAreaElement>(doc, "#import-form-data").value, "");
});
test("dry run keeps YAML editable, commit resets and links to the returned device type", async () => {
  const doc = setup("/dcim/device-types/import/", (call) => ({
    dry_run: call.body.dry_run,
    count: 1,
    results: [
      {
        model: "Vendor X",
        id: 4,
        manufacturer: "Vendor",
        slug: "x",
        components: 4,
      },
    ],
  }));
  await start();
  const form = find<HTMLFormElement>(doc, "#import-form form");
  const data = find<HTMLTextAreaElement>(doc, "#import-form-data");
  data.value = "model: Vendor X";
  for (const name of ["preview", "commit"]) {
    form.requestSubmit(find(form, `[name=${name}]`));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.at(-1)?.url, "/api/dcim/device-types/import/");
    assert.deepEqual(calls.at(-1)?.body, {
      yaml: "model: Vendor X",
      dry_run: name === "preview",
    });
    assert.equal(data.value, name === "preview" ? "model: Vendor X" : "");
    assert.equal(
      !!form.querySelector('a[href="/dcim/device-types/4/"]'),
      name === "commit",
    );
  }
  find<HTMLButtonElement>(doc, "#upload-form-tab").click();
  assert.ok(doc.querySelector("#upload-form input[type=file]"));
});
test("every catalog resource renders a list and labeled create controls", async () => {
  const doc = setup("/", () => emptyPage);
  find(doc, "#app").id = "page-content";
  for (const r of catalog) {
    await list(r, { username: "forest", write: true });
    assert.ok(doc.querySelector("#object_list table"), r.path);
    await edit(resource(r.path));
    const controls = doc.querySelectorAll<HTMLInputElement>(
      "#edit-form input,#edit-form textarea,#edit-form select",
    );
    assert.ok(controls.length, r.path);
    for (const control of controls) {
      if (control.type !== "hidden")
        assert.equal(control.labels?.length, 1, r.path + "." + control.id);
      if (!control.name) {
        assert.ok(
          ["tag-query", "tag-slug", "location-source"].includes(control.id),
          control.id,
        );
        continue;
      }
      assert.ok(!r.fields[control.name].readOnly, control.name);
    }
  }
});

test("CSV handles BOM, multiline quoted data, doubled quotes, alternate delimiters and related names", async () => {
  const { bulkRows } = await browser("bulk");
  const rows = bulkRows(
    '\ufeffname;slug;description;region\r\nExample;x;"Line 1\nLine ""2""";Central\r\n',
    "csv",
    resource("dcim/sites"),
    ";",
  );
  assert.deepEqual(rows, [
    {
      name: "Example",
      slug: "x",
      description: 'Line 1\nLine "2"',
      region: { name: "Central" },
    },
  ]);
  assert.throws(
    () => bulkRows("name,name\nx,y", "csv", resource("dcim/sites")),
    /Duplicate/,
  );
  assert.throws(
    () => bulkRows('name\n"x', "csv", resource("dcim/sites")),
    /Unclosed/,
  );
  assert.throws(
    () => bulkRows('[{"id":3}]', "json", resource("dcim/sites")),
    /read-only/,
  );
  assert.throws(
    () =>
      bulkRows(
        JSON.stringify(Array(1001).fill({})),
        "json",
        resource("dcim/sites"),
      ),
    /1,000/,
  );
  const { csvCell } = await browser("inventory");
  assert.equal(csvCell("=2+2"), '"\'=2+2"');
  assert.equal(csvCell('test "quote"'), '"test ""quote"""');
});
test("JSON import submits a single collection request and displays the created objects", async () => {
  const doc = setup("/dcim/manufacturers/import/", () => [
    { id: 1, display: "Example" },
  ]);
  await start();
  const form = find<HTMLFormElement>(doc, "#import-form form");
  const format = find<HTMLSelectElement>(form, "[name=format]");
  format.value = "json";
  format.dispatchEvent(new dom.window.Event("change"));
  assert.ok(find<HTMLButtonElement>(form, "[name=preview]").disabled);
  const rows = [{ name: "Example", slug: "x" }];
  find<HTMLTextAreaElement>(form, "textarea").value = JSON.stringify(rows);
  form.requestSubmit(find(form, "[name=commit]"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)?.url, "/api/dcim/manufacturers/");
  assert.deepEqual(calls.at(-1)?.body, rows);
  assert.ok(form.querySelector('a[href="/dcim/manufacturers/1/"]'));
});
test("image comparator counts alpha changes and unpaired dimensions without tolerance", async () => {
  const file = "../tools/visual.ts";
  const { compareImages } = await import(file);
  const original = { width: 1, height: 1, data: Buffer.from([1, 2, 3, 255]) };
  assert.equal(compareImages(original, original).changed, 0);
  assert.equal(
    compareImages(original, { ...original, data: Buffer.from([1, 2, 3, 254]) })
      .changed,
    1,
  );
  const bigger = {
    width: 2,
    height: 1,
    data: Buffer.from([1, 2, 3, 255, 0, 0, 0, 0]),
  };
  assert.equal(compareImages(original, bigger).changed, 1);
});
