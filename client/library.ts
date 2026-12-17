import { $, h, icon, mount, request, singular, submit } from "./common.js";
import type { Resource } from "./types.js";

interface Definition {
  id: string;
  kind: string;
  manufacturer: string;
  model: string;
  slug: string;
}

export function libraryPanel(resource: Resource) {
  return h`<div role="tabpanel" id="library-panel" aria-labelledby="library-panel-tab" hidden>
    <form id="library-search" class="card col-lg-10 mx-auto" aria-label="Device Type Library">
      <div class="card-body">
        <label class="form-label" for="library-query">Find a ${singular(resource).toLowerCase()} in the offline library</label>
        <div class="input-group">
          <input class="form-control" type="search" id="library-query" maxlength="200"
            aria-describedby="library-help" placeholder="Manufacturer, model or slug">
          <button class="btn btn-primary" type="submit">${icon("magnify")} Search</button>
        </div>
        <p class="form-text mb-0" id="library-help">Leave the search blank to browse. Choose a definition to review its YAML in Direct Import before saving.</p>
        <div role="status" id="library-status" class="fw-semibold"></div>
      </div>
      <ul class="list-group list-group-flush" id="library-results"></ul>
    </form>
  </div>`;
}

function loadYaml(yaml: string) {
  const data = $<HTMLTextAreaElement>("#import-form-data");
  if (data.form?.getAttribute("aria-busy") === "true")
    throw new Error(
      "Wait for Direct Import to finish before loading a definition.",
    );
  if (
    data.value &&
    !window.confirm("Replace the data in Direct Import with this YAML?")
  )
    return;
  const format = $<HTMLSelectElement>("#import-form-format");
  format.value = "yaml";
  format.dispatchEvent(new window.Event("change"));
  data.value = yaml;
  data.dispatchEvent(new window.Event("input", { bubbles: true }));
  $("#import-form-tab").click();
  data.focus();
}

export function bindLibrary(resource: Resource) {
  const kind = resource.path.split("/")[1];
  const form = $<HTMLFormElement>("#library-search");
  const query = $<HTMLInputElement>("#library-query");
  const status = $("#library-status");
  const results = $("#library-results");
  form.onsubmit = (event) => {
    event.preventDefault();
    const id = event.submitter?.dataset.definition;
    return submit(form, async () => {
      if (id !== undefined) {
        if (!/^[a-f0-9]{32}$/.test(id))
          throw new Error("Invalid library identifier.");
        const entry = await request<Definition & { yaml: string }>(
          `/api/library/${id}/`,
        );
        if (entry.kind !== kind || entry.id !== id || !entry.yaml)
          throw new Error("This library definition is unavailable.");
        if (!$("#library-panel").hidden) loadYaml(entry.yaml);
        return;
      }
      const params = new URLSearchParams({
        kind,
        q: query.value.trim(),
        limit: "25",
      });
      results.replaceChildren();
      status.classList.add("mt-3");
      status.textContent = "Searching…";
      const page = await request<{ count: number; results: Definition[] }>(
        "/api/library/?" + params,
      ).finally(() => {
        status.textContent = "";
      });
      status.textContent = !page.count
        ? "No matching definitions. Try another manufacturer or model."
        : page.count > page.results.length
          ? `Showing ${page.results.length} of ${page.count} matches. Refine your search for more specific results.`
          : `${page.count} ${page.count === 1 ? "match" : "matches"}`;
      mount(
        results,
        page.results.map(
          (
            entry,
          ) => h`<li class="list-group-item d-flex flex-wrap align-items-center gap-2">
          <div class="me-auto text-break">
            <strong>${entry.manufacturer} ${entry.model}</strong>
            <div class="text-secondary small">${entry.slug}</div>
          </div>
          <button type="submit" class="btn btn-outline-primary btn-sm" data-definition="${entry.id}"
            aria-label="Load YAML for ${entry.manufacturer} ${entry.model}">Load YAML</button>
        </li>`,
        ),
      );
    });
  };
}
