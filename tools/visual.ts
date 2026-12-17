// Run in the isolated test namespace against two synthetic installations.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { PNG } from "pngjs";

type Raster = Pick<PNG, "width" | "height" | "data">;
type Side = "reference" | "target";
interface Capture {
  state: "FAILED" | "CAPTURED";
  status?: number;
  loadMs?: number;
  overflow?: number;
  pageErrors?: number;
  authenticated?: boolean;
  theme?: string | null;
  file?: string;
}
interface Comparison {
  changed: number;
  pixels: number;
  percent: number;
  original: [number, number];
  converted: [number, number];
}
type Report = Record<
  string,
  Partial<Record<Side, Capture>> & { comparison?: Comparison }
>;
export function compareImages(original: Raster, converted: Raster) {
  const width = Math.max(original.width, converted.width);
  const height = Math.max(original.height, converted.height);
  const diff = new PNG({ width, height });
  let changed = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = (y * original.width + x) * 4;
      const b = (y * converted.width + x) * 4;
      const k = (y * width + x) * 4;
      const mismatch =
        x >= original.width ||
        x >= converted.width ||
        y >= original.height ||
        y >= converted.height ||
        original.data[a] !== converted.data[b] ||
        original.data[a + 1] !== converted.data[b + 1] ||
        original.data[a + 2] !== converted.data[b + 2] ||
        original.data[a + 3] !== converted.data[b + 3];
      if (mismatch) changed++;
      const tone = mismatch ? 0 : Math.round(196 + original.data[a] * 0.2);
      diff.data[k] = mismatch ? 228 : tone;
      diff.data[k + 1] = tone;
      diff.data[k + 2] = mismatch ? 96 : tone;
      diff.data[k + 3] = 255;
    }
  return { diff, changed, pixels: width * height };
}

function origin(variable: "BASE_URL" | "TARGET_URL") {
  const url = new URL(process.env[variable] ?? "");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.href !== url.origin + "/"
  )
    throw new Error("Supply a bare test service origin.");
  return url.origin;
}
const conditions = [
  { name: "desktop-light", width: 1440, height: 900, colorScheme: "light" },
  { name: "desktop-dark", width: 1440, height: 900, colorScheme: "dark" },
  { name: "mobile-light", width: 390, height: 844, colorScheme: "light" },
  { name: "mobile-dark", width: 390, height: 844, colorScheme: "dark" },
] as const;
const screens = [
  ["login", "/login/", "#id_username"],
  ["home", "/", "#dashboard"],
  ["device-types", "/dcim/device-types/", "#object_list table"],
  ["add-device-type", "/dcim/device-types/add/", "#id_model"],
  ["import-device-types", "/dcim/device-types/import/", "#import-form"],
  ["sites", "/dcim/sites/", "#object_list table"],
];
async function capture(
  browser: Browser,
  service: string,
  prefix: Side,
  condition: (typeof conditions)[number],
  out: string,
  report: Report,
  password: string,
) {
  const { width, height, colorScheme, name } = condition;
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme,
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  // The product now defaults to dark. Select light explicitly for the
  // light-theme pair, and exercise the unmodified default for dark.
  if (prefix === "target" && colorScheme === "light")
    await context.addInitScript(() => {
      localStorage.setItem("infralynx-color-mode", "light");
    });
  // Do not issue cross-origin requests to third parties during reference capture.
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === service
      ? route.continue()
      : route.abort(),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let pageErrors = 0;
  page.on("pageerror", () => {
    pageErrors++;
  });
  try {
    for (const [id, path, selector] of screens) {
      const key = name + "-" + id;
      report[key] ??= {};
      const entry = report[key];
      const step: Capture = { state: "FAILED" };
      entry[prefix] = step;
      const begin = performance.now();
      pageErrors = 0;
      try {
        const result = await page.goto(service + path, {
          waitUntil: "domcontentloaded",
        });
        step.status = result?.status();
        if (!result?.ok() || new URL(page.url()).origin !== service) continue;
        await page.locator(selector).first().waitFor({ state: "visible" });
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => document.fonts.ready.then(() => null));
        step.loadMs = Math.round(performance.now() - begin);
        step.pageErrors = pageErrors;
        step.theme = await page.locator("html").getAttribute("data-bs-theme");
        step.overflow = await page.evaluate(() =>
          Math.max(0, document.documentElement.scrollWidth - innerWidth),
        );
        step.file = `${name}-${id}-${prefix}.png`;
        await page.screenshot({
          path: join(out, step.file),
          animations: "disabled",
          caret: "hide",
          fullPage: true,
        });
        step.state =
          step.theme === colorScheme && !pageErrors ? "CAPTURED" : "FAILED";
        if (id === "login") {
          // Never capture populated credential fields or persist the session.
          await page.locator("#id_username").fill("admin");
          await page.locator("#id_password").fill(password);
          await page.locator('form button[type="submit"]').first().click();
          await page.locator("#dashboard").waitFor({ state: "visible" });
          step.authenticated = true;
        }
      } catch {
        // Browser exception messages can contain sensitive form data.
        step.state = "FAILED";
        if (id === "login") break;
      }
    }
  } finally {
    await context.close();
  }
}

async function main() {
  const base = origin("BASE_URL");
  const target = origin("TARGET_URL");
  if (!process.env.ADMIN_PASSWORD || base === target)
    throw new Error("Use distinct synthetic services and set ADMIN_PASSWORD.");
  const out = process.env.VISUAL_DIR || "artifacts/visual";
  await mkdir(out, { recursive: true, mode: 0o700 });
  const report: Report = {};
  let failed = 0;
  let different = 0;
  let matches = 0;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--disable-dev-shm-usage"],
  });
  try {
    for (const condition of conditions) {
      await capture(
        browser,
        base,
        "reference",
        condition,
        out,
        report,
        process.env.ADMIN_PASSWORD,
      );
      await capture(
        browser,
        target,
        "target",
        condition,
        out,
        report,
        process.env.ADMIN_PASSWORD,
      );
      for (const [id] of screens) {
        const key = condition.name + "-" + id;
        report[key] ??= {};
        const entry = report[key];
        if (
          entry.reference?.state !== "CAPTURED" ||
          entry.target?.state !== "CAPTURED" ||
          !entry.reference.file ||
          !entry.target.file
        ) {
          failed++;
          console.log(
            key,
            "capture failed",
            entry.reference?.status ?? "-",
            entry.target?.status ?? "-",
          );
          continue;
        }
        const a = PNG.sync.read(
          await readFile(join(out, entry.reference.file)),
        );
        const b = PNG.sync.read(await readFile(join(out, entry.target.file)));
        const { diff, changed, pixels } = compareImages(a, b);
        const percent = Number(((changed * 100) / pixels).toFixed(4));
        entry.comparison = {
          changed,
          pixels,
          percent,
          original: [a.width, a.height],
          converted: [b.width, b.height],
        };
        if (changed) {
          different++;
          await writeFile(join(out, key + "-diff.png"), PNG.sync.write(diff), {
            mode: 0o600,
          });
        } else matches++;
        console.log(
          key,
          `${changed}/${pixels} pixels (${percent}%)`,
          "target overflow",
          entry.target.overflow,
          "px",
        );
      }
    }
  } finally {
    await browser.close();
    await writeFile(
      join(out, "report.json"),
      JSON.stringify({ matches, different, failed, report }, null, 2) + "\n",
      { mode: 0o600 },
    );
  }
  console.log(JSON.stringify({ matches, different, failed }));
  if (process.env.RETURN_CAPTURE === "yes") {
    for (const item of Object.values(report)) {
      for (const side of ["reference", "target"] as const) {
        const file = item[side]?.file;
        if (file && /^[a-z-]+\.png$/.test(file)) {
          const image = await readFile(join(out, file)).catch(() => null);
          if (image && image.length < 5000000)
            console.log("CAPTURE", file, image.toString("base64"));
        }
      }
    }
  }
  if (failed) process.exitCode = 2;
  else if (different) process.exitCode = 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error(
      "Visual comparison could not run. Check the browser, test origins, output directory and synthetic login.",
    );
    process.exitCode = 2;
  });
}
