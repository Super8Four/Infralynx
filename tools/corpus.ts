import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import {
  parseLibrary,
  parseDeviceTypeImport,
  type LibraryKind,
} from "../src/library/index.ts";

const root = process.argv[2] ?? ".upstream/devicetype-library";
const kinds: LibraryKind[] = [
  "device-types",
  "module-types",
  "module-bay-types",
  "rack-types",
];
for (const kind of kinds) {
  const directory = join(root, kind);
  const files = readdirSync(directory, {
    recursive: true,
    withFileTypes: true,
  }).filter((file) => file.isFile() && /\.ya?ml$/i.test(file.name));
  if (!files.length) throw new Error(`No YAML files in ${directory}`);
  const started = performance.now();
  let rejected = 0;
  let records = 0;
  const manufacturers = new Set<string>();
  for (const file of files) {
    const path = join(file.parentPath, file.name);
    try {
      const input = readFileSync(path, "utf8");
      const results = parseLibrary(input, kind);
      // NetBox form defaults may add attributes. Original values must survive.
      if (kind === "device-types")
        assert.partialDeepStrictEqual(parseDeviceTypeImport(input), results);
      records += results.length;
      for (const result of results)
        manufacturers.add(String(result.manufacturer));
    } catch (error) {
      console.error(path, error instanceof Error ? error.message : error);
      rejected++;
    }
  }
  console.log(
    JSON.stringify({
      kind,
      files: files.length,
      accepted: files.length - rejected,
      rejected,
      records,
      manufacturers: manufacturers.size,
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
  if (rejected) process.exitCode = 1;
}
