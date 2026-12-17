import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Inventory } from "../src/inventory.ts";
import {
  definitions,
  exportDefinition,
  importDefinitions,
} from "../src/importer.ts";
import {
  inspectDeviceRepo,
  repositoryPath,
  scanDeviceRepo,
  verifiedFiles,
} from "../src/library/repository.ts";
import { copyDeviceRepo, githubUrl } from "../tools/device-repo.ts";

const text =
  "manufacturer: Test Instruments\nmodel: Fiber Box\nslug: test-fiber-box\nu_height: 1\nis_full_depth: false\nfront_image: true\n";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const scratch = () =>
  mkdtempDisposableSync(join(realpathSync(tmpdir()), "infralynx-repo-"));

function fixture(base: string) {
  const input = join(base, "private-checkout");
  const vendor = "Test Inc";
  const types = join(input, "device-types", vendor);
  const images = join(input, "elevation-images", vendor);
  mkdirSync(types, { recursive: true });
  mkdirSync(images, { recursive: true });
  const yaml = join(types, "Model A.yml");
  writeFileSync(yaml, text);
  return { input, types, images, yaml };
}

test("repo import maps by YAML slug, retains orphan images and excludes unrelated files and supplied indexes", () => {
  using dir = scratch();
  const { input, images } = fixture(dir.path);
  writeFileSync(join(images, "TEST-FIBER-BOX.FRONT.jpg"), png);
  writeFileSync(join(images, "test-fiber-box.rear.png"), png);
  writeFileSync(join(images, "unlinked.png"), png);
  writeFileSync(join(input, "index.json"), "untrusted previous index");
  writeFileSync(join(input, "private.txt"), "not exported");
  const output = join(dir.path, "normalized");
  const index = copyDeviceRepo(input, output);
  assert.deepEqual(index.devices, [
    {
      path: "device-types/Test Inc/Model A.yml",
      model: "Fiber Box",
      manufacturer: "Test Instruments",
      slug: "test-fiber-box",
      front: "elevation-images/Test Inc/test-fiber-box.front.png",
      rear: "elevation-images/Test Inc/test-fiber-box.rear.png",
    },
  ]);
  assert.deepEqual(index.summary, {
    definitions: 1,
    images: 3,
    linked: 2,
    unlinked: 1,
    unflagged: 1,
    missing: 0,
    correctedExtensions: 1,
    bytes: Buffer.byteLength(text) + 3 * png.length,
  });
  assert.deepEqual(
    JSON.parse(readFileSync(join(output, "index.json"), "utf8")),
    index,
  );
  assert.deepEqual(
    readFileSync(join(output, String(index.devices[0].front))),
    png,
  );
  assert.deepEqual(
    readFileSync(join(output, "elevation-images/Test Inc/unlinked.png")),
    png,
  );
  assert.equal(readFileSync(join(output, index.devices[0].path), "utf8"), text);
  assert.equal(existsSync(join(output, "private.txt")), false);
  assert.deepEqual(scanDeviceRepo(output).devices, index.devices);
  assert.throws(() => copyDeviceRepo(input, output), /already exists/);
  assert.throws(() => copyDeviceRepo(input, join(input, "nested")), /outside/);
});

test("flat API export round-trips a real Eaton device type through a new directory", () => {
  using dir = scratch();
  const inv = new Inventory();
  const file = new URL("../src/library/fixtures/eaton.yaml", import.meta.url);
  const [result] = importDefinitions(
    inv,
    definitions(readFileSync(file, "utf8"), "device-types", false),
  );
  const exported = exportDefinition(
    inv,
    inv.get("dcim/device-types", result.id),
  );
  const input = join(dir.path, "downloads");
  mkdirSync(input);
  writeFileSync(join(input, "device-types-1.yaml"), exported);
  const out = join(dir.path, "library");
  const index = copyDeviceRepo(input, out, true);
  const device = index.devices[0];
  assert.equal(
    device.path,
    "device-types/Eaton/eaton-tripp-lite-pdumvr30hvnetlx.yaml",
  );
  const again = new Inventory();
  const [roundtrip] = importDefinitions(
    again,
    definitions(
      readFileSync(join(out, device.path), "utf8"),
      "device-types",
      false,
    ),
  );
  assert.equal(roundtrip.components, result.components);
  assert.equal(
    exportDefinition(again, again.get("dcim/device-types", roundtrip.id)),
    exported,
  );
});

test("module bays and device bays export without the inventory-only default flag", () => {
  const original =
    text +
    'subdevice_role: parent\nmodule-bays:\n  - name: PSU\n    position: "1"\ndevice-bays:\n  - name: Blade\n';
  const inv = new Inventory();
  const [record] = importDefinitions(
    inv,
    definitions(original, "device-types", false),
  );
  const exported = exportDefinition(
    inv,
    inv.get("dcim/device-types", record.id),
  );
  const [strict] = definitions(exported, "device-types", false);
  assert.deepEqual(strict["module-bays"], [{ name: "PSU", position: "1" }]);
  assert.deepEqual(strict["device-bays"], [{ name: "Blade" }]);
  const native = new Inventory();
  const disabled = original.replace(
    "name: Blade",
    "name: Blade\n    enabled: false",
  );
  const [other] = importDefinitions(
    native,
    definitions(disabled, "device-types", true),
  );
  const preserved = exportDefinition(
    native,
    native.get("dcim/device-types", other.id),
  );
  assert.match(preserved, /enabled: false/);
  assert.throws(() => definitions(preserved, "device-types", false));
});

test("stream writes only base64 NDJSON on stdout, YAML first and diagnostics on stderr", () => {
  using dir = scratch();
  const { input, images } = fixture(dir.path);
  writeFileSync(join(images, "test-fiber-box.front.png"), png);
  writeFileSync(join(images, "orphan.png"), png);
  const run = spawnSync(
    process.execPath,
    ["tools/device-repo.ts", "stream", input],
    { encoding: "utf8", env: { ...process.env, NODE_NO_WARNINGS: "1" } },
  );
  assert.equal(run.status, 0, run.stderr);
  const rows = run.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    rows.map((r) => r.path),
    [
      "device-types/Test Inc/Model A.yml",
      "elevation-images/Test Inc/orphan.png",
      "elevation-images/Test Inc/test-fiber-box.front.png",
    ],
  );
  assert.equal(Buffer.from(rows[0].content, "base64").toString(), text);
  assert.deepEqual(Buffer.from(rows[1].content, "base64"), png);
  assert.equal(JSON.parse(run.stderr).definitions, 1);
  assert.equal(JSON.parse(run.stderr).images, 2);
});

test("malformed data, duplicate identities and modified files fail closed", () => {
  using dir = scratch();
  const { input, yaml, types, images } = fixture(dir.path);
  assert.equal(scanDeviceRepo(input).summary.missing, 1);
  const scanned = inspectDeviceRepo(input);
  writeFileSync(yaml, text + "# edited\n");
  assert.throws(() => [...verifiedFiles(scanned.files)], /changed after/);
  const image = join(images, "test-fiber-box.front.png");
  writeFileSync(image, "version https://git-lfs.github.com/spec/v1");
  const out = join(dir.path, "failed");
  assert.throws(() => copyDeviceRepo(input, out), /image data/);
  assert.equal(existsSync(out), false);
  writeFileSync(image, png);
  writeFileSync(yaml, "tags: &loop [*loop]");
  assert.throws(() => scanDeviceRepo(input), /Invalid device type/);
  writeFileSync(yaml, text + "---\n" + text);
  assert.throws(() => scanDeviceRepo(input), /one device/);
  writeFileSync(yaml, text);
  writeFileSync(join(types, "duplicate.yaml"), text);
  assert.throws(() => scanDeviceRepo(input), /Duplicate/);
});

test("hard links and directory junctions are rejected", (t) => {
  using dir = scratch();
  const { input, yaml } = fixture(dir.path);
  const other = fixture(join(dir.path, "second"));
  const outside = join(dir.path, "outside");
  mkdirSync(outside);
  try {
    linkSync(yaml, join(dir.path, "same.yaml"));
    symlinkSync(
      outside,
      join(other.input, "device-types", "Alias"),
      "junction",
    );
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EPERM")
      return t.skip(
        "Filesystem policy prevented creation of links in the test directory.",
      );
    throw e;
  }
  assert.throws(() => scanDeviceRepo(input), /without links/);
  assert.throws(() => scanDeviceRepo(other.input), /without links/);
});

test("paths outside a single vendor folder are rejected", () => {
  for (const path of [
    "../devices.yaml",
    "device-types/../entry.yaml",
    "device-types/vendor/x/y.yaml",
    "device-types/example/a\\b.yaml",
    "device-types/vendor/CON.yaml",
    "elevation-images/test/script.svg",
    "/device-types/vendor/t.yaml",
    "device-types/C:/t.yaml",
  ])
    assert.throws(() => repositoryPath(path));
});

test("optional anonymous GitHub import only accepts literal owner and repository names", () => {
  assert.equal(
    githubUrl("netbox-community/devicetype-library"),
    "https://github.com/netbox-community/devicetype-library.git",
  );
  for (const input of [
    "https://example.com/a/b",
    "user@host:owner/repo",
    "a/../b",
    "owner/repo.git",
    "owner/repo?ref=main",
    "--option/repo",
    "owner/a b",
  ])
    assert.throws(() => githubUrl(input));
});
