import {
  repositoryApi,
  definition as repositoryItem,
} from "./library/routes.ts";
import { siteMap } from "./site-map.ts";
import { hostname } from "node:os";
import type { Pool } from "pg";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  ApiError,
  catalog,
  type Data,
  invalid,
  object,
  positiveId,
  resource,
} from "./catalog.ts";
import { transact } from "./database.ts";
import {
  definitions,
  exportDefinition,
  importDefinitions,
} from "./importer.ts";
import type { LibraryKind } from "./library/index.ts";
import { availableIPs, parseAddress } from "./ipam.ts";
import { allocate } from "./allocate.ts";
import { display, list, serialize } from "./serialize.ts";
import { openapi } from "./openapi.ts";
import { policy } from "./request-policy.ts";
import { type Actor, principals, objectTypes, changes } from "./core.ts";
import { topology } from "./topology.ts";
import { trace } from "./trace.ts";
import { ipMap } from "./ip-map.ts";
import { version } from "./version.ts";
import { dashboardSettings } from "./dashboards.ts";
import { browseLibrary } from "./library/browse.ts";

const kinds = [
  "device-types",
  "module-types",
  "module-bay-types",
  "rack-types",
];
// Computed resources do not own inventory tables. Keep them out of generic
// writes, but include their actual endpoints in each discovery document.
const computed = [
  "core/object-types",
  "core/object-changes",
  "users/users",
  "dcim/connected-device",
  "dcim/cable-terminations",
  "ipam/map",
  "dcim/site-map",
];
const directories = [...catalog.map((r) => r.path), ...computed];
const applications = [
  ...new Set([...directories.map((path) => path.split("/")[0]), "plugins"]),
].sort();
const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const allocationActions = new Map([
  ["ipam/asn-ranges", "available-asns"],
  ["ipam/vlan-groups", "available-vlans"],
  ["ipam/prefixes", "available-prefixes"],
  ["ipam/ip-ranges", "available-ips"],
]);
const notFound = () => new ApiError(404, { detail: "Not found." });
function limit(url: URL) {
  const s = url.searchParams.get("limit");
  const { MAX_PAGE_SIZE, PAGINATE_COUNT } = policy();
  return s && /^\d+$/.test(s)
    ? Math.min(MAX_PAGE_SIZE, Number(s) || MAX_PAGE_SIZE)
    : PAGINATE_COUNT;
}
function items(body: unknown) {
  const rows = Array.isArray(body) ? body : [body];
  if (!rows.length || rows.length > 1000 || !rows.every(object))
    invalid("non_field_errors", "Expected between one and 1000 objects.");
  return rows as Data[];
}
export async function api(
  pool: Pool,
  user: Actor,
  request: FastifyRequest,
  reply: FastifyReply,
  url: URL,
) {
  const method = request.method === "HEAD" ? "GET" : request.method;
  const body = request.body;
  const get = method === "GET";
  const write = !get && method !== "OPTIONS";
  const denied = () =>
    new ApiError(405, { detail: 'Method "' + method + '" not allowed.' });
  if (!methods.has(method)) throw denied();
  if (write && !user.write)
    throw new ApiError(403, {
      detail: "This token does not permit write operations.",
    });
  const directory = url.pathname.slice(5, -1);
  const base = url.origin + "/api/";
  const [app, collection, pk, action, ...extra] = directory.split("/");
  const run = <T>(fn: Parameters<typeof transact<T>>[3], dry = false) =>
    transact(pool, user.username, write, fn, dry);
  if (directory === "extras/dashboard")
    return dashboardSettings(pool, user, method, body);
  if (url.pathname.startsWith("/api/library/repositories/"))
    return repositoryApi(pool, url, method, body, reply);
  if (app === "library") {
    if (!get) throw denied();
    return browseLibrary(url);
  }
  if (get) {
    if (directory === "schema") return openapi(url.origin);
    if (!directory)
      return Object.fromEntries(
        [...applications, "status"].sort().map((k) => [k, base + k + "/"]),
      );
    if (directory === "status")
      return {
        hostname: hostname(),
        "node-version": process.version,
        "infralynx-version": version,
        "source-version": "4.7.7",
        installed_apps: applications,
      };
    if (directory === "auth/check")
      return { username: user.username, write: user.write };
    if (directory === "authentication-check")
      return principals(
        pool,
        url,
        user,
        user.principalId ?? (user.write ? 1 : 2),
      );
    if (directory === "catalog") return catalog;
    if (directory === "search") {
      const q = url.searchParams.get("q")?.trim().toLowerCase();
      return run((inv) => {
        const results: Data[] = [];
        if (q)
          for (const r of catalog)
            for (const row of inv.all(r.path)) {
              if (
                [
                  display(row),
                  row.data.slug,
                  row.data.description,
                  row.data.serial,
                  row.data.asset_tag,
                ].some((s) => s && String(s).toLowerCase().includes(q))
              ) {
                results.push({
                  path: r.path,
                  id: row.id,
                  display: display(row),
                  display_url: url.origin + "/" + r.path + "/" + row.id + "/",
                });
                if (results.length >= limit(url)) return { results };
              }
            }
        return { results };
      });
    }
    if (!collection && applications.includes(app))
      return Object.fromEntries(
        directories
          .filter((path) => path.startsWith(app + "/"))
          .map((path) => [path.split("/")[1], base + path + "/"]),
      );
  }
  if (extra.length || !collection) throw notFound();
  const path = app + "/" + collection;
  if (computed.includes(path)) {
    if (
      action ||
      (pk && !/^[1-9]\d*$/.test(pk)) ||
      (pk &&
        (path === "dcim/connected-device" ||
          path === "ipam/map" ||
          path === "dcim/site-map"))
    )
      throw notFound();
    if (method === "OPTIONS") return { name: collection, actions: {} };
    if (!get) throw denied();
    const key = pk ? positiveId(pk) : undefined;
    if (path === "core/object-types") return objectTypes(url, key);
    if (path === "core/object-changes") return changes(pool, url, user, key);
    if (path === "users/users") return principals(pool, url, user, key);
    if (path === "dcim/site-map") return run(siteMap);
    if (path === "ipam/map") return run((inv) => ipMap(inv, url));
    return run((inv) => topology(inv, url));
  }
  const r = resource(path);
  if (method === "OPTIONS")
    return { name: r.name, actions: user.write ? { POST: r.fields } : {} };
  const library = app === "dcim" && kinds.includes(collection);
  if (pk === "import" && library && !action) {
    if (method !== "POST") throw denied();
    if (
      !object(body) ||
      typeof body.yaml !== "string" ||
      Buffer.byteLength(body.yaml) > 2097152
    )
      invalid("yaml", "Provide up to 2 MiB of YAML.");
    if (typeof body.dry_run !== "boolean")
      invalid("dry_run", "Specify true to preview or false to import.");
    const kind = collection as LibraryKind;
    // Older automation can still send the original native-format identifier.
    const native = body.format === "infralynx" || body.format === "netbox";
    const records = definitions(body.yaml, kind, native);
    const dry = body.dry_run;
    let linked: Awaited<ReturnType<typeof repositoryItem>> | undefined;
    if (body.repository_definition !== undefined) {
      if (
        kind !== "device-types" ||
        native ||
        typeof body.repository_definition !== "number" ||
        !Number.isSafeInteger(body.repository_definition) ||
        body.repository_definition < 1
      )
        invalid(
          "repository_definition",
          "Select a valid device type definition.",
        );
      linked = await repositoryItem(pool, body.repository_definition);
      if (linked.yaml !== body.yaml)
        invalid(
          "repository_definition",
          "The selected library definition has changed. Preview it again.",
        );
    }
    const results = await run((inv) => {
      const result = importDefinitions(inv, records, kind);
      if (linked) {
        const row = inv.get(path, result[0].id);
        row.metadata.repository = {
          id: linked.id,
          front: linked.front,
          rear: linked.rear,
        };
      }
      return result;
    }, dry);
    reply.code(dry ? 200 : 201);
    return { dry_run: dry, count: results.length, results };
  }
  if (pk && !/^[1-9]\d*$/.test(pk)) throw notFound();
  const id = pk ? positiveId(pk) : undefined;
  if (id && (action === "trace" || action === "paths")) {
    if (!get) throw denied();
    const result = await run((inv) => trace(inv, url));
    if (typeof result === "string") reply.type("image/svg+xml");
    return result;
  }
  if (action === "export" && library && id && get) {
    reply
      .type("application/yaml; charset=utf-8")
      .header(
        "Content-Disposition",
        'attachment; filename="' + collection + "-" + id + '.yaml"',
      );
    return run((inv) => exportDefinition(inv, inv.get(path, id)));
  }
  if (path === "ipam/prefixes" && id && action === "available-ips") {
    if (!get && method !== "POST") throw denied();
    const result = await run((inv) => {
      const prefix = inv.get(path, id);
      const requests = get ? [] : items(body);
      const addresses = availableIPs(
        prefix.data,
        inv.all("ipam/ip-addresses").map((x) => x.data),
        inv.all("ipam/ip-ranges").map((x) => x.data),
        get ? limit(url) : requests.length,
      );
      const p = parseAddress(prefix.data.prefix, "prefix");
      if (get)
        return addresses.map((address) => ({
          family: p.family,
          address,
          vrf: serialize(inv, prefix, url).vrf ?? null,
        }));
      if (requests.length > addresses.length)
        throw new ApiError(409, {
          detail: "Insufficient resources are available to satisfy the request",
        });
      const result = requests.map((v, i) => {
        const mask = v.prefix_length ?? p.mask;
        if (Number(mask) < p.mask)
          invalid(
            "prefix_length",
            "Prefix length must be greater than or equal to the parent mask length (" +
              p.mask +
              ")",
          );
        if (
          !Number.isInteger(mask) ||
          Number(mask) < 1 ||
          Number(mask) > p.bits
        )
          invalid("prefix_length", "Invalid prefix length.");
        return serialize(
          inv,
          inv.save("ipam/ip-addresses", {
            ...v,
            address: addresses[i].split("/")[0] + "/" + mask,
            vrf: prefix.data.vrf,
          }),
          url,
        );
      });
      return Array.isArray(body) ? result : result[0];
    });
    if (!get) reply.code(201);
    return result;
  }
  if (id && action && allocationActions.get(path) === action) {
    if (!get && method !== "POST") throw denied();
    const requests = get ? undefined : items(body);
    const result = await run((inv) =>
      allocate(inv, inv.get(path, id), action, requests, url),
    );
    if (!get) reply.code(201);
    return get || Array.isArray(body) ? result : result[0];
  }
  if (action) throw notFound();
  if (get)
    return run((inv) =>
      id ? serialize(inv, inv.get(path, id), url) : list(inv, r, url),
    );
  if (method === "POST" && id) throw denied();
  if (method !== "POST" && !id && !Array.isArray(body))
    invalid("non_field_errors", "Expected a list of items.");
  if (id && Array.isArray(body))
    invalid("non_field_errors", "Expected a dictionary of items.");
  if (method === "DELETE") {
    await run((inv) => {
      const ids = id ? [id] : items(body).map((v) => positiveId(v.id));
      for (const key of ids) inv.remove(path, key);
    });
    return reply.code(204).send();
  }
  const results = await run((inv) => {
    const rows = items(body).map((v) =>
      inv.save(
        path,
        v,
        method === "POST" ? undefined : (id ?? positiveId(v.id)),
        method === "PATCH",
      ),
    );
    return rows.map((row) => serialize(inv, row, url));
  });
  if (method === "POST") {
    reply.code(201);
    if (!Array.isArray(body) && results[0].url)
      reply.header("location", String(results[0].url));
  }
  return Array.isArray(body) ? results : results[0];
}
