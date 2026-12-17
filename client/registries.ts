import { api, display, h, icon, page, request, screen } from "./common.js";
import { findControl } from "./fields.js";
import { registrySuggestions } from "./registry-defaults.js";
import type { ListResult, Row } from "./types.js";

const resource = "ipam/rirs";
const settingsUrl = "/admin/settings/registries/";

// Respect the server's page cap. Use our own same-origin path for every page,
// so branch selection and the normal inventory request policy always apply.
async function installed() {
  const rows: Row[] = [];
  for (;;) {
    const { results, next, count } = await request<ListResult>(
      `${api(resource)}?ordering=name&limit=1000&offset=${rows.length}`,
    );
    rows.push(...results);
    if (!next || !results.length || rows.length >= count) return rows;
  }
}

export async function registries(canWrite: boolean) {
  const rows = await installed();
  const base = page(resource);
  screen(
    "Settings · Registries",
    h`<div class="row justify-content-center"><div class="col-12 col-xl-10 col-xxl-8">
    <section class="card" aria-labelledby="registries-heading">
      <div class="card-header flex-wrap gap-2">
        <h2 id="registries-heading" class="card-title me-auto">Internet registries (${rows.length})</h2>
        ${canWrite ? h`<a class="btn btn-primary" href="${base}add/">${icon("plus")} Add registry</a>` : ""}
      </div>
      <div class="card-body">
        <p class="mb-0">These IPAM records supply the RIR choices for aggregates and ASN ranges. Changes apply to the current inventory branch.</p>
        ${
          canWrite
            ? h`<div class="d-flex flex-wrap gap-3 mt-2">
          <a href="${page("ipam/aggregates")}add/">Add aggregate</a>
          <a href="${page("ipam/asn-ranges")}add/">Add ASN range</a>
        </div>`
            : ""
        }
      </div>
      <ul id="registry-list" class="list-group list-group-flush">
        ${
          rows.length
            ? rows.map(
                (
                  row,
                ) => h`<li class="list-group-item" data-registry-slug="${row.slug}" data-registry-id="${row.id}">
          <div class="row g-2 align-items-center">
            <div class="col text-break">
              <div class="d-flex gap-2 flex-wrap align-items-center">
                <a class="fw-bold" href="${base}${row.id}/">${display(row)}</a>
                ${row.is_private ? h`<span class="badge bg-blue-lt">Private</span>` : ""}
                <code class="text-wrap">${row.slug}</code>
              </div>
              ${row.description ? h`<div class="text-secondary mt-1">${row.description}</div>` : ""}
            </div>
            ${canWrite ? h`<div class="col-auto"><a class="btn btn-outline-secondary btn-sm" href="${base}${row.id}/edit/" aria-label="Edit ${display(row)}">${icon("pencil")} Edit</a></div>` : ""}
          </div>
        </li>`,
              )
            : h`<li class="list-group-item text-secondary">There are no registries in this inventory.</li>`
        }
      </ul>
    </section>
  </div></div>`,
  );
}

function matchRegistry(rows: Row[], slug: string) {
  const normalize = (value: unknown) =>
    String(value)
      .toLowerCase()
      .replace(/[\s_-]/g, "");
  const exact = rows.find((row) => row.slug === slug);
  if (exact) return exact;
  // Older installations may already have an RFC named "RFC1918".
  for (const key of ["slug", "name"]) {
    const matches = rows.filter(
      (row) => normalize(row[key]) === normalize(slug),
    );
    if (matches.length) return matches.length === 1 ? matches[0] : undefined;
  }
}

export async function registryPicker(path: string, selected: unknown) {
  const kind =
    path === "ipam/aggregates"
      ? "aggregate"
      : path === "ipam/asn-ranges"
        ? "asn-range"
        : null;
  if (!kind) return;
  const manage = h`<a href="${settingsUrl}">Manage registries</a>`;
  let rows: Row[];
  try {
    rows = await installed();
  } catch {
    return {
      presets: h`<p class="offset-sm-3" role="status">Could not load registries. Enter a registry ID manually or reload the page. ${manage}</p>`,
    };
  }
  if (!rows.length)
    return {
      presets: h`<p class="offset-sm-3" role="status">Add a registry before creating a range. ${manage}</p>`,
    };
  const choices = registrySuggestions
    .filter((p) => p.kind === kind)
    .map((p) => ({
      preset: p,
      registry: matchRegistry(rows, p.rir),
      key: p.kind === "aggregate" ? p.prefix : p.slug,
      label:
        p.kind === "aggregate"
          ? `${p.prefix} · ${p.description}`
          : `${p.name} · ${p.start}–${p.end}`,
    }));
  return {
    presets: h`<div class="row mb-3">
      <div class="col-sm-3 text-lg-end"><label for="registry-preset" class="col-form-label">Standard range</label></div>
      <div class="col-12 col-sm-9">
        <select class="form-select" id="registry-preset" aria-describedby="registry-guide">
          <option value="">Enter manually</option>
          ${choices.map(({ key, label, registry, preset }) => h`<option value="${key}" ${registry ? "" : h`disabled`}>${label}${registry ? "" : ` (${preset.rir} unavailable)`}</option>`)}
        </select>
        <div id="registry-guide" class="form-text">A preset fills the range and registry. You can edit every field before creating the record.</div>
        <div class="visually-hidden" role="status" id="registry-status"></div>
      </div>
    </div>`,
    field: h`<div class="row mb-3">
      <div class="col-sm-3 text-lg-end"><label for="id_rir" class="col-form-label required">Registry (RIR)</label></div>
      <div class="col-12 col-sm-9">
        <select class="form-select" id="id_rir" name="rir" required>
          <option value="">Select a registry</option>
          ${rows.map((row) => h`<option value="${row.id}" ${row.id === selected ? h`selected` : ""}>${display(row)}</option>`)}
        </select>
        <div class="form-text">${manage}</div>
      </div>
    </div>`,
    bind(form: HTMLFormElement) {
      const select = findControl<HTMLSelectElement>(form, "#registry-preset");
      const registry = findControl<HTMLSelectElement>(form, "#id_rir");
      const status = findControl(form, "#registry-status");
      const previous = new Map<string, string>();
      const fill = (key: string, value: string | number, replace = false) => {
        const control = findControl<HTMLInputElement>(form, "#id_" + key);
        if (replace || !control.value || previous.get(key) === control.value) {
          control.value = String(value);
          previous.set(key, control.value);
        }
      };
      select.onchange = () => {
        const choice = choices.find((c) => c.key === select.value);
        status.textContent = "";
        if (!choice?.registry) return;
        registry.value = String(choice.registry.id);
        const preset = choice.preset;
        if (preset.kind === "aggregate") fill("prefix", preset.prefix, true);
        else {
          fill("start", preset.start, true);
          fill("end", preset.end, true);
          fill("name", preset.name);
          fill("slug", preset.slug);
        }
        fill("description", preset.description);
        status.textContent = `${choice.label} filled using ${display(choice.registry)}. Review the form before creating the record.`;
      };
      for (const field of form.querySelectorAll(
        "#id_rir,#id_prefix,#id_start,#id_end",
      )) {
        field.addEventListener("input", () => {
          select.value = "";
          status.textContent = "";
        });
      }
      form.addEventListener("reset", () => {
        previous.clear();
        status.textContent = "";
      });
    },
  };
}
