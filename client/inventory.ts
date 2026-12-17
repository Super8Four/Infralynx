import { siteLink } from "./site-map.js";
import type {
  Control,
  Data,
  ListResult,
  Resource,
  Row,
  User,
} from "./types.js";
import {
  $,
  api,
  bindTabs,
  branchHeaders,
  button,
  deviceTypes,
  libraryPaths,
  display,
  fieldValue,
  getPref,
  h,
  icon,
  mount,
  notify,
  oneTab,
  page,
  request,
  screen,
  setPref,
  singular,
  submit,
  tabs,
  title,
} from "./common.js";
import { bookmark } from "./dashboard.js";
import {
  bindFields,
  fieldRow,
  readValue,
  writable,
  findControl,
  isData,
} from "./fields.js";
import { columns } from "./meta.js";
import { timestamp, type Preferences } from "./settings.js";

const hidden = ["url", "display_url", "display"];
const labels: Record<string, string> = {
  u_height: "Height (U)",
  is_full_depth: "Full Depth",
  device_count: "Devices",
  devicetype_count: "Device Types",
  moduletype_count: "Module Types",
  racktype_count: "Rack Types",
  inventoryitem_count: "Inventory Items",
  platform_count: "Platforms",
};
function caption(resource: Resource, key: string) {
  if (key === "model" && resource.path === deviceTypes) return "Device Type";
  return labels[key] || title(key);
}
function href(
  query: URLSearchParams,
  changes: Record<string, string | number | null>,
) {
  const next = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) {
    if (value === "" || value === null) next.delete(key);
    else next.set(key, String(value));
  }
  return "?" + next;
}
function pagination(
  query: URLSearchParams,
  count: number,
  limit: number,
  offset: number,
  size: number,
  limits: number[],
) {
  const total = Math.ceil(count / limit);
  const current = Math.floor(offset / limit) + 1;
  function link(
    p: number,
    text: number | ReturnType<typeof icon>,
    label: string,
  ) {
    return h`<li class="page-item ${p === current ? "active" : ""}"><a href="${href(query, { page: p })}" class="page-link" aria-label="${label}" aria-current="${p === current ? "page" : "false"}">${text}</a></li>`;
  }
  const numbers: ReturnType<typeof h>[] = [];
  let previous = 0;
  for (const p of new Set([
    1,
    current - 2,
    current - 1,
    current,
    current + 1,
    current + 2,
    total,
  ])) {
    if (p <= previous || p > total) continue;
    if (p > previous + 1)
      numbers.push(
        h`<li class="page-item disabled"><span class="page-link">…</span></li>`,
      );
    numbers.push(link(p, p, "Page " + p));
    previous = p;
  }
  return h`<div class="d-flex justify-content-between align-items-center border-top p-2 gap-2 flex-wrap">
    ${
      total > 1
        ? h`<nav aria-label="Page selection"><ul class="pagination mb-0">
      ${current > 1 ? link(current - 1, icon("chevron-left"), "Previous page") : ""}
      ${numbers}
      ${current < total ? link(current + 1, icon("chevron-right"), "Next page") : ""}
    </ul></nav>`
        : ""
    }
    <small class="text-end text-muted">Showing ${size ? offset + 1 : 0}-${size ? offset + size : 0} of ${count}</small>
    <label class="d-flex align-items-center gap-2 mb-0 text-nowrap">Per Page
      <select class="form-select form-select-sm" name="per_page">${limits.map((n) => h`<option ${n === limit ? h`selected` : ""}>${n}</option>`)}</select>
    </label>
  </div>`;
}

function cell(
  resource: Resource,
  row: Row,
  key: string,
  prefs: Preferences,
  linked = false,
) {
  const value = row[key];
  const field = resource.fields[key];
  if (
    typeof value === "string" &&
    value &&
    (field.format === "date" || field.format === "date-time")
  )
    return timestamp(value, prefs);
  if (linked)
    return typeof value === "object" ||
      typeof value === "boolean" ||
      value === ""
      ? display(row)
      : (value ?? display(row));
  return fieldValue(value, field);
}
function table(
  resource: Resource,
  user: User,
  query: URLSearchParams,
  rows: Row[],
  keys: string[],
  prefs: Preferences,
) {
  const sort = query.get("sort") || "";
  const base = page(resource.path);
  const label =
    ["name", "model", "address", "prefix", "vid", "cid", "asn", "id"].find(
      (k) => keys.includes(k),
    ) ||
    keys.find((k) => !resource.fields[k].relation) ||
    keys[0];
  return h`<table class="table table-hover object-list text-nowrap">
    <thead><tr>
      ${user.write ? h`<th><input class="form-check-input" type="checkbox" id="toggle" aria-label="Select this page"></th>` : ""}
      ${keys.map((key) => {
        const dir = sort === key ? "asc" : sort === "-" + key ? "desc" : "";
        const text = caption(resource, key);
        if (["array", "object"].includes(resource.fields[key].type))
          return h`<th>${text}</th>`;
        return h`<th class="orderable ${dir}" aria-sort="${dir === "asc" ? "ascending" : dir ? "descending" : "none"}">
          ${dir ? h`<div class="float-end"><a href="${href(query, { sort: null })}" class="text-danger" aria-label="Clear ordering">${icon("close")}</a></div>` : ""}
          <a href="${href(query, { sort: dir === "asc" ? "-" + key : key, page: null })}">${text}</a>
        </th>`;
      })}
      ${user.write ? h`<th><span class="visually-hidden">Actions</span></th>` : ""}
    </tr></thead><tbody>
    ${
      rows.length
        ? rows.map(
            (row) => h`<tr>
      ${user.write ? h`<td><input class="form-check-input" type="checkbox" name="pk" value="${row.id}" aria-label="Select ${display(row)}"></td>` : ""}
      ${keys.map(
        (key) =>
          h`<td>${
            key === label
              ? h`<a href="${base}${row.id}/">${cell(resource, row, key, prefs, true)}</a>`
              : cell(resource, row, key, prefs)
          }</td>`,
      )}
      ${
        user.write
          ? h`<td class="text-end">
        <a href="${base}${row.id}/edit/" class="btn btn-sm btn-outline-warning" title="Edit" aria-label="Edit ${display(row)}">${icon("pencil")}</a>
      </td>`
          : ""
      }
    </tr>`,
          )
        : h`<tr><td colspan="${keys.length + (user.write ? 2 : 0)}" class="text-center text-muted">— No ${resource.name.toLowerCase()} found —</td></tr>`
    }
    </tbody>
  </table>`;
}

function configure(
  resource: Resource,
  key: string,
  defaults: string[],
  all: string[],
  onChange: (keys: string[]) => void,
) {
  const dialog = $<HTMLDialogElement>("#configure");
  $("#configure-open").onclick = () => dialog.showModal();
  $("#reset-columns").onclick = () => {
    for (const box of dialog.querySelectorAll("input"))
      box.checked = defaults.includes(box.value);
  };
  findControl<HTMLFormElement>(dialog, "form").onsubmit = (event) => {
    if (event.submitter?.getAttribute("value") === "cancel") return;
    const keys = [...dialog.querySelectorAll<HTMLInputElement>("input:checked")]
      .map((c) => c.value)
      .filter((k) => all.includes(k));
    if (!keys.length) {
      event.preventDefault();
      findControl(dialog, "[role=status]").textContent =
        `Choose at least one column for ${resource.name}.`;
      return;
    }
    setPref(key, keys);
    onChange(keys);
  };
}

function bindSelection(resource: Resource) {
  const checkboxes = [
    ...document.querySelectorAll<HTMLInputElement>("input[name=pk]"),
  ];
  const toggle = $<HTMLInputElement>("#toggle");
  const action = $<HTMLButtonElement>("#delete-selection");
  const selected = () => checkboxes.filter((c) => c.checked);
  function update() {
    const count = selected().length;
    toggle.checked = Boolean(count) && count === checkboxes.length;
    toggle.indeterminate = count > 0 && count < checkboxes.length;
    action.hidden = !count;
    findControl(action, "span").textContent = String(count);
  }
  toggle.onchange = () => {
    for (const box of checkboxes) box.checked = toggle.checked;
    update();
  };
  for (const box of checkboxes) box.onchange = update;
  action.onclick = async () => {
    const ids = selected().map((box) => ({ id: Number(box.value) }));
    if (
      !ids.length ||
      !window.confirm(
        `Delete ${ids.length} selected ${resource.name.toLowerCase()}?`,
      )
    )
      return;
    action.disabled = true;
    try {
      await request(api(resource.path), "DELETE", ids);
      location.assign(page(resource.path));
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
      action.disabled = false;
    }
  };
}
export function csvCell(value: unknown) {
  let text = String(value ?? "");
  if (typeof value === "object" && value !== null) text = JSON.stringify(value);
  // Prevent spreadsheet evaluation of text that looks like a formula.
  if (typeof value !== "number" && /^(?:\s*[=+@-]|[\t\r\n])/.test(text))
    text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
async function exportCsv(
  resource: Resource,
  query: URLSearchParams,
  keys: string[],
) {
  const control = $<HTMLButtonElement>("#export");
  control.disabled = true;
  try {
    const chunks = [keys.map(csvCell).join(",") + "\r\n"];
    const params = new URLSearchParams(query);
    params.set("limit", "500");
    let offset = 0;
    while (true) {
      params.set("offset", String(offset));
      const { results, next } = await request<ListResult>(
        api(resource.path) + "?" + params,
      );
      for (const row of results)
        chunks.push(keys.map((key) => csvCell(row[key])).join(",") + "\r\n");
      if (!next || !results.length) break;
      offset += results.length;
    }
    const link = document.createElement("a");
    link.download = resource.path.split("/").at(-1) + ".csv";
    link.href = URL.createObjectURL(
      new Blob(chunks, { type: "text/csv;charset=utf-8" }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error));
  } finally {
    control.disabled = false;
  }
}

export async function list(
  resource: Resource,
  user: User,
  prefs: Preferences = {},
) {
  const { path, name, fields } = resource;
  const base = page(path);
  const query = new URLSearchParams(location.search);
  const maximum = prefs.MAX_PAGE_SIZE ?? 1000;
  const defaultSize = Math.min(prefs.PAGINATE_COUNT ?? 50, maximum);
  const limits = [
    ...new Set([25, 50, 100, 250, 500, 1000, defaultSize, maximum]),
  ]
    .filter((value) => value <= maximum)
    .sort((a, b) => a - b);
  const requested = Number(query.get("per_page"));
  const limit = limits.includes(requested) ? requested : defaultSize;
  const all = Object.keys(fields).filter((k) => !hidden.includes(k));
  const standard = (columns[path] || []).filter((k) => all.includes(k));
  const defaults = standard.length ? standard : all.slice(0, 6);
  const pref = `infralynx:columns:${user.username}:${path}`;
  const stored = getPref<unknown[]>(pref, []);
  let keys: string[] = Array.isArray(stored)
    ? stored.filter(
        (k): k is string => typeof k === "string" && all.includes(k),
      )
    : [];
  if (!keys.length) keys = defaults;
  const filters = writable(resource).filter(
    ([, f]) => !["array", "object"].includes(f.type),
  );
  const initial: Data = {};
  for (const [key, field] of filters) {
    const value = query.get(field.relation ? key + "_id" : key);
    if (value) initial[key] = value;
  }
  const controls = [
    user.write ? button(base + "add/", "primary", "plus-thick", "Add") : "",
    user.write ? button(base + "import/", "cyan", "upload", "Import") : "",
    h`<button type="button" class="btn btn-purple" id="export">${icon("download")} Export</button>`,
  ];
  screen(
    title(name),
    h`
    <div id="object-list" role="tabpanel" aria-labelledby="object-list-tab">
      <div id="object-list-status" class="visually-hidden" role="status" aria-live="polite"></div>
      <div class="row mb-3 g-2" id="results">
        <div class="col-auto d-print-none">
          <label for="quicksearch" class="visually-hidden">Quick search</label>
          <div class="input-group input-group-flat me-2 quicksearch">
            <input type="search" id="quicksearch" class="form-control" placeholder="Quick search" value="${query.get("q")}">
            <button type="button" id="quicksearch_clear" class="input-group-text py-1 text-secondary" aria-label="Clear quick search">${icon("close-circle")}</button>
          </div>
        </div>
        <div class="col-auto ms-auto d-print-none">
          <button type="button" id="configure-open" class="btn">${icon("cog")} Configure Table</button>
        </div>
      </div>
      <div class="card"><div class="htmx-container table-responsive" id="object_list" aria-busy="true">
        <div class="p-3" role="status">Loading…</div>
      </div></div>
      <button class="btn btn-danger" type="button" id="delete-selection" hidden>${icon("trash-can-outline")} Delete Selected (<span>0</span>)</button>
    </div>
    <div id="filters-form" role="tabpanel" aria-labelledby="filters-form-tab" hidden>
      <form id="filters" class="object-edit mt-3">
        ${filters.map(([key, field]) => fieldRow(resource, key, field, initial, true))}
        <div class="text-end"><a href="${base}" class="btn btn-outline-secondary">Reset</a>
          <button type="submit" class="btn btn-primary">Apply</button></div>
      </form>
    </div>
    <dialog id="configure" aria-labelledby="configure-title" class="card p-0">
      <form method="dialog">
        <h2 class="card-header" id="configure-title">Configure Table</h2>
        <div class="card-body overflow-auto">
          ${[...keys, ...all.filter((k) => !keys.includes(k))].map(
            (key) => h`<label class="form-check">
            <input class="form-check-input" type="checkbox" value="${key}" ${keys.includes(key) ? h`checked` : ""}>
            <span class="form-check-label">${caption(resource, key)}</span></label>`,
          )}
          <span role="status" class="text-danger"></span>
        </div>
        <div class="card-footer btn-list"><button value="cancel" class="btn btn-outline-secondary">Cancel</button>
          <button type="button" class="btn" id="reset-columns">Reset</button><button class="btn btn-primary" value="save">Save</button></div>
      </form>
    </dialog>`,
    {
      controls,
      tabs: tabs([
        [
          "object-list",
          h`Results <span class="badge text-bg-secondary total-object-count">…</span>`,
        ],
        [
          "filters-form",
          h`Filters ${Object.keys(initial).length ? h`<span class="badge text-bg-primary">${Object.keys(initial).length}</span>` : ""}`,
        ],
      ]),
    },
  );
  bindTabs();
  bindFields();
  const form = $<HTMLFormElement>("#filters");
  form.onsubmit = (event) => {
    event.preventDefault();
    return submit(form, () => {
      const next = new URLSearchParams();
      for (const [key, field] of filters) {
        const control = findControl<Control>(form, `[name="${key}"]`);
        if (control.value)
          next.set(
            field.relation ? key + "_id" : key,
            String(readValue(control, field)),
          );
      }
      location.assign(base + "?" + next);
    });
  };
  const target = $("#object_list");
  let active: AbortController | undefined;
  function parameters() {
    const params = new URLSearchParams();
    for (const [key, value] of query) {
      if (
        ["q", "id"].includes(key) ||
        Object.hasOwn(fields, key) ||
        (key.endsWith("_id") && Object.hasOwn(fields, key.slice(0, -3)))
      )
        params.append(key, value);
    }
    const sort = query.get("sort");
    if (sort) params.set("ordering", sort);
    return params;
  }
  async function refresh() {
    active?.abort();
    const controller = new AbortController();
    active = controller;
    const n = Number(query.get("page"));
    const offset = Number.isSafeInteger(n) && n > 0 ? (n - 1) * limit : 0;
    const params = parameters();
    params.set("offset", String(offset));
    params.set("limit", String(limit));
    target.setAttribute("aria-busy", "true");
    $("#delete-selection").hidden = true;
    try {
      const { count, results } = await request<ListResult>(
        api(path) + "?" + params,
        "GET",
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      $("#errors").replaceChildren();
      $(".total-object-count").textContent = String(count);
      $("#object-list-status").textContent =
        `${count} result${count === 1 ? "" : "s"} found`;
      mount(target, [
        table(resource, user, query, results, keys, prefs),
        pagination(query, count, limit, offset, results.length, limits),
      ]);
      if (user.write) bindSelection(resource);
      const perPage = $<HTMLSelectElement>("select[name=per_page]");
      perPage.onchange = () =>
        location.assign(href(query, { per_page: perPage.value, page: null }));
    } catch (error) {
      if (!controller.signal.aborted) {
        notify(error instanceof Error ? error.message : String(error));
        target.replaceChildren();
        $(".total-object-count").textContent = "—";
      }
    } finally {
      if (!controller.signal.aborted) target.setAttribute("aria-busy", "false");
    }
  }
  $("#export").onclick = () => exportCsv(resource, parameters(), keys);
  configure(resource, pref, defaults, all, (updated) => {
    keys = updated;
    refresh();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quick = $<HTMLInputElement>("#quicksearch");
  const clear = $("#quicksearch_clear");
  clear.classList.toggle("invisible", !quick.value);
  function update() {
    clearTimeout(timer);
    query.delete("page");
    if (quick.value) query.set("q", quick.value);
    else query.delete("q");
    history.replaceState(null, "", base + (query.size ? "?" + query : ""));
    clear.classList.toggle("invisible", !quick.value);
    return refresh();
  }
  quick.oninput = () => {
    clear.classList.toggle("invisible", !quick.value);
    clearTimeout(timer);
    timer = setTimeout(update, 500);
  };
  quick.onkeydown = (event) => {
    if (event.key === "Enter") update();
  };
  clear.onclick = () => {
    quick.value = "";
    quick.focus();
    update();
  };
  await refresh();
}

export async function detail(
  resource: Resource,
  user: User,
  id: string,
  catalog: Resource[],
  prefs: Preferences = {},
) {
  const { path, fields } = resource;
  const row = await request<Row>(api(path) + id + "/");
  const base = page(path);
  const exportPath = api(path) + id + "/export/";
  const fileName = (row.slug || resource.model) + ".yaml";
  const branchExport =
    libraryPaths.has(path) &&
    Boolean(branchHeaders(exportPath)["X-Infralynx-Branch"]);
  const controls = [
    h`<button type="button" class="btn btn-outline-secondary" id="bookmark"></button>`,
    branchExport
      ? h`<button type="button" class="btn btn-purple" id="export-yaml">${icon("download")} Export</button>`
      : libraryPaths.has(path)
        ? h`<a class="btn btn-purple" href="${exportPath}" download="${fileName}">${icon("download")} Export</a>`
        : "",
    user.write ? button(base + id + "/edit/", "warning", "pencil", "Edit") : "",
    user.write
      ? button(base + id + "/delete/", "danger", "trash-can-outline", "Delete")
      : "",
  ];
  const breadcrumbs = h`<div class="container-fluid">
    <div class="d-flex flex-wrap justify-content-between align-items-center mt-2">
      <ol class="breadcrumb" aria-label="breadcrumbs"><li class="breadcrumb-item"><a href="${base}">${title(resource.name)}</a></li></ol>
      <code class="d-block text-muted bg-transparent px-0">${path.split("/")[0]}.${resource.model?.toLowerCase()}:${id} ${row.slug ? "(" + row.slug + ")" : ""}</code>
    </div>
  </div>`;
  const subtitle = h`<div class="text-muted fs-5 d-flex gap-2 flex-wrap text-break">
    ${["created", "last_updated"].filter((k) => row[k]).map((key) => h`<span data-timestamp="${key}">${icon(key === "created" ? "calendar-plus" : "calendar-edit")} ${key === "created" ? "Created" : "Updated"} ${timestamp(String(row[key]), prefs)}</span>`)}
  </div>`;
  const keyList = Object.keys(fields).filter(
    (k) =>
      !hidden.includes(k) &&
      !["id", "created", "last_updated", "comments"].includes(k) &&
      !k.endsWith("_count"),
  );
  const links: ReturnType<typeof h>[] = [];
  for (const other of catalog) {
    for (const [key, field] of Object.entries(other.fields)) {
      if (field.relation !== path || field.type === "array" || field.readOnly)
        continue;
      const countKey = other.path.endsWith("-templates")
        ? other.path.split("/")[1].replaceAll("-", "_").slice(0, -1) + "_count"
        : other.model?.toLowerCase() + "_count";
      links.push(h`<tr><td><a href="${page(other.path)}?${key}_id=${id}">${title(other.name)} ${Object.keys(other.fields).filter((k) => other.fields[k].relation === path).length > 1 ? "(" + title(key) + ")" : ""}</a></td>
        <td>${row[countKey]}</td><td class="text-end">${user.write ? h`<a href="${page(other.path)}add/?${key}=${id}" title="Add" aria-label="Add ${singular(other)}" class="btn btn-sm btn-outline-primary">${icon("plus-thick")}</a>` : ""}</td>
      </tr>`);
    }
  }
  const heading =
    path === deviceTypes && isData(row.manufacturer)
      ? display(row.manufacturer) + " " + row.model
      : display(row);
  screen(
    heading,
    h`<div class="row">
    <div class="col col-12 col-lg-6">
      <section class="card"><h2 class="card-header">${singular(resource)}</h2>
        <table class="table table-hover attr-table"><tbody>${keyList.map(
          (k) => h`<tr>
          <th scope="row">${caption(resource, k)}</th><td>${cell(resource, row, k, prefs)}</td>
        </tr>`,
        )}</tbody></table>
      ${path === "dcim/sites" ? siteLink(row) : ""}
      ${
        path === deviceTypes
          ? ["front", "rear"].map((side) => {
              const url = row[side + "_image"];
              return typeof url === "string" &&
                /^\/api\/library\/repositories\/definitions\/\d+\/(front|rear)\/$/.test(
                  url,
                )
                ? h`<figure class="p-3"><img loading="lazy" alt="${side} elevation" src="${url}" class="img-fluid"><figcaption>${title(side)} elevation</figcaption></figure>`
                : "";
            })
          : ""
      }
      </section>
      ${
        fields.comments
          ? h`<section class="card"><h2 class="card-header">Comments</h2>
        <div class="card-body message">${row.comments || h`<span class="text-muted">—</span>`}</div>
      </section>`
          : ""
      }
    </div><div class="col col-12 col-lg-6">
      ${
        links.length
          ? h`<section class="card"><h2 class="card-header">Related Objects</h2>
        <table class="table table-hover"><tbody>${links}</tbody></table></section>`
          : ""
      }
    </div>
  </div>`,
    { breadcrumbs, controls, subtitle, tabs: oneTab(singular(resource)) },
  );
  bookmark(user, path, id);
  if (branchExport) {
    const button = $<HTMLButtonElement>("#export-yaml");
    button.onclick = async () => {
      button.disabled = true;
      try {
        const response = await fetch(exportPath, {
          headers: branchHeaders(exportPath),
          credentials: "same-origin",
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
        });
        if (!response.ok)
          throw new Error("Could not export the branch definition.");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = fileName;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error));
      } finally {
        button.disabled = false;
      }
    };
  }
}
