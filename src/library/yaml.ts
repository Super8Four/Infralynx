import { parseAllDocuments, visit } from "yaml";

const forbidden = new Set(["__proto__", "constructor", "prototype", "<<"]);

/** Decode both forms accepted by NetBox BulkImportForm._clean_yaml. */
export function decodeRecords(text: string): unknown[] {
  if (typeof text !== "string") throw new Error("Expected YAML text.");
  if (Buffer.byteLength(text, "utf8") > 2_621_440)
    throw new Error("YAML exceeds the 2.5 MiB limit.");
  const records: unknown[] = [];
  const docs = parseAllDocuments(text, {
    schema: "core",
    merge: false,
    resolveKnownTags: false,
    stringKeys: true,
    prettyErrors: false,
    // The default duplicate lookup scans all previous keys for each new pair.
    // Check with a Set before materializing objects instead.
    uniqueKeys: false,
  });
  for (const [index, doc] of docs.entries()) {
    const problem = doc.errors[0] ?? doc.warnings[0];
    if (problem)
      throw new Error(
        `Invalid YAML data in document ${index + 1} at offset ${problem.pos[0]}: ${problem.message}`,
      );
    visit(doc, {
      Alias() {
        throw new Error("YAML aliases are not allowed.");
      },
      Map(_key, node, path) {
        if (path.length > 32) throw new Error("YAML nesting limit exceeded.");
        const keys = new Set<string>();
        for (const pair of node.items) {
          const key = String(pair.key);
          if (forbidden.has(key))
            throw new Error(`Unsupported YAML key: ${key}`);
          if (keys.has(key)) throw new Error(`Duplicate YAML key: ${key}`);
          keys.add(key);
        }
      },
      Seq(_key, _node, path) {
        if (path.length > 32) throw new Error("YAML nesting limit exceeded.");
      },
      Scalar(_key, node) {
        // PyYAML's implicit YAML 1.1 integer resolver treats leading-zero
        // integers as octal. Identifiers such as 08 and 02351930 remain
        // strings there. Recover the spelling before toJS loses the zeros.
        if (
          _key !== "key" &&
          node.type === "PLAIN" &&
          !node.tag &&
          node.source
        ) {
          const source = node.source;
          if (/^0[0-9]+$/.test(source)) {
            node.value = /[89]/.test(source)
              ? source
              : Number.parseInt(source, 8);
          } else if (/^(yes|Yes|YES|on|On|ON)$/.test(source)) {
            node.value = true;
          } else if (/^(no|No|NO|off|Off|OFF)$/.test(source)) {
            node.value = false;
          }
        }
        const value = node.value;
        if (
          typeof value === "number" &&
          (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
        )
          throw new Error(
            "YAML numbers must be finite and within safe numeric range.",
          );
        if (
          typeof value === "string" &&
          (value.includes("\0") || !value.isWellFormed())
        )
          throw new Error(
            "YAML strings cannot contain NUL or unpaired surrogates.",
          );
      },
    });
    const value: unknown = doc.toJS({ maxAliasCount: 0 });
    if (Array.isArray(value)) for (const item of value) records.push(item);
    else if (value && typeof value === "object") records.push(value);
    else
      throw new Error(
        "Invalid YAML data. Data must be in the form of multiple documents, or a single document comprising a list of dictionaries.",
      );
  }
  if (!records.length) throw new Error("No records were provided.");
  return records;
}
