import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { api } from "../src/api.ts";
import { object } from "../src/catalog.ts";
import { openapi } from "../src/openapi.ts";
import { render } from "../src/ui.ts";
import { version } from "../src/version.ts";
import { bumpAlpha } from "../tools/bump-alpha.ts";

const manifest = new URL("../package.json", import.meta.url);
test("status, OpenAPI and the browser shell use the installed package version", async () => {
  const pkg: unknown = JSON.parse(readFileSync(manifest, "utf8"));
  assert.ok(object(pkg));
  assert.equal(version, pkg.version);
  const origin = "https://infralynx.test";
  assert.equal(openapi(origin).info.version, version);
  assert.ok(
    render().includes(`<meta name="application-version" content="${version}">`),
  );
  const status = await api(
    {} as Parameters<typeof api>[0],
    { username: "tester", write: false },
    { method: "GET" } as Parameters<typeof api>[2],
    {} as Parameters<typeof api>[3],
    new URL("/api/status/", origin),
  );
  assert.ok(object(status));
  assert.equal(status["infralynx-version"], version);
});

test("bump:alpha updates only the prerelease counter on the current release line", () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "infralynx-release-"));
  const file = join(directory.path, "package.json");
  const tools = join(directory.path, "tools");
  mkdirSync(tools);
  const tool = join(tools, "bump-alpha.ts");
  copyFileSync(new URL("../tools/bump-alpha.ts", import.meta.url), tool);
  const pkg = {
    name: "infralynx",
    type: "module",
    version: "2.3.4-alpha.99",
    dependencies: { demo: "1.0.0" },
  };
  writeFileSync(file, JSON.stringify(pkg));
  const run = spawnSync(process.execPath, [tool], {
    encoding: "utf8",
    cwd: directory.path,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "Infralynx 2.3.4-alpha.100");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    ...pkg,
    version: "2.3.4-alpha.100",
  });
  for (const input of [
    { ...pkg, name: "another-project" },
    { ...pkg, version: "2.3.4" },
    { ...pkg, version: "2.3.4-alpha.invalid" },
  ]) {
    const source = JSON.stringify(input);
    writeFileSync(file, source);
    assert.throws(() => bumpAlpha(file));
    assert.equal(readFileSync(file, "utf8"), source);
  }
});
