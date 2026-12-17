import type { Data, Field, Resource } from "./types.js";
import { isData } from "./fields.js";
// Collection imports use one POST to preserve transactional validation. Parse
// quoted line breaks and doubled quotes before applying catalog field types.
function csvRecords(text: string, separator: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (char === separator || char === "\r" || char === "\n") {
      row.push(value);
      if (row.length > 512) throw new Error("Too many CSV columns.");
      value = "";
      closed = false;
      if (char === separator) continue;
      if (char === "\r" && text[i + 1] === "\n") i++;
      if (row.some((cell) => cell.trim())) records.push(row);
      if (records.length > 1001)
        throw new Error("Submit at most 1,000 rows at once.");
      row = [];
    } else if (char === '"' && !value && !closed) quoted = true;
    else if (closed || char === '"')
      throw new Error(
        `Unexpected text or quote in CSV record ${records.length + 1}.`,
      );
    else value += char;
  }
  if (quoted) throw new Error("Unclosed CSV quoted field.");
  if (row.length || value || closed) records.push([...row, value]);
  return records;
}

function relation(key: string, text: string): unknown {
  const value = text.trim();
  if (value.startsWith("{")) return JSON.parse(value);
  if (/^\d+$/.test(value)) {
    const id = Number(value);
    if (!Number.isSafeInteger(id))
      throw new Error("Invalid related object ID.");
    return id;
  }
  const lookups: Record<string, string> = {
    tags: "slug",
    device_type: "model",
    module_type: "model",
    rack_type: "model",
  };
  const lookup = lookups[key] || "name";
  return { [lookup]: value };
}

function csvValue(key: string, field: Field, value: string): unknown {
  if (field.type === "array") {
    if (value.trimStart().startsWith("[")) return JSON.parse(value);
    return value
      .split(",")
      .map((item) =>
        field.relation
          ? relation(key, item)
          : field.itemType === "integer"
            ? Number(item)
            : item.trim(),
      );
  }
  if (field.relation) return relation(key, value);
  if (field.type === "object") return JSON.parse(value);
  if (field.choices) {
    const choice = field.choices.find(
      (c) => String(c.value) === value || c.label === value,
    );
    if (choice) return choice.value;
  }
  return value;
}
export function bulkRows(
  text: string,
  format: string,
  resource: Resource,
  separator = ",",
): Data[] {
  const clean = text.replace(/^\ufeff/, "");
  const fields = resource.fields;
  function check(key: string) {
    if (
      !Object.hasOwn(fields, key) ||
      fields[key].readOnly ||
      fields[key].format === "binary"
    )
      throw new Error(`Unknown or read-only field “${key}”.`);
  }
  let rows: unknown;
  if (format === "csv") {
    const [headers, ...data] = csvRecords(clean, separator);
    const keys = headers?.map((k) => k.trim()) || [];
    if (new Set(keys).size !== keys.length)
      throw new Error("Duplicate CSV header.");
    for (const key of keys) check(key);
    rows = data.map((values, index) => {
      if (values.length !== keys.length)
        throw new Error(
          `CSV record ${index + 2} has ${values.length} fields. Expected ${keys.length}.`,
        );
      const result: Data = {};
      for (const [i, key] of keys.entries()) {
        if (!values[i].trim()) continue;
        try {
          result[key] = csvValue(key, fields[key], values[i]);
        } catch {
          throw new Error(`Invalid ${key} in CSV record ${index + 2}.`);
        }
      }
      return result;
    });
  } else if (format === "json") {
    rows = JSON.parse(clean);
  } else throw new Error("Choose CSV or JSON.");
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000)
    throw new Error("Submit a list of 1 to 1,000 objects.");
  const valid: Data[] = [];
  for (const row of rows) {
    if (!isData(row)) throw new Error("Each row must be an object.");
    for (const key of Object.keys(row)) check(key);
    valid.push(row);
  }
  if (
    new TextEncoder().encode(JSON.stringify(rows)).byteLength >
    4 * 1024 * 1024
  )
    throw new Error("The request exceeds 4 MiB. Submit fewer records.");
  return valid;
}
