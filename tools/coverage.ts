// Reconcile the static feature inventory with implemented code and reviewed evidence.
// No route receives full credit merely for appearing in a schema.
import { readFileSync, writeFileSync } from "node:fs";
import { strict as assert } from "node:assert";
const read = (f: string) => readFileSync(f, "utf8");
const rows = read("docs/inventory/features.jsonl")
  .trim()
  .split("\n")
  .map((s) => JSON.parse(s));
const keys = new Set(rows.map((f) => f.id));
const catalog = JSON.parse(read("src/catalog.json"));
const mapping: Record<string, Record<string, unknown>> = {
  $files: {
    "netbox/utilities/secret_key.py": {
      target: "src/secret-key.ts",
      implementation: "IMPLEMENTED",
    },
    "netbox/generate_secret_key.py": {
      target: "src/generate_secret_key.ts",
      implementation: "IMPLEMENTED",
    },
  },
};
function progress(id: string, target: string, test = "", notes = "") {
  if (keys.has(id))
    mapping[id] = {
      target,
      implementation: "IN PROGRESS",
      test,
      verification: test ? "IN PROGRESS" : "NOT STARTED",
      notes,
    };
}
function implemented(
  id: string,
  target: string,
  test: string,
  notes: string,
  verified = false,
) {
  assert(keys.has(id));
  mapping[id] = {
    target,
    implementation: "IMPLEMENTED",
    test,
    verification: verified ? "VERIFIED" : "IN PROGRESS",
    notes,
  };
}
for (const c of catalog) {
  const [app] = c.path.split("/");
  progress("mount:api/" + app + "/", "src/api.ts");
  progress("mount:" + app + "/", "client/app.ts");
  progress(
    "api:" + c.path,
    "src/api.ts",
    "tests/cluster.ts",
    "Generic collection handler. Only a subset has live cases.",
  );
  progress(
    "model:" + app + "." + c.model,
    "src/catalog.json, src/inventory.ts",
    "tests/validate.test.ts",
    "Request constraints and some cross-record rules. Native table and model parity incomplete.",
  );
  progress(
    "search:" + app + "/" + c.model + "Index",
    "src/api.ts",
    "",
    "Unweighted global substring search.",
  );
  for (const op of rows) {
    if (!op.id.startsWith("rest:")) continue;
    const path = op.title.split(" ")[1];
    if (
      path === "/api/" + c.path + "/" ||
      path === "/api/" + c.path + "/{id}/"
    ) {
      progress(
        op.id,
        "src/api.ts, src/serialize.ts",
        "tests/serialize.test.ts",
        "Routed for JSON. Model-specific logic, alternate formats and authorization differ.",
      );
    }
  }
  for (const suffix of [
    "",
    "_add",
    "_edit",
    "_delete",
    "_bulk_delete",
    "_bulk_import",
    "_list",
  ]) {
    progress(
      "ui:" + app + "/" + c.model.toLowerCase() + suffix,
      suffix.includes("edit") ||
        suffix.includes("add") ||
        suffix.includes("import")
        ? "client/forms.ts"
        : "client/inventory.ts",
      "tests/ui.test.ts",
      "Shared browser components. No exact visual parity established.",
    );
  }
}
for (const key of [
  "TokenAuthentication",
  "TokenWritePermission",
  "TokenPermissions",
])
  progress(
    "auth:netbox/" + key,
    "src/auth.ts, src/api.ts",
    "tests/auth.test.ts",
    "Static operator and read-only tokens. Object-level rules are outstanding.",
  );
for (const key of ["api-authentication-check", "api-status", "api-root"])
  progress("route:netbox/" + key, "src/api.ts", "tools/differential.ts");
for (const key of ["home", "login", "logout", "search"])
  progress("ui:netbox/" + key, "client/app.ts, src/ui.ts", "tests/ui.test.ts");
for (const name of [
  "colorMode",
  "sidenav",
  "dashboard",
  "forms/submissionGuard",
  "forms/errors",
  "search",
  "buttons/selectAll",
  "buttons/reslug",
  "buttons/secretToggle",
  "hotkeys",
  "objectSelector",
]) {
  progress(
    "browser:src/" + name,
    "client/",
    "tests/ui.test.ts",
    "Client-side implementation, interaction parity unconfirmed.",
  );
}
for (const key of [
  "route:ipam/prefix-available-ips",
  "rest:ipam_prefixes_available_ips_create",
  "rest:ipam_prefixes_available_ips_list",
])
  progress(
    key,
    "src/api.ts, src/ipam.ts",
    "tests/inventory.test.ts, tests/cluster.ts",
    "Address allocation and listing, with remaining serializer differences.",
  );
progress(
  "pagination:netbox/NetBoxPagination",
  "src/pagination.ts",
  "tests/inventory.test.ts, tests/serialize.test.ts",
  "Defaults and cursor validation ported. Dynamic settings and DRF schema output differ.",
);
for (const key of ["version", "help", "setup"])
  progress(
    "command:netbox/" + key,
    "src/cli.ts",
    "tests/cli.test.ts",
    "Native package configuration, version and help differ.",
  );
implemented(
  "command:netbox/secret-key",
  "src/cli.ts, src/secret-key.ts",
  "tests/cli.test.ts",
  "Length, source alphabet, stdout, help and invalid arguments checked against upstream CLI tests.",
  true,
);
for (const kind of [
  "device-types",
  "module-types",
  "rack-types",
  "module-bay-types",
]) {
  implemented(
    "library:" + kind,
    "src/library, src/importer.ts, client/forms.ts",
    "tools/roundtrip.ts, tests/library.test.ts",
    "Every pinned YAML file passed isolated domain import and stable re-export. Cluster coverage is narrower. Image binaries excluded.",
  );
}
for (const op of rows) {
  if (
    /^rest:ipam_(asn_ranges_available_asns|vlan_groups_available_vlans|prefixes_available_prefixes|ip_ranges_available_ips)_(create|list)$/.test(
      op.id,
    )
  )
    progress(
      op.id,
      "src/api.ts, src/allocate.ts",
      "tests/allocate.test.ts",
      "Allocation and scoped validation with HTTP injection. Live comparisons outstanding.",
    );
}
for (const resource of [
  "core/object-types",
  "core/object-changes",
  "users/users",
  "dcim/cable-terminations",
  "dcim/connected-device",
]) {
  const target = resource.startsWith("dcim/")
    ? "src/topology.ts"
    : "src/core.ts";
  const tests = resource.startsWith("dcim/")
    ? "tests/topology.test.ts"
    : "tests/core.test.ts";
  progress(
    "api:" + resource,
    target,
    tests,
    "Read-only, limited to the native data model.",
  );
  for (const op of rows)
    if (
      op.id.startsWith("rest:") &&
      op.title.startsWith("GET /api/" + resource + "/")
    )
      progress(
        op.id,
        target,
        tests,
        "Native read-only implementation. IDs, filters and serialized fields differ.",
      );
}
for (const route of [
  "asnrange-available-asns",
  "iprange-available-ips",
  "prefix-available-prefixes",
  "vlangroup-available-vlans",
])
  progress(
    "route:ipam/" + route,
    "src/allocate.ts",
    "tests/allocate-http.test.ts",
    "Allocation via scoped inventory transactions.",
  );
for (const name of [
  "BANNER_BOTTOM",
  "BANNER_TOP",
  "BANNER_LOGIN",
  "ENFORCE_GLOBAL_UNIQUE",
  "LOGIN_TIMEOUT",
  "MAINTENANCE_MODE",
  "MAX_PAGE_SIZE",
  "PAGINATE_COUNT",
  "TIME_ZONE",
])
  progress(
    "setting:" + name,
    "src/settings.ts, src/main.ts, client/settings.ts",
    "tests/settings.test.ts, tests/cluster.ts",
    "Operator setting with native validation and persistence. See docs/SETTINGS.md for scope.",
  );
const reviewed: Record<string, Record<string, unknown>> = JSON.parse(
  read("docs/reviewed.json"),
);
for (const [id, item] of Object.entries(reviewed)) {
  assert(keys.has(id), id);
  mapping[id] = { ...mapping[id], ...item };
}
writeFileSync("docs/coverage.json", JSON.stringify(mapping, null, 2) + "\n");
console.log("Recorded", Object.keys(mapping).length - 1, "feature mappings");
