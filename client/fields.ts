import type { Control, Data, Field, ListResult, Resource } from "./types.js";
import { api, display, h, icon, mount, request, title } from "./common.js";
import { bindTagPicker, tagField } from "./tag-picker.js";

export function slugify(text: string, maxLength = 50) {
  return text
    .replace(/[^-.\w\s]/g, "")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .replace(/[-.\s]+/g, "-")
    .toLowerCase()
    .slice(0, maxLength);
}
export function writable(resource: Resource) {
  return Object.entries(resource.fields).filter(
    ([, f]) => !f.readOnly && f.format !== "binary",
  );
}
export function findControl<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  selector: string,
): T {
  const control = root.querySelector<T>(selector);
  if (!control) throw new Error(`Missing form control ${selector}.`);
  return control;
}
export function isData(value: unknown): value is Data {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function defaultFor(key: string, field: Field, resource: Resource): unknown {
  if (field.default !== undefined) return field.default;
  if (key === "status")
    return (
      field.choices?.find((c) => c.value === "active")?.value ??
      field.choices?.[0]?.value
    );
  if (["is_full_depth", "enabled", "vm_role"].includes(key)) return true;
  if (["Rack", "RackType"].includes(resource.model)) {
    const defaults: Record<string, number> = {
      width: 19,
      u_height: 42,
      starting_unit: 1,
    };
    return defaults[key];
  }
}
function input(key: string, field: Field, value: unknown, filter: boolean) {
  const attrs = h`id="id_${key}" name="${key}" ${field.required && !filter ? h`required` : ""}`;
  if (field.type === "array" || (!field.relation && field.type === "object")) {
    const json =
      field.relation && Array.isArray(value)
        ? value.map((obj: unknown) => (isData(obj) ? (obj.id ?? obj) : obj))
        : value;
    return h`<textarea class="form-control font-monospace" rows="3" ${attrs} aria-describedby="help-${key}">${json == null ? "" : JSON.stringify(json, null, 2)}</textarea>
      <span class="form-text" id="help-${key}">${field.relation ? "Enter a JSON array of related object IDs." : `Enter a JSON ${field.type}.`}</span>`;
  }
  if (field.relation) {
    const related =
      isData(value) && value.id ? `${value.id} · ${display(value)}` : value;
    return h`<div class="input-group">
      <input type="text" class="form-control" autocomplete="off" list="options-${key}" ${attrs}
        data-relation="${field.relation}" placeholder="Search or enter an ID" value="${related}">
      <datalist id="options-${key}"></datalist>
    </div><span class="form-text text-danger" role="status"></span>`;
  }
  if (field.choices?.length || field.type === "boolean") {
    const choices = field.choices || [
      { value: true, label: "Yes" },
      { value: false, label: "No" },
    ];
    return h`<select class="form-select" ${attrs}>
      <option value="">---------</option>
      ${choices.map((choice) => h`<option value="${choice.value}" ${String(choice.value) === String(isData(value) ? (value.value ?? value) : value) ? h`selected` : ""}>${choice.label}</option>`)}
    </select>`;
  }
  if (["comments", "content", "data", "description_template"].includes(key)) {
    return h`<textarea class="form-control" rows="6" ${attrs}>${value}</textarea>`;
  }
  const numeric = ["integer", "number"].includes(field.type);
  const types: Record<string, string> = {
    date: "date",
    email: "email",
    uri: "url",
  };
  const type = numeric ? "number" : types[field.format ?? ""] || "text";
  const control = h`<input type="${type}" class="form-control" ${attrs} value="${value}"
    ${numeric ? h`step="${field.type === "integer" ? 1 : "any"}"` : ""}
    ${field.maxLength ? h`maxlength="${field.maxLength}"` : ""}
    ${field.minimum !== undefined ? h`min="${field.minimum}"` : ""}
    ${field.maximum !== undefined ? h`max="${field.maximum}"` : ""}>`;
  if (key !== "slug" || filter) return control;
  return h`<div class="input-group">${control}<button type="button" title="Regenerate Slug" aria-label="Regenerate Slug" class="btn reslug">${icon("reload")}</button></div>`;
}
export function fieldRow(
  resource: Resource,
  key: string,
  field: Field,
  row: Data,
  filter = false,
) {
  const value = Object.hasOwn(row, key)
    ? row[key]
    : filter
      ? null
      : defaultFor(key, field, resource);
  if (
    !filter &&
    key === "tags" &&
    field.type === "array" &&
    field.relation === "extras/tags"
  )
    return tagField(resource, value);
  if (field.type === "boolean" && !field.nullable && !filter) {
    return h`<div class="row mb-3"><div class="col offset-sm-3"><div class="form-check mb-0">
      <input class="form-check-input" type="checkbox" name="${key}" id="id_${key}" ${value ? h`checked` : ""}>
      <label for="id_${key}" class="form-check-label">${title(key)}</label>
    </div></div></div>`;
  }
  return h`<div class="row mb-3">
    <div class="col-sm-3 text-lg-end"><label for="id_${key}" class="col-form-label d-inline-block ${field.required && !filter ? "required" : ""}">${title(key)}</label></div>
    <div class="col">${input(key, field, value, filter)}</div>
  </div>`;
}
export function bindFields() {
  bindTagPicker();
  const source =
    document.querySelector<HTMLInputElement>("#id_name") ??
    document.querySelector<HTMLInputElement>("#id_model");
  const slug = document.querySelector<HTMLInputElement>("#id_slug");
  const button = document.querySelector<HTMLButtonElement>(".reslug");
  if (source && slug && button) {
    const generate = () => {
      slug.value = slugify(
        source.value,
        slug.maxLength > 0 ? slug.maxLength : 50,
      );
    };
    button.onclick = generate;
    source.onblur = () => {
      if (!slug.value) generate();
    };
  }
  for (const control of document.querySelectorAll<HTMLInputElement>(
    "input[data-relation]",
  )) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | undefined;
    const status = control.parentElement?.nextElementSibling;
    const relation = control.dataset.relation;
    const options = control.list;
    if (!status || !relation || !options) continue;
    const search = () => {
      clearTimeout(timer);
      active?.abort();
      timer = setTimeout(async () => {
        const query = new URLSearchParams({
          q: control.value.trim(),
          limit: "50",
        });
        const controller = new AbortController();
        active = controller;
        try {
          const { results } = await request<ListResult>(
            api(relation) + "?" + query,
            "GET",
            undefined,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          mount(
            options,
            results.map(
              (row) => h`<option value="${row.id} · ${display(row)}"></option>`,
            ),
          );
          status.textContent = results.length ? "" : "No matching objects.";
        } catch (error) {
          if (!controller.signal.aborted)
            status.textContent =
              error instanceof Error ? error.message : String(error);
        }
      }, 200);
    };
    control.onfocus = () => {
      control.select();
      search();
    };
    control.oninput = search;
    control.onblur = () => {
      clearTimeout(timer);
      active?.abort();
      status.textContent = "";
    };
  }
}

export function readValue(control: Control, field: Field): unknown {
  if ("checked" in control && control.type === "checkbox")
    return control.checked;
  const value = control.value;
  if (!value) return field.nullable ? null : "";
  if (field.type === "array" || (!field.relation && field.type === "object")) {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(`Enter valid JSON for ${title(control.name)}.`);
    }
  }
  if (field.relation) {
    const match = /^(\d+)(?: · .+)?$/.exec(value.trim());
    if (!match || !Number.isSafeInteger(Number(match[1])))
      throw new Error(
        `Choose a matching ${title(control.name)} or enter a numeric ID.`,
      );
    return Number(match[1]);
  }
  if (field.type === "boolean") return value === "true";
  if (["integer", "number"].includes(field.type)) {
    const num = Number(value);
    if (
      !Number.isFinite(num) ||
      (field.type === "integer" && !Number.isSafeInteger(num))
    )
      throw new Error(`Enter a valid number for ${title(control.name)}.`);
    return num;
  }
  return value;
}
