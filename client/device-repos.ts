import {
  $,
  h,
  icon,
  mount,
  notify,
  page,
  request,
  screen,
  submit,
} from "./common.js";
import { timestamp, type Preferences } from "./settings.js";
import type { LibraryImport } from "./types.js";

const endpoint = "/api/library/repositories/";
const definitions = endpoint + "definitions/";
const inventory = "/api/dcim/device-types/import/";
interface Repository {
  name: string;
  revision: string;
  definitions: number;
  images: number;
  linked: number;
  updated: string;
}
interface Job {
  name: string;
  status: "loading" | "complete" | "failed";
  definitions: number;
  images: number;
  error?: string;
}
interface State {
  repositories: Repository[];
  job: Job | null;
}
interface Definition {
  id: number;
  slug: string;
  model: string;
  manufacturer: string;
  front: boolean;
  rear: boolean;
}
type Detail = Definition & { yaml: string };

function syncControls() {
  return h`<form id="repo-sync" class="card">
    <h2 class="card-header">Sync a public repository</h2>
    <fieldset class="card-body" id="repo-sync-fields">
      <label class="form-label" for="repo-name">GitHub owner and repository</label>
      <input class="form-control" id="repo-name" required maxlength="140" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="owner/repository" value="netbox-community/devicetype-library">
      <label class="form-label mt-3" for="repo-revision">Revision</label>
      <input class="form-control" id="repo-revision" required maxlength="120" autocomplete="off" autocapitalize="none" spellcheck="false" value="HEAD" aria-describedby="repo-revision-help">
      <div id="repo-revision-help" class="form-text">Use HEAD, a branch name or a commit SHA.</div>
      <p class="mt-3 mb-2">The server downloads public archives from GitHub’s codeload service. Never enter a token or credentials.</p>
      <p class="text-secondary">The upstream library is about 1.1 GB. Allow time for the download and extra disk space to unpack it.</p>
      <button class="btn btn-outline-secondary" id="repo-review" type="submit">Review sync</button>
      <section id="repo-confirmation" aria-labelledby="sync-title" hidden>
        <h3 class="h4 text-break" id="sync-title"></h3>
        <p>A successful sync replaces only this repository’s library catalog. Other repositories and inventory records stay unchanged.</p>
        <div class="btn-list">
          <button class="btn btn-primary" type="submit" id="repo-confirm">Confirm sync</button>
          <button class="btn btn-outline-secondary" type="button" id="repo-cancel">Cancel</button>
        </div>
      </section>
    </fieldset>
  </form>`;
}

function repositoryInfo(repo: Repository, prefs?: Preferences) {
  return h`<div class="d-flex gap-2 flex-wrap align-items-center my-3">
    <div class="me-auto small text-break"><div>Revision <code class="text-wrap">${repo.revision}</code></div>
      <div class="text-secondary">Updated ${prefs ? timestamp(repo.updated, prefs) : repo.updated}</div>
    </div>
    <a class="btn btn-sm btn-outline-secondary" id="repo-backup" download href="${endpoint}archive/?${new URLSearchParams({ name: repo.name })}">${icon("download")} Download backup</a>
  </div>
  <dl class="repo-metrics">
    ${[
      ["Definitions", repo.definitions],
      ["Images", repo.images],
      ["Matched images", repo.linked],
    ].map(
      ([label, count]) =>
        h`<div><dt>${label}</dt><dd>${Number(count).toLocaleString()}</dd></div>`,
    )}
  </dl>
  <p class="form-text">Backups contain the YAML definitions and images in a tar.gz archive.</p>`;
}

function detailPanel(entry: Detail, write: boolean) {
  return h`<section class="card mt-3" aria-labelledby="definition-title">
    <div class="card-header flex-wrap gap-2">
      <h2 class="card-title me-auto text-break" tabindex="-1" id="definition-title">${entry.manufacturer} ${entry.model}</h2>
      <button type="button" class="btn btn-sm btn-outline-secondary" id="definition-back">Back to results</button>
    </div>
    <div class="card-body">
      <div class="repo-images">
        ${(["front", "rear"] as const).map((side) =>
          entry[side]
            ? h`<figure>
          <img alt="${entry.model} ${side} view" src="${definitions}${entry.id}/${side}/">
          <figcaption class="text-secondary">${side === "front" ? "Front" : "Rear"}</figcaption>
        </figure>`
            : "",
        )}
      </div>
      <details><summary>View YAML definition</summary><pre class="message mt-2">${entry.yaml}</pre></details>
      ${
        write
          ? h`<form id="definition-action" class="mt-3">
        <fieldset id="definition-actions">
          <p>Preview this device type before importing it into the current inventory branch.</p>
          <button class="btn btn-outline-secondary" type="submit" id="definition-preview">Preview import</button>
          <div id="definition-summary" class="text-break mt-2" role="status" tabindex="-1"></div>
        </fieldset>
      </form>`
          : ""
      }
    </div>
  </section>`;
}

export async function deviceRepos(write: boolean, prefs?: Preferences) {
  let state = await request<State>(endpoint);
  screen(
    "Settings · Device library",
    h`<div id="device-library" class="row g-3">
    <div class="col-12 col-xl-8">
      <form class="card" id="definition-finder">
        <h2 class="card-header">Installed repositories</h2>
        <fieldset id="repo-catalog">
          <div class="card-body">
            <label for="repository-select" class="form-label">Library repository</label>
            <select id="repository-select" class="form-select"></select>
            <div id="repository-info"></div>
            <label class="form-label" for="definition-query">Find a device type</label>
            <div class="input-group">
              <input id="definition-query" type="search" maxlength="200" class="form-control" placeholder="Manufacturer, model or slug" aria-describedby="definition-count">
              <button id="definition-search" class="btn btn-primary" type="submit">${icon("magnify")} Search</button>
            </div>
            <div class="form-text" id="definition-count" role="status"></div>
          </div>
          <ul id="definition-results" class="list-group list-group-flush" aria-label="Matching definitions"></ul>
        </fieldset>
      </form>
      <div id="definition-detail"></div>
    </div>
    <aside class="col-12 col-xl-4">
      <div class="card card-body mb-3">
        <h2 class="card-title">Sync status</h2>
        <div id="repo-status" class="text-break" role="status"></div>
        <button type="button" class="btn btn-sm btn-outline-secondary mt-2" id="repo-refresh" hidden>Retry status check</button>
      </div>
      ${write ? syncControls() : ""}
      <div class="card card-body mt-3">
        <h2 class="card-title">Private repositories</h2>
        <p>Use the offline CLI with a local checkout. Check the files first, then follow the offline import instructions in <code>docs/DEVICE_REPOS.md</code>.</p>
        <code class="text-wrap">node tools/device-repo.ts check &lt;local-directory&gt;</code>
      </div>
    </aside>
  </div>`,
    {
      subtitle: h`<span class="text-secondary">Browse stored definitions and images. Syncs update the shared library. Inventory imports are separate.</span>`,
    },
  );
  const root = $("#device-library");
  const finder = $<HTMLFormElement>("#definition-finder");
  const catalog = $<HTMLFieldSetElement>("#repo-catalog");
  const select = $<HTMLSelectElement>("#repository-select");
  const info = $("#repository-info");
  const query = $<HTMLInputElement>("#definition-query");
  const count = $("#definition-count");
  const results = $("#definition-results");
  const detail = $("#definition-detail");
  const status = $("#repo-status");
  const retry = $<HTMLButtonElement>("#repo-refresh");
  const syncFields =
    root.querySelector<HTMLFieldSetElement>("#repo-sync-fields");
  let selected: Repository | undefined;
  let generation = 0;
  let importing = false;
  let queuing = false;
  let timer: number | undefined;

  function updateLocks() {
    const loading = state.job?.status === "loading" || queuing;
    if (syncFields) syncFields.disabled = loading || importing;
    catalog.disabled = !selected || importing;
    const actions = detail.querySelector<HTMLFieldSetElement>(
      "#definition-actions",
    );
    if (actions) actions.disabled = loading;
  }
  function clearResults() {
    generation++;
    results.replaceChildren();
    detail.replaceChildren();
    count.textContent = selected ? "Search with an empty field to browse." : "";
  }
  function chooseRepository() {
    selected = state.repositories.find((repo) => repo.name === select.value);
    query.value = "";
    clearResults();
    mount(
      info,
      selected
        ? repositoryInfo(selected, prefs)
        : h`<p class="text-secondary my-3">No repositories installed. ${write ? "Sync a public repository or use the offline CLI." : "Ask an administrator to install a repository."}</p>`,
    );
    updateLocks();
  }
  function refreshCatalog() {
    const repos = state.repositories;
    mount(
      select,
      repos.length
        ? repos.map(
            (repo) =>
              h`<option value="${repo.name}" ${repo.name === selected?.name ? h`selected` : ""}>${repo.name}</option>`,
          )
        : h`<option value="">No repositories</option>`,
    );
    const current = repos.find((repo) => repo.name === select.value);
    if (
      !selected ||
      selected.name !== current?.name ||
      selected.updated !== current.updated ||
      selected.revision !== current.revision ||
      selected.definitions !== current.definitions ||
      selected.images !== current.images ||
      selected.linked !== current.linked
    )
      chooseRepository();
  }
  select.onchange = chooseRepository;
  query.oninput = clearResults;

  function progress(job: Job | null) {
    retry.hidden = true;
    if (!job) {
      status.textContent = "No sync in progress.";
      return;
    }
    mount(
      status,
      h`<strong>${job.name}</strong>
      <div class="mt-1">${job.status === "loading" ? "Syncing…" : job.status === "complete" ? "Sync complete" : "Sync failed"}</div>
      <div class="text-secondary">${job.definitions.toLocaleString()} definitions · ${job.images.toLocaleString()} images</div>
      ${job.status === "loading" ? h`<progress aria-label="Sync in progress" class="w-100 mt-2"></progress>` : ""}
      ${job.status === "failed" ? h`<p class="mt-2 mb-0">${job.error || "Check the source and try again."}</p>` : ""}`,
    );
    if (job.status === "loading") timer = window.setTimeout(poll, 2500);
  }
  async function poll() {
    window.clearTimeout(timer);
    if (!root.isConnected) return;
    retry.disabled = true;
    try {
      const next = await request<State>(endpoint);
      if (!root.isConnected) return;
      state = next;
      if (state.job?.status !== "loading") refreshCatalog();
      progress(state.job);
      updateLocks();
    } catch {
      status.textContent =
        "Could not refresh sync status. The server may still be processing the repository.";
      retry.hidden = false;
    } finally {
      retry.disabled = false;
    }
  }
  retry.onclick = poll;
  refreshCatalog();
  progress(state.job);

  if (write) {
    const sync = $<HTMLFormElement>("#repo-sync");
    const name = $<HTMLInputElement>("#repo-name");
    const revision = $<HTMLInputElement>("#repo-revision");
    const review = $("#repo-review");
    const confirmation = $("#repo-confirmation");
    let pending: { name: string; revision: string } | undefined;
    function resetReview() {
      pending = undefined;
      review.hidden = false;
      confirmation.hidden = true;
    }
    sync.oninput = resetReview;
    $("#repo-cancel").onclick = () => {
      resetReview();
      review.focus();
    };
    sync.onsubmit = (event) => {
      event.preventDefault();
      if (syncFields?.disabled) return;
      const source = name.value.trim();
      const ref = revision.value.trim();
      if (
        !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i.test(source) ||
        source.split("/")[1].startsWith(".")
      )
        return notify("Enter a public GitHub repository as owner/repository.");
      if (
        !/^[a-z\d][a-z\d._/-]{0,119}$/i.test(ref) ||
        ref.includes("//") ||
        ref.endsWith("/") ||
        ref.includes("..") ||
        /^(?:github_pat_[a-z\d_]{40,}|gh[pousr]_[a-z\d]{30,})$/i.test(ref)
      )
        return notify("Enter HEAD, a commit SHA or a branch name.");
      if (
        event.submitter?.id !== "repo-confirm" ||
        pending?.name !== source ||
        pending.revision !== ref
      ) {
        pending = { name: source, revision: ref };
        $("#sync-title").textContent = `Sync ${source} at ${ref}?`;
        review.hidden = true;
        confirmation.hidden = false;
        $("#repo-cancel").focus();
        return;
      }
      const payload = pending;
      resetReview();
      return submit(sync, async () => {
        queuing = true;
        updateLocks();
        try {
          const { job } = await request<{ job: Job }>(
            endpoint,
            "POST",
            payload,
          );
          state.job = job;
          progress(job);
          if (job.status !== "loading") await poll();
        } finally {
          queuing = false;
          updateLocks();
        }
      });
    };
  }

  function showDefinition(entry: Detail, back: HTMLElement) {
    mount(detail, detailPanel(entry, write));
    $("#definition-back").onclick = () => back.focus();
    $("#definition-title").focus();
    if (!write) return;
    updateLocks();
    const form = $<HTMLFormElement>("#definition-action");
    const summary = $("#definition-summary");
    let previewed = false;
    form.onsubmit = (event) => {
      event.preventDefault();
      if (importing || queuing || state.job?.status === "loading") return;
      const commit = previewed && event.submitter?.id === "definition-import";
      previewed = false;
      summary.textContent = commit ? "Importing…" : "Checking definition…";
      return submit(form, async () => {
        importing = true;
        updateLocks();
        try {
          const result = await request<LibraryImport>(inventory, "POST", {
            yaml: entry.yaml,
            repository_definition: entry.id,
            dry_run: !commit,
          });
          const row = result.results[0];
          if (
            result.dry_run !== !commit ||
            result.count !== 1 ||
            result.results.length !== 1 ||
            !row
          )
            throw new Error(
              "Expected one device type. Check the definition before continuing.",
            );
          previewed = result.dry_run;
          mount(
            summary,
            result.dry_run
              ? h`<div class="repo-review mt-2">
            <strong>${row.manufacturer} ${row.model}</strong> · ${row.components} components
            <p class="mt-1">Dry run complete. No inventory changes were made.</p>
            <button class="btn btn-primary" id="definition-import" type="submit">Import device type</button>
          </div>`
              : h`<p>Imported <a href="${page("dcim/device-types")}${row.id}/">${row.manufacturer} ${row.model}</a>.</p>`,
          );
          if (!previewed) $("#definition-preview").hidden = true;
          summary.focus();
        } catch (error) {
          summary.replaceChildren();
          throw error;
        } finally {
          importing = false;
          updateLocks();
        }
      });
    };
  }
  finder.onsubmit = (event) => {
    event.preventDefault();
    if (!selected || importing) return;
    const name = selected.name;
    const token = ++generation;
    const button = event.submitter;
    const id = button?.dataset.definition;
    detail.replaceChildren();
    return submit(finder, async () => {
      if (button && id !== undefined) {
        if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
          throw new Error("Invalid definition ID.");
        const entry = await request<Detail>(definitions + id + "/");
        if (token !== generation) return;
        if (entry.id !== Number(id) || !entry.yaml)
          throw new Error("This definition is unavailable.");
        showDefinition(entry, button);
        return;
      }
      results.replaceChildren();
      count.textContent = "Searching…";
      const params = new URLSearchParams({ name, q: query.value.trim() });
      const data = await request<{ count: number; results: Definition[] }>(
        definitions + "?" + params,
      ).finally(() => {
        if (token === generation) count.textContent = "";
      });
      if (token !== generation) return;
      count.textContent = !data.count
        ? "No matching definitions."
        : `Showing ${data.results.length} of ${data.count} matches.${data.count > data.results.length ? " Refine your search to narrow the list." : ""}`;
      mount(
        results,
        data.results.map(
          (
            entry,
          ) => h`<li class="list-group-item d-flex align-items-center flex-wrap gap-2">
        <div class="me-auto text-break"><strong>${entry.manufacturer} ${entry.model}</strong>
          <div class="small text-secondary">${entry.slug}${entry.front ? " · Front" : ""}${entry.rear ? " · Rear" : ""}</div>
        </div>
        <button class="btn btn-sm btn-outline-secondary" type="submit" data-definition="${entry.id}" aria-label="View ${entry.manufacturer} ${entry.model}">View</button>
      </li>`,
        ),
      );
    });
  };
}
