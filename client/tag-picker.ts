import { $, api, display, h, icon, mount, request, submit } from "./common.js";
import type { ListResult, Resource, Row } from "./types.js";

const endpoint = api("extras/tags");
type Selection = { id: number; label: string };

function initialTags(value: unknown): Selection[] {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  const selected: Selection[] = [];
  for (const item of items) {
    const row =
      item && typeof item === "object" && "id" in item ? item : undefined;
    const id = Number(row ? row.id : item);
    if (Number.isSafeInteger(id) && id > 0)
      selected.push({ id, label: row ? display(row) : "#" + id });
  }
  return selected;
}

export function tagField(resource: Resource, value: unknown) {
  const model =
    resource.path.split("/")[0] + "." + resource.model.toLowerCase();
  return h`<div class="row mb-3">
    <div class="col-sm-3 text-lg-end"><label for="tag-query" class="col-form-label">Tags</label></div>
    <div class="col-12 col-sm-9">
      <fieldset id="tag-picker" data-model="${model}" aria-label="Tags">
        <input id="id_tags" name="tags" type="hidden" data-initial="${JSON.stringify(initialTags(value))}">
        <ul id="tag-chips" class="list-unstyled" aria-label="Selected tags"></ul>
        <div class="input-group">
          <input type="search" class="form-control" id="tag-query" maxlength="100" autocomplete="off"
            placeholder="Find or create a tag" aria-controls="tag-results" aria-describedby="tag-help">
          <button type="button" class="btn btn-outline-secondary" id="tag-search">${icon("magnify")} Search</button>
        </div>
        <div id="tag-help" class="form-text">Optional. Search by name or slug, or search with an empty field to browse.</div>
        <div id="tag-status" class="form-text text-break" role="status"></div>
        <div id="tag-results" hidden>
          <ul id="tag-choices" class="list-unstyled mb-0" aria-label="Matching tags"></ul>
          <button class="btn btn-sm btn-outline-secondary mt-2" type="button" id="tag-more" hidden>More results</button>
          <button class="btn btn-sm btn-outline-secondary mt-2 text-wrap text-break" type="button" id="tag-new" hidden></button>
        </div>
        <section id="tag-review" aria-labelledby="tag-title" hidden>
          <h3 class="h4 mb-1 text-break" id="tag-title"></h3>
          <p class="mb-2">This creates a tag immediately in the current inventory, even if you cancel this form. Save the object to assign it.</p>
          <label for="tag-slug" class="form-label">Tag slug</label>
          <input id="tag-slug" class="form-control" autocomplete="off" maxlength="100" aria-describedby="tag-slug-help">
          <div class="form-text" id="tag-slug-help">Use letters A–Z, numbers, hyphens and underscores.</div>
          <div class="d-flex gap-2 flex-wrap mt-3">
            <button type="button" class="btn btn-primary" id="tag-confirm">Create and select tag</button>
            <button type="button" class="btn btn-outline-secondary" id="tag-cancel">Cancel</button>
          </div>
        </section>
        <div class="text-break" id="tag-error" role="alert"></div>
      </fieldset>
    </div>
  </div>`;
}

export function bindTagPicker() {
  const picker = document.querySelector<HTMLFieldSetElement>("#tag-picker");
  const form = picker?.form;
  if (!picker || !form) return;
  const field = $<HTMLInputElement>("#id_tags");
  const initial: Selection[] = JSON.parse(field.dataset.initial ?? "[]");
  const selected = new Map<number, string>();
  const chips = $("#tag-chips");
  const query = $<HTMLInputElement>("#tag-query");
  const searchButton = $<HTMLButtonElement>("#tag-search");
  const status = $("#tag-status");
  const error = $("#tag-error");
  const results = $("#tag-results");
  const choices = $("#tag-choices");
  const more = $<HTMLButtonElement>("#tag-more");
  const create = $<HTMLButtonElement>("#tag-new");
  const review = $("#tag-review");
  const slug = $<HTMLInputElement>("#tag-slug");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  let matches: Row[] = [];
  let term = "";
  function render() {
    field.value =
      selected.size || initial.length
        ? JSON.stringify([...selected.keys()])
        : "";
    mount(
      chips,
      [...selected].map(
        ([
          id,
          label,
        ]) => h`<li><button type="button" data-tag-remove="${id}" aria-label="Remove ${label}">
      <span>${label}</span>${icon("close")}</button></li>`,
      ),
    );
    for (const button of chips.querySelectorAll<HTMLButtonElement>("button")) {
      button.onclick = () => {
        const id = Number(button.dataset.tagRemove);
        const label = selected.get(id);
        selected.delete(id);
        closeSearch();
        render();
        status.textContent = `Removed ${label} from this selection.`;
        query.focus();
      };
    }
  }
  function closeSearch() {
    clearTimeout(timer);
    active?.abort();
    matches = [];
    term = "";
    query.disabled = false;
    searchButton.disabled = false;
    results.hidden = review.hidden = create.hidden = more.hidden = true;
    choices.replaceChildren();
    status.textContent = error.textContent = "";
  }
  function reset() {
    closeSearch();
    selected.clear();
    for (const { id, label } of initial) selected.set(id, label);
    render();
  }
  function select(row: Row, created = false) {
    const label = display(row);
    selected.set(row.id, label);
    query.value = "";
    closeSearch();
    render();
    status.textContent = created
      ? `Created and selected ${label}. Save the object to assign it.`
      : `Selected ${label}.`;
    query.focus();
  }
  function showResults(hasMore: boolean) {
    const exact = matches.find((row) =>
      [row.name, row.slug].some(
        (value) =>
          typeof value === "string" &&
          value.toLowerCase() === term.toLowerCase(),
      ),
    );
    const applicable = matches.filter(
      (row) =>
        !Array.isArray(row.object_types) ||
        !row.object_types.length ||
        row.object_types.includes(picker?.dataset.model),
    );
    const available = applicable.filter((row) => !selected.has(row.id));
    mount(
      choices,
      available.map(
        (
          row,
        ) => h`<li><button type="button" data-tag-add="${row.id}" aria-label="Select ${display(row)}">
      ${icon("plus")} <span>${display(row)}</span> <small>${row.slug}</small></button></li>`,
      ),
    );
    for (const [index, button] of choices
      .querySelectorAll<HTMLButtonElement>("button")
      .entries())
      button.onclick = () => select(available[index]);
    more.hidden = !hasMore;
    create.hidden = !term || Boolean(exact) || hasMore;
    create.textContent = `Create “${term}”…`;
    results.hidden = !available.length && more.hidden && create.hidden;
    status.textContent =
      exact && !applicable.includes(exact)
        ? "This tag is restricted to other object types."
        : exact && selected.has(exact.id)
          ? "This tag is already selected."
          : available.length
            ? `${available.length} available. Select a tag to add it.`
            : hasMore
              ? "No available tags on this page."
              : "No available tags found.";
  }
  async function search(append = false) {
    if (!append) closeSearch();
    if (!append) term = query.value.trim();
    const controller = new AbortController();
    active = controller;
    const params = new URLSearchParams({
      q: term,
      limit: "25",
      offset: String(matches.length),
      ordering: "name",
    });
    status.textContent = "Searching tags…";
    error.textContent = "";
    more.disabled = true;
    try {
      const page = await request<ListResult>(
        endpoint + "?" + params,
        "GET",
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      matches.push(...page.results);
      showResults(
        Boolean(
          page.next && page.results.length && matches.length < page.count,
        ),
      );
    } catch (reason) {
      if (controller.signal.aborted) return;
      status.textContent = "";
      error.textContent =
        reason instanceof Error ? reason.message : "Unable to load tags.";
    } finally {
      if (!controller.signal.aborted) more.disabled = false;
    }
  }
  reset();
  form.addEventListener("reset", reset);
  query.oninput = () => {
    closeSearch();
    if (query.value.trim()) timer = setTimeout(() => void search(), 200);
  };
  searchButton.onclick = () => void search();
  more.onclick = () => void search(true);
  function cancel() {
    closeSearch();
    query.focus();
  }
  picker.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
    if (
      event.key === "Enter" &&
      !event.isComposing &&
      (event.target === query || event.target === slug)
    ) {
      event.preventDefault();
      if (event.target === query) void search();
      else $("#tag-confirm").focus();
    }
  };
  create.onclick = () => {
    if (!term || create.hidden || term !== query.value.trim()) return;
    query.disabled = searchButton.disabled = true;
    results.hidden = true;
    status.textContent = "";
    $("#tag-title").textContent = `Create “${term}”?`;
    slug.value = term
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\w]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 100);
    review.hidden = false;
    slug.focus();
  };
  $("#tag-cancel").onclick = cancel;
  // A parent form submission must never implicitly accept or discard a tag review.
  form.addEventListener(
    "submit",
    (event) => {
      if (review.hidden) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      status.textContent =
        "Confirm or cancel the new tag before saving the object.";
      slug.focus();
    },
    true,
  );
  $("#tag-confirm").onclick = () => {
    if (review.hidden || !term || term !== query.value.trim()) return;
    const value = slug.value.trim();
    if (!/^[-\w]{1,100}$/.test(value)) {
      error.textContent = "Enter a valid tag slug.";
      slug.focus();
      return;
    }
    return submit(form, async () => {
      picker.disabled = true;
      error.textContent = "";
      status.textContent = "Creating tag…";
      try {
        const row = await request<Row>(endpoint, "POST", {
          name: term,
          slug: value,
        });
        picker.disabled = false;
        select(row, true);
      } catch (reason) {
        picker.disabled = false;
        status.textContent = "";
        error.textContent =
          reason instanceof Error ? reason.message : "Unable to create tag.";
        slug.focus();
      }
    });
  };
}
