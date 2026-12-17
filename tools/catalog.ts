// Translate the release's OpenAPI request/response pairs to runtime field metadata.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { Field, Resource } from "../src/catalog.ts";

type Schema = Omit<Partial<Field>, "required"> & {
  $ref?: string;
  oneOf?: Schema[];
  allOf?: Schema[];
  items?: Schema;
  enum?: (string | number | null)[];
  properties?: Record<string, Schema>;
  required?: string[];
  description?: string;
};
type ObjectSchema = Schema & { properties: Record<string, Schema> };
type Content = { content: { "application/json": { schema: Schema } } };
type Operation = { operationId: string };
type Operations = Record<string, Operation> & {
  post?: Operation & { requestBody: Content; responses: { 201: Content } };
};
type Specification = {
  info: { version: string };
  paths: Record<string, Operations>;
  components: { schemas: Record<string, ObjectSchema> };
};
type Definition = {
  path: string;
  request: ObjectSchema;
  output: ObjectSchema;
  operations: Operations;
};
const {
  paths,
  components: { schemas },
  info,
}: Specification = JSON.parse(
  readFileSync(".upstream/netbox/contrib/openapi.json", "utf8"),
);
if (info.version !== "4.7.7")
  throw Error("Review schema changes before updating the baseline");
const definitions = new Map<string, Definition>();
// core/object-types uses catalog ordinals. Extend this sequence without renumbering older entries.
const additions = ["extras/journal-entries", "extras/config-context-profiles"];
const ref = (x?: Schema) => x?.$ref?.split("/").at(-1);
for (const [url, operations] of Object.entries(paths)) {
  if (
    !/^\/api\/[\w-]+\/[\w-]+\/$/.test(url) ||
    !operations.post ||
    !operations.get
  )
    continue;
  const path = url.slice(5, -1);
  if (
    /^(core|extras|users)\//.test(path) &&
    ![
      ...additions,
      "extras/tags",
      "extras/saved-filters",
      "users/owner-groups",
      "users/owners",
    ].includes(path)
  )
    continue;
  const input = operations.post.requestBody.content["application/json"].schema;
  const inputName = ref(input.oneOf?.[0] || input);
  if (!inputName || !schemas[inputName])
    throw Error(`Missing request schema for ${url}`);
  const request = schemas[inputName];
  const model = ref(
    operations.post.responses[201].content["application/json"].schema,
  );
  if (!model || !schemas[model])
    throw Error(`Missing response schema for ${url}`);
  if (
    Object.keys(request.properties).some((key) =>
      /password|secret|psk|auth_key|private_key/.test(key),
    ) ||
    path === "vpn/ike-policies"
  )
    continue;
  definitions.set(model, { path, request, output: schemas[model], operations });
}
function linked(s?: Schema) {
  const name = ref(s?.items ?? s) ?? ref(s?.allOf?.[0]);
  if (!name) return undefined;
  return definitions.get(
    name.replace(/^(Brief|Nested)/, "").replace(/Request$/, ""),
  )?.path;
}
const catalog: Resource[] = [];
for (const [model, { path, request, output, operations }] of definitions) {
  const fields: Record<string, Field> = {};
  for (const [key, response] of Object.entries(output.properties)) {
    const p = request.properties[key];
    const spec = p ?? response;
    const relation =
      linked(response) ??
      linked(spec.oneOf?.[1]?.allOf?.[0] ?? spec.oneOf?.[1]) ??
      (key === "tags" ? "extras/tags" : undefined);
    const scalar = spec.oneOf?.[0] ?? spec;
    const labels = (response.properties?.label?.enum ?? []).map((v) =>
      v == null ? undefined : String(v),
    );
    const values = scalar.enum?.filter(
      (x): x is number | string => x !== null && x !== "",
    );
    const choices = values?.map((value, i) => ({
      value,
      label:
        labels[i] ??
        scalar.description
          ?.split("\n")
          .find((l) =>
            l.startsWith(
              "* " +
                String.fromCharCode(96) +
                value +
                String.fromCharCode(96) +
                " - ",
            ),
          )
          ?.split(" - ")
          .slice(1)
          .join(" - ") ??
        String(value),
    }));
    fields[key] = {
      type: scalar.type ?? (relation ? "integer" : "object"),
      relation,
      required: request.required?.includes(key) || undefined,
      readOnly: !p || undefined,
      nullable: spec.nullable,
      default: spec.default,
      choices,
      choiceObject: (choices && response.type === "object") || undefined,
      allowBlank:
        scalar.enum?.includes("") ||
        spec.oneOf?.some((s) => s.maxLength === 0) ||
        undefined,
      format: scalar.format,
      pattern: scalar.pattern,
      maxLength: scalar.maxLength,
      minLength: scalar.minLength,
      minimum: scalar.minimum,
      maximum: scalar.maximum,
      exclusiveMaximum: scalar.exclusiveMaximum,
      exclusiveMinimum: scalar.exclusiveMinimum,
      itemType: spec.items?.type,
      output: response.type,
    };
  }
  const slug = path.split("/")[1];
  const name = slug
    .replace(/-/g, " ")
    .replace(/^(.)/, (s) => s.toUpperCase())
    .replace(
      /\b(ip|ipsec|mac|vlan|vlans|asns|asn|vrfs|fhrp|ike|lan)\b/gi,
      (s) => s.toUpperCase(),
    );
  catalog.push({
    path,
    model,
    name,
    fields,
    brief: Object.keys(schemas["Brief" + model]?.properties ?? {}),
    operations: Object.fromEntries(
      Object.entries(operations).map(([key, v]) => [key, v.operationId]),
    ),
  });
}
catalog.sort((a, b) => additions.indexOf(a.path) - additions.indexOf(b.path));

// Follow the pinned model inheritance chains to JournalingMixin. The only
// candidate targets are inventory resources with an implemented REST serializer.
function classes(path: string) {
  const source = existsSync(path)
    ? readdirSync(path)
        .filter((name) => name.endsWith(".py"))
        .map((name) => readFileSync(path + "/" + name, "utf8"))
        .join("\n")
    : readFileSync(path + ".py", "utf8");
  return new Map(
    [...source.matchAll(/^class (\w+)\(([^)]*)\):/gm)].map((m) => [
      m[1],
      m[2].split(",").map((s) => s.trim()),
    ]),
  );
}
const modelBase = ".upstream/netbox/netbox/";
const common = classes(modelBase + "netbox/models");
const journal = catalog.find((r) => r.model === "JournalEntry");
const profile = catalog.find((r) => r.model === "ConfigContextProfile");
if (!journal || !profile) throw Error("Missing extras definitions");
const targets: NonNullable<Field["choices"]> = [];
for (const app of [
  "circuits",
  "dcim",
  "extras",
  "ipam",
  "tenancy",
  "virtualization",
  "vpn",
  "wireless",
]) {
  const parents = new Map([...common, ...classes(modelBase + app + "/models")]);
  const supported = new Set(["JournalingMixin"]);
  let count = 0;
  while (count !== supported.size) {
    count = supported.size;
    for (const [name, bases] of parents)
      if (bases.some((b) => supported.has(b))) supported.add(name);
  }
  for (const r of catalog)
    if (r.path.startsWith(app + "/") && supported.has(r.model))
      targets.push({ value: app + "." + r.model.toLowerCase(), label: r.name });
}
if (!targets.some((t) => t.value === "dcim.site"))
  throw Error("Journal model inheritance could not be resolved");
journal.fields.assigned_object_type.choices = targets;
journal.fields.assigned_object_id.minimum = 1;
journal.fields.kind.default = "info";
journal.fields.created_by.readOnly = true;
journal.brief = ["id", "url", "display", "created"];
profile.fields.data_source.readOnly = true;
profile.fields.data_source.nullable = true;
profile.brief = ["id", "url", "display", "name", "description"];
writeFileSync("src/catalog.json", JSON.stringify(catalog, null, 2) + "\n");
console.log(
  catalog.length,
  "collections",
  catalog.reduce((n, c) => n + Object.keys(c.fields).length, 0),
  "fields",
);
