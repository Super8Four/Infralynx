import { locationField, bindLocation } from "./site-map.js";
import type { Control, Data, LibraryImport, Resource, Row } from "./types.js";
import {
  $,
  api,
  bindTabs,
  display,
  libraryPaths,
  h,
  mount,
  notify,
  oneTab,
  page,
  request,
  screen,
  singular,
  submit,
  tabs,
} from "./common.js";
import { bulkRows } from "./bulk.js";
import { registryPicker } from "./registries.js";
import { bindLibrary, libraryPanel } from "./library.js";
import {
  bindFields,
  fieldRow,
  readValue,
  writable,
  findControl,
} from "./fields.js";

export async function edit(resource: Resource, id?: string) {
  const base = page(resource.path);
  const suffix = id ? id + "/" : "";
  const url = api(resource.path) + suffix;
  const row: Data = id ? await request<Row>(url) : {};
  const fields = writable(resource);
  if (!id) {
    const query = new URLSearchParams(location.search);
    for (const [key, field] of fields) {
      const value = query.get(key);
      if (field.relation && value && /^\d+$/.test(value))
        row[key] = Number(value);
    }
  }
  const picker = id ? undefined : await registryPicker(resource.path, row.rir);
  const label = singular(resource);
  const heading = id
    ? `Editing ${label.toLowerCase()} ${display(row)}`
    : `Add a new ${label.toLowerCase()}`;
  screen(
    heading,
    h`<form class="object-edit mt-4" id="edit-form">
    <div class="field-group mb-5"><div class="row"><h2 class="col-sm-9 offset-sm-3">${label}</h2></div>
      ${picker?.presets}
      ${resource.path === "dcim/sites" ? locationField() : ""}
      ${fields.map(([key, field]) => (key === "rir" && picker?.field ? picker.field : fieldRow(resource, key, field, row)))}
    </div>
    <div id="edit-actions" class="border-top pt-3 pb-2 d-print-none">
      <div class="btn-list d-flex flex-wrap justify-content-end">
        <a href="${base}${suffix}" class="btn btn-outline-secondary">Cancel</a>
        <div class="btn-group" role="group" aria-label="Actions">
          <button type="submit" class="btn btn-primary">${id ? "Save" : "Create"}</button>
          ${id ? "" : h`<button type="submit" name="_addanother" class="btn btn-outline-primary">Create &amp; Add Another</button>`}
        </div>
      </div>
    </div>
  </form>`,
    { tabs: oneTab(id ? "Edit" : "Create") },
  );
  bindFields();
  const form = $<HTMLFormElement>("#edit-form");
  picker?.bind?.(form);
  if (resource.path === "dcim/sites") bindLocation(form);
  const initial = new Map<string, string | boolean>();
  const raw = (control: Control) =>
    "checked" in control && control.type === "checkbox"
      ? control.checked
      : control.value;
  for (const [key] of fields)
    initial.set(key, raw(findControl<Control>(form, `[name="${key}"]`)));
  form.onsubmit = (event) => {
    event.preventDefault();
    return submit(form, async () => {
      const payload: Data = {};
      for (const [key, field] of fields) {
        const control = findControl<Control>(form, `[name="${key}"]`);
        if (id && initial.get(key) === raw(control)) continue;
        if (!id && raw(control) === "" && !field.required) continue;
        payload[key] = readValue(control, field);
      }
      const result = await request<Row>(url, id ? "PATCH" : "POST", payload);
      if (event.submitter?.getAttribute("name") === "_addanother") {
        form.reset();
        notify(`Created ${label.toLowerCase()} ${display(result)}.`, "success");
      } else location.assign(`${base}${result.id}/`);
    });
  };
}

export async function remove(resource: Resource, id: string) {
  const url = api(resource.path) + id + "/";
  const row = await request<Row>(url);
  const type = singular(resource).toLowerCase();
  screen(
    `Delete ${type}?`,
    h`<div class="modal modal-lg d-block position-static" tabindex="-1">
    <div class="modal-dialog"><div class="modal-content border-1 border-danger">
      <form id="delete-form">
        <div class="modal-header"><h5 class="modal-title">Confirm Deletion</h5></div>
        <div class="modal-body">Are you sure you want to <strong class="text-danger">delete</strong> ${type} <strong>${display(row)}</strong>?</div>
        <div class="modal-footer">
          <a class="btn btn-outline-secondary" href="${page(resource.path)}${id}/">Cancel</a>
          <button type="submit" class="btn btn-danger">Delete</button>
        </div>
      </form>
    </div></div>
  </div>`,
  );
  const form = $<HTMLFormElement>("#delete-form");
  form.onsubmit = (event) => {
    event.preventDefault();
    return submit(form, async () => {
      await request(url, "DELETE");
      location.assign(page(resource.path));
    });
  };
}

function importForm(upload: boolean, resource: Resource) {
  const library = libraryPaths.has(resource.path);
  const id = upload ? "upload-form" : "import-form";
  return h`<div role="tabpanel" id="${id}" aria-labelledby="${id}-tab" ${upload ? h`hidden` : ""}>
    <div class="col col-md-12 col-lg-10 offset-lg-1">
      <form class="form">
        <div class="row mb-3">
          <div class="col-sm-3 text-lg-end"><label class="col-form-label required" for="${id}-data">${upload ? "File" : "Data"}</label></div>
          <div class="col">
            ${
              upload
                ? h`<input class="form-control" type="file" name="file" id="${id}-data" accept="${library ? ".yml,.yaml,.json,.csv" : ".json,.csv"}" required>`
                : h`<textarea class="form-control font-monospace" name="yaml" rows="14" spellcheck="false" id="${id}-data" required></textarea>`
            }
            ${
              library
                ? h`<div class="form-text">Search offline in the Device Type Library tab or ${upload ? "upload" : "paste"} a definition from
              <a href="https://github.com/netbox-community/devicetype-library/tree/master/${resource.path.split("/")[1]}" rel="noreferrer">GitHub</a>.
            </div>`
                : ""
            }
            <details class="mt-2"><summary>CSV and JSON fields</summary>
              <p>Use field names in the first CSV row or provide a JSON array of objects. Each submission creates up to 1,000 records.</p>
              <code class="text-wrap">${writable(resource)
                .map(([key]) => key)
                .join(", ")}</code>
            </details>
          </div>
        </div>
        <div class="row mb-3">
          <div class="col-sm-3 text-lg-end"><label for="${id}-format" class="col-form-label">Format</label></div>
          <div class="col"><select id="${id}-format" class="form-select" name="format">
            ${library ? h`<option value="yaml">YAML</option>` : ""}
            ${resource.path === "dcim/device-types" ? h`<option value="infralynx">YAML (Infralynx)</option>` : ""}
            <option value="csv">CSV</option><option value="json">JSON</option>
          </select></div>
        </div>
        <div class="row mb-3" data-delimiter>
          <div class="col-sm-3 text-lg-end"><label for="${id}-delimiter" class="col-form-label">CSV delimiter</label></div>
          <div class="col"><select class="form-select" id="${id}-delimiter" name="delimiter">
            <option value=",">Comma</option><option value=";">Semicolon</option><option value="tab">Tab</option><option value="|">Pipe</option>
          </select></div>
        </div>
        <div class="text-end">
          <a href="${page(resource.path)}" class="btn btn-outline-secondary">Cancel</a>
          <button type="submit" name="preview" class="btn btn-outline-primary">Dry Run</button>
          <button type="submit" name="commit" class="btn btn-primary">Submit</button>
        </div>
        <div class="mt-4" role="status"></div>
      </form>
    </div>
  </div>`;
}

export function importTypes(resource: Resource) {
  const library = libraryPaths.has(resource.path);
  const entries: [string, string][] = [
    ["import-form", "Direct Import"],
    ["upload-form", "Upload File"],
  ];
  if (library) entries.push(["library-panel", "Device Type Library"]);
  screen(
    singular(resource) + " Bulk Import",
    [
      importForm(false, resource),
      importForm(true, resource),
      library ? libraryPanel(resource) : "",
    ],
    { tabs: tabs(entries) },
  );
  bindTabs();
  if (library) bindLibrary(resource);
  for (const form of document.querySelectorAll<HTMLFormElement>(
    '[role="tabpanel"] form.form',
  )) {
    const summary = findControl(form, '[role="status"]');
    const format = findControl<HTMLSelectElement>(form, "[name=format]");
    function refresh() {
      const preview = findControl<HTMLButtonElement>(
        form,
        "button[name=preview]",
      );
      preview.hidden = !["yaml", "infralynx"].includes(format.value);
      preview.disabled = preview.hidden;
      findControl(form, "[data-delimiter]").hidden = format.value !== "csv";
    }
    refresh();
    format.onchange = refresh;
    form.oninput = () => summary.replaceChildren();
    form.onsubmit = (event) => {
      event.preventDefault();
      const dryRun = event.submitter?.getAttribute("name") !== "commit";
      const kind = format.value;
      return submit(form, async () => {
        summary.replaceChildren();
        const file =
          form.querySelector<HTMLInputElement>("input[name=file]")?.files?.[0];
        const isYaml = ["yaml", "infralynx"].includes(kind);
        const max = isYaml ? 2 : 4;
        if (file && file.size > max * 1024 * 1024)
          throw new Error(`Choose a file up to ${max} MiB.`);
        const yaml = file
          ? await file.text()
          : findControl<HTMLTextAreaElement>(form, "[name=yaml]").value;
        if (!isYaml) {
          const separator = findControl<HTMLSelectElement>(
            form,
            "[name=delimiter]",
          ).value;
          const rows = bulkRows(
            yaml,
            kind,
            resource,
            separator === "tab" ? "\t" : separator,
          );
          const created = await request<Row[]>(
            api(resource.path),
            "POST",
            rows,
          );
          form.reset();
          refresh();
          mount(
            summary,
            h`<div class="alert alert-success" tabindex="-1">Imported ${created.length} records.</div>
            <div class="list-group">${created.map((row) => h`<a class="list-group-item" href="${page(resource.path)}${row.id}/">${display(row)}</a>`)}</div>`,
          );
          findControl(summary, ".alert").focus();
          return;
        }
        if (new TextEncoder().encode(yaml).byteLength > 2 * 1024 * 1024)
          throw new Error("Enter data up to 2 MiB.");
        const result = await request<LibraryImport>(
          api(resource.path) + "import/",
          "POST",
          {
            yaml,
            dry_run: dryRun,
            ...(kind === "infralynx" ? { format: "infralynx" } : {}),
          },
        );
        if (!result.dry_run) form.reset();
        mount(
          summary,
          h`<div class="alert alert-success" tabindex="-1">
            ${result.dry_run ? "Dry run complete. No data was saved." : `Imported ${result.count} ${result.count === 1 ? singular(resource).toLowerCase() : resource.name.toLowerCase()}.`}
          </div>
          <div class="card table-responsive"><table class="table table-hover">
            <thead><tr><th>Manufacturer</th><th>${singular(resource)}</th><th>Slug</th><th>Components</th></tr></thead>
            <tbody>${result.results.map(
              (row) => h`<tr><td>${row.manufacturer}</td>
              <td>${result.dry_run ? row.model : h`<a href="${page(resource.path)}${row.id}/">${row.model}</a>`}</td>
              <td>${row.slug}</td><td>${row.components}</td></tr>`,
            )}
            </tbody></table>
          </div>`,
        );
        findControl(summary, ".alert").focus();
      }).finally(refresh);
    };
  }
}
