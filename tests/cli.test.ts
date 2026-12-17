import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { alphabet, generateSecretKey } from "../src/secret-key.ts";
import { version } from "../src/version.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}
test("pre-configuration commands run without database or cache", () => {
  for (const flag of ["version", "--version"]) {
    const result = run(flag);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, version + "\n");
  }
  for (const args of [[], ["-h"], ["--help"]]) {
    const result = run(...args);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /usage: infralynx .*version,setup,secret-key/);
  }
});
test("secret-key CLI follows NetBox length, alphabet, newline and status contract", () => {
  const result = run("secret-key");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout.length, 51);
  assert.ok(result.stdout.endsWith("\n"));
  assert.ok(
    Array.from(result.stdout.trim()).every((c) => alphabet.includes(c)),
  );
  const first = generateSecretKey();
  assert.ok(first !== generateSecretKey());
});
test("reserved subcommands provide help and reject unknown arguments", () => {
  for (const command of ["version", "secret-key"]) {
    const help = run(command, "--help");
    assert.equal(help.status, 0);
    assert.ok(help.stdout.includes("usage: infralynx " + command));
    const bad = run(command, "bogus");
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /unrecognized arguments: bogus/);
  }
  assert.equal(run("setup", "--target", "relative").status, 2);
});
