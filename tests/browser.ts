// Read-only UI checks against the isolated demo deployment. The only POSTs
// permitted through the browser are login, logout and a YAML dry run.
import assert from "node:assert/strict";
import { chromium, type Locator } from "playwright-core";

const origin = process.env.TARGET_URL;
const password = process.env.ADMIN_PASSWORD;
if (origin !== "http://infralynx:3000" || !password)
  throw Error("A private test target and credential are required");

const sections = [
  ["display", "#TIME_ZONE", 4],
  ["inventory", "#MAINTENANCE_MODE", 2],
  ["branching", "#BRANCHING_ENABLED", 2],
  ["sessions", "#SESSION_COOKIE_AGE", 1],
  ["banners", "#BANNER_TOP", 3],
  ["sign-in-method", "#AUTH_MODE", 7],
] as const;
const screens = [
  ["home", "/", "#dashboard"],
  ["readme", "/readme/", "#readme"],
  ["device-types", "/dcim/device-types/", "#object_list table"],
  ["add-device-type", "/dcim/device-types/add/", "#id_model"],
  ["import-device-types", "/dcim/device-types/import/", "#import-form"],
  ["sites", "/dcim/sites/", "#object_list table"],
  ["explorer", "/api/schema/swagger-ui/", "#operation-search"],
] as const;
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  headless: true,
  args: ["--disable-dev-shm-usage"],
});
let failed = 0;
try {
  for (const layout of ["mobile", "desktop"]) {
    const context = await browser.newContext({
      viewport:
        layout === "mobile"
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
      colorScheme: "light",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    let blocked = 0;
    let extraTabs = 0;
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) {
        if (["GET", "HEAD"].includes(request.method())) return route.continue();
        if (request.method() === "POST") {
          if (url.pathname === "/login/" || url.pathname === "/logout/")
            return route.continue();
          if (
            url.pathname === "/api/dcim/device-types/import/" &&
            request.headers()["content-type"]?.startsWith("application/json")
          ) {
            const body: unknown = request.postDataJSON();
            if (
              body &&
              typeof body === "object" &&
              "dry_run" in body &&
              body.dry_run === true
            )
              return route.continue();
          }
        }
      }
      blocked++;
      return route.abort();
    });
    const page = await context.newPage();
    context.on("page", (other) => {
      extraTabs++;
      void other.close().catch(() => {});
    });
    page.setDefaultTimeout(12000);
    let errors = 0;
    page.on("pageerror", () => errors++);

    function oneTab() {
      assert.equal(extraTabs, 0, "Navigation opened a new tab.");
      assert.equal(context.pages().length, 1);
      assert.equal(
        blocked,
        0,
        "A request outside the permitted read-only flow was blocked.",
      );
    }
    async function go(link: Locator, target: string, path?: string) {
      const href = await link.getAttribute("href");
      assert.ok(href);
      const destination = new URL(href, page.url());
      assert.equal(destination.origin, origin);
      if (path) assert.equal(destination.pathname, path);
      await link.click();
      await page.waitForURL(destination.href);
      await page.locator(target).first().waitFor();
      oneTab();
    }
    async function openSidebar() {
      if (!(await page.locator("#sidebar-menu").isVisible()))
        await page.locator("aside .navbar-toggler").click();
      await page.locator("#dashboard-link").waitFor();
    }
    async function check(name: string, work: () => Promise<void>) {
      try {
        await work();
        oneTab();
      } catch {
        failed++;
        console.log("UX", layout, name, "FAILED");
      }
    }

    async function inspect(screen: string) {
      oneTab();
      const credentials = await page
        .locator(
          "#id_username, input[type=password], #AD_USERS, #OIDC_CLIENT_ID, #OIDC_SUBJECTS",
        )
        .evaluateAll((fields) =>
          fields.some(
            (field) =>
              field instanceof HTMLElement &&
              field.getClientRects().length > 0 &&
              (field instanceof HTMLInputElement ||
                field instanceof HTMLTextAreaElement) &&
              Boolean(field.value),
          ),
        );
      if (credentials)
        throw new Error("Refusing to capture populated sign-in fields.");
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const report = await page.evaluate(() => {
        const rgb = (value: string) =>
          (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
        function luminance(c: string) {
          const [r, g, b] = rgb(c)
            .map((v) => v / 255)
            .map((v) =>
              v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            );
          return r * 0.2126 + g * 0.7152 + b * 0.0722;
        }
        const buttons = [
          ...document.querySelectorAll<HTMLElement>(
            ".btn-primary,.btn-cyan,.btn-purple,.btn-light",
          ),
        ].filter((e) => e.offsetWidth > 0);
        const contrasts = buttons.map((b) => {
          const css = getComputedStyle(b);
          const fg = luminance(css.color),
            bg = luminance(css.backgroundColor);
          return (
            Math.round(
              (100 * (Math.max(fg, bg) + 0.05)) / (Math.min(fg, bg) + 0.05),
            ) / 100
          );
        });
        const edges = [
          ...document.querySelectorAll<HTMLElement>(
            ".card .form-control,.card .form-select,.card .form-check-input",
          ),
        ]
          .filter(
            (field) =>
              field.offsetWidth > 0 &&
              parseFloat(getComputedStyle(field).borderTopWidth) > 0,
          )
          .map((field) => {
            const card = field.closest(".card");
            if (!card) return 21;
            const edge = luminance(getComputedStyle(field).borderTopColor);
            const bg = luminance(getComputedStyle(card).backgroundColor);
            return (
              Math.round(
                (100 * (Math.max(edge, bg) + 0.05)) /
                  (Math.min(edge, bg) + 0.05),
              ) / 100
            );
          });
        const logos = [
          ...document.querySelectorAll<HTMLImageElement>(".lynx-brand img"),
        ];
        const overflow = Math.max(
          0,
          document.documentElement.scrollWidth - innerWidth,
        );
        return {
          theme: document.documentElement.dataset.bsTheme,
          overflow,
          outside: overflow
            ? [...document.querySelectorAll<HTMLElement>("body *")]
                .filter(
                  (e) =>
                    e.getBoundingClientRect().right > innerWidth + 2 &&
                    !e.closest(".table-responsive"),
                )
                .slice(0, 6)
                .map((e) => e.tagName + "." + e.className)
            : [],
          logos:
            logos.length === 2 &&
            logos.every((i) => i.complete && i.naturalWidth > 0),
          brand:
            document.title.includes("Infralynx") &&
            !/netbox|\bcommunity\b/i.test(document.body.textContent ?? ""),
          contrast: Math.min(21, ...contrasts),
          controlEdges: edges.length ? Math.min(...edges) : null,
          sameTab: !document.querySelector('a[target]:not([target="_self"])'),
        };
      });
      const pass =
        report.theme === "dark" &&
        !errors &&
        !report.overflow &&
        report.logos &&
        report.brand &&
        report.sameTab &&
        (report.controlEdges === null || report.controlEdges >= 3) &&
        report.contrast >= 4.5;
      if (!pass) failed++;
      const key = layout + "-dark-" + screen;
      console.log("UX", key, JSON.stringify({ ...report, errors, pass }));
      const image = await page.screenshot({
        fullPage: true,
        animations: "disabled",
      });
      if (image.length < 5000000)
        console.log("CAPTURE", key + "-target.png", image.toString("base64"));
    }

    async function mapChecks() {
      const aggregate = page.locator("#map-aggregate");
      await aggregate.waitFor();
      async function choose(network: string) {
        const option = aggregate
          .locator("option")
          .filter({ hasText: network })
          .first();
        const id = await option.getAttribute("value");
        assert.ok(id);
        await aggregate.selectOption(id);
        await page.locator(".map-title").filter({ hasText: network }).waitFor();
      }
      await choose("198.51.100.0/24");
      await choose("192.0.2.0/24");
      const cells = page.locator("#ip-grid [data-cell]");
      assert.equal(await cells.count(), 256);
      const prefix = "192.0.2.64/26";
      await page
        .locator('[data-area^="prefix="]')
        .filter({ hasText: prefix })
        .first()
        .click();
      await page.locator(".map-title").filter({ hasText: prefix }).waitFor();
      assert.equal(await cells.count(), 64);
      const range = "192.0.2.70 - 192.0.2.105";
      await page
        .locator('[data-area^="range="]')
        .filter({ hasText: range })
        .first()
        .click();
      await page.locator(".map-title").filter({ hasText: range }).waitFor();
      assert.equal(await cells.count(), 36);
      const ip = page.locator('#ip-grid a.assigned[aria-label^="192.0.2.75 "]');
      await ip.focus();
      const inspector = page.locator("#ip-inspector");
      assert.match(
        await inspector.innerText(),
        /demo-hbr-srv-01\.hbr\.demo\.example/,
      );
      assert.equal(
        await inspector.getByRole("link", { name: "Prefix" }).count(),
        1,
      );
      assert.equal(
        await inspector.getByRole("link", { name: "Range" }).count(),
        1,
      );
      await inspect("map");
      await go(ip, ".attr-table");
      assert.match(
        await page.locator(".attr-table").first().innerText(),
        /192\.0\.2\.75\/26/,
      );
      assert.ok(
        await page.locator("[data-timestamp=last_updated] time").count(),
      );
      await inspect("ip-address");
      console.log("UX", layout, "address map drill-down passed");
    }
    async function openSettings(id: string, control: string) {
      await openSidebar();
      const toggle = page.locator("#settings-toggle");
      if ((await toggle.getAttribute("aria-expanded")) !== "true")
        await toggle.click();
      const path = "/admin/settings/" + id + "/";
      await go(page.locator(`#settings-menu a[href="${path}"]`), control, path);
    }
    async function settingsChecks(id: string, control: string, count: number) {
      await openSettings(id, control);
      const form = page.locator("#settings-form");
      assert.equal(await form.getAttribute("data-settings-page"), id);
      assert.equal(await form.locator("[name]").count(), count);
      assert.equal(await page.locator("#settings-save").isDisabled(), true);
      assert.equal(
        await page
          .locator("#settings-actions")
          .evaluate((e) => getComputedStyle(e).position === "sticky"),
        false,
      );
      await inspect(id === "display" ? "settings" : "settings-" + id);
      if (id === "display") {
        const select = page.locator("select#TIME_ZONE");
        const initial = await select.inputValue();
        const target =
          initial === "America/Chicago"
            ? "America/New_York"
            : "America/Chicago";
        const filter = page.locator("#zone-filter");
        assert.ok((await select.locator("option").count()) >= 300);
        await filter.fill("NoSuchTimeZone");
        assert.equal(await select.inputValue(), initial);
        assert.equal(await select.locator("option").count(), 1);
        await filter.fill(target.split("/")[1].replaceAll("_", " "));
        assert.ok((await select.locator("option").count()) <= 3);
        await select.selectOption(target);
        assert.ok(
          (await page.locator("#time-preview").textContent())?.includes(target),
        );
        await page.locator("#settings-reset").click();
        assert.equal(await select.inputValue(), initial);
        assert.ok(await page.locator("#settings-save").isDisabled());
        console.log("UX", layout, "time zone dropdown and reset passed");
      }
      if (id === "branching") {
        assert.ok(await page.locator("#BRANCHING_ENABLED").isChecked());
        const depth = page.locator("#BRANCH_MAX_DEPTH");
        assert.equal(await depth.getAttribute("min"), "1");
        assert.equal(await depth.getAttribute("max"), "12");
      }
      if (id === "sign-in-method") {
        const provider = page.locator("#AUTH_MODE");
        const initial = await provider.inputValue();
        for (const option of ["ad", "oidc"]) {
          await provider.selectOption(option);
          await page.locator("#" + option + "-settings").waitFor();
        }
        if (await page.locator("#settings-reset").isEnabled())
          await page.locator("#settings-reset").click();
        assert.equal(await provider.inputValue(), initial);
      }
    }
    async function registryChecks() {
      await openSettings("registries", "#registry-list");
      const main = page.locator("#page-content");
      const registry = async (slug: string) => {
        const row = main.locator(
          `#registry-list [data-registry-slug="${slug}"]`,
        );
        const id = await row.getAttribute("data-registry-id");
        assert.ok(id && /^\d+$/.test(id));
        assert.ok(
          await row.locator(`a[href="/ipam/rirs/${id}/edit/"]`).isVisible(),
        );
        return id;
      };
      const ipRegistry = await registry("rfc-1918");
      const asnRegistry = await registry("rfc-6996");
      const installed = await main
        .locator("#registry-list [data-registry-id]")
        .count();
      assert.ok(await main.locator('a[href="/ipam/rirs/add/"]').isVisible());
      await inspect("settings-registries");

      const picker = main.locator("select#id_rir");
      const preset = main.locator("#registry-preset");
      await go(
        main.locator('a[href="/ipam/aggregates/add/"]'),
        "#registry-preset",
        "/ipam/aggregates/add/",
      );
      assert.equal(await picker.locator("option").count(), installed + 1);
      await preset.selectOption("10.0.0.0/8");
      assert.equal(await picker.inputValue(), ipRegistry);
      assert.equal(await main.locator("#id_prefix").inputValue(), "10.0.0.0/8");
      await inspect("aggregate-preset");
      await go(
        main.locator('a[href="/admin/settings/registries/"]'),
        "#registry-list",
        "/admin/settings/registries/",
      );
      await go(
        main.locator('a[href="/ipam/asn-ranges/add/"]'),
        "#registry-preset",
        "/ipam/asn-ranges/add/",
      );
      assert.equal(await picker.locator("option").count(), installed + 1);
      await preset.selectOption("private-32-bit-asns");
      assert.equal(await picker.inputValue(), asnRegistry);
      assert.equal(await main.locator("#id_start").inputValue(), "4200000000");
      assert.equal(await main.locator("#id_end").inputValue(), "4294967294");
      assert.equal(
        await main.locator("#id_slug").inputValue(),
        "private-32-bit-asns",
      );
      assert.ok(
        await main
          .locator("#edit-form")
          .evaluate(
            (form) => form instanceof HTMLFormElement && form.checkValidity(),
          ),
      );
      await inspect("asn-range-preset");
      await main.locator("#id_end").fill("4294967293");
      assert.equal(await preset.inputValue(), "");
      console.log("UX", layout, "registries and IP/ASN presets passed");
    }
    async function graphChecks() {
      await openSidebar();
      await go(
        page.locator('#branch-menu a[href="/branches/"]'),
        "#branch-graph svg",
        "/branches/",
      );
      const rows = page.locator("[data-branch-row]");
      const graph = page.locator("#branch-graph .graph-branch");
      assert.ok((await rows.count()) >= 3);
      assert.equal(await graph.count(), await rows.count());
      const link = graph.first().locator('a[href^="#branch-"]');
      const target = await link.getAttribute("href");
      assert.ok(target && /^#branch-\d+$/.test(target));
      await inspect("branches");
      await go(link, target);
      assert.equal(new URL(page.url()).hash, target);
      const branch = page.locator(target);
      assert.ok(await branch.locator("time[datetime]").count());
      await branch.locator('[data-branch-action="diff"]').click();
      await page.locator("#branch-review").waitFor();
      assert.equal(await page.locator("#branch-commit").count(), 0);
      await page.locator("#branch-close").click();
      console.log(
        "UX",
        layout,
        "branch graph navigation and read-only diff passed",
      );
    }

    try {
      await page.goto(origin + "/login/", { waitUntil: "networkidle" });
      await page.locator("#id_password").waitFor();
      await inspect("login");
      await page.locator("#id_username").fill("admin");
      await page.locator("#id_password").fill(password);
      await page.getByRole("button", { name: "Sign In", exact: true }).click();
      await page.locator("#dashboard").waitFor();
      for (const [screen, path, selector] of screens) {
        await check(screen, async () => {
          if (screen === "readme")
            await go(page.locator("#readme-link"), selector, path);
          else if (screen !== "home")
            await page.goto(origin + path, { waitUntil: "networkidle" });
          await page.locator(selector).first().waitFor();
          if (screen === "home") {
            await page.locator("#ip-grid a.assigned").first().waitFor();
            await page.waitForFunction(() =>
              [...document.querySelectorAll("#dashboard [data-path]")].every(
                (node) => node.textContent !== "…",
              ),
            );
          }
          await inspect(screen);
          if (screen === "home") await mapChecks();
          if (screen === "readme") {
            await openSidebar();
            await go(page.locator("#dashboard-link"), "#ip-grid", "/");
            assert.equal(
              await page
                .locator("#dashboard-link")
                .getAttribute("aria-current"),
              "page",
            );
            console.log("UX", layout, "README and Dashboard opened in one tab");
          }
          if (screen === "explorer") {
            await page.locator("#skip-to-operation").press("Enter");
            assert.equal(
              await page.evaluate(() => document.activeElement?.id),
              "operation",
            );
          }

          // Exercise the real local index and preview without submitting a commit.
          if (screen === "import-device-types") {
            await page.locator("#library-panel-tab").click();
            await page.locator("#library-query").fill("PDUMVR30HVNETLX");
            await page.locator("#library-search button[type=submit]").click();
            const select = page.locator("#library-results button").first();
            await select.waitFor({ state: "visible" });
            await inspect("library");
            await select.click();
            const editor = page.locator("#import-form-data");
            await editor.waitFor({ state: "visible" });
            if (!(await editor.inputValue()).includes("PDUMVR30HVNETLX"))
              throw Error("Wrong device definition");
            const response = page.waitForResponse(
              (r) =>
                r.url() === origin + "/api/dcim/device-types/import/" &&
                r.request().method() === "POST",
            );
            await page.locator("#import-form button[name=preview]").click();
            const result = await response;
            const preview = await result.json();
            if (!result.ok() || preview.dry_run !== true || preview.count !== 1)
              throw Error("Preview did not return one device");
            console.log("UX", layout, "library preview passed");
          }
        });
      }
      for (const [id, control, count] of sections)
        await check("settings-" + id, () => settingsChecks(id, control, count));
      await check("registries", registryChecks);
      await check("branches", graphChecks);
      await check("same-tab navigation", async () => {
        oneTab();
        assert.equal(errors, 0);
      });
    } finally {
      try {
        const logout = await context.request.post(origin + "/logout/", {
          headers: { "X-Requested-With": "XMLHttpRequest" },
          data: {},
        });
        if (!logout.ok()) {
          failed++;
          console.log("UX", layout, "logout failed");
        }
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
console.log("UX failed", failed);
if (failed) process.exitCode = 1;
