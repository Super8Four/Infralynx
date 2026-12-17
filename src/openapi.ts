import { catalog, type Field, type Resource, resource } from "./catalog.ts";
import { timeZones, type Settings } from "./settings.ts";
import { version } from "./version.ts";
import { widgets } from "./dashboards.ts";

// Use the same catalog as validation and serialization. A nested record may
// contain only brief fields, and callers can project any top-level record.
interface Schema {
  $ref?: string;
  type?: string;
  description?: string;
  format?: string;
  pattern?: string;
  default?: unknown;
  const?: string | number | boolean;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  minProperties?: number;
  properties?: Record<string, Schema>;
  dependentSchemas?: Record<string, Schema>;
  not?: Schema;
  writeOnly?: boolean;
  additionalProperties?: Schema | boolean;
  required?: string[];
  items?: Schema;
  prefixItems?: Schema[];
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
}
interface Parameter {
  in: "path" | "query" | "header" | "cookie";
  name: string;
  required?: boolean;
  schema: Schema;
  description?: string;
}
type Media = Record<string, { schema: Schema }>;
interface Response {
  description: string;
  content?: Media;
  headers?: Record<string, { schema: Schema }>;
}
interface Operation {
  operationId: string;
  summary: string;
  description?: string;
  tags?: string[];
  security?: Record<string, string[]>[];
  parameters?: Parameter[];
  requestBody?: { required: true; content: Media };
  responses: Record<string, Response | { $ref: string }>;
}
type PathItem = Partial<
  Record<
    "get" | "head" | "post" | "put" | "patch" | "delete" | "options",
    Operation
  >
> & { parameters?: Parameter[] };
type Paths = Record<string, PathItem>;
type Schemas = Record<string, Schema>;

const str: Schema = { type: "string" };
const bool: Schema = { type: "boolean" };
const int: Schema = { type: "integer" };
const count: Schema = { ...int, minimum: 0 };
const id: Schema = { ...int, minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const uri: Schema = { ...str, format: "uri" };
const family: Schema = { ...int, enum: [4, 6] };
const ref = (name: string): Schema => ({
  $ref: "#/components/schemas/" + name,
});
const array = (items: Schema): Schema => ({ type: "array", items });
const batch = (items: Schema): Schema => ({
  ...array(items),
  minItems: 1,
  maxItems: 1000,
});
const singleOrBatch = (item: Schema): Schema => ({
  oneOf: [item, batch(item)],
});
const nullable = (schema: Schema): Schema => ({
  anyOf: [schema, { type: "null" }],
});
const map = (additionalProperties: Schema): Schema => ({
  type: "object",
  additionalProperties,
});
const record = (
  properties: Schemas,
  required = Object.keys(properties),
): Schema => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});
const page = (item: Schema): Schema =>
  record({
    count: nullable(count),
    next: nullable(uri),
    previous: nullable(uri),
    results: array(item),
  });
const json = (schema: Schema): Media => ({ "application/json": { schema } });
const response = (description: string, schema?: Schema): Response => ({
  description,
  ...(schema ? { content: json(schema) } : {}),
});
const query = (
  name: string,
  schema: Schema,
  description?: string,
): Parameter => ({ name, in: "query", schema, description });
const idParam: Parameter = {
  in: "path",
  name: "id",
  required: true,
  schema: id,
};
const xhr: Parameter = {
  in: "header",
  name: "X-Requested-With",
  schema: { const: "XMLHttpRequest" },
  description:
    "Required for session writes. Cross-site browser writes are rejected.",
};
const limit = query(
  "limit",
  count,
  "Defaults to PAGINATE_COUNT. Zero or values above MAX_PAGE_SIZE select the configured maximum.",
);
const projection = [
  query("brief", { const: "1" }, "Return a brief representation."),
  query("fields", str, "Comma-separated fields to include."),
  query("omit", str, "Comma-separated fields to omit."),
];
const pagination = [
  limit,
  query("offset", count),
  query(
    "start",
    count,
    "Inclusive ID cursor. Omit offset and ordering. Count and previous are null.",
  ),
];
const errors: Record<string, string> = {
  400: "Invalid input or filter",
  401: "Authentication required or incorrect credentials",
  403: "Missing or invalid credentials, insufficient permission or failed CSRF check",
  404: "Record or endpoint missing",
  409: "Conflict or insufficient available resources",
  413: "Request exceeds the body size limit",
  415: "Unsupported content type",
  429: "Too many login attempts",
  500: "Internal server error",
  503: "Service dependency unavailable, external sign-in unavailable, or inventory writes paused for maintenance",
};
function failures(...codes: number[]) {
  return Object.fromEntries(
    codes.map((code) => [
      code,
      { $ref: "#/components/responses/Error" + code },
    ]),
  );
}
function get(
  operationId: string,
  summary: string,
  schema: Schema,
  parameters: Parameter[] = [],
): Operation {
  return {
    operationId,
    summary,
    parameters,
    responses: {
      200: response(summary, schema),
      ...failures(400, 403, 404, 500),
    },
  };
}
function write(
  operationId: string,
  summary: string,
  input?: Schema,
  output?: Schema,
  status = 200,
): Operation {
  return {
    operationId,
    summary,
    parameters: [xhr],
    ...(input
      ? { requestBody: { required: true as const, content: json(input) } }
      : {}),
    responses: {
      [status]: response(summary, output),
      ...failures(400, 403, 404, 409, 500, ...(input ? [413, 415] : [])),
    },
  };
}
function fieldSchema(name: string, f: Field, input: boolean): Schema {
  const values = f.choices?.map((c) => c.value);
  const choices = values?.length ? { enum: [...new Set(values)] } : {};
  let s: Schema;
  if (f.relation) {
    const target = resource(f.relation).model;
    const link = input
      ? f.itemType === "integer"
        ? id
        : { ...ref("RelatedObject"), description: "Reference to " + target }
      : ref(target);
    s = f.type === "array" ? array(link) : link;
  } else if (name === "a_terminations" || name === "b_terminations") {
    s = array(ref(input ? "EndpointRequest" : "Endpoint"));
  } else if (name === "vid_ranges") {
    s = {
      ...array({
        ...array({ ...int, minimum: 1, maximum: 4094 }),
        minItems: 2,
        maxItems: 2,
      }),
      minItems: 1,
    };
  } else if (f.type === "array") {
    s = array(f.itemType ? { type: f.itemType } : {});
  } else if (!input && (name === "family" || f.choiceObject)) {
    s = record({
      value: name === "family" ? family : { type: f.type, ...choices },
      label: str,
    });
  } else if (!input) {
    s = { type: f.output ?? f.type };
    if (name === "utilization") s = str;
    if (name === "url" || name === "display_url") s = uri;
  } else {
    s = { type: f.type, ...choices };
    if (f.minimum !== undefined)
      s[f.exclusiveMinimum ? "exclusiveMinimum" : "minimum"] = f.minimum;
    if (f.maximum !== undefined)
      s[f.exclusiveMaximum ? "exclusiveMaximum" : "maximum"] = f.maximum;
    if (f.format && f.format !== "binary") s.format = f.format;
    if (f.type === "string") {
      if (f.maxLength) s.maxLength = f.maxLength;
      if (f.pattern) s.pattern = f.pattern;
      if (!f.allowBlank && (f.required || f.minLength)) s.minLength = 1;
      else if ((f.allowBlank && values?.length) || s.pattern || s.format)
        s = { anyOf: [s, { const: "" }] };
    }
  }
  if (
    f.nullable ||
    (!input &&
      ((f.relation && f.type !== "array") ||
        (f.choiceObject && f.allowBlank) ||
        name === "connected_endpoints" ||
        name === "utilization" ||
        (f.readOnly &&
          !f.required &&
          !["id", "url", "display", "display_url", "family"].includes(name))))
  )
    s = nullable(s);
  return input && f.default !== undefined ? { ...s, default: f.default } : s;
}
function writable(r: Resource, omit: string[] = []) {
  const fields: Schemas = {};
  const required: string[] = [];
  for (const [key, f] of Object.entries(r.fields)) {
    if (f.readOnly || omit.includes(key)) continue;
    fields[key] = fieldSchema(key, f, true);
    if (f.required) required.push(key);
  }
  if (fields.tags && r.fields.tags.relation === "extras/tags") {
    const refs = array({
      oneOf: [
        ref("RelatedObject"),
        {
          ...str,
          minLength: 1,
          maxLength: 100,
          description: "Exact name of an existing tag.",
        },
      ],
    });
    fields.tags = {
      ...refs,
      description:
        "Replace all tags. Use an empty list to clear them. Each entry must resolve to an existing tag allowed for this object type.",
    };
    fields.add_tags = {
      ...refs,
      writeOnly: true,
      description: "Add existing tags. Omit tags when using this field.",
    };
    fields.remove_tags = {
      ...refs,
      writeOnly: true,
      description:
        "Remove existing tags on update. Omit tags and avoid overlap with add_tags.",
    };
  }
  return { fields, required };
}
const emptyDelta: Schema = { type: "array", maxItems: 0 };
function writableRecord(fields: Schemas, required: string[]): Schema {
  const schema = record(fields, required);
  if (fields.add_tags) {
    schema.dependentSchemas = {
      tags: record({ add_tags: emptyDelta, remove_tags: emptyDelta }, []),
    };
  }
  return schema;
}
// Both PUT and POST require the full record. Only an update can remove tags.
function createInput(schema: Schema, fields: Schemas): Schema {
  return fields.remove_tags
    ? { allOf: [schema, record({ remove_tags: emptyDelta }, [])] }
    : schema;
}
function filters(r: Resource) {
  const params = [
    ...pagination,
    query("q", str),
    query(
      "ordering",
      str,
      "Comma-separated field names. Prefix a field with - for descending order.",
    ),
    ...projection,
  ];
  const names = new Set<string>();
  for (const [name, field] of Object.entries(r.fields)) {
    if (field.type !== "object" && (field.type !== "array" || field.relation))
      names.add(name);
    if (field.relation) names.add(name + "_id");
  }
  if (r.fields.family)
    for (const key of [
      "family",
      "parent",
      "contains",
      "within",
      "within_include",
      "mask_length",
    ])
      names.add(key);
  if (r.model === "Device") {
    names.add("manufacturer");
    names.add("manufacturer_id");
  }
  for (const name of names)
    if (!params.some((p) => p.name === name))
      params.push(query(name, array(str)));
  return params;
}
function catalogRoutes(paths: Paths, schemas: Schemas, r: Resource) {
  const base = "/api/" + r.path + "/";
  const prefix = r.path.replace(/[-/]/g, "_");
  const m = r.model;
  const row = ref(m);
  const input = ref(m + "Request"),
    patch = ref("Patched" + m + "Request");
  const { fields, required } = writable(r);
  schemas[m] = record(
    Object.fromEntries(
      Object.entries(r.fields).map(([key, f]) => [
        key,
        fieldSchema(key, f, false),
      ]),
    ),
    [],
  );
  schemas["Patched" + m + "Request"] = writableRecord(fields, []);
  schemas[m + "Request"] = { allOf: [patch, record({}, required)] };
  const options = (): Operation =>
    get(prefix + "_options", "Inspect " + r.name + " fields", ref("Options"));
  const bulk = (schema: Schema) => batch({ allOf: [schema, record({ id })] });
  const create = write(
    r.operations.post,
    "Create " + r.name,
    singleOrBatch(createInput(input, fields)),
    singleOrBatch(row),
    201,
  );
  create.responses["201"] = {
    ...response(
      "Created one record or an array matching the input",
      singleOrBatch(row),
    ),
    headers: { Location: { schema: uri } },
  };
  paths[base] = {
    get: {
      ...get(r.operations.get, "List " + r.name, page(row), filters(r)),
      description:
        "Repeat filters for multiple values. Relations accept a slug or name, or use the _id filter. Use null for missing values. Text suffixes include __ic and __ie. Numeric suffixes include __gt, __gte, __lt and __lte.",
    },
    post: create,
    put: write(
      r.operations.put,
      "Update multiple " + r.name,
      bulk(input),
      batch(row),
    ),
    patch: write(
      r.operations.patch,
      "Partially update multiple " + r.name,
      bulk(patch),
      batch(row),
    ),
    delete: write(
      r.operations.delete,
      "Delete multiple " + r.name,
      batch(record({ id })),
      undefined,
      204,
    ),
    options: options(),
  };
  paths[base + "{id}/"] = {
    parameters: [idParam],
    get: get(prefix + "_retrieve", "Retrieve " + m, row, projection),
    put: write(prefix + "_update", "Update " + m, input, row),
    patch: write(
      prefix + "_partial_update",
      "Partially update " + m,
      patch,
      row,
    ),
    delete: write(
      prefix + "_destroy",
      "Delete " + m,
      undefined,
      undefined,
      204,
    ),
    options: { ...options(), operationId: prefix + "_detail_options" },
  };
}
function repositoryRoutes(paths: Paths, schemas: Schemas) {
  const base = "/api/library/repositories/";
  const definitions = base + "definitions/";
  const detail = definitions + "{id}/";
  const read =
    "Available to any authenticated user. Repository data is shared across inventory branches. Omit the branch header.";
  const name = {
    ...str,
    description: "Public GitHub repository in owner/repository form.",
    maxLength: 140,
    pattern:
      "^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$",
  };
  const revision = {
    ...str,
    description: "HEAD, a commit SHA or a branch name.",
    minLength: 1,
    maxLength: 120,
    pattern: "^(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_.-]+)*$",
  };
  const select = { ...query("name", name), required: true };
  const job = ref("RepositorySyncJob");
  const binary = { schema: { ...str, format: "binary" } };
  schemas.RepositorySyncRequest = {
    ...record({ name, revision }),
    additionalProperties: false,
  };
  schemas.RepositorySyncJob = {
    ...record(
      {
        name,
        status: { ...str, enum: ["loading", "complete", "failed"] },
        definitions: count,
        images: count,
        error: str,
      },
      ["name", "status", "definitions", "images"],
    ),
    additionalProperties: false,
  };
  schemas.DeviceRepository = {
    ...record({
      name,
      revision: str,
      definitions: count,
      images: count,
      linked: {
        ...count,
        description: "Images matched to a device definition.",
      },
      updated: { ...str, format: "date-time" },
    }),
    additionalProperties: false,
  };
  const item = {
    id,
    slug: str,
    model: str,
    manufacturer: str,
    front: bool,
    rear: bool,
  };
  schemas.RepositoryItem = { ...record(item), additionalProperties: false };
  schemas.RepositoryDefinition = {
    ...record({ ...item, yaml: str }),
    additionalProperties: false,
  };
  paths[base] = {
    get: {
      ...get(
        "library_repositories_list",
        "List installed device repositories and sync progress",
        record({
          repositories: array(ref("DeviceRepository")),
          job: nullable(job),
        }),
      ),
      description: read,
    },
    post: {
      ...write(
        "library_repositories_sync",
        "Start a public GitHub repository sync",
        ref("RepositorySyncRequest"),
        record({ job }),
        202,
      ),
      description:
        "Operator access required. Omit the branch header. Poll this endpoint with GET for progress. Successful sync replaces this repository's catalog. Import a definition separately to create inventory records.",
    },
  };
  paths[definitions] = {
    get: {
      ...get(
        "library_repository_definitions_list",
        "Search a device repository",
        record({
          count,
          results: { ...array(ref("RepositoryItem")), maxItems: 25 },
        }),
        [
          select,
          query(
            "q",
            { ...str, maxLength: 200 },
            "Search manufacturer, model or slug.",
          ),
        ],
      ),
      description:
        read + " Count covers all matches. Up to 25 summaries are returned.",
    },
  };
  paths[detail] = {
    parameters: [idParam],
    get: {
      ...get(
        "library_repository_definitions_retrieve",
        "Read the definition and its YAML",
        ref("RepositoryDefinition"),
      ),
      description: read,
    },
  };
  for (const side of ["front", "rear"]) {
    paths[detail + side + "/"] = {
      parameters: [idParam],
      get: {
        operationId: "library_repository_definitions_" + side,
        summary: "Read the " + side + " elevation image",
        description: read,
        responses: {
          200: {
            description: "Device elevation image",
            content: {
              "image/png": binary,
              "image/jpeg": binary,
              "image/webp": binary,
            },
          },
          ...failures(400, 403, 404, 500),
        },
      },
    };
  }
  paths[base + "archive/"] = {
    get: {
      operationId: "library_repositories_archive",
      summary: "Download the repository backup",
      description: read,
      parameters: [select],
      responses: {
        200: {
          description:
            "Gzip-compressed tar archive of device YAML and elevation images",
          content: { "application/gzip": binary },
          headers: { "Content-Disposition": { schema: str } },
        },
        ...failures(400, 403, 404, 500),
      },
    },
  };
}
function libraries(paths: Paths, schemas: Schemas) {
  repositoryRoutes(paths, schemas);
  const kinds = [
    "device-types",
    "module-types",
    "module-bay-types",
    "rack-types",
  ];
  const libraryId = {
    ...str,
    pattern: "^[0-9a-f]{32}$",
    description: "Stable hexadecimal identifier for the bundled library path.",
  };
  const fields = {
    id: libraryId,
    kind: { ...str, enum: kinds },
    manufacturer: str,
    model: { ...str, description: "Model, or name for a module bay type." },
    slug: {
      ...str,
      description: "Empty when the source definition has no slug.",
    },
  };
  schemas.LibraryItem = { ...record(fields), additionalProperties: false };
  schemas.LibraryDefinition = {
    ...record({ ...fields, yaml: str }),
    additionalProperties: false,
  };
  paths["/api/library/"] = {
    get: {
      operationId: "library_list",
      summary: "Search the bundled type library",
      description:
        "Count is the total number of matches. Results contain metadata only.",
      parameters: [
        query("kind", { ...fields.kind, default: "device-types" }),
        query(
          "q",
          { ...str, default: "", maxLength: 200 },
          "Case-insensitive search of manufacturer, model and slug.",
        ),
        query(
          "limit",
          { ...int, minimum: 1, maximum: 50, default: 25 },
          "Values over 50 are capped at 50.",
        ),
      ],
      responses: {
        200: response(
          "Matching library entries",
          record({
            count,
            results: { ...array(ref("LibraryItem")), maxItems: 50 },
          }),
        ),
        ...failures(400, 403, 500),
      },
    },
  };
  paths["/api/library/{id}/"] = {
    parameters: [{ ...idParam, schema: libraryId }],
    get: {
      operationId: "library_retrieve",
      summary: "Read a bundled definition and its YAML",
      responses: {
        200: response(
          "Library entry with source YAML",
          ref("LibraryDefinition"),
        ),
        ...failures(403, 404, 500),
      },
    },
  };
  for (const kind of kinds) {
    const base = "/api/dcim/" + kind + "/";
    const prefix = "dcim_" + kind.replaceAll("-", "_");
    const input: Schemas = {
      yaml: { ...str, description: "Up to 2 MiB of UTF-8 YAML." },
      dry_run: {
        ...bool,
        description: "Preview with true. Save all definitions with false.",
      },
    };
    if (kind === "device-types") {
      input.format = {
        const: "infralynx",
        description:
          "Use the Infralynx device type import format. Omit for library YAML.",
      };
      input.repository_definition = {
        ...id,
        description:
          "Optional ID from a synced repository. Omit format and supply the exact YAML returned by the definition endpoint to link its elevation images.",
      };
    }
    const result = (dry: boolean) =>
      record({
        dry_run: { const: dry },
        count,
        results: array(ref("ImportResult")),
      });
    const payload = record(input, ["yaml", "dry_run"]);
    if (kind === "device-types")
      payload.not = { required: ["format", "repository_definition"] };
    const post = write(
      prefix + "_import",
      "Import " + kind + " from YAML",
      payload,
      result(true),
    );
    post.responses["200"] = response("Preview rolled back", result(true));
    post.responses["201"] = response("Definitions saved", result(false));
    paths[base + "import/"] = { post };
    const download = get(prefix + "_export", "Export YAML for " + kind, str);
    download.responses["200"] = {
      description: "YAML attachment",
      content: { "application/yaml": { schema: str } },
      headers: { "Content-Disposition": { schema: str } },
    };
    paths[base + "{id}/export/"] = { parameters: [idParam], get: download };
  }
}
function allocations(paths: Paths) {
  const vrf = nullable(ref("VRF"));
  const actions: [string, string, string, Schemas][] = [
    ["prefixes", "ips", "ip-addresses", { address: str, vrf, family }],
    ["ip-ranges", "ips", "ip-addresses", { address: str, vrf, family }],
    ["prefixes", "prefixes", "prefixes", { prefix: str, vrf, family }],
    ["asn-ranges", "asns", "asns", { asn: count, rir: ref("RIR") }],
    ["vlan-groups", "vlans", "vlans", { vid: id, group: ref("VLANGroup") }],
  ];
  for (const [parent, action, target, available] of actions) {
    const r = resource("ipam/" + target);
    const { fields, required } = writable(r, Object.keys(available));
    if (action === "ips" || action === "prefixes")
      fields.prefix_length = {
        ...int,
        minimum: action === "ips" && parent === "prefixes" ? 1 : 0,
        maximum: 128,
        description: "Must fit the parent network and address family.",
      };
    if (action === "prefixes") required.push("prefix_length");
    if (action === "asns") fields.description = { ...str, minLength: 1 };
    const prefix =
      "ipam_" + parent.replaceAll("-", "_") + "_available_" + action;
    paths["/api/ipam/" + parent + "/{id}/available-" + action + "/"] = {
      parameters: [idParam],
      get: get(
        prefix + "_list",
        "List available " + r.name,
        array(record(available)),
        action === "prefixes" ? [] : [limit],
      ),
      post: write(
        prefix + "_create",
        "Allocate " + r.name,
        singleOrBatch(createInput(writableRecord(fields, required), fields)),
        singleOrBatch(ref(r.model)),
        201,
      ),
    };
  }
}

function computed(paths: Paths, schemas: Schemas) {
  const date = { ...str, format: "date-time" };
  schemas.User = record({
    id,
    url: uri,
    display_url: uri,
    display: str,
    username: str,
    first_name: str,
    last_name: str,
    email: str,
    is_active: bool,
    groups: array({}),
    permissions: array({}),
    date_joined: date,
    last_login: nullable(date),
  });
  schemas.ObjectType = record({
    id,
    url: uri,
    display: str,
    app_label: str,
    model: str,
    model_name: str,
  });
  schemas.ObjectChange = record({
    id,
    url: uri,
    time: date,
    user_name: str,
    request_id: str,
    action: record({ value: str, label: str }),
    changed_object_type: str,
    changed_object_id: id,
    object_repr: str,
    prechange_data: nullable(map({})),
    postchange_data: nullable(map({})),
  });
  schemas.CableTermination = record(
    {
      id,
      url: uri,
      display: str,
      cable: id,
      cable_end: { enum: ["A", "B"] },
      termination_type: str,
      termination_id: id,
      termination: nullable(map({})),
      connector: nullable(id),
      positions: nullable(array(id)),
      created: date,
      last_updated: date,
    },
    [],
  );
  const views: [string, string, Parameter[]][] = [
    [
      "core/object-types",
      "ObjectType",
      [
        query("q", str),
        query("app_label", array(str)),
        query("model", array(str)),
      ],
    ],
    [
      "core/object-changes",
      "ObjectChange",
      [
        query("action", str),
        query("user_name", str),
        query("request_id", str),
        query("changed_object_type", str),
        query("changed_object_id", id),
        query("ordering", { enum: ["id", "-id"] }),
      ],
    ],
    ["users/users", "User", [query("username", array(str))]],
    [
      "dcim/cable-terminations",
      "CableTermination",
      [
        ...projection,
        query("ordering", str),
        query("cable_end", array({ enum: ["A", "B"] })),
        query("termination_type", array(str)),
        ...[
          "id",
          "cable",
          "cable_id",
          "termination_id",
          ...catalog
            .filter((r) => r.fields.cable && r.fields.cable_end)
            .map((r) => r.model.toLowerCase() + "_id"),
        ].map((name) => query(name, array(id))),
      ],
    ],
  ];
  const options = (prefix: string) =>
    get(prefix + "_options", "Inspect read-only metadata", ref("Options"));
  for (const [route, model, params] of views) {
    const path = "/api/" + route + "/";
    const prefix = route.replace(/[-/]/g, "_");
    const suffix = model === "ObjectChange" ? " (operator only)" : "";
    paths[path] = {
      get: get(
        prefix + "_list",
        "List " + route.split("/")[1] + suffix,
        page(ref(model)),
        [...pagination, ...params],
      ),
      options: options(prefix),
    };
    paths[path + "{id}/"] = {
      parameters: [idParam],
      get: get(
        prefix + "_retrieve",
        "Retrieve " + model + suffix,
        ref(model),
        model === "CableTermination" ? projection : [],
      ),
      options: options(prefix + "_detail"),
    };
  }
  paths["/api/dcim/connected-device/"] = {
    get: get(
      "dcim_connected_device_retrieve",
      "Find the connected device",
      ref("Device"),
      ["peer_device", "peer_interface"].map((name) => ({
        ...query(name, str),
        required: true,
      })),
    ),
    options: options("dcim_connected_device"),
  };
}
function traceRoutes(paths: Paths, schemas: Schemas) {
  const nodes = array(record({ id, url: uri, display: str }));
  schemas.TracedCable = record({
    id,
    url: uri,
    display_url: uri,
    type: nullable(str),
    status: str,
    label: str,
    color: str,
    length: nullable({ type: "number" }),
    length_unit: nullable(str),
    description: str,
  });
  schemas.CableTrace = array({
    type: "array",
    description: "Near endpoints, cable or empty array, then far endpoints.",
    minItems: 3,
    maxItems: 3,
    prefixItems: [
      nodes,
      { anyOf: [ref("TracedCable"), { type: "array", maxItems: 0 }] },
      nodes,
    ],
  });
  schemas.CablePath = record({
    id,
    path: array(nodes),
    is_active: bool,
    is_complete: bool,
    is_split: bool,
  });
  for (const collection of [
    "interfaces",
    "console-ports",
    "console-server-ports",
    "power-ports",
    "power-outlets",
    "power-feeds",
  ]) {
    const schema = ref("CableTrace");
    const operation = get(
      "dcim_" + collection.replaceAll("-", "_") + "_trace",
      "Trace a cable from an endpoint",
      schema,
      [
        query(
          "render",
          { const: "svg" },
          "Request an SVG diagram. Omit for JSON.",
        ),
        query(
          "width",
          { ...int, minimum: 240, maximum: 4096, default: 400 },
          "SVG width in pixels. Invalid values use the default.",
        ),
      ],
    );
    operation.responses[200] = {
      description: "Ordered trace segments or a rendered diagram",
      content: { ...json(schema), "image/svg+xml": { schema: str } },
    };
    paths["/api/dcim/" + collection + "/{id}/trace/"] = {
      parameters: [idParam],
      get: operation,
    };
  }
  for (const target of [
    "dcim/front-ports",
    "dcim/rear-ports",
    "circuits/circuit-terminations",
    "circuits/virtual-circuit-terminations",
  ]) {
    paths["/api/" + target + "/{id}/paths/"] = {
      parameters: [idParam],
      get: get(
        target.replace(/[/-]/g, "_") + "_paths",
        "List cable paths through this termination",
        array(ref("CablePath")),
      ),
    };
  }
}

function ipMapRoute(paths: Paths, schemas: Schemas) {
  const item = { id, label: str, description: str };
  const usage = {
    total: {
      ...str,
      pattern: "^[0-9]+$",
      description: "Exact address count, including large IPv6 spaces.",
    },
    used: {
      ...count,
      description: "Distinct hosts with an explicit IP address record.",
    },
  };
  const summary = record({ ...item, ...usage });
  schemas.IPMapCell = record(
    {
      ...usage,
      label: str,
      status: { ...str, enum: ["free", "assigned", "reserved", "mixed"] },
      detail: str,
      addressId: id,
      prefixId: id,
      rangeId: id,
    },
    ["label", "status", "total", "used", "detail"],
  );
  schemas.IPMap = record({
    ...usage,
    aggregates: array(record(item)),
    area: nullable(
      record({
        ...item,
        kind: { ...str, enum: ["aggregate", "prefix", "range"] },
      }),
    ),
    prefixes: array(summary),
    ranges: array(summary),
    cells: { ...array(ref("IPMapCell")), maxItems: 256 },
  });
  schemas.SiteMap = record({
    sites: array(
      record({
        id,
        name: str,
        status: str,
        region: str,
        address: str,
        point: nullable(
          record({
            latitude: { type: "number" },
            longitude: { type: "number" },
            precision: { type: "string", enum: ["coordinates", "city"] },
          }),
        ),
        devices: count,
        racks: count,
        locations: count,
        prefixes: count,
        clusters: count,
      }),
    ),
  });
  paths["/api/dcim/site-map/"] = {
    get: get(
      "dcim_site_map_retrieve",
      "Read branch site locations and inventory counts",
      ref("SiteMap"),
    ),
    options: get(
      "dcim_site_map_options",
      "Inspect site map metadata",
      ref("Options"),
    ),
  };
  paths["/api/ipam/map/"] = {
    get: {
      ...get("ipam_map_retrieve", "Map IP address usage", ref("IPMap"), [
        query("aggregate", id, "Restrict the selection to this aggregate."),
        query("prefix", id, "Select a prefix instead of a range."),
        query("range", id, "Select an IP range instead of a prefix."),
        query("vrf", id, "Omit for the global routing table."),
      ]),
      description:
        "Each selector accepts one ID. Prefix and range are mutually exclusive. By default the map selects the first aggregate, then falls back to a prefix or range in scope.",
    },
    options: get(
      "ipam_map_options",
      "Inspect read-only metadata",
      ref("Options"),
    ),
  };
}
function dashboardRoute(paths: Paths, schemas: Schemas) {
  const name = {
    ...str,
    minLength: 1,
    maxLength: 64,
    pattern: "^(?!\\s*$)[^\\u0000]+$",
    description: "Nonblank dashboard name, up to 64 UTF-16 code units.",
  };
  const layout = {
    ...array({ ...str, enum: [...widgets] }),
    uniqueItems: true,
    maxItems: widgets.size,
  };
  schemas.Dashboard = {
    ...record({
      layout: { ...layout, default: [] },
      config: {
        ...record({ name }, []),
        default: {},
        additionalProperties: false,
      },
    }),
    additionalProperties: false,
  };
  schemas.DashboardRequest = {
    ...record({
      layout: { ...layout, minItems: 1 },
      config: { ...record({ name }), additionalProperties: false },
    }),
    additionalProperties: false,
  };
  paths["/api/extras/dashboard/"] = {
    get: get(
      "extras_dashboard_retrieve",
      "Read your dashboard layout",
      ref("Dashboard"),
    ),
    put: write(
      "extras_dashboard_update",
      "Replace your dashboard layout",
      ref("DashboardRequest"),
      ref("DashboardRequest"),
    ),
  };
}

function settingsRoutes(paths: Paths, schemas: Schemas) {
  const banner = {
    ...str,
    maxLength: 2000,
    pattern:
      "^[^\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]*$",
    description: "Plain text, up to 2,000 UTF-16 code units.",
  };
  const pageSize = { ...int, minimum: 1, maximum: 1000 };
  const publicFields = {
    BANNER_LOGIN: banner,
    AUTH_MODE: { ...str, enum: ["local", "ad", "oidc"] },
  };
  const sessionFields = {
    ...publicFields,
    BRANCHING_ENABLED: { ...bool, default: true },
    BANNER_TOP: banner,
    BANNER_BOTTOM: banner,
    TIME_ZONE: {
      ...str,
      minLength: 1,
      maxLength: 100,
      pattern: "^[A-Za-z][A-Za-z0-9_+./-]*$",
      description: "IANA time zone name.",
    },
    DATE_FORMAT: { ...str, enum: ["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY"] },
    MAINTENANCE_MODE: {
      ...bool,
      description: "Pause inventory writes. Operators can still edit settings.",
    },
    PAGINATE_COUNT: {
      ...pageSize,
      description: "Default page size. Cannot exceed MAX_PAGE_SIZE.",
    },
    MAX_PAGE_SIZE: pageSize,
  };
  const identifier = {
    ...str,
    minLength: 1,
    maxLength: 255,
    pattern: "^[!-~](?:[ -~]*[!-~])?$",
  };
  const allowlist = (items: Schema, description: string): Schema => ({
    ...array(items),
    uniqueItems: true,
    maxItems: 1000,
    description,
  });
  const optional = (field: Schema): Schema => ({
    anyOf: [{ const: "" }, field],
  });
  const operatorFields = {
    ...sessionFields,
    BRANCH_MAX_DEPTH: {
      ...int,
      minimum: 1,
      maximum: 12,
      default: 6,
      description:
        "Maximum depth for new branches. Branches created from main have depth 1.",
    },
    SESSION_COOKIE_AGE: {
      ...int,
      minimum: 300,
      maximum: 2592000,
      description: "Session lifetime in seconds.",
    },
    ENFORCE_GLOBAL_UNIQUE: bool,
    AD_URL: optional({
      ...str,
      format: "uri",
      maxLength: 2048,
      pattern: "^[Ll][Dd][Aa][Pp][Ss]://[^/?#@\\s]+/?$",
      description: "LDAPS server address with optional port.",
    }),
    AD_DOMAIN: optional({
      ...str,
      maxLength: 253,
      pattern:
        "^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$",
    }),
    AD_USERS: allowlist(
      { ...str, pattern: "^[A-Za-z0-9_.-]{1,128}$" },
      "Distinct case-insensitive usernames for read-only directory access.",
    ),
    OIDC_ISSUER: optional({
      ...str,
      format: "uri",
      maxLength: 2048,
      pattern: "^[Hh][Tt][Tt][Pp][Ss]://[^/?#@\\s]+(?:/[^?#\\s]*)?$",
      description: "HTTPS issuer identifier without query or fragment.",
    }),
    OIDC_CLIENT_ID: optional(identifier),
    OIDC_SUBJECTS: allowlist(
      identifier,
      "Stable case-sensitive subject identifiers for read-only OpenID Connect access.",
    ),
  } satisfies Record<keyof Settings, Schema>;
  const exact = (properties: Schemas): Schema => ({
    ...record(properties),
    additionalProperties: false,
  });
  schemas.PublicPreferences = exact(publicFields);
  schemas.SessionPreferences = exact(sessionFields);
  schemas.Settings = exact(operatorFields);
  schemas.SettingsWithTimeZones = exact({
    ...operatorFields,
    timeZones: { ...array(str), minItems: 1, uniqueItems: true },
  });
  schemas.SettingsPatch = {
    ...record(
      { ...operatorFields, TIME_ZONE: { ...str, enum: [...timeZones] } },
      [],
    ),
    minProperties: 1,
    additionalProperties: false,
    description:
      "Change one or more keys. PAGINATE_COUNT cannot exceed MAX_PAGE_SIZE. Select a TIME_ZONE returned by GET. An active external provider requires complete connection settings and a nonempty allowlist. Provider secrets are configured separately.",
  };
  paths["/api/preferences/"] = {
    get: {
      operationId: "preferences_retrieve",
      summary: "Read display preferences",
      description:
        "Anonymous visitors receive the login banner and authentication mode. A valid session or API token adds display, pagination and branching preferences.",
      security: [{}, { Session: [] }, { Bearer: [] }, { Token: [] }],
      responses: {
        200: response("Visible preferences", {
          oneOf: [ref("PublicPreferences"), ref("SessionPreferences")],
        }),
        ...failures(403, 500),
      },
    },
  };
  paths["/api/settings/"] = {
    get: {
      operationId: "settings_retrieve",
      summary: "Read application settings (operator only)",
      responses: {
        200: response(
          "Current settings and supported time zones",
          ref("SettingsWithTimeZones"),
        ),
        ...failures(403, 500),
      },
    },
    patch: {
      operationId: "settings_partial_update",
      summary: "Update application settings (operator only)",
      parameters: [xhr],
      requestBody: { required: true, content: json(ref("SettingsPatch")) },
      responses: {
        200: response("Updated settings", ref("Settings")),
        ...failures(400, 403, 413, 415, 500),
      },
    },
  };
}
const branchKey: Schema = { ...str, pattern: "^[a-z0-9]{8}$" };
const branchHeader: Parameter = {
  name: "X-Infralynx-Branch",
  in: "header",
  schema: branchKey,
  description:
    "Operator only. Select a ready branch by schema_id when branching is enabled. Omit the header to use main.",
};

function branchRoutes(paths: Paths, schemas: Schemas) {
  const root = "/api/plugins/branching/branches/";
  const detail = root + "{id}/";
  const branchId = { ...id, maximum: 2147483647 };
  const parameters = [{ ...idParam, schema: branchId }];
  const date = { ...str, format: "date-time" };
  const branch = ref("Branch");
  const name = {
    ...str,
    minLength: 1,
    maxLength: 100,
    pattern: "^(?!\\s*[Mm][Aa][Ii][Nn]\\s*$)(?!\\s*$)[^\\u0000]+$",
    description: "Unique branch name. The name main is reserved.",
  };
  const description = { ...str, maxLength: 200, pattern: "^[^\\u0000]*$" };
  schemas.Branch = record({
    id: branchId,
    schema_id: branchKey,
    parent_id: nullable(branchId),
    parent_name: nullable(name),
    depth: { ...int, minimum: 1, maximum: 12 },
    change_count: count,
    name,
    description,
    status: { ...str, enum: ["ready", "merged"] },
    owner: str,
    created: date,
    last_updated: date,
    last_sync: nullable(date),
    merged_time: nullable(date),
  });
  schemas.BranchRequest = {
    ...record(
      {
        name,
        description,
        parent_id: {
          ...nullable(branchId),
          description:
            "Copy a ready parent branch, or omit this field or use null to start from main.",
        },
      },
      ["name"],
    ),
    additionalProperties: false,
  };
  const snapshot = nullable(map({}));
  schemas.BranchDifference = record({
    path: str,
    id,
    action: { ...str, enum: ["create", "update", "delete"] },
    fields: array(str),
    conflicts: array(str),
    base: snapshot,
    main: snapshot,
    branch: snapshot,
  });
  const report = {
    count,
    conflicts: count,
    results: array(ref("BranchDifference")),
  };
  schemas.BranchDiff = record(report);
  schemas.BranchActionRequest = {
    ...record({
      commit: {
        ...bool,
        description: "Use false to preview or true to apply the action.",
      },
    }),
    additionalProperties: false,
  };
  const requirement =
    "Requires an operator and enabled branching. Send from main without a branch header.";
  paths[root] = {
    get: {
      ...get(
        "branches_list",
        "List inventory branches",
        record({ count, results: array(branch) }),
      ),
      description: requirement,
    },
    post: {
      ...write(
        "branches_create",
        "Create a branch from main or a ready branch",
        ref("BranchRequest"),
        branch,
        201,
      ),
      description:
        requirement +
        " Child branches include inherited changes in their diff and merge directly into main. The parent remains unchanged.",
    },
  };
  paths[detail] = {
    parameters,
    get: {
      ...get("branches_retrieve", "Read branch details", branch),
      description: requirement,
    },
    delete: {
      ...write(
        "branches_destroy",
        "Delete a branch",
        undefined,
        undefined,
        204,
      ),
      description: requirement,
    },
  };
  paths[detail + "diff/"] = {
    parameters,
    get: {
      ...get(
        "branches_diff",
        "Compare branch changes with main",
        ref("BranchDiff"),
      ),
      description: requirement,
    },
  };
  for (const [action, summary] of [
    ["sync", "Sync changes from main into a ready branch"],
    ["merge", "Merge a ready branch into main"],
    ["revert", "Revert a merged branch and return it to ready status"],
  ]) {
    const fields = {
      ...report,
      action: { const: action },
      committed: bool,
      branch,
    };
    const post = write(
      "branches_" + action,
      summary,
      ref("BranchActionRequest"),
      record(fields),
    );
    post.description =
      requirement +
      " Preview with commit set to false. A successful preview leaves inventory unchanged.";
    post.responses["409"] = response(
      "Invalid branch status or unresolved conflicts",
      {
        anyOf: [
          ref("Error"),
          record({ ...fields, detail: str, committed: { const: false } }),
        ],
      },
    );
    paths[detail + action + "/"] = { parameters, post };
  }
}
function document() {
  const field = record(
    {
      type: str,
      required: bool,
      readOnly: bool,
      nullable: bool,
      relation: str,
      choices: array(record({ value: { oneOf: [str, int] }, label: str })),
      choiceObject: bool,
      allowBlank: bool,
      default: {},
      format: str,
      pattern: str,
      minimum: { type: "number" },
      maximum: { type: "number" },
      exclusiveMinimum: bool,
      exclusiveMaximum: bool,
      maxLength: count,
      minLength: count,
      itemType: str,
      output: str,
    },
    ["type"],
  );
  const schemas: Schemas = {
    Field: field,
    CatalogResource: record({
      path: str,
      name: str,
      model: str,
      fields: map(ref("Field")),
      brief: array(str),
      operations: map(str),
    }),
    RelatedObject: {
      oneOf: [
        id,
        {
          type: "object",
          minProperties: 1,
          description:
            "Supply attributes matching exactly one existing related record.",
        },
      ],
    },
    EndpointRequest: record({ object_type: str, object_id: id }),
    Endpoint: record({
      object_type: str,
      object_id: id,
      object: nullable(map({})),
    }),
    Options: record({
      name: str,
      actions: record({ POST: map(ref("Field")) }, []),
    }),
    ImportResult: record(
      { id, manufacturer: str, model: str, slug: str, components: count },
      ["id", "manufacturer", "model", "components"],
    ),
    Principal: record({ username: str, write: bool }),
    Error: record({ detail: str, request_id: str }, ["detail"]),
    ValidationError: { oneOf: [map({}), array({ oneOf: [map({}), str] })] },
  };
  const responses = Object.fromEntries(
    Object.entries(errors).map(([code, text]) => [
      "Error" + code,
      response(text, ref(code === "400" ? "ValidationError" : "Error")),
    ]),
  );
  const paths: Paths = {};
  const directory = map(uri);
  paths["/api/"] = { get: get("api_root", "List applications", directory) };
  for (const name of new Set([
    "core",
    "plugins",
    ...catalog.map((r) => r.path.split("/")[0]),
  ]))
    paths["/api/" + name + "/"] = {
      get: get(name + "_root", "List " + name + " endpoints", directory),
    };
  paths["/api/status/"] = {
    get: get(
      "status",
      "Read service status",
      record({
        hostname: str,
        "node-version": str,
        "infralynx-version": str,
        "source-version": str,
        installed_apps: array(str),
      }),
    ),
  };
  paths["/api/catalog/"] = {
    get: get(
      "catalog",
      "Read the inventory catalog",
      array(ref("CatalogResource")),
    ),
  };
  paths["/api/schema/"] = {
    get: get(
      "schema",
      "Read the OpenAPI document",
      record({
        openapi: str,
        info: map({}),
        paths: map({}),
        components: map({}),
      }),
    ),
  };
  paths["/api/search/"] = {
    get: get(
      "search",
      "Search inventory",
      record({
        results: array(
          record({ path: str, id, display: str, display_url: uri }),
        ),
      }),
      [query("q", str), limit],
    ),
  };
  const check = get(
    "session_check",
    "Check identity and write access",
    ref("Principal"),
  );
  Object.assign(check.responses, failures(401));
  paths["/api/auth/check/"] = { get: check };
  paths["/api/authentication-check/"] = {
    get: get("authentication_check", "Read authenticated user", ref("User")),
  };
  paths["/health/ready"] = {
    get: {
      operationId: "readiness",
      summary: "Check database and session store",
      security: [],
      responses: {
        200: response("Ready", record({ status: { const: "ok" } })),
        503: response(
          "Unavailable",
          record({ status: { const: "unavailable" } }),
        ),
      },
    },
  };
  const session = { security: [], parameters: [{ ...xhr, required: true }] };
  const headers = { "Set-Cookie": { schema: str } };
  for (const step of ["start", "callback"]) {
    const start = step === "start";
    const summary = start
      ? "Start OpenID Connect sign-in"
      : "Complete OpenID Connect sign-in";
    paths["/auth/oidc/" + step] = {
      get: {
        operationId: "oidc_" + step,
        summary,
        security: [],
        description: start
          ? "Redirect the browser to the configured HTTPS identity provider. The sign-in flow expires after five minutes."
          : "Return from the identity provider with the authorization code, matching state and original single-use browser cookie.",
        parameters: start
          ? []
          : [
              { ...query("code", str), required: true },
              { ...query("state", str), required: true },
              query("iss", uri),
              {
                in: "cookie",
                name: "__Host-infralynx-flow",
                required: true,
                schema: str,
                description:
                  "Set by the browser redirect that started this sign-in.",
              },
            ],
        responses: {
          302: {
            description: start
              ? "Redirect to the provider"
              : "Redirect to the application",
            headers: {
              ...headers,
              Location: { schema: { ...str, format: "uri-reference" } },
            },
          },
          ...failures(403, 500, 503, ...(start ? [429] : [])),
        },
      },
    };
  }
  paths["/login/"] = {
    post: {
      ...session,
      operationId: "login",
      summary: "Start a browser session",
      description:
        "Local credentials open an operator session. Active Directory sign-in requires HTTPS and grants read-only access.",
      requestBody: {
        required: true,
        content: json(
          record(
            {
              username: str,
              password: { ...str, format: "password" },
              provider: { ...str, enum: ["local", "ad"], default: "local" },
            },
            ["username", "password"],
          ),
        ),
      },
      responses: {
        200: { ...response("Signed in", ref("Principal")), headers },
        ...failures(400, 401, 403, 413, 415, 429, 500, 503),
      },
    },
  };
  paths["/logout/"] = {
    post: {
      ...session,
      operationId: "logout",
      summary: "Clear the browser session",
      responses: {
        204: { description: "Session cleared", headers },
        ...failures(403, 500),
      },
    },
  };
  for (const r of catalog) catalogRoutes(paths, schemas, r);
  allocations(paths);
  libraries(paths, schemas);
  computed(paths, schemas);
  traceRoutes(paths, schemas);
  ipMapRoute(paths, schemas);
  dashboardRoute(paths, schemas);
  settingsRoutes(paths, schemas);
  branchRoutes(paths, schemas);
  const inventory = new Set([
    ...catalog.map((r) => r.path),
    "search",
    "dcim/connected-device",
    "dcim/cable-terminations",
    "ipam/map",
    "dcim/site-map",
  ]);
  for (const [path, item] of Object.entries(paths)) {
    if (
      !item.options &&
      /\/(available-[a-z]+|import|export|trace|paths)\/$/.test(path)
    ) {
      const operation = item.get ?? item.post;
      if (operation)
        item.options = get(
          operation.operationId + "_options",
          "Inspect parent collection fields",
          ref("Options"),
        );
    }
    if (path.startsWith("/api/")) {
      const target = path.slice(5, -1).split("/").slice(0, 2).join("/");
      if (inventory.has(target)) {
        item.parameters = [...(item.parameters ?? []), branchHeader];
        if (item.get) Object.assign(item.get.responses, failures(409));
      }
      for (const operation of Object.values(item))
        if (!Array.isArray(operation))
          Object.assign(operation.responses, failures(503));
    }
    if (item.get) {
      const { operationId, summary, parameters, security, responses } =
        item.get;
      item.head = {
        operationId: operationId + "_head",
        summary: summary + " (headers only)",
        parameters,
        security,
        responses: Object.fromEntries(
          Object.entries(responses).map(([status, r]) => [
            status,
            { description: "$ref" in r ? errors[status] : r.description },
          ]),
        ),
      };
    }
    for (const [method, operation] of Object.entries(item))
      if (method !== "parameters" && !Array.isArray(operation))
        operation.tags = [
          path.startsWith("/api/") ? path.split("/")[2] || "api" : "service",
        ];
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Infralynx API",
      version,
      description:
        "Implemented endpoints for the Infralynx test deployment. JSON bodies are limited to 4 MiB. Bulk writes are atomic. Write operations require a write-enabled identity. Cookie writes also require X-Requested-With set to XMLHttpRequest.",
    },
    security: [{ Bearer: [] }, { Token: [] }, { Session: [] }],
    paths,
    components: {
      schemas,
      responses,
      securitySchemes: {
        Bearer: { type: "http", scheme: "bearer" },
        Token: {
          type: "apiKey",
          in: "header",
          name: "Authorization",
          description: "Send Token followed by a space and the API token.",
        },
        Session: { type: "apiKey", in: "cookie", name: "sessionid" },
      },
    },
  };
}

// The inventory metadata is static for the lifetime of the process.
const spec = document();
export function openapi(origin: string) {
  return { ...spec, servers: [{ url: new URL(origin).origin }] };
}
