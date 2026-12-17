import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

/** Increment the existing alpha counter without changing the release line. */
export function bumpAlpha(file: string): string {
  const source = readFileSync(file, "utf8");
  const manifest: unknown = JSON.parse(source);
  if (
    !manifest ||
    typeof manifest !== "object" ||
    !("name" in manifest) ||
    manifest.name !== "infralynx" ||
    !("version" in manifest) ||
    typeof manifest.version !== "string"
  )
    throw new Error("Expected an Infralynx package manifest.");
  const match =
    /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)-alpha\.)(0|[1-9]\d*)$/.exec(
      manifest.version,
    );
  if (!match) throw new Error("Expected an existing x.y.z-alpha.N version.");
  const next = match[1] + (BigInt(match[2]) + 1n);
  manifest.version = next;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const updated =
    JSON.stringify(manifest, null, 2).replaceAll("\n", newline) + newline;
  const temporary = file + "." + randomUUID() + ".tmp";
  writeFileSync(temporary, updated, { flag: "wx" });
  renameSync(temporary, file);
  return next;
}

if (import.meta.main) {
  const file = fileURLToPath(new URL("../package.json", import.meta.url));
  console.log("Infralynx " + bumpAlpha(file));
}
