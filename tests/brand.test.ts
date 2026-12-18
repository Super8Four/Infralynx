import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { brandAssets } from "../tools/brand.ts";

test("published Infralynx vectors stay in sync with the master artwork", () => {
  const assets = brandAssets();
  assert.equal(assets.size, 6);
  for (const [name, art] of assets) {
    const file = readFileSync(
      new URL("../public/" + name, import.meta.url),
      "utf8",
    );
    assert.equal(
      file.replaceAll("\r\n", "\n"),
      art.replaceAll("\r\n", "\n"),
      name,
    );
    assert.doesNotMatch(
      art,
      /<(?:text|script|image|foreignObject)\b|\bhref=|url\(/i,
    );
    if (name.startsWith("infralynx-"))
      assert.match(art, /<title>Infralynx — IPAM • DCIM • CONNECTED<\/title>/);
  }
});
