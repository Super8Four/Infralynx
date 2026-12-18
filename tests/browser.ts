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
    let step = "";
    async function check(name: string, work: () => Promise<void>) {
      step = name;
      try {
        await work();
        oneTab();
      } catch {
        failed++;
        console.log("UX", layout, name, "FAILED", step);
      }
    }

    async function inspect(screen: string) {
      oneTab();
      step = "verify safe screenshot for " + screen;
      const credentials = await page
        .locator(
          "#id_username, #id_password, input[type=password], #AD_USERS, #AD_URL, #OIDC_ISSUER, #OIDC_CLIENT_ID, #OIDC_SUBJECTS",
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

        // Inspect only painted CSS colors. Raster images, SVG artwork and
        // operator-defined color samples are data rather than UI chrome.
        const paletteIssues: string[] = [];
        const seen = new Set<string>();
        function green(value: string) {
          for (const match of value.matchAll(
            /(?:rgba?\(([^)]+)\)|color\(srgb ([^)]+)\))/g,
          )) {
            const [r, g, b, alpha = 1] = (match[1] ?? match[2])
              .split(/[,\s/]+/)
              .filter(Boolean)
              .map((part, i) => Number(part) * (match[2] && i < 3 ? 255 : 1));
            const high = Math.max(r, g, b),
              low = Math.min(r, g, b),
              spread = high - low;
            if (alpha < 0.08 || spread < 14 || spread / high < 0.19) continue;
            const hue =
              60 *
              (high === g
                ? 2 + (b - r) / spread
                : high === b
                  ? 4 + (r - g) / spread
                  : (g - b) / spread);
            if (hue >= 75 && hue <= 188) return match[0];
          }
        }
        function paints(
          node: HTMLElement,
          css: CSSStyleDeclaration,
          pseudo = "",
        ) {
          if (
            css.display === "none" ||
            css.visibility !== "visible" ||
            Number(css.opacity) === 0
          )
            return;
          if (pseudo && ["none", "normal"].includes(css.content)) return;
          const colors: [string, string][] = [
            ["background", css.backgroundColor],
            ["shadow", css.boxShadow],
          ];
          if (
            pseudo ||
            node.matches("input,textarea,select") ||
            Array.from(node.childNodes).some(
              (c) => c.nodeType === Node.TEXT_NODE && c.textContent?.trim(),
            )
          )
            colors.push(["color", css.color]);
          if (css.backgroundImage.includes("gradient("))
            colors.push([
              "gradient",
              css.backgroundImage.replace(/url\([^)]*\)/g, ""),
            ]);
          if (parseFloat(css.outlineWidth) > 0)
            colors.push(["outline", css.outlineColor]);
          for (const edge of ["top", "right", "bottom", "left"]) {
            if (
              parseFloat(css.getPropertyValue("border-" + edge + "-width")) > 0
            )
              colors.push([
                "border-" + edge,
                css.getPropertyValue("border-" + edge + "-color"),
              ]);
          }
          for (const [property, value] of colors) {
            const color = green(value);
            if (!color) continue;
            const label = node.id
              ? "#" + node.id
              : node.localName +
                [...node.classList]
                  .slice(0, 3)
                  .map((c) => "." + c)
                  .join("");
            const issue = label + pseudo + " " + property + " " + color;
            if (!seen.has(issue)) paletteIssues.push(issue);
            seen.add(issue);
          }
        }
        for (const node of document.querySelectorAll("body *")) {
          if (
            !(node instanceof HTMLElement) ||
            !node.offsetWidth ||
            !node.offsetHeight ||
            node.closest(
              'svg,img,picture,video,canvas,.color-swatch,.swatch,[data-color-swatch],input[type="color"],.visually-hidden',
            ) ||
            !node.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            })
          )
            continue;
          paints(node, getComputedStyle(node));
          for (const pseudo of ["::before", "::after"])
            paints(node, getComputedStyle(node, pseudo), pseudo);
          if (paletteIssues.length >= 8) break;
        }
        const maker = document.querySelector<HTMLImageElement>(
          '.maker img[alt="N8E3T4"]',
        );
        const version =
          document.querySelector<HTMLMetaElement>(
            'meta[name="application-version"]',
          )?.content ?? "";
        const signin = Boolean(document.querySelector(".sign-in"));
        const versionValid =
          /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) &&
          (signin ||
            document.querySelector("#app-version")?.textContent?.trim() ===
              "Infralynx " + version);
        // The repository name and upstream YAML are external catalog data.
        const textNodes = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_TEXT,
        );
        let brandingText = "";
        while (textNodes.nextNode()) {
          if (
            !textNodes.currentNode.parentElement?.closest(
              "#repository-select,#repository-info,#repo-status,#repo-confirmation,#definition-results,#definition-detail",
            )
          )
            brandingText += " " + textNodes.currentNode.textContent;
        }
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
          paletteIssues,
          versionValid,
          maker: Boolean(
            maker?.complete &&
            maker.naturalWidth > 0 &&
            maker.getClientRects().length &&
            maker.closest(".maker")?.textContent?.includes("Infralynx by"),
          ),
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
            logos.length === 1 &&
            logos.every((i) => {
              const expected = signin
                ? "/static/infralynx-dark.svg"
                : innerWidth < 992
                  ? "/static/wordmark.svg"
                  : "/static/infralynx-type-dark.svg";
              const { width, height } = i.getBoundingClientRect();
              return (
                i.complete &&
                i.naturalWidth > 0 &&
                width > 0 &&
                height > 0 &&
                new URL(i.currentSrc).pathname === expected &&
                Math.abs(height - (width * i.naturalHeight) / i.naturalWidth) <
                  1
              );
            }),
          brand:
            document.title.includes("Infralynx") &&
            !/netbox|\bcommunity\b/i.test(brandingText),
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
        report.maker &&
        report.versionValid &&
        report.paletteIssues.length === 0 &&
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

    async function tagChecks() {
      step = "fill a device type draft and select an existing tag";
      const model = page.locator("#id_model");
      const query = page.locator("#tag-query");
      await model.fill("Synthetic test chassis");
      await page.locator("#tag-search").click();
      await page
        .locator("#tag-status")
        .filter({ hasText: /available/i })
        .waitFor();
      const add = page.locator("#tag-choices [data-tag-add]").first();
      if (await add.count()) {
        const id = await add.getAttribute("data-tag-add");
        assert.ok(id && /^\d+$/.test(id));
        await add.click();
        const chip = page.locator(`[data-tag-remove="${id}"]`);
        await chip.waitFor();
        assert.equal(
          await page.locator("#id_tags").inputValue(),
          "[" + id + "]",
        );
        await chip.click();
        assert.equal(await page.locator("#id_tags").inputValue(), "");
      }
      step = "review a missing tag and cancel without creating it";
      await query.fill("Synthetic verifier tag 90217");
      await page.locator("#tag-new").click();
      await page.locator("#tag-confirm").waitFor();
      assert.equal(
        await page.locator("#tag-slug").inputValue(),
        "synthetic-verifier-tag-90217",
      );
      await inspect("tag-review");
      await page.locator("#tag-cancel").click();
      assert.ok(await page.locator("#tag-review").isHidden());
      assert.equal(await model.inputValue(), "Synthetic test chassis");
      assert.equal(await page.locator("#id_tags").inputValue(), "");
      console.log(
        "UX",
        layout,
        "tag review, cancel and draft preservation passed",
      );
    }

    async function siteChecks() {
      step = "check three demo site pins and the mapped count";
      const site = page.locator("#site-map");
      const pins = site.locator(".map-pin[data-site]");
      await pins.first().waitFor();
      const number = await pins.count();
      const selector = site.locator("#site-selector");
      const total = await selector.locator("option").count();
      assert.ok(number >= 3 && total >= number);
      assert.ok(
        (await site.locator(".site-top").innerText()).includes(
          `${number} of ${total} sites mapped`,
        ),
      );
      for (const name of ["Glass Harbor", "Juniper Ridge", "Amber Glen"])
        assert.equal(
          await site
            .getByRole("button", { name: "Demo · " + name, exact: true })
            .count(),
          1,
        );
      const pin = site.getByRole("button", {
        name: "Demo · Glass Harbor",
        exact: true,
      });
      const id = await pin.getAttribute("data-site");
      assert.ok(id && /^\d+$/.test(id));
      step = "exercise map zoom, site selector and keyboard selection";
      const land = site.locator(".atlas-land");
      const width = await land.evaluate((e) => e.getBoundingClientRect().width);
      await site.locator("#map-more").click();
      assert.ok(
        width > 0 &&
          (await land.evaluate((e) => e.getBoundingClientRect().width)) > width,
      );
      await site.locator("#map-less").click();
      const ridge = await site
        .getByRole("button", { name: "Demo · Juniper Ridge", exact: true })
        .getAttribute("data-site");
      assert.ok(ridge);
      await selector.selectOption(ridge);
      assert.match(
        await site.locator("#pin-detail h3").innerText(),
        /Juniper Ridge/,
      );
      await site.locator("#map-fit").click();
      await pin.press("Enter");
      assert.equal(await pin.getAttribute("aria-pressed"), "true");
      assert.equal(await selector.inputValue(), id);
      step = "validate linked site counts and map destination";
      const detail = site.locator("#pin-detail");
      for (const key of ["devices", "racks", "locations"]) {
        const count = detail.locator(
          `.site-numbers a[href="/dcim/${key}/?site_id=${id}"] b`,
        );
        assert.ok(Number(await count.innerText()) > 0);
      }
      assert.match(
        await detail.innerText(),
        /[1-9]\d* prefixes · [1-9]\d* clusters/,
      );
      const mapHref = await detail
        .locator("a.site-google")
        .getAttribute("href");
      assert.ok(mapHref);
      const target = new URL(mapHref);
      assert.equal(target.origin, "https://www.google.com");
      assert.equal(target.searchParams.get("query"), "47.6062,-122.3321");
      await inspect("site-map");
      const path = `/dcim/sites/${id}/`;
      step = "follow the selected site pin and open the editor";
      await go(detail.locator("h3 a"), ".attr-table", path);
      assert.match(
        await page.locator("#page-content .page-title").innerText(),
        /Glass Harbor/,
      );
      await inspect("site-detail");
      await go(
        page.locator(`#page-content a[href="${path}edit/"]`),
        "#location-source",
        path + "edit/",
      );
      step = "parse a synthetic map link without saving the site";
      await page
        .locator("#location-source")
        .fill(
          "https://www.google.com/maps/place/Synthetic/@0,0,5z/data=!3d45.1234567!4d-95.9876543",
        );
      await page.locator("#set-pin").click();
      assert.equal(
        await page.locator("#id_latitude").inputValue(),
        "45.123457",
      );
      assert.equal(
        await page.locator("#id_longitude").inputValue(),
        "-95.987654",
      );
      assert.match(await page.locator("#pin-status").innerText(), /Pin set/);
      await inspect("site-location");
      console.log(
        "UX",
        layout,
        "site map, counts, navigation and coordinate preview passed",
      );
    }

    async function repositoryChecks() {
      step = "open Settings > Device library and review sync options";
      await openSettings("device-library", "#device-library");
      const selected = page.locator("#repository-select");
      await page.locator("#repo-status").waitFor();
      assert.equal(await page.locator("#repo-revision").inputValue(), "HEAD");
      await inspect("settings-device-library");
      if (await page.locator("#repo-status progress").isVisible()) {
        console.log(
          "UX",
          layout,
          "repository sync in progress, optional definition preview skipped",
        );
        return;
      }
      if (!(await selected.inputValue())) {
        assert.ok(await page.locator("#definition-search").isDisabled());
        console.log(
          "UX",
          layout,
          "repository catalog empty, optional definition preview skipped",
        );
        return;
      }
      step = "search the installed repository without syncing";
      const backup = await page.locator("#repo-backup").getAttribute("href");
      assert.ok(backup);
      const archive = new URL(backup, page.url());
      assert.equal(archive.origin, origin);
      assert.equal(archive.pathname, "/api/library/repositories/archive/");
      assert.equal(
        archive.searchParams.get("name"),
        await selected.inputValue(),
      );
      await page.locator("#definition-query").fill("");
      await page.locator("#definition-search").click();
      const choice = page
        .locator("#definition-results [data-definition]")
        .first();
      await choice.waitFor();
      assert.match(
        await page.locator("#definition-count").innerText(),
        /Showing [1-9]/,
      );
      const id = await choice.getAttribute("data-definition");
      assert.ok(id && /^\d+$/.test(id));
      await choice.click();
      await page.locator("#definition-preview").waitFor();
      assert.equal(await page.locator("#definition-import").count(), 0);
      step = "check same-origin images and request a single device dry run";
      await page.waitForFunction(() =>
        [
          ...document.querySelectorAll<HTMLImageElement>(
            "#definition-detail img",
          ),
        ].every((i) => i.complete),
      );
      assert.ok(
        await page
          .locator("#definition-detail img")
          .evaluateAll(
            (imgs, key) =>
              imgs.every(
                (i) =>
                  i instanceof HTMLImageElement &&
                  i.naturalWidth > 0 &&
                  ["front", "rear"].some(
                    (side) =>
                      i.src ===
                      location.origin +
                        "/api/library/repositories/definitions/" +
                        key +
                        "/" +
                        side +
                        "/",
                  ),
              ),
            id,
          ),
      );
      const response = page.waitForResponse(
        (r) =>
          r.url() === origin + "/api/dcim/device-types/import/" &&
          r.request().method() === "POST",
      );
      await page.locator("#definition-preview").click();
      const result = await response;
      assert.ok(result.ok());
      const preview = await result.json();
      assert.equal(preview.dry_run, true);
      assert.equal(preview.count, 1);
      await page.locator("#definition-import").waitFor();
      await inspect("device-library-preview");
      console.log(
        "UX",
        layout,
        "installed repository search and dry run passed",
      );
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

      const reveal = page.locator("#reveal-password");
      const credential = page.locator("#id_password");
      assert.ok(
        !(await credential.inputValue()),
        "The sign-in form must start empty.",
      );
      await reveal.click();
      assert.equal(await credential.getAttribute("type"), "text");
      assert.equal(await reveal.getAttribute("aria-pressed"), "true");
      await reveal.click();
      assert.equal(await credential.getAttribute("type"), "password");
      assert.equal(await reveal.getAttribute("aria-pressed"), "false");
      assert.ok(
        await page
          .locator(".ridge-landscape")
          .evaluate(
            (e) =>
              e instanceof HTMLImageElement && e.complete && e.naturalWidth > 0,
          ),
      );
      await inspect("login");
      await check("sign-in animation controls", async () => {
        const motion = page.locator("#sky-motion");
        assert.ok(await motion.isHidden());
        await page.emulateMedia({ reducedMotion: "no-preference" });
        try {
          await motion.click();
          assert.equal(
            await motion.getAttribute("aria-label"),
            "Play animation",
          );
          assert.equal(
            await page
              .locator(".sky i")
              .first()
              .evaluate((node) => getComputedStyle(node).animationPlayState),
            "paused",
          );
          await motion.click();
          assert.equal(
            await motion.getAttribute("aria-label"),
            "Pause animation",
          );
        } finally {
          await page.emulateMedia({ reducedMotion: "reduce" });
        }
      });
      try {
        await page.locator("#id_username").fill("admin");
        await credential.fill(password);
        await page
          .getByRole("button", { name: "Sign In", exact: true })
          .click();
        await page.locator("#dashboard").waitFor();
      } catch {
        throw Error("Test sign-in failed before reaching Dashboard.");
      }
      console.log("UX", layout, "password reveal and sign-in passed");
      for (const [screen, path, selector] of screens) {
        await check(screen, async () => {
          if (screen === "readme")
            await go(page.locator("#readme-link"), selector, path);
          else if (screen !== "home")
            await page.goto(origin + path, { waitUntil: "networkidle" });
          await page.locator(selector).first().waitFor();
          if (screen === "home") {
            await page.locator("#ip-grid a.assigned").first().waitFor();
            await page.locator("#site-selector").waitFor();
            await page.waitForFunction(() =>
              [...document.querySelectorAll("#dashboard [data-path]")].every(
                (node) => node.textContent !== "…",
              ),
            );
          }
          await inspect(screen);
          if (screen === "add-device-type") await tagChecks();
          if (screen === "home") {
            step = "validate address map drill-down";
            await mapChecks();
          }
          if (screen === "readme") {
            await openSidebar();
            assert.ok(await page.locator("#app-version").isVisible());
            await go(page.locator("#dashboard-link"), "#ip-grid", "/");
            assert.equal(
              await page
                .locator("#dashboard-link")
                .getAttribute("aria-current"),
              "page",
            );
            console.log("UX", layout, "README and Dashboard opened in one tab");
            await siteChecks();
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
      await check("device library", repositoryChecks);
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
