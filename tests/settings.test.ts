import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { render } from "../src/ui.ts";
import { version } from "../src/version.ts";
import { resource } from "../src/catalog.ts";

const moduleUrl = (name: string) =>
  new URL(`../public/${name}.js`, import.meta.url).href;
const { start } = await import(moduleUrl("app"));
const { formatTimestamp } = await import(moduleUrl("settings"));
const original = globalThis.fetch;
let dom: JSDOM;
const typeRow = {
  id: 7,
  model: "Test type",
  slug: "test-type",
  created: "2026-01-02T02:30:00Z",
  last_updated: "2026-07-09T12:00:00Z",
  end_of_life: "2026-07-10",
};
const initial = {
  BANNER_TOP: "Top <b>text</b>",
  BANNER_BOTTOM: "Bottom",
  BANNER_LOGIN: "<img src=x> Sign in\r\nWelcome",
  MAX_PAGE_SIZE: 75,
  PAGINATE_COUNT: 32,
  DATE_FORMAT: "DD/MM/YYYY",
  TIME_ZONE: "America/Chicago",
  SESSION_COOKIE_AGE: 43200,
  ENFORCE_GLOBAL_UNIQUE: false,
  MAINTENANCE_MODE: false,
  BRANCHING_ENABLED: true,
  BRANCH_MAX_DEPTH: 6,
  AUTH_MODE: "local",
  AD_URL: "",
  AD_DOMAIN: "",
  AD_USERS: [],
  OIDC_ISSUER: "",
  OIDC_CLIENT_ID: "",
  OIDC_SUBJECTS: [],
};
type Options = {
  write?: boolean;
  reject?: boolean;
  anonymous?: boolean;
  maintenance?: boolean;
  branching?: boolean;
  provider?: "local" | "ad" | "oidc";
};
function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const element = dom.window.document.querySelector<T>(selector);
  assert.ok(element, selector);
  return element;
}
async function launch(path = "/admin/settings/", opts: Options = {}) {
  dom = new JSDOM(render(), { url: "https://infralynx.test" + path });
  const w = dom.window;
  Object.assign(w, { matchMedia: () => ({ matches: false }) });
  Object.assign(globalThis, {
    window: w,
    document: w.document,
    location: w.location,
    history: w.history,
    localStorage: w.localStorage,
    sessionStorage: w.sessionStorage,
  });
  const calls: { path: string; method: string; body: unknown }[] = [];
  const values = {
    ...initial,
    MAINTENANCE_MODE: opts.maintenance ?? false,
    AUTH_MODE: opts.provider ?? "local",
    BRANCHING_ENABLED: opts.branching ?? initial.BRANCHING_ENABLED,
  };
  globalThis.fetch = async (input, options) => {
    const url = String(input);
    const method = options?.method ?? "GET";
    const body: unknown = options?.body
      ? JSON.parse(String(options.body))
      : undefined;
    calls.push({ path: url, method, body });
    if (url === "/api/auth/check/")
      return opts.anonymous
        ? Response.json({ detail: "Login required." }, { status: 401 })
        : Response.json({ username: "operator", write: opts.write ?? true });
    if (url === "/api/preferences/") {
      if (opts.anonymous)
        return Response.json({
          BANNER_LOGIN: values.BANNER_LOGIN,
          AUTH_MODE: values.AUTH_MODE,
        });
      const {
        BANNER_TOP,
        BANNER_BOTTOM,
        BANNER_LOGIN,
        PAGINATE_COUNT,
        MAX_PAGE_SIZE,
        MAINTENANCE_MODE,
        TIME_ZONE,
        DATE_FORMAT,
      } = values;
      return Response.json({
        AUTH_MODE: values.AUTH_MODE,
        BRANCHING_ENABLED: values.BRANCHING_ENABLED,
        BANNER_TOP,
        BANNER_BOTTOM,
        BANNER_LOGIN,
        PAGINATE_COUNT,
        MAX_PAGE_SIZE,
        MAINTENANCE_MODE,
        TIME_ZONE,
        DATE_FORMAT,
      });
    }
    if (url === "/api/catalog/")
      return Response.json([
        resource("dcim/sites"),
        resource("dcim/device-types"),
      ]);
    if (url === "/api/dcim/device-types/7/") return Response.json(typeRow);
    if (url.startsWith("/api/dcim/device-types/?"))
      return Response.json({
        count: 1,
        results: [typeRow],
        next: null,
        previous: null,
      });
    if (url === "/api/settings/") {
      if (method === "PATCH") {
        assert.equal(
          new Headers(options?.headers).get("X-Requested-With"),
          "XMLHttpRequest",
        );
        if (opts.reject)
          return Response.json({ detail: "Save denied." }, { status: 403 });
        Object.assign(values, body);
      }
      return Response.json(
        method === "PATCH"
          ? values
          : {
              ...values,
              timeZones: ["America/New_York", "Europe/London", "Asia/Tokyo"],
            },
      );
    }
    if (url.startsWith("/api/dcim/sites/"))
      return Response.json({
        count: 0,
        results: [],
        next: null,
        previous: null,
      });
    throw Error("Unexpected URL " + url);
  };
  if (path === "/dcim/device-types/")
    localStorage.setItem(
      "infralynx:columns:operator:dcim/device-types",
      JSON.stringify(["created", "last_updated", "end_of_life"]),
    );
  await start();
  return calls;
}
afterEach(() => {
  dom?.window.close();
  globalThis.fetch = original;
  for (const key of [
    "window",
    "document",
    "location",
    "history",
    "localStorage",
    "sessionStorage",
  ])
    Reflect.deleteProperty(globalThis, key);
});
function change(selector: string, value: string | boolean) {
  const element = find<HTMLInputElement>(selector);
  if (typeof value === "boolean") element.checked = value;
  else element.value = value;
  element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
}
async function save() {
  find<HTMLFormElement>("#settings-form").requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
}

const sections = {
  display: ["PAGINATE_COUNT", "MAX_PAGE_SIZE", "TIME_ZONE", "DATE_FORMAT"],
  inventory: ["MAINTENANCE_MODE", "ENFORCE_GLOBAL_UNIQUE"],
  branching: ["BRANCHING_ENABLED", "BRANCH_MAX_DEPTH"],
  sessions: ["SESSION_COOKIE_AGE"],
  banners: ["BANNER_TOP", "BANNER_BOTTOM", "BANNER_LOGIN"],
  "sign-in-method": [
    "AUTH_MODE",
    "AD_URL",
    "AD_DOMAIN",
    "AD_USERS",
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_SUBJECTS",
  ],
};
for (const [page, keys] of Object.entries(sections)) {
  test(`settings deep link ${page} opens only its own labeled controls`, async () => {
    const path = `/admin/settings/${page}/`;
    await launch(path);
    assert.equal(find("#settings-form").dataset.settingsPage, page);
    assert.equal(
      find("#settings-toggle").getAttribute("aria-expanded"),
      "true",
    );
    assert.equal(
      find('#settings-menu [aria-current="page"]').getAttribute("href"),
      path,
    );
    assert.deepEqual(
      [...document.querySelectorAll("#settings-form [name]")]
        .map((control) => control.getAttribute("name"))
        .sort(),
      [...keys].sort(),
    );
    for (const key of keys) {
      assert.ok(find(`label[for="${key}"]`));
      assert.ok(find(`#settings-form [name="${key}"]`));
    }
    assert.equal(document.querySelector("#settings-form .sticky-bottom"), null);
    assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
  });
}
test("legacy settings route opens Display and reset discards unsaved changes", async () => {
  const calls = await launch();
  assert.equal(find("#app-version").textContent, "Infralynx " + version);
  assert.equal(location.pathname, "/admin/settings/display/");
  assert.deepEqual(
    [...document.querySelectorAll("#settings-menu a")].map((link) =>
      link.getAttribute("href"),
    ),
    [...Object.keys(sections), "registries", "device-library"].map(
      (page) => `/admin/settings/${page}/`,
    ),
  );
  find("#settings-toggle").click();
  assert.equal(find("#settings-toggle").getAttribute("aria-expanded"), "false");
  find("#settings-toggle").click();
  assert.ok(find("#settings-menu").classList.contains("show"));
  assert.ok(find('header a[href="/admin/settings/"]'));
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
  assert.equal(find("#banner-top").textContent, initial.BANNER_TOP);
  assert.equal(document.querySelector("#banner-top b"), null);
  assert.equal(find("#banner-bottom").textContent, initial.BANNER_BOTTOM);
  assert.deepEqual(
    Object.values(sections).flat().sort(),
    Object.keys(initial).sort(),
  );
  assert.match(find("#footer-time").textContent, /America\/Chicago$/);
  change("#PAGINATE_COUNT", "37");
  change("#DATE_FORMAT", "YYYY-MM-DD");
  assert.equal(find("#settings-state").textContent, "Unsaved changes");
  find("#settings-reset").click();
  assert.equal(find<HTMLInputElement>("#PAGINATE_COUNT").value, "32");
  assert.equal(
    find<HTMLSelectElement>("#DATE_FORMAT").value,
    initial.DATE_FORMAT,
  );
  assert.equal(calls.filter((call) => call.method !== "GET").length, 0);
});
test("banner settings save plain text without unrelated preferences", async () => {
  const calls = await launch("/admin/settings/banners/");
  change("#BANNER_BOTTOM", "<b>New</b>");
  await save();
  assert.deepEqual(calls.at(-1), {
    method: "PATCH",
    path: "/api/settings/",
    body: {
      BANNER_BOTTOM: "<b>New</b>",
    },
  });
  assert.match(find("#errors").textContent, /Settings saved/);
  assert.equal(find("#banner-bottom").textContent, "<b>New</b>");
  assert.equal(document.querySelector("#banner-bottom b"), null);
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
  change("#BANNER_BOTTOM", "different");
  find("#settings-reset").click();
  assert.equal(find<HTMLTextAreaElement>("#BANNER_BOTTOM").value, "<b>New</b>");
});
test("inventory settings apply maintenance immediately and save both switches", async () => {
  const calls = await launch("/admin/settings/inventory/");
  change("#MAINTENANCE_MODE", true);
  change("#ENFORCE_GLOBAL_UNIQUE", true);
  await save();
  assert.deepEqual(calls.at(-1)?.body, {
    MAINTENANCE_MODE: true,
    ENFORCE_GLOBAL_UNIQUE: true,
  });
  assert.equal(find("#maintenance-notice").hidden, false);
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
});
test("sessions enforce duration bounds and send a number", async () => {
  const calls = await launch("/admin/settings/sessions/");
  change("#SESSION_COOKIE_AGE", "299");
  await save();
  assert.ok(calls.every((c) => c.method === "GET"));
  change("#SESSION_COOKIE_AGE", "3600");
  await save();
  assert.deepEqual(calls.at(-1)?.body, { SESSION_COOKIE_AGE: 3600 });
});
test("bounds and invalid time zones prevent submission, server errors preserve edits", async () => {
  const calls = await launch("/admin/settings/", { reject: true });
  change("#PAGINATE_COUNT", "76");
  await save();
  change("#PAGINATE_COUNT", "20");
  change("#TIME_ZONE", "Not/AZone");
  await save();
  assert.ok(calls.every((call) => call.method === "GET"));
  change("#TIME_ZONE", "UTC");
  await save();
  assert.match(find("#errors").textContent, /Save denied/);
  assert.equal(find<HTMLInputElement>("#PAGINATE_COUNT").value, "20");
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, false);
});
test("read-only users cannot open settings or trigger a settings request", async () => {
  const calls = await launch("/admin/settings/sign-in-method/", {
    write: false,
    branching: true,
  });
  assert.equal(document.querySelector('a[href="/branches/"]'), null);
  assert.equal(
    document.querySelector(
      'a[href^="/admin/settings/"], #settings-toggle, #settings-form',
    ),
    null,
  );
  assert.match(find("#page-content").textContent, /Access denied/);
  assert.ok(!calls.some((call) => call.path === "/api/settings/"));
});
test("time zone filtering retains the current choice and sends only a selected server value", async () => {
  const calls = await launch();
  const zones = find<HTMLSelectElement>("select#TIME_ZONE");
  const names = () => [...zones.options].map((o) => o.value);
  assert.deepEqual(names(), [
    "UTC",
    "America/Chicago",
    "America/New_York",
    "Europe/London",
    "Asia/Tokyo",
  ]);
  change("#zone-filter", "nowhere");
  assert.deepEqual(names(), ["America/Chicago"]);
  assert.equal(zones.value, "America/Chicago");
  assert.match(find("#zone-help").textContent, /No matches/);
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
  change("#zone-filter", "New York");
  assert.deepEqual(names(), ["America/Chicago", "America/New_York"]);
  change("#TIME_ZONE", "America/New_York");
  zones.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  assert.equal(find<HTMLInputElement>("#zone-filter").value, "");
  assert.match(find("#time-preview").textContent, /America\/New_York$/);
  await save();
  assert.deepEqual(calls.at(-1)?.body, { TIME_ZONE: "America/New_York" });
  assert.equal(zones.value, "America/New_York");
  assert.ok(names().includes("UTC"));
  zones.append(new dom.window.Option("Arbitrary", "Arbitrary"));
  change("#TIME_ZONE", "Arbitrary");
  await save();
  assert.equal(calls.filter((call) => call.method === "PATCH").length, 1);
});
test("branch settings default on, enforce depth limits and update branch navigation when saved", async () => {
  const calls = await launch("/admin/settings/branching/");
  const link = () =>
    document.querySelector('#sidebar-menu a[href="/branches/"]');
  assert.equal(find<HTMLInputElement>("#BRANCHING_ENABLED").checked, true);
  assert.equal(find<HTMLInputElement>("#BRANCH_MAX_DEPTH").value, "6");
  for (const invalid of ["0", "13", "1.5"]) {
    change("#BRANCH_MAX_DEPTH", invalid);
    await save();
  }
  assert.ok(calls.every((c) => c.method === "GET"));
  change("#BRANCH_MAX_DEPTH", "12");
  change("#BRANCHING_ENABLED", false);
  assert.ok(link());
  await save();
  assert.deepEqual(calls.at(-1)?.body, {
    BRANCHING_ENABLED: false,
    BRANCH_MAX_DEPTH: 12,
  });
  assert.equal(link(), null);
  change("#BRANCHING_ENABLED", true);
  await save();
  assert.deepEqual(calls.at(-1)?.body, { BRANCHING_ENABLED: true });
  assert.equal(link()?.textContent.trim(), "Branches");
});
test("AD configuration requires LDAPS and sends a username array without any bind credentials", async () => {
  const calls = await launch("/admin/settings/sign-in-method/");
  assert.equal(find("#ad-settings").hidden, true);
  assert.equal(find("#oidc-settings").hidden, true);
  change("#AUTH_MODE", "ad");
  assert.equal(find("#ad-settings").hidden, false);
  change("#AD_URL", "ldap://ad.example.com");
  change("#AD_DOMAIN", "example.com");
  change("#AD_USERS", " user1 \n\nuser2\n");
  await save();
  change("#AD_URL", "ldaps://account:private@ad.example.com");
  await save();
  assert.equal(calls.filter((c) => c.method === "PATCH").length, 0);
  change("#AD_URL", "ldaps://ad.example.com");
  await save();
  assert.deepEqual(calls.at(-1)?.body, {
    AUTH_MODE: "ad",
    AD_URL: "ldaps://ad.example.com",
    AD_DOMAIN: "example.com",
    AD_USERS: ["user1", "user2"],
  });
  assert.equal(find<HTMLTextAreaElement>("#AD_USERS").value, "user1\nuser2");
  assert.equal(find<HTMLButtonElement>("#settings-save").disabled, true);
});
test("OpenID Connect saves only the selected provider, preserves subject case and has no secret field", async () => {
  const calls = await launch("/admin/settings/sign-in-method/");
  change("#AUTH_MODE", "ad");
  change("#AD_DOMAIN", "unsaved.example.com");
  change("#AUTH_MODE", "oidc");
  assert.equal(find("#ad-settings").hidden, true);
  assert.equal(find("#oidc-settings").hidden, false);
  assert.equal(
    document.querySelector(
      '#settings-form [type=password],#settings-form [name*="SECRET"]',
    ),
    null,
  );
  change("#OIDC_ISSUER", "http://id.example.com");
  change("#OIDC_CLIENT_ID", "infralynx");
  change("#OIDC_SUBJECTS", "abc\nAbC");
  await save();
  change("#OIDC_ISSUER", "https://id.example.com?private=test");
  await save();
  assert.ok(calls.every((c) => c.method === "GET"));
  change("#OIDC_ISSUER", "https://id.example.com");
  await save();
  assert.deepEqual(calls.at(-1)?.body, {
    AUTH_MODE: "oidc",
    OIDC_ISSUER: "https://id.example.com",
    OIDC_CLIENT_ID: "infralynx",
    OIDC_SUBJECTS: ["abc", "AbC"],
  });
  change("#AUTH_MODE", "local");
  find("#settings-reset").click();
  assert.equal(find("#oidc-settings").hidden, false);
  assert.equal(find<HTMLTextAreaElement>("#OIDC_SUBJECTS").value, "abc\nAbC");
  assert.equal(find<HTMLInputElement>("#AD_DOMAIN").value, "");
});
test("login reads only public preferences and displays the login banner as text", async () => {
  const calls = await launch("/login/", { anonymous: true });
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/api/auth/check/", "/api/preferences/"],
  );
  assert.equal(find("#banner-login").textContent, initial.BANNER_LOGIN);
  assert.equal(document.querySelector("#banner-login img"), null);
});
test("maintenance keeps settings reachable, hides inventory writes, and uses custom pagination", async () => {
  const calls = await launch("/dcim/sites/?page=3", { maintenance: true });
  assert.ok(find("#maintenance-notice"));
  assert.ok(find('#sidebar-menu a[href="/admin/settings/inventory/"]'));
  assert.equal(document.querySelector('#page-content a[href$="/add/"]'), null);
  assert.equal(find("#sidebar-menu .dropdown-item-buttons").hidden, true);
  const params = new URL(calls.at(-1)?.path ?? "", dom.window.location.origin)
    .searchParams;
  assert.equal(params.get("limit"), "32");
  assert.equal(params.get("offset"), "64");
  const select = find<HTMLSelectElement>("select[name=per_page]");
  assert.equal(select.value, "32");
  assert.deepEqual(
    [...select.options].map((o) => o.value),
    ["25", "32", "50", "75"],
  );
});
test("maintenance explains why a bookmarked inventory edit form is unavailable", async () => {
  await launch("/dcim/sites/2/edit/", { maintenance: true });
  assert.match(find("#page-content").textContent, /paused during maintenance/);
  assert.equal(document.querySelector("#page-content form"), null);
});
test("inventory list dates follow saved preferences including a linked timestamp and a date-only field", async () => {
  await launch("/dcim/device-types/");
  const dates = [...document.querySelectorAll("#object_list tbody time")];
  assert.deepEqual(
    dates.map((el) => el.textContent),
    [
      "01/01/2026 20:30:00 America/Chicago",
      "09/07/2026 07:00:00 America/Chicago",
      "10/07/2026",
    ],
  );
  assert.equal(
    dates[0].closest("a")?.getAttribute("href"),
    "/dcim/device-types/7/",
  );
  assert.deepEqual(
    dates.map((el) => el.getAttribute("datetime")),
    [typeRow.created, typeRow.last_updated, typeRow.end_of_life],
  );
});
test("inventory details label localized creation and update times without shifting date-only values", async () => {
  await launch("/dcim/device-types/7/");
  assert.match(
    find('[data-timestamp="created"]').textContent,
    /Created 01\/01\/2026 20:30:00 America\/Chicago/,
  );
  assert.match(
    find('[data-timestamp="last_updated"]').textContent,
    /Updated 09\/07\/2026 07:00:00 America\/Chicago/,
  );
  assert.equal(
    find('.attr-table time[datetime="2026-07-10"]').textContent,
    "10/07/2026",
  );
});
test("date format and time zone apply across the UTC day boundary", () => {
  const date = new Date("2026-01-02T02:30:00Z");
  assert.equal(
    formatTimestamp(date, {
      TIME_ZONE: "America/Chicago",
      DATE_FORMAT: "MM/DD/YYYY",
    }),
    "01/01/2026 20:30:00 America/Chicago",
  );
  assert.equal(
    formatTimestamp(date, { DATE_FORMAT: "DD/MM/YYYY" }),
    "02/01/2026 02:30:00 UTC",
  );
});
