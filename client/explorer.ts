import {
  $,
  branchHeaders,
  button,
  h,
  icon,
  mount,
  request,
  screen,
  submit,
} from "./common.js";
import type { Data } from "./types.js";

export const explorerPath = "/api/schema/swagger-ui/";
const methods = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
] as const;
type Method = (typeof methods)[number];
interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: Data;
}
interface Operation {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: Parameter[];
  requestBody?: Data;
  responses: Record<string, Data>;
}
type PathItem = Partial<Record<Method, Operation>> & {
  parameters?: Parameter[];
};
interface OpenApi {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, PathItem>;
  components?: Record<string, Record<string, unknown>>;
}
interface Entry {
  path: string;
  method: Method;
  operation: Operation;
  parameters: Parameter[];
  keywords: string;
}
const badge = (method: Method) => {
  const color = {
    get: "blue",
    post: "green",
    put: "orange",
    patch: "cyan",
    delete: "red",
    head: "secondary",
    options: "secondary",
    trace: "secondary",
  }[method];
  return h`<span class="badge text-bg-${color}">${method.toUpperCase()}</span>`;
};

function indexOperations(spec: OpenApi) {
  const entries: Entry[] = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const method of methods) {
      const operation = item[method];
      if (!operation) continue;
      const parameters = new Map<string, Parameter>();
      for (const parameter of [
        ...(item.parameters ?? []),
        ...(operation.parameters ?? []),
      ]) {
        if (parameter.name)
          parameters.set(parameter.in + "/" + parameter.name, parameter);
      }
      const keywords = [
        method,
        path,
        operation.operationId,
        operation.summary,
        operation.description,
        ...(operation.tags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      entries.push({
        path,
        method,
        operation,
        parameters: [...parameters.values()],
        keywords,
      });
    }
  }
  return entries;
}

// Only expand local JSON pointers, once per definition, including cycles.
function definitions(spec: OpenApi, entry: Entry) {
  const found = new Map<string, unknown>();
  function collect(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (
      "$ref" in value &&
      typeof value.$ref === "string" &&
      !found.has(value.$ref)
    ) {
      const match = /^#\/components\/([\w-]+)\/([\w.-]+)$/.exec(value.$ref);
      if (match) {
        const group = spec.components?.[match[1]];
        if (group && Object.hasOwn(group, match[2])) {
          const data = group[match[2]];
          found.set(value.$ref, data);
          collect(data);
        }
      }
    }
    for (const child of Object.values(value)) collect(child);
  }
  collect([entry.parameters, entry.operation]);
  return found;
}

const json = (data: unknown) =>
  h`<pre class="p-2 bg-body-tertiary rounded text-break text-wrap font-monospace" style="white-space: pre-wrap !important">${JSON.stringify(data, null, 2)}</pre>`;
const template = /^\/api\/(?:(?:[\w-]+|\{[A-Za-z_]\w*\})\/)*$/;
const pathField = /\{([A-Za-z_]\w*)\}/g;
function liveRequest(entry: Entry) {
  if (
    entry.method !== "get" ||
    !template.test(entry.path) ||
    entry.path === explorerPath
  )
    return "";
  const fields = Array.from(
    entry.path.matchAll(pathField),
    (match) => match[1],
  );
  const query = entry.parameters.filter((p) => p.in === "query");
  return h`<form id="try-get" class="card border-primary mb-3">
    <div class="card-body"><h3>Try this GET request</h3>
      <div class="row g-2">
        ${fields.map(
          (
            name,
            i,
          ) => h`<label class="col-sm-6 col-xl-4 form-label">${name} (path)
          <input type="text" class="form-control mt-1" required pattern="[A-Za-z0-9_\\-]+" name="path-${i}" data-path="${name}">
        </label>`,
        )}
        ${query.map(
          (
            param,
            i,
          ) => h`<label class="col-sm-6 col-xl-4 form-label">${param.name}
          <input type="text" class="form-control mt-1" name="query-${i}" data-query="${param.name}" ${param.required ? h`required` : ""} placeholder="${param.schema?.type ?? "optional"}">
        </label>`,
        )}
      </div>
      <button type="submit" class="btn btn-primary mt-2">${icon("play")} Send GET</button>
      <div role="status" id="get-response" class="mt-2"></div>
    </div>
  </form>`;
}

function bindRequest(entry: Entry) {
  const form = document.querySelector<HTMLFormElement>("#try-get");
  if (!form || entry.method !== "get" || !template.test(entry.path)) return;
  const output = $("#get-response");
  form.onsubmit = (event) => {
    event.preventDefault();
    return submit(form, async () => {
      const values = new Map<string, string>();
      for (const input of form.querySelectorAll<HTMLInputElement>(
        "input[data-path]",
      )) {
        const value = input.value.trim();
        if (!/^[\w-]+$/.test(value)) throw new Error("Invalid path parameter.");
        values.set(input.dataset.path ?? "", value);
      }
      const path = entry.path.replace(
        pathField,
        (_, name: string) => values.get(name) ?? "",
      );
      if (!/^\/api\/(?:[\w-]+\/)*$/.test(path) || path === explorerPath)
        throw new Error("Invalid API path.");
      const query = new URLSearchParams();
      for (const input of form.querySelectorAll<HTMLInputElement>(
        "input[data-query]",
      )) {
        const name = input.dataset.query;
        if (name && input.value) query.append(name, input.value);
      }
      const target = path + (query.size ? "?" + query : "");
      output.textContent = "Loading…";
      try {
        const response = await fetch(target, {
          method: "GET",
          headers: branchHeaders(target),
          credentials: "same-origin",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(30000),
        });
        const text = await response.text();
        let data: unknown = text;
        if (response.headers.get("content-type")?.includes("json") && text)
          data = JSON.parse(text);
        mount(
          output,
          h`<strong class="text-${response.ok ? "success" : "danger"}">HTTP ${response.status}</strong>
          <code class="text-break">${target}</code>
          ${typeof data === "string" ? h`<pre class="mt-2 text-break">${data}</pre>` : json(data)}`,
        );
      } catch (error) {
        output.textContent =
          error instanceof Error ? error.message : "Request failed.";
      }
    });
  };
}

function describe(spec: OpenApi, entry: Entry) {
  const { operation, parameters } = entry;
  const models = definitions(spec, entry);
  mount(
    $("#operation"),
    h`<div class="card">
    <div class="card-header d-block">
      <h2 class="card-title text-break mb-1">${badge(entry.method)} <code>${entry.path}</code></h2>
      <span class="text-secondary text-break">${operation.summary || operation.operationId}</span>
    </div>
    <div class="card-body">
      ${operation.description ? h`<p class="text-break">${operation.description}</p>` : ""}
      ${liveRequest(entry)}
      ${parameters.length ? h`<details class="mb-3"><summary class="fw-bold">Parameters (${parameters.length})</summary>${json(parameters)}</details>` : ""}
      ${operation.requestBody ? h`<details class="mb-3" open><summary class="fw-bold">Request body</summary>${json(operation.requestBody)}</details>` : ""}
      <h3>Responses</h3>
      ${Object.entries(operation.responses ?? {}).map(
        ([code, body]) => h`<details class="mb-2">
        <summary class="text-break"><strong>${code}</strong> ${body.description}</summary>${json(body)}
      </details>`,
      )}
      ${
        models.size
          ? h`<h3 class="mt-4">Referenced definitions</h3>${[...models].map(
              ([ref, data]) => h`<details class="mb-2">
        <summary class="text-break">${ref}</summary>${json(data)}</details>`,
            )}`
          : ""
      }
    </div>
  </div>`,
  );
  bindRequest(entry);
}

export async function explorer() {
  const spec = await request<OpenApi>("/api/schema/");
  const entries = indexOperations(spec);
  screen(
    "REST API explorer",
    h`<div class="row g-3">
    <section class="col-12 col-lg-5 col-xl-4" aria-label="Operations">
      <div class="card">
        <div class="card-body">
          <label for="operation-search" class="form-label">Search operations</label>
          <input type="search" class="form-control mb-2" id="operation-search" placeholder="Method, path, or operation">
          <div class="d-flex align-items-center flex-wrap gap-2 small">
            <span id="operation-count" role="status" class="text-muted me-auto"></span>
            <a href="#operation" id="skip-to-operation">Skip to details</a>
          </div>
        </div>
        <div id="operations" class="list-group list-group-flush overflow-auto" style="max-height: min(54vh, 44rem)"></div>
      </div>
    </section>
    <section id="operation" class="col-12 col-lg-7 col-xl-8" aria-label="Operation details" tabindex="-1"></section>
  </div>`,
    {
      subtitle: h`<span class="text-secondary">Infralynx ${spec.info.version} · OpenAPI ${spec.openapi}</span>`,
      controls: button(
        "/api/schema/",
        "outline-primary",
        "code-json",
        "OpenAPI JSON",
      ),
    },
  );
  const search = $<HTMLInputElement>("#operation-search");
  const list = $("#operations");
  $("#skip-to-operation").onclick = (event) => {
    event.preventDefault();
    $("#operation").focus();
  };
  function refresh() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const filtered = entries.filter((e) =>
      terms.every((term) => e.keywords.includes(term)),
    );
    $("#operation-count").textContent =
      `${filtered.length} of ${entries.length} operations`;
    mount(
      list,
      filtered.map(
        (
          entry,
          i,
        ) => h`<button class="list-group-item list-group-item-action text-start text-break" type="button" aria-controls="operation" aria-pressed="${i === 0}">
      ${badge(entry.method)} <span class="font-monospace">${entry.path}</span>
    </button>`,
      ),
    );
    const buttons = [...list.querySelectorAll("button")];
    const select = (i: number) => {
      buttons.forEach((btn, index) => {
        btn.setAttribute("aria-pressed", String(index === i));
        btn.classList.toggle("active", index === i);
      });
      describe(spec, filtered[i]);
    };
    buttons.forEach((btn, i) => {
      btn.onclick = (event) => {
        select(i);
        if (event.detail === 0) $("#operation").focus();
      };
    });
    list.scrollTop = 0;
    if (filtered.length) select(0);
    else
      mount(
        $("#operation"),
        h`<p class="text-secondary">No matching operations.</p>`,
      );
  }
  search.oninput = refresh;
  refresh();
}
