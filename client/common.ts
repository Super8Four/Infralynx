import type { Data, Field, Resource } from "./types.js";
import { names, pages } from "./meta.js";

// Only literal template segments are markup. All interpolated primitives are
// text, even when returned by the API or loaded from browser preferences.
export class Fragment {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}
const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
function escapeHtml(value: unknown): string {
  if (value instanceof Fragment) return value.value;
  if (Array.isArray(value)) return value.map(escapeHtml).join("");
  return String(value ?? "").replace(/[&<>"']/g, (c) => entities[c]);
}
export function h(parts: TemplateStringsArray, ...values: unknown[]) {
  return new Fragment(
    parts.reduce((out, part, i) => out + escapeHtml(values[i - 1]) + part, ""),
  );
}
export function mount(target: Element, fragment: unknown) {
  const template = document.createElement("template");
  template.innerHTML = escapeHtml(fragment);
  target.replaceChildren(template.content);
}
export function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing page element ${selector}.`);
  return node;
}
export const icon = (name: string) =>
  h`<i class="mdi mdi-${name}" aria-hidden="true"></i>`;
export const page = (path: string) => `/${pages[path] ?? path}/`;
export const api = (path: string) => `/api/${path}/`;
export const deviceTypes = "dcim/device-types";
export const libraryPaths = new Set([
  deviceTypes,
  "dcim/module-types",
  "dcim/module-bay-types",
  "dcim/rack-types",
]);
export const singular = (resource: Resource) =>
  names[resource.path] || resource.name;
export const title = (key: string) =>
  key
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\b(Id|Vlan|Ip|Mac|Vrf|Asn|Dns|Url|Vm)\b/g, (s) =>
      s.toUpperCase(),
    );
export const display = (row: Data): string =>
  String(
    row?.display ||
      row?.name ||
      row?.model ||
      row?.label ||
      row?.value ||
      `#${row.id}`,
  );
export function getPref<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text === null
      ? fallback
      : ((JSON.parse(text) as T | null) ?? fallback);
  } catch {
    return fallback;
  }
}
export function setPref(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    notify("Your browser did not save this preference.", "warning");
  }
}
export function notify(message: unknown, color = "danger") {
  const zone = document.querySelector<HTMLElement>("#errors");
  if (!zone) return;
  mount(
    zone,
    h`<div class="alert alert-${color} text-break" tabindex="-1" role="${color === "danger" ? "alert" : "status"}">
    <div class="message">${message}</div>
    <button type="button" class="btn-close" aria-label="Dismiss"></button>
  </div>`,
  );
  $<HTMLButtonElement>("#errors button.btn-close").onclick = () =>
    zone.replaceChildren();
  $("#errors .alert").focus();
}
export function errorText(data: unknown): string {
  if (Array.isArray(data)) return data.map(errorText).join("\n");
  if (data && typeof data === "object") {
    return Object.entries(data)
      .map(([key, val]) =>
        ["detail", "message", "non_field_errors"].includes(key)
          ? errorText(val)
          : `${title(key)}: ${errorText(val)}`,
      )
      .join("\n");
  }
  return String(data ?? "");
}
let resolveBranch: ((path: string) => string | undefined) | undefined;
export function setBranchResolver(resolver?: typeof resolveBranch) {
  resolveBranch = resolver;
}
export function branchHeaders(path: string): Record<string, string> {
  const branch = resolveBranch?.(path);
  return branch ? { "X-Infralynx-Branch": branch } : {};
}
export async function request<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Requested-With": "XMLHttpRequest",
    ...branchHeaders(path),
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method,
    body: JSON.stringify(body),
    signal,
    headers,
    credentials: "same-origin",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
  });
  if (response.status === 204) return null as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(
      errorText(data) || `Request failed (${response.status}).`,
    );
    throw Object.assign(error, { status: response.status });
  }
  return data as T;
}
export async function submit(
  form: HTMLFormElement,
  action: () => void | Promise<void>,
) {
  if (form.getAttribute("aria-busy") === "true") return;
  const controls = [
    ...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
  ].filter((c) => !c.disabled);
  form.setAttribute("aria-busy", "true");
  for (const button of controls) button.disabled = true;
  document.querySelector("#errors")?.replaceChildren();
  try {
    await action();
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error));
  } finally {
    form.removeAttribute("aria-busy");
    for (const button of controls) button.disabled = false;
  }
}
export const button = (
  href: string,
  color: string,
  glyph: string,
  text: string,
) => h`<a href="${href}" class="btn btn-${color}">${icon(glyph)} ${text}</a>`;
export function screen(
  heading: string,
  content: unknown,
  { controls, tabs, breadcrumbs, subtitle }: Record<string, unknown> = {},
) {
  document.title = `${heading} | Infralynx`;
  mount(
    $("#page-content"),
    h`<div class="page-header m-0">
    ${breadcrumbs}
    <div class="container-fluid mt-2">
      <div class="d-flex justify-content-between gap-2 flex-wrap">
        <div><h1 class="page-title text-break">${heading}</h1>${subtitle}</div>
        <div class="d-print-none"><div class="btn-list">${controls}</div></div>
      </div>
    </div>
    <div class="page-tabs mt-3"><div class="container-fluid">${tabs}</div></div>
  </div>
  <div class="page-body my-1"><div class="container-fluid tab-content py-3">
    <div id="errors"></div>${content}
  </div></div>`,
  );
}
export const oneTab = (label: unknown) =>
  h`<ul class="nav nav-tabs"><li class="nav-item"><span class="nav-link active" aria-current="page">${label}</span></li></ul>`;
export function tabs(entries: [string, unknown][]) {
  return h`<ul class="nav nav-tabs" role="tablist">${entries.map(
    ([id, label], i) => h`
    <li class="nav-item" role="presentation"><button class="nav-link ${i ? "" : "active"}"
      id="${id}-tab" aria-controls="${id}" aria-selected="${!i}" tabindex="${i ? -1 : 0}"
      type="button" role="tab">${label}</button></li>`,
  )}</ul>`;
}
export function bindTabs() {
  const buttons = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
  ];
  function select(button: HTMLButtonElement) {
    for (const item of buttons) {
      const selected = item === button;
      item.classList.toggle("active", selected);
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(
        item.getAttribute("aria-controls") ?? "",
      );
      if (panel) panel.hidden = !selected;
    }
    button.focus();
  }
  buttons.forEach((button, i) => {
    button.onclick = () => select(button);
    button.onkeydown = (event) => {
      const indexes: Record<string, number> = {
        ArrowRight: i + 1,
        ArrowLeft: i - 1,
        Home: 0,
        End: buttons.length - 1,
      };
      const index = indexes[event.key];
      if (index !== undefined) {
        event.preventDefault();
        select(buttons[(index + buttons.length) % buttons.length]);
      }
    };
  });
}
export function fieldValue(value: unknown, field?: Field): unknown {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return h`<span class="text-muted">—</span>`;
  if (typeof value === "boolean")
    return value
      ? h`<span class="text-success" role="img" aria-label="Yes">${icon("check-bold")}</span>`
      : h`<span class="text-danger" role="img" aria-label="No">${icon("close-thick")}</span>`;
  if (Array.isArray(value))
    return value.map(
      (item) => h`<span class="me-1">${fieldValue(item, field)}</span>`,
    );
  if (typeof value === "object") {
    const data = value as Data;
    if (field?.relation && data.id)
      return h`<a href="${page(field.relation)}${data.id}/">${display(data)}</a>`;
    if ("value" in value && "label" in value) {
      const tones: Record<string, string> = {
        active: "green",
        planned: "cyan",
        failed: "red",
        offline: "secondary",
        staged: "blue",
        reserved: "orange",
      };
      const tone = tones[String(value.value)] || "secondary";
      return h`<span class="badge text-bg-${tone}">${value.label}</span>`;
    }
    if ("display" in value) return value.display;
    return h`<pre class="p-0 mb-0 small">${JSON.stringify(value, null, 2)}</pre>`;
  }
  return value;
}
