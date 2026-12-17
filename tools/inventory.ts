// Rebuild the static baseline from pinned Git trees. Never import or run source code.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { posix as path } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

interface Evidence {
  target: string;
  implementation: string;
  test: string;
  verification: string;
  notes: string;
}
interface Feature extends Evidence {
  id: string;
  title: string;
  source: string;
}
interface ApiOperation {
  operationId: string;
  responses: Record<string, unknown>;
  parameters?: Array<{ name?: string; $ref?: string }>;
  requestBody?: { content: Record<string, unknown> };
}
interface OpenApi {
  info: { version: string };
  paths: Record<string, Record<string, ApiOperation>>;
  components: { schemas: Record<string, unknown> };
}
type Manifest = {
  name?: string;
  version?: string;
  license?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const dependencyGroups = ["dependencies", "devDependencies"] as const;
interface YarnEntry {
  selectors: string[];
  deps: string[];
  optional: string[];
  name?: string;
  version?: string;
  integrity?: string;
  resolved?: string;
}
class SourceFiles extends Map<string, string> {
  override get(key: string): string {
    const text = super.get(key);
    assert(text !== undefined, `Missing upstream source ${key}`);
    return text;
  }
}
type Definition = [number, number, string, string];
type Migration = {
  file: string;
  dependencies: string[];
  replaces: string[];
  operations: string[];
  dynamic: string[];
};
type Model = {
  app: string;
  name: string;
  file: string;
  line: number;
  bases: string[];
  fields: string[][];
  proxy: boolean;
};
type ViewAction = {
  app: string;
  cls: string;
  action: string;
  file: string;
  detail: boolean;
  sub: string;
  line: number;
};

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const out = "docs/inventory/";
mkdirSync(out, { recursive: true });
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8"));
const writeJson = (name: string, value: unknown) =>
  writeFileSync(`${out + name}.json`, `${JSON.stringify(value, null, 2)}\n`);
const lines = (name: string, data: readonly unknown[]) =>
  writeFileSync(
    `${out + name}.jsonl`,
    `${data.map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const unique = (values: Iterable<string>) => [...new Set(values)].sort(compare);
const counts = <T>(
  rows: T[],
  by: (item: T) => string,
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(Object.groupBy(rows, by))
      .sort(([a], [b]) => compare(a, b))
      .map(([k, v]) => [k, v?.length ?? 0]),
  );
const all = (source: string, regex: RegExp, n = 1) =>
  [...source.matchAll(regex)].map((m) => m[n]);
const rowNumber = (source: string, match: RegExpMatchArray) =>
  source.slice(0, match.index).split("\n").length;
const status = [
  "NOT STARTED",
  "IN PROGRESS",
  "IMPLEMENTED",
  "VERIFIED",
  "FAILED",
  "BLOCKED",
  "NOT APPLICABLE",
];
const coverage: Record<string, Partial<Evidence>> & {
  $files?: Record<string, Partial<Evidence>>;
} = existsSync("docs/coverage.json") ? readJson("docs/coverage.json") : {};
const files = coverage.$files ?? {};
delete coverage.$files;

function category(file: string) {
  if (file.startsWith(".github/workflows/")) return "workflow";
  if (file.startsWith(".") || path.basename(file).startsWith("."))
    return "metadata";
  if (/LICENSE|NOTICE/.test(file)) return "license";
  if (/\/migrations\/\d+/.test(file)) return "migration";
  if (/(^|\/)(tests?\/|tests?\.py|test_[^/]+\.py)/.test(file)) return "test";
  if (/^docs\/|\.(md|rst)$/.test(file)) return "documentation";
  if (/\.po$|\.mo$/.test(file)) return "translation";
  if (/\.(woff2?|ttf|eot|otf)$/.test(file)) return "font";
  if (/\.(png|gif|jpe?g|webp|svg|ico)$/i.test(file)) return "image";
  if (/\.(html|jinja2?|j2)$/.test(file)) return "template";
  if (/\/dist\//.test(file)) return "bundle";
  if (/\/(management\/commands)\/[^_]/.test(file)) return "command";
  if (/\.py$/.test(file)) return "python";
  if (/\.(ts|tsx|js|jsx|cjs)$/.test(file)) return "browser";
  if (/\.(scss|css|sass)$/.test(file)) return "style";
  if (
    /^requirements|^base_requirements|package\.json|pyproject\.toml|\.lock$/.test(
      file,
    )
  )
    return "packaging";
  if (/\.sh$/.test(file)) return "shell";
  if (/schema|openapi/.test(file)) return "schema";
  if (/^(device|module|rack)/.test(file)) return file.split("/")[0];
  return "other";
}

function tree(name: string, revision: string, pick: (file: string) => boolean) {
  const git = (args: string[], input?: string) =>
    execFileSync("git", ["-C", `.upstream/${name}`, ...args], {
      input,
      maxBuffer: 150 * 1024 * 1024,
      windowsHide: true,
    });
  assert.equal(
    git(["rev-parse", "HEAD"]).toString().trim(),
    revision,
    `Unexpected revision for ${name}`,
  );
  const entries = git(["ls-tree", "-rltz", revision])
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const entry = record.match(/^(\d+) (\w+) (\w+)\s+(-|\d+)\t([\s\S]+)$/);
      assert(entry, "Malformed Git ls-tree record");
      const [, mode, kind, hash, size, file] = entry;
      return {
        file,
        mode,
        hash,
        size: size === "-" ? null : +size,
        kind: kind === "blob" ? category(file) : kind,
      };
    });
  const blobs = entries.filter(
    (e): e is typeof e & { size: number } =>
      e.kind !== "tree" && e.kind !== "commit" && e.size !== null,
  );
  const dirs = entries.filter((e) => e.kind === "tree");
  // Small Git LFS pointer detection also covers pointer files without attributes.
  const wanted = blobs.filter((e) => pick(e.file) || e.size <= 1024);
  const batch = git(
    ["cat-file", "--batch"],
    `${wanted.map((e) => e.hash).join("\n")}\n`,
  );
  let offset = 0;
  const source = new SourceFiles();
  const pointers = [];
  for (const { file, hash, size } of wanted) {
    const end = batch.indexOf(10, offset);
    assert.equal(batch.toString("utf8", offset, end), `${hash} blob ${size}`);
    const text = batch.toString("utf8", end + 1, end + 1 + size);
    if (pick(file)) source.set(file, text);
    if (/^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\n/.test(text))
      pointers.push(file);
    offset = end + 2 + size;
  }
  assert.equal(offset, batch.length);
  return {
    name,
    revision,
    source,
    blobs,
    dirs,
    summary: {
      revision,
      files: blobs.length,
      directories: dirs.length,
      bytes: blobs.reduce((n, e) => n + e.size, 0),
      byKind: counts(blobs, (e) => e.kind),
      submodules: entries.filter((e) => e.kind === "commit"),
      lfsPointers: pointers,
      symbolicLinks: blobs
        .filter((e) => e.mode === "120000")
        .map((e) => e.file),
    },
  };
}

const netbox = tree(
  "netbox",
  "7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e",
  (f) =>
    /\.(?:py|md|lock|toml|txt|html|ts|tsx|scss|cjs|sh)$/.test(f) ||
    /package\.json$|^contrib\/openapi\.json$|^netbox\/release\.yaml$/.test(f),
);
const library = tree(
  "devicetype-library",
  "bdb50c3783d392308ebba5384b179e4ec15dc523",
  (f) => /^(?:requirements\.txt|\.gitmodules|schema\/[^/]+\.json)$/.test(f),
);
const src = netbox.source;
const specFile = "contrib/openapi.json";
const apiSpec: OpenApi = JSON.parse(src.get(specFile));
assert.equal(apiSpec.info.version, "4.7.7");
assert.match(src.get("netbox/release.yaml"), /^version: "4.7.7"/m);
const features = new Map<string, Feature>();
const locations = new Map<string, string[]>();
function feature(
  id: string,
  title: string,
  file: string,
  line: number | null,
  note = "",
) {
  assert(!features.has(id), `Duplicate feature ${id} in ${file}`);
  assert(
    src.has(file) ||
      (file.startsWith("library/") && library.source.has(file.slice(8))) ||
      netbox.blobs.some((e) => e.file === file),
    `Unknown file ${file}`,
  );
  const data = {
    id,
    title,
    source: file + (line ? `:${line}` : ""),
    target: "",
    implementation: "NOT STARTED",
    test: "",
    verification: "NOT STARTED",
    notes: note,
  };
  const override = coverage[id];
  if (override) {
    for (const key of Object.keys(override))
      assert(
        ["implementation", "target", "test", "verification", "notes"].includes(
          key,
        ),
        key,
      );
    Object.assign(data, override);
    if (note && override.notes) data.notes = `${note}. ${override.notes}`;
    assert(
      status.includes(data.implementation) &&
        status.includes(data.verification),
      `${id} has an invalid status`,
    );
    if (["IMPLEMENTED", "IN PROGRESS"].includes(data.implementation))
      assert(data.target, `${id} needs a target`);
    if (data.verification === "VERIFIED") {
      assert.equal(data.implementation, "IMPLEMENTED");
      assert(
        data.test && data.target && override.notes,
        `${id} needs a test, target and verification evidence`,
      );
    }
  }
  features.set(id, data);
  if (!locations.has(file)) locations.set(file, []);
  locations.get(file)?.push(id);
}

const definitionIndex: { file: string; definitions: Definition[] }[] = [];
const imports: {
  file: string;
  language: string;
  names: string[];
  resolved: string[];
}[] = [];
const migrations: Migration[] = [];
const apiOperations = [];
const modelClasses: Model[] = [];
const routeRoots = new Map<string, string>();
const viewActions: ViewAction[] = [];
const modules = new Map(
  [...src.keys()]
    .filter((f) => /^netbox\/.*\.py$/.test(f))
    .map((f) => [
      f
        .slice(7, -3)
        .replace(/\/__init__$/, "")
        .replaceAll("/", "."),
      f,
    ]),
);
const settings = src.get("netbox/netbox/settings.py");
const installed = all(
  settings.match(/^INSTALLED_APPS = \[([\s\S]*?)\]/m)?.[1] ?? "",
  /'([^']+)'/g,
);
const apps = installed.filter((app) => modules.has(app));
const appRoots = new Map([
  ["netbox", ""],
  ["account", "user/"],
]);
const mount = (app: string) => appRoots.get(app) ?? `${app}/`;

function scanImports(file: string, text: string) {
  // Capture explicit Python import references. An unresolved name can be external, stdlib or dynamic.
  const current = file.slice(7, -3).split("/").slice(0, -1);
  const refs = new Set<string>();
  for (const match of text.matchAll(
    /^[ \t]*(?:from +([.\w]+) +import +(\([^)]*\)|[^\n#]+)|import +([^\n#]+))/gm,
  )) {
    const [, base, names, raw] = match;
    const items = (raw ?? names)
      .replace(/[()]/g, "")
      .split(",")
      .map((v) => v.trim().split(/\s+/)[0])
      .filter(Boolean);
    if (!base) {
      for (const n of items) refs.add(n);
      continue;
    }
    const dots = base.match(/^\.+/)?.[0].length ?? 0;
    const prefix = dots
      ? [...current.slice(0, current.length + 1 - dots), base.slice(dots)]
          .filter(Boolean)
          .join(".")
      : base;
    refs.add(prefix);
    for (const item of items)
      if (modules.has(`${prefix}.${item}`)) refs.add(`${prefix}.${item}`);
  }
  const sorted = unique(refs);
  imports.push({
    file,
    language: "python",
    names: sorted,
    resolved: unique(
      sorted.map((r) => modules.get(r)).filter((r) => r !== undefined),
    ),
  });
}

function scanUrls(app: string, file: string, text: string) {
  for (const match of text.matchAll(
    /^router\.register\(\s*['"]([^'"]+)['"],\s*([\w.]+)/gm,
  )) {
    const [, slug, handler] = match;
    feature(
      `api:${app}/${slug}`,
      `/api/${app}/${slug}/`,
      file,
      rowNumber(text, match),
      handler,
    );
  }
  // A URL declaration may span lines. Bound each declaration by the next path or end of list.
  for (const match of text.matchAll(
    /^[ \t]+path\(\s*['"]([^'"]*)['"],([\s\S]*?)(?=\n[ \t]+path\(|\n\]|(?![\s\S]))/gm,
  )) {
    const [, route, args] = match;
    const model = args.match(
      /get_model_urls\(\s*['"](\w+)['"],\s*['"](\w+)['"]([^)]*)\)/,
    );
    if (model) {
      routeRoots.set(
        `${model[1]}/${model[2]}/${!/detail\s*=\s*False/.test(model[3])}`,
        mount(app) + route,
      );
      continue;
    }
    const name = args.match(/(?<!\w)name\s*=\s*['"]([^'"]+)['"]/)?.[1];
    const api = file.endsWith("/api/urls.py");
    if (name) {
      const prefix = api ? "api/" : "";
      const key = `${(api || route.startsWith("api/") ? "route:" : "ui:") + app}/${name}`;
      feature(
        features.has(key) ? `${key}@${route}` : key,
        `/${prefix}${mount(app)}${route}`,
        file,
        rowNumber(text, match),
      );
    } else if (app === "netbox" && /include\(/.test(args)) {
      feature(
        `mount:${route}`,
        `URL namespace /${route}`,
        file,
        rowNumber(text, match),
      );
    }
  }
}

function scanPython(file: string, text: string) {
  const app = file.split("/")[1];
  const test = /\/tests?[./]|\/testing\//.test(file);
  const migration = /\/migrations\/\d/.test(file);
  scanImports(file, text);
  const classes = [
    ...text.matchAll(/^class ([A-Za-z_]\w*)(?:\(([^:]*?)\))?:/gm),
  ];
  const methods: Definition[] = [];
  let line = 0;
  for (const value of text.split("\n")) {
    line++;
    const signature = value.match(/^([ \t]*)(?:async +)?(class|def) +(\w+)/);
    if (signature)
      methods.push([line, signature[1].length, signature[2], signature[3]]);
  }
  definitionIndex.push({ file, definitions: methods });
  if (test) return;
  if (migration) {
    const pairs = (key: string) =>
      all(
        text.match(new RegExp(`^    ${key} = \\[([\\s\\S]*?)\\]`, "m"))?.[1] ??
          "",
        /\(['"](\w+)['"],\s*['"]([\w]+)['"]\)/g,
        0,
      ).map((x) => x.replace(/[()'"\s]/g, "").replace(",", "/"));
    migrations.push({
      file,
      dependencies: pairs("dependencies"),
      replaces: pairs("replaces"),
      operations: all(text, /^\s+migrations\.(\w+)\(/gm),
      dynamic: all(text, /migrations\.(swappable_dependency\([^\n]+\))/g),
    });
    return;
  }
  if (/^netbox\/\w+\/(api\/)?urls\.py$/.test(file)) scanUrls(app, file, text);
  for (const m of text.matchAll(
    /^@register_model_view\(\s*(\w+)(?:,\s*['"]([^'"]*)['"])?([^\n)]*)\)/gm,
  )) {
    const [, cls, action = "", args] = m;
    const detail = !/detail\s*=\s*False/.test(args);
    const sub = args.match(/path\s*=\s*['"]([^'"]*)['"]/)?.[1] ?? action;
    viewActions.push({
      app,
      cls,
      action,
      file,
      detail,
      sub,
      line: rowNumber(text, m),
    });
  }
  if (file.endsWith("/graphql/schema.py")) {
    for (const m of text.matchAll(
      /^ {4}(\w+):\s*(.+?)\s*=\s*strawberry(?:_django)?\.field\(/gm,
    )) {
      feature(
        `graphql:${app}/${m[1]}`,
        `Query.${m[1]} → ${m[2]}`,
        file,
        rowNumber(text, m),
      );
    }
  }
  if (file.endsWith("netbox/netbox/settings.py")) {
    for (const m of text.matchAll(
      /(?:getattr|hasattr)\(\s*configuration,\s*['"]([A-Z][A-Z0-9_]*)['"]/g,
    )) {
      if (!features.has(`setting:${m[1]}`))
        feature(
          `setting:${m[1]}`,
          m[1],
          file,
          rowNumber(text, m),
          "Static configuration",
        );
    }
    for (const m of text.matchAll(/startswith\(['"]([A-Z_]+_)['"]\)/g)) {
      feature(
        `setting:${m[1]}*`,
        `${m[1]}*`,
        file,
        rowNumber(text, m),
        "Configuration family",
      );
    }
  }
  if (file === "netbox/netbox/config/parameters.py") {
    for (const m of text.matchAll(/^\s*name='([A-Z][A-Z0-9_]*)'/gm)) {
      feature(
        `setting:${m[1]}`,
        m[1],
        file,
        rowNumber(text, m),
        "ConfigRevision with configuration override",
      );
    }
  }
  for (const m of text.matchAll(
    /(?:\benviron(?:\.(?:get|setdefault)\(|\[)|os\.getenv\()['"]([A-Z][A-Z0-9_]*)['"]/g,
  )) {
    if (!features.has(`env:${m[1]}`) && m[1] !== "QUERY_STRING") {
      feature(
        `env:${m[1]}`,
        `Environment variable ${m[1]}`,
        file,
        rowNumber(text, m),
      );
    }
  }
  const cmd = file.match(/\/management\/commands\/([^_]\w*)\.py$/);
  if (cmd)
    feature(
      `command:${app}/${cmd[1]}`,
      `netbox ${cmd[1]}`,
      file,
      null,
      all(text, /\.add_argument\(\s*['"]([^'"]+)['"]/g).join(", "),
    );
  if (file === "netbox/netbox/cli.py") {
    for (const m of text.matchAll(/subparsers\.add_parser\(\s*'([^']+)'/g)) {
      feature(
        `command:netbox/${m[1]}`,
        `netbox ${m[1]}`,
        file,
        rowNumber(text, m),
      );
    }
    feature(
      "command:netbox/help",
      "netbox --help and command dispatch",
      file,
      null,
    );
  }
  for (const [i, m] of classes.entries()) {
    const [, name, bases = ""] = m;
    const body = text.slice(m.index, classes[i + 1]?.index);
    const at = rowNumber(text, m);
    if (
      /^netbox\/\w+\/models[./]/.test(file) &&
      !["netbox", "utilities"].includes(app) &&
      !/(Mixin|QuerySet|Manager|Loader|Move|MovePlan)$/.test(name) &&
      bases &&
      !/^ +abstract = True/m.test(body)
    ) {
      const fields = [...body.matchAll(/^ {4}(\w+) = ([.\w]+)\(/gm)].map(
        (f) => [f[1], f[2]],
      );
      modelClasses.push({
        app,
        name,
        file,
        line: at,
        bases: bases
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        fields,
        proxy: /^ +proxy = True/m.test(body),
      });
      feature(`model:${app}.${name}`, `${app}.${name}`, file, at);
    }
    const kind =
      file.endsWith("/jobs.py") && /.+Job$/.test(name)
        ? "job"
        : file.endsWith("/middleware.py")
          ? "middleware"
          : file.includes("/authentication/") ||
              file.endsWith("/authentication.py")
            ? "auth"
            : file.endsWith("/api/pagination.py")
              ? "pagination"
              : file.endsWith("/data_backends.py") && /Backend$/.test(name)
                ? "storage"
                : file.endsWith("/search.py") && /Index$/.test(name)
                  ? "search"
                  : "";
    if (kind) feature(`${kind}:${app}/${name}`, name, file, at);
  }
  if (file === "netbox/netbox/models/features.py") {
    for (const m of text.matchAll(/register_model_view\(model, '([^']+)'/g)) {
      feature(
        `tab:${m[1]}`,
        `Conditional model view ${m[1]}`,
        file,
        rowNumber(text, m),
      );
    }
  }
  if (file === "netbox/netbox/plugins/registration.py") {
    for (const m of text.matchAll(/^def (register_\w+)\(/gm)) {
      feature(
        `plugin:${m[1]}`,
        `Plugin hook ${m[1]}`,
        file,
        rowNumber(text, m),
      );
    }
  }
  if (file === "netbox/netbox/registry.py") {
    for (const m of text.matchAll(/^ {4}'(\w+)':/gm)) {
      feature(`registry:${m[1]}`, `Registry ${m[1]}`, file, rowNumber(text, m));
    }
  }
}

for (const [file, text] of src) {
  if (file.startsWith("netbox/") && file.endsWith(".py"))
    scanPython(file, text);
  if (file.startsWith("netbox/templates/") && file.endsWith(".html")) {
    const refs = unique(
      all(text, /{%\s*(?:extends|include)\s+['"]([^'"]+)['"]/g),
    );
    imports.push({
      file,
      language: "template",
      names: refs,
      resolved: refs
        .map((n) => `netbox/templates/${n}`)
        .filter((f) => src.has(f)),
    });
  }
  if (/^netbox\/project-static\/.*\.(ts|tsx|scss|cjs)$/.test(file)) {
    const refs = unique(
      all(
        text,
        /(?:from\s+|import\s+|require\(|@(?:use|import|forward)\s+)['"]([^'"]+)['"]/g,
      ),
    );
    const resolved = refs
      .map((ref) => {
        const base = path.join(path.dirname(file), ref);
        return [
          base,
          `${base}.ts`,
          `${base}/index.ts`,
          `${base}.scss`,
          path.join(path.dirname(base), `_${path.basename(base)}.scss`),
        ].find((f) => src.has(f));
      })
      .filter((r) => r !== undefined);
    imports.push({ file, language: "frontend", names: refs, resolved });
    if (/\/src\/.+\.(ts|tsx)$/.test(file) && !file.endsWith(".d.ts")) {
      const id = file
        .replace(/^netbox\/project-static\//, "")
        .replace(/\.tsx?$/, "");
      feature(`browser:${id}`, `Browser module ${id}`, file, null);
    }
  }
  if (
    /^docs\/(features|customization|administration|plugins|integrations|installation|getting-started)\/.+\.md$/.test(
      file,
    )
  ) {
    const name = file.slice(5, -3);
    feature(
      `doc:${name}`,
      text.match(/^# (.+)$/m)?.[1] ?? name,
      file,
      null,
      "Documented workflow",
    );
  }
}
for (const { app, cls, action, file, detail, sub, line } of viewActions) {
  const area = modelClasses.find((m) => m.name === cls)?.app ?? app;
  const key = `${area}/${cls.toLowerCase()}`;
  const base = routeRoots.get(`${key}/${detail}`);
  const title =
    base === undefined
      ? `${cls} ${action || "detail"}`
      : `/${base}${sub ? `${sub}/` : ""}`;
  feature(
    `ui:${key}${action ? `_${action}` : ""}`,
    title,
    file,
    line,
    base === undefined ? "Resolve mount at runtime" : "",
  );
}
for (const [route, methods] of Object.entries(apiSpec.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    const id = op.operationId;
    assert(id, `Missing operationId ${route}`);
    feature(`rest:${id}`, `${method.toUpperCase()} ${route}`, specFile, null);
    apiOperations.push({
      id,
      method,
      route,
      responseCodes: Object.keys(op.responses),
      parameters: (op.parameters ?? []).map((p) => p.name ?? p.$ref),
      requestFormats: Object.keys(op.requestBody?.content ?? {}),
    });
  }
}
for (const e of netbox.blobs.filter(
  (e) => e.kind === "translation" && e.file.endsWith(".po"),
)) {
  const locale = e.file.split("/")[2];
  feature(`locale:${locale}`, `Translation ${locale}`, e.file, null);
}
for (const [schema, group] of [
  ["devicetype", "device-types"],
  ["moduletype", "module-types"],
  ["modulebaytype", "module-bay-types"],
  ["racktype", "rack-types"],
]) {
  feature(
    `library:${group}`,
    `Import ${group} YAML`,
    `library/schema/${schema}.json`,
    null,
    "Requested library integration",
  );
}
for (const id of Object.keys(coverage))
  assert(features.has(id), `Unknown coverage key ${id}`);
const featureRows = [...features.values()].sort((a, b) => compare(a.id, b.id));
const groups = counts(featureRows, (row) => row.id.split(":")[0]);

// Yarn Classic has multiple selectors per entry. Preserve the exact selectors and optional edges.
const staticDir = "netbox/project-static/";
const yarn = src
  .get(`${staticDir}yarn.lock`)
  .split(/\n\n+/)
  .filter((e) => /^ {2}version /m.test(e))
  .map((entry) => {
    const [header, ...rows] = entry.split("\n");
    let field: "deps" | "optional" | undefined;
    const node: YarnEntry = {
      selectors: header
        .slice(0, -1)
        .split(/,\s+/)
        .map((v) => v.replaceAll('"', "")),
      deps: [],
      optional: [],
    };
    node.name = node.selectors[0].slice(0, node.selectors[0].lastIndexOf("@"));
    for (const row of rows) {
      const value = row.match(/^ {2}(version|integrity|resolved) "?([^"]+)"?$/);
      if (value)
        node[value[1] as "version" | "integrity" | "resolved"] = value[2];
      if (row === "  dependencies:") field = "deps";
      if (row === "  optionalDependencies:") field = "optional";
      const child = row.match(/^ {4}"?([^" ]+)"? "(.+)"$/);
      if (child && field) node[field].push(`${child[1]}@${child[2]}`);
    }
    assert(node.version && node.name);
    return node;
  });
const yarnSelectors = new Set(yarn.flatMap((n) => n.selectors));
const unresolved = unique(
  yarn
    .flatMap((n) => [...n.deps, ...n.optional])
    .filter((k) => !yarnSelectors.has(k)),
);
const frontend: Manifest[] = [
  "package.json",
  "netbox-graphiql/package.json",
].map((f) => JSON.parse(src.get(staticDir + f)));
const requirements = (text: string) =>
  text
    .split("\n")
    .map((s) => s.split("#")[0].trim())
    .filter(Boolean);
const python = {
  direct: requirements(src.get("requirements.txt")),
  tests: requirements(src.get("requirements_testing.txt")),
  build: src.get("pyproject.toml").match(/^requires = (.+)$/m)?.[1],
  optionalAndDev: Object.fromEntries(
    [...src.get("pyproject.toml").matchAll(/^([\w-]+) = \[([\s\S]*?)\]/gm)]
      .filter(
        (m) =>
          m.index >
            src
              .get("pyproject.toml")
              .indexOf("[project.optional-dependencies]") &&
          m.index < src.get("pyproject.toml").indexOf("[project.scripts]"),
      )
      .map((m) => [m[1], all(m[2], /"([^"]+)"/g)]),
  ),
  libraryTests: requirements(library.source.get("requirements.txt")),
};
const target: Manifest = existsSync("package.json")
  ? readJson("package.json")
  : {};
const targetDeps = dependencyGroups.flatMap((group) =>
  Object.entries(target[group] ?? {}).map(([name, range]) => {
    const file = `node_modules/${name}/package.json`;
    const manifest: Manifest = existsSync(file) ? readJson(file) : {};
    return {
      group,
      name,
      range,
      installed: manifest.version,
      license: manifest.license,
    };
  }),
);

function* targetFiles(base = ""): Generator<string> {
  for (const entry of readdirSync(base || ".", { withFileTypes: true })) {
    const file = path.join(base, entry.name);
    if (entry.isFile()) yield file;
    if (
      entry.isDirectory() &&
      (base ||
        /^(?:src|public|tests?|schemas?|vendor|assets|static|licenses|fixtures)$/.test(
          file,
        )) &&
      !entry.name.startsWith(".") &&
      entry.name !== "node_modules"
    )
      yield* targetFiles(file);
  }
}
const digest = (data: Buffer) =>
  createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
const copies = new Map<string, string[]>();
for (const file of targetFiles()) {
  const bytes = readFileSync(file);
  if (!bytes.length) continue;
  const key = digest(bytes);
  if (!copies.has(key)) copies.set(key, []);
  copies.get(key)?.push(file);
}
function mapFiles(ref: ReturnType<typeof tree>) {
  return ref.blobs.map((blob) => {
    const { file, hash } = blob;
    const id = ref === netbox ? file : `library/${file}`;
    const selected = files[id];
    const exact =
      copies
        .get(hash)
        ?.filter(
          (f) =>
            path.basename(f) === path.basename(file) || blob.kind === "license",
        ) ?? [];
    const featureIDs = locations.get(id) ?? [];
    const targets = unique(
      featureIDs
        .map((key) => features.get(key)?.target)
        .filter((t): t is string => typeof t === "string" && !!t),
    );
    const dest = selected?.target ?? exact.join(", ");
    const implementation =
      selected?.implementation ??
      (exact.length ? "IMPLEMENTED" : "NOT STARTED");
    assert(status.includes(implementation), id);
    if (implementation !== "NOT STARTED")
      assert(dest, `Missing target for ${id}`);
    return {
      ...blob,
      implementation,
      ...(dest && { target: dest }),
      ...(exact.length && { identical: exact }),
      ...(featureIDs.length && { featureIDs }),
      ...(targets.length && { relatedTargets: targets }),
    };
  });
}
const components = mapFiles(netbox);
const libraryFiles = mapFiles(library);
const fileKeys = new Set([
  ...components.map((c) => c.file),
  ...libraryFiles.map((c) => `library/${c.file}`),
]);
for (const key of Object.keys(files))
  assert(fileKeys.has(key), `Unknown file ${key}`);
const summary = {
  netbox: netbox.summary,
  deviceLibrary: library.summary,
  sourceMapping: counts(components, (c) => c.implementation),
  exactCopies: components.filter((c) => c.identical).length,
  api: {
    version: apiSpec.info.version,
    paths: Object.keys(apiSpec.paths).length,
    operations: apiOperations.length,
    schemaDefinitions: Object.keys(apiSpec.components.schemas).length,
  },
  apps,
  staticAnalysis: {
    definitionTotals: counts(
      definitionIndex.flatMap((d) => d.definitions),
      (d) => d[2],
    ),
    testFunctions: definitionIndex
      .flatMap((d) => d.definitions)
      .filter((d) => d[2] === "def" && d[3].startsWith("test_")).length,
    migrations: migrations.length,
    importEdges: imports.reduce((s, r) => s + r.resolved.length, 0),
    pythonDirect: python.direct.length,
    pythonTests: python.tests.length,
    frontendLockEntries: yarn.length,
    unresolvedYarnSelectors: unresolved,
    frontendDependencies: frontend.reduce(
      (s, p) => s + Object.keys(p.dependencies ?? {}).length,
      0,
    ),
  },
  features: featureRows.length,
  featureGroups: groups,
  implementation: counts(featureRows, (f) => f.implementation),
  verification: counts(featureRows, (f) => f.verification),
};
lines("components", components);
lines("library", libraryFiles);
lines(
  "directories",
  [netbox, library].flatMap((t) =>
    t.dirs.map((d) => ({ repository: t.name, ...d })),
  ),
);
lines("features", featureRows);
lines("definitions", definitionIndex);
lines("imports", imports);
lines("migrations", migrations);
lines("models", modelClasses);
lines("operations", apiOperations);
writeJson("packages", { python, frontend, yarn, unresolved, targetDeps });
writeJson("summary", summary);
console.log(JSON.stringify(summary, null, 2));
const cell = (value: unknown) =>
  String(value ?? "")
    .replaceAll("|", "\\|")
    .replaceAll("\n", " ")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;") || "—";
const row = (...values: unknown[]) => `| ${values.map(cell).join(" | ")} |`;
const writeDoc = (name: string, values: string[]) =>
  writeFileSync(`${name}.md`, `${values.join("\n")}\n`);
const metric = (count: number) =>
  count +
  " of " +
  featureRows.length +
  " (" +
  ((100 * count) / featureRows.length).toFixed(3) +
  "%)";
const matrix = [
  "# NetBox 4.7.7 feature parity",
  "",
  "Generated by node tools/inventory.ts. Update docs/coverage.json and regenerate. Rows track contracts, registrations, modules or workflows. Several rows can describe aspects of one behavior. Four rows track the requested library integration. Static analysis cannot detect all implicit behavior.",
  "",
  "Implemented " +
    metric(summary.implementation.IMPLEMENTED ?? 0) +
    " · Verified " +
    metric(summary.verification.VERIFIED ?? 0) +
    ". Partial work earns no full credit. [Source mapping](SOURCE_MAPPING.md) measures asset reuse separately.",
  "",
  "Locations refer to the pinned NetBox tree. The library/ prefix denotes the device type library. Each REST ID suffix is the exact OpenAPI operationId. A dash denotes absent evidence. The [machine-readable matrix](docs/inventory/features.jsonl) carries the same statuses.",
  "",
  "| Group | Identified | In progress | Implemented | Verified |",
  "|---|---:|---:|---:|---:|",
];
const tables = [];
for (const [group, count] of Object.entries(groups)) {
  const data = featureRows.filter((f) => f.id.startsWith(`${group}:`));
  matrix.push(
    row(
      `[${group}](#${group})`,
      count,
      data.filter((f) => f.implementation === "IN PROGRESS").length,
      data.filter((f) => f.implementation === "IMPLEMENTED").length,
      data.filter((f) => f.verification === "VERIFIED").length,
    ),
  );
  tables.push(
    "",
    `## ${group}`,
    "",
    "| ID | Original Feature | Source Location | Target Location | Implementation | Test | Verification | Notes |",
    "|----|------------------|-----------------|-----------------|----------------|------|--------------|-------|",
    ...data.map((r) =>
      row(
        r.id,
        r.title,
        r.source,
        r.target,
        r.implementation,
        r.test,
        r.verification,
        r.notes,
      ),
    ),
  );
}
writeDoc("FEATURE_PARITY", matrix.concat(tables));
const upstream = "https://github.com/netbox-community/";
const copiesByKind = counts(
  components.filter((c) => c.identical),
  (c) => c.kind,
);
const byArea = Object.groupBy(components, (c) =>
  c.file.startsWith("netbox/")
    ? c.file.split("/").slice(0, 2).join("/")
    : c.file.split("/").length > 1
      ? c.file.split("/")[0]
      : "root",
);
writeDoc("SOURCE_MAPPING", [
  "# Source mapping",
  "",
  "Generated by node tools/inventory.ts against immutable Git blobs. The scanner reads data only. The application does not need either checkout to run.",
  "",
  "| Repository | Revision | Files | Directories | Blob bytes |",
  "|---|---|---:|---:|---:|",
  ...[netbox, library].map((t) =>
    row(
      `[${t.name}](${upstream}${t.name}/tree/${t.revision})`,
      t.revision,
      t.summary.files,
      t.dirs.length,
      t.summary.bytes,
    ),
  ),
  "",
  "Neither tree has gitlinks, symbolic links or small Git LFS pointer files. The library has a .gitmodules entry for tests, but that entry is a tracked directory. Counts include dotfiles and binaries. Repeated blobs count once per path.",
  "",
  "## Mapping rule",
  "",
  "One component is one tracked NetBox file. The separate library is reference data. The scanner compares target bytes with Git blob IDs and filenames, allowing license renames. " +
    summary.exactCopies +
    " NetBox files were reused verbatim (" +
    Object.entries(copiesByKind)
      .map(([key, n]) => `${key} ${n}`)
      .join(", ") +
    "). " +
    components.filter((c) => c.implementation === "IMPLEMENTED" && !c.identical)
      .length +
    " additional complete file conversions were explicitly recorded. Partial actions never credit a whole source file. Byte identity establishes provenance only.",
  "",
  "The [file map](docs/inventory/components.jsonl) carries file mode, Git object ID, byte length, category, implementation status, linked feature IDs, related targets and exact copies. NOT STARTED means no complete file mapping was supplied. See [feature progress](FEATURE_PARITY.md) for individual actions.",
  "",
  "| Area | Files | Identical | Other fully mapped | Related targets |",
  "|---|---:|---:|---:|---|",
  ...Object.keys(byArea)
    .sort(compare)
    .map((area) => {
      const data = byArea[area] ?? [];
      return row(
        area,
        data.length,
        data.filter((d) => d.identical).length,
        data.filter((d) => d.implementation === "IMPLEMENTED" && !d.identical)
          .length,
        unique(data.flatMap((d) => d.relatedTargets ?? [])).join(", "),
      );
    }),
  "",
  "## Evidence index",
  "",
  "Each JSONL file contains one record per line. [Summary](docs/inventory/summary.json) contains counts for both repositories, mapping, static analysis and parity.",
  "",
  "- [Directories](docs/inventory/directories.jsonl) and [library files](docs/inventory/library.jsonl) include modes and object IDs.",
  "- [Python definitions](docs/inventory/definitions.jsonl) store line, indentation, kind and name in that order. " +
    summary.staticAnalysis.testFunctions +
    " test-prefixed declarations include reusable test classes. No test execution is implied.",
  "- [Static imports](docs/inventory/imports.jsonl) record candidate modules and " +
    summary.staticAnalysis.importEdges +
    " resolved edges across Python, browser modules, styles and templates.",
  "- [Models](docs/inventory/models.jsonl) list " +
    modelClasses.length +
    " candidate concrete or proxy classes, locally declared fields and other constructor assignments. Inherited columns, constraints and computed values require separate inspection.",
  "- [Migration graph](docs/inventory/migrations.jsonl) covers " +
    migrations.length +
    " app migrations. It records static prerequisites, squashes, operations and swappable dependencies. Three additional migrations belong to the dummy plugin. This graph cannot recreate an existing database.",
  "- [REST operations](docs/inventory/operations.jsonl) index " +
    apiOperations.length +
    " method and path pairs, named parameters, request formats and response codes. The authoritative schemas are in contrib/openapi.json. [Dependencies](DEPENDENCIES.md) links package details.",
  "- [Behavior notes](docs/inventory/BEHAVIOR.md) identify entry points and edge cases for comparison.",
  "",
  "## Regeneration",
  "",
  "From the project root with Git, Node 24 and workspace dependencies installed, fetch references once. Reuse matching checkouts.",
  "",
  "~~~sh",
  "git clone --depth 1 --branch v4.7.7 " +
    upstream +
    "netbox.git .upstream/netbox",
  "git init .upstream/devicetype-library",
  "git -C .upstream/devicetype-library fetch --depth 1 " +
    upstream +
    "devicetype-library.git " +
    library.revision,
  "git -C .upstream/devicetype-library checkout --detach FETCH_HEAD",
  "node tools/inventory.ts",
  "~~~",
  "",
  "The scanner rejects a different HEAD, unknown feature IDs, duplicate IDs and verification claims missing test and evidence fields. Write docs/coverage.json as an object keyed by feature ID with target, implementation, test, verification and notes. Optional $files maps a tracked source path to target and implementation. Reviewers still need to check evidence. Static pattern matching cannot capture every dynamic registration, external plugin, inherited command, implicit default or exceptional path.",
]);
const roles = [
  "Terminal colors",
  "Web framework, sessions, ORM and management",
  "CORS",
  "Debug toolbar",
  "Query filtering",
  "HTMX handling",
  "Legacy tree compatibility",
  "Advisory locks",
  "Metrics",
  "Cache",
  "Terminal rendering",
  "Background jobs",
  "External storage",
  "Tables",
  "Tags",
  "Timezone fields",
  "REST API",
  "OpenAPI generation",
  "API browser assets",
  "RSS feeds",
  "WSGI server",
  "Template rendering",
  "JSON schema validation",
  "Rendered markup",
  "Documentation build",
  "Reference generation",
  "Python reference handler",
  "IP addresses and networks",
  "HTML sanitization",
  "Images",
  "PostgreSQL connection pool",
  "Documentation extensions",
  "YAML input and output",
  "Redis protocol",
  "HTTP requests",
  "Queue execution",
  "Social auth integration",
  "Identity providers",
  "Image derivatives",
  "GraphQL engine",
  "GraphQL ORM integration",
  "Rack elevation SVG",
  "Tabular data",
  "IANA timezone data",
  "Documentation build",
];
assert.equal(roles.length, python.direct.length);
const substitutes: Record<string, string> = {
  Django: "Fastify, @fastify/cookie, pg and TypeScript, partial",
  "django-filter": "TypeScript filters, partial",
  "django-pgware": "pg with advisory SQL where implemented",
  "django-redis": "redis client, partial",
  "django-tables2": "TypeScript UI, partial",
  djangorestframework: "Fastify routes and input validation, partial",
  "drf-spectacular": "Pinned static contract reference",
  gunicorn: "Node HTTP through Fastify, different server contract",
  jsonschema: "ajv with ajv-formats",
  netaddr: "ipaddr.js, partial",
  "psycopg[c,pool]": "pg",
  PyYAML: "yaml, loader behavior needs comparison",
  redis: "redis",
  requests: "Node fetch available, workflows unverified",
  tzdata: "Node ICU available, version unverified",
};
writeDoc("DEPENDENCIES", [
  "# Dependency evidence",
  "",
  "Generated with node tools/inventory.ts. [Package graph](docs/inventory/packages.json) includes both upstream JavaScript workspaces, " +
    yarn.length +
    " Yarn Classic lock entries, selectors, integrity, optional and required edges, pinned Python inputs, build requirements, optional groups, library test requirements and installed target manifest details. Unresolved Yarn child selectors " +
    unresolved.length +
    ". [Static import graph](docs/inventory/imports.jsonl) links code, templates and browser assets.",
  "",
  "## Runtime boundaries",
  "",
  "NetBox 4.7.7 declares Python 3.12–3.14, PostgreSQL 15+ and Redis 6.0+ in docs/installation/index.md. Gunicorn or uWSGI serves Django behind an HTTP proxy. A separate django-rq worker processes queues. Redis has separate cache and task settings including Sentinel options. Native Python builds rely on the psycopg C extension and PostgreSQL libraries. The Node build excludes Python.",
  "",
  "## Source Python packages",
  "",
  "Direct list from requirements.txt. Additional test pins are " +
    python.tests.join(", ") +
    ". The pyproject.toml file adds build, development and optional groups including LDAP, SAML, Sentry, Swift, S3, Git and proprietary opt-in plugins. The source does not lock transitive Python dependencies. Platform-specific Python resolution and license review remain outstanding. A dash means no equivalent has been established. Named substitutions describe roles only. See the feature matrix for evidence.",
  "",
  "| Upstream pin | Required behavior | Target component or disposition |",
  "|---|---|---|",
  ...python.direct.map((pin, i) =>
    row(pin, roles[i], substitutes[pin.split("==")[0]]),
  ),
  "",
  "## Upstream browser workspaces",
  "",
  "The netbox/project-static and netbox-graphiql manifest versions are " +
    frontend.map((p) => p.version).join(" and ") +
    ". The application version comes from netbox/release.yaml. The bundle.cjs script compiles TypeScript and Sass with esbuild and prepares GraphiQL assets. Static CSS reuse does not port event handlers or bundling. See [asset notices](public/licenses/README.txt).",
  "",
  "| Workspace | Package | Constraint | Usage |",
  "|---|---|---|---|",
  ...frontend.flatMap((pkg) =>
    dependencyGroups.flatMap((group) =>
      Object.entries(pkg[group] ?? {}).map(([name, value]) =>
        row(pkg.name, name, value, group),
      ),
    ),
  ),
  "",
  "## Target Node packages",
  "",
  "The authoritative target dependency graph is [pnpm-lock.yaml](pnpm-lock.yaml). Use pnpm install --frozen-lockfile with the declared Node and package manager versions. Installed version and declared license below come from local package manifests when present. This is independent of any vulnerability scan.",
  "",
  "| Package | Scope | Requested | Installed | Manifest license |",
  "|---|---|---|---|---|",
  ...targetDeps.map((d) =>
    row(d.name, d.group, d.range, d.installed, d.license),
  ),
  "",
  "## Attribution",
  "",
  "NetBox is Apache-2.0 with a DigitalOcean notice. Preserve LICENSE and NOTICE, original notices and modification history. The device type library declares CC0 1.0 in LICENSE.txt, copied to licenses/devicetype-library-CC0.txt. Third-party fonts, icons and styles have their own notices. Check all actual redistributions, trademarks, native dependencies and optional plugin rights before release.",
]);
