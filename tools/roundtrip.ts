import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Inventory } from "../src/inventory.ts";
import {
  definitions,
  importDefinitions,
  exportDefinition,
} from "../src/importer.ts";
for (const kind of [
  "device-types",
  "module-types",
  "rack-types",
  "module-bay-types",
] as const) {
  const entries = readdirSync(".upstream/devicetype-library/" + kind, {
    recursive: true,
    withFileTypes: true,
  }).filter((f) => f.isFile() && /\.ya?ml$/i.test(f.name));
  let components = 0,
    failures = 0;
  const issues = new Map<string, number>();
  for (const entry of entries) {
    try {
      const input = readFileSync(join(entry.parentPath, entry.name), "utf8");
      const first = new Inventory();
      const records = definitions(input, kind, false);
      const results = importDefinitions(first, records, kind);
      for (const result of results) {
        components += result.components;
        const text = exportDefinition(
          first,
          first.get("dcim/" + kind, result.id),
        );
        const other = new Inventory();
        const [again] = importDefinitions(
          other,
          definitions(text, kind, kind === "device-types"),
          kind,
        );
        if (
          again.components !== result.components ||
          exportDefinition(other, other.get("dcim/" + kind, again.id)) !== text
        )
          throw Error("Unstable round trip");
      }
    } catch (e) {
      failures++;
      const reason = e instanceof Error ? e.message : String(e);
      if (!issues.has(reason) && issues.size < 12)
        console.log(entry.name, reason.slice(0, 160));
      issues.set(reason, (issues.get(reason) ?? 0) + 1);
    }
  }
  console.log(
    JSON.stringify({
      kind,
      total: entries.length,
      failures,
      components,
      issues: [...issues].sort((a, b) => b[1] - a[1]).slice(0, 12),
    }),
  );
  if (failures) process.exitCode = 1;
}
