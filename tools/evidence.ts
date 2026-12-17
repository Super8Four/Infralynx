import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
const [, , tag, file] = process.argv;
if (!/^(?:test|alpha)-\d+-arm64$/.test(tag) || !file)
  throw Error("Expected test tag and log file");
const dir = "docs/evidence/" + tag;
mkdirSync(dir, { recursive: true });
const summary: string[] = [];
let shots = 0;
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  if (line.startsWith("CAPTURE ")) {
    const match =
      /^CAPTURE ((?:mobile|desktop)-(?:light|dark)-[a-z-]+\.png) ([a-zA-Z0-9+/=]+)$/.exec(
        line,
      );
    if (!match) throw Error("Malformed capture");
    const image = Buffer.from(match[2], "base64");
    if (image.length > 5000000) throw Error("Oversized capture");
    PNG.sync.read(image);
    writeFileSync(dir + "/" + match[1], image);
    shots++;
  } else if (line.startsWith('{"writes":')) {
    const report = JSON.parse(line);
    if (/Bearer |Token [A-Za-z0-9]{20}|password":\s*"[^"]+"/i.test(line))
      throw Error("Review required");
    writeFileSync(dir + "/api.json", JSON.stringify(report, null, 2) + "\n");
    const { total, matched, failed, exact, cleanup } = report;
    console.log({ total, matched, failed, exact, cleanup });
    summary.push(JSON.stringify({ total, matched, failed, exact, cleanup }));
  } else if (
    /^(?:UX |desktop-|mobile-|\{"matches":|SMOKE EXIT |Readiness HTTP |COMPARISON |[ℹ#] (?:tests |pass |fail |skipped ))/.test(
      line,
    )
  )
    summary.push(line);
}
writeFileSync(dir + "/summary.txt", summary.join("\n") + "\n");
console.log(shots, "verified PNG captures");
