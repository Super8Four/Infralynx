import {
  $,
  api,
  h,
  icon,
  mount,
  notify,
  request,
  screen,
  setBranchResolver,
  submit,
} from "./common.js";
import { timestamp, type Preferences } from "./settings.js";
import type { Data, Resource, User } from "./types.js";

const endpoint = "/api/plugins/branching/branches/";
const schema = /^[a-z0-9]{8}$/;

interface Branch {
  parent_id: number | null;
  parent_name: string | null;
  depth: number;
  change_count: number;
  id: number;
  schema_id: string;
  name: string;
  description: string;
  status: "ready" | "merged";
  owner: string;
  created: string;
  last_updated: string;
  last_sync: string | null;
  merged_time: string | null;
}
interface Change {
  path: string;
  id: number;
  action: "create" | "update" | "delete";
  fields: string[];
  conflicts: string[];
  base: Data | null;
  main: Data | null;
  branch: Data | null;
}
interface Diff {
  count: number;
  conflicts: number;
  results: Change[];
}
const actions = {
  sync: { title: "Sync", hint: "Bring changes from main into this branch." },
  merge: {
    title: "Merge",
    hint: "Apply this branch to main and mark it merged.",
  },
  revert: {
    title: "Revert",
    hint: "Undo this merge in main and reopen the branch.",
  },
};
type Action = keyof typeof actions;
interface Outcome extends Diff {
  action: Action;
  committed: boolean;
  branch: Branch;
}
type Pending = { branch: Branch; action: Action | "delete" };
type Selection = Pick<Branch, "schema_id" | "name">;

function selection(raw: string | null): Selection | undefined {
  if (raw === null) return;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      "schema_id" in value &&
      typeof value.schema_id === "string" &&
      schema.test(value.schema_id) &&
      "name" in value &&
      typeof value.name === "string"
    )
      return { schema_id: value.schema_id, name: value.name };
  } catch {
    // An unreadable selection must never redirect a write to main.
  }
}

export function branchSession(
  user: User,
  catalog: Resource[],
  prefs: Preferences,
) {
  const key = "infralynx:branch:" + user.username;
  const enabled = user.write && Boolean(prefs.BRANCHING_ENABLED);
  const paths = new Set([
    ...catalog.map((resource) => api(resource.path)),
    "/api/search/",
    "/api/ipam/map/",
    "/api/dcim/connected-device/",
    "/api/dcim/cable-terminations/",
  ]);
  let raw = sessionStorage.getItem(key);
  let current = selection(raw);
  let unavailable = false;
  const banner = $("#branch-banner");
  function blocked() {
    return !enabled || !current || unavailable;
  }

  // The displayed page is bound to its original selection. This also protects
  // an edit form restored from browser history after switching branches.
  setBranchResolver((path) => {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
      return;
    const [, , app, model] = url.pathname.split("/");
    const base =
      url.pathname === "/api/search/" ? url.pathname : `/api/${app}/${model}/`;
    if (!paths.has(base)) return;
    if (sessionStorage.getItem(key) !== raw)
      throw new Error(
        "The branch selection changed. Reload this page before continuing.",
      );
    if (raw === null) return;
    if (blocked())
      throw new Error(
        "This branch is unavailable. Choose another branch or return to main.",
      );
    return current?.schema_id;
  });
  function renderBanner() {
    banner.hidden = raw === null;
    if (banner.hidden) {
      banner.replaceChildren();
      return;
    }
    mount(
      banner,
      h`<div class="d-flex flex-wrap gap-2 align-items-center">
      <div class="me-auto text-break">
        ${icon("source-branch")} <strong>${current?.name ?? "Unknown branch"}</strong>
        ${current ? h`<code>${current.schema_id}</code>` : ""}
        ${blocked() ? "This branch is unavailable. Inventory access is paused." : "Inventory changes in this tab go to this branch."}
      </div>
      ${enabled ? h`<a class="btn btn-sm btn-outline-secondary" href="/branches/">Manage branches</a>` : ""}
      <button type="button" class="btn btn-sm btn-primary" id="branch-return">Return to main</button>
    </div>`,
    );
    $("#branch-return").onclick = () => {
      sessionStorage.removeItem(key);
      // Keep the old resolver in place until navigation discards the form.
      location.replace("/");
    };
  }
  renderBanner();
  return {
    time: (value: string) => timestamp(value, prefs),
    operator: user.write,
    enabled,
    maintenance: Boolean(prefs.MAINTENANCE_MODE),
    selected: (branch: Branch) => branch.schema_id === current?.schema_id,
    reconcile(rows: Branch[]) {
      unavailable = Boolean(
        current &&
        !rows.some(
          (row) =>
            row.schema_id === current?.schema_id && row.status === "ready",
        ),
      );
      renderBanner();
    },
    select(branch: Branch) {
      if (
        !enabled ||
        branch.status !== "ready" ||
        !schema.test(branch.schema_id)
      )
        throw new Error("Choose a ready branch.");
      const next = { schema_id: branch.schema_id, name: branch.name };
      const encoded = JSON.stringify(next);
      sessionStorage.setItem(key, encoded);
      raw = encoded;
      current = next;
      unavailable = false;
      renderBanner();
    },
  };
}
type Session = ReturnType<typeof branchSession>;

function diffView(report: Diff, revert: boolean) {
  return h`<p class="mb-2">
    ${report.count} ${report.count === 1 ? "change" : "changes"} ·
    <strong class="${report.conflicts ? "text-danger" : "text-success"}">${report.conflicts} ${report.conflicts === 1 ? "conflict" : "conflicts"}</strong>
  </p>
  ${report.conflicts ? h`<p class="alert alert-warning">Resolve the conflicts and preview again before committing.</p>` : ""}
  ${report.results.map(
    (row) => h`<details class="border rounded p-2 mb-2 text-break">
    <summary class="fw-semibold">${row.action} · ${row.path} #${row.id}
      ${row.conflicts.length ? h`<span class="badge text-bg-danger">Conflicts</span>` : ""}
    </summary>
    <p class="mb-1 mt-2">Changed fields · ${row.fields.join(", ") || "Entire object"}</p>
    ${row.conflicts.length ? h`<p class="text-danger">Conflicting fields · ${row.conflicts.join(", ")}</p>` : ""}
    <div class="row g-2">${(["base", "main", "branch"] as const).map(
      (key) =>
        h`<div class="col-12 col-xl-4">
        <strong>${revert ? { base: "After merge", main: "Current main", branch: "Before merge" }[key] : { base: "Base", main: "Main", branch: "Branch" }[key]}</strong>
        <pre class="message mb-1">${row[key] === null ? "Object absent" : JSON.stringify(row[key], null, 2)}</pre>
      </div>`,
    )}
    </div>
  </details>`,
  )}`;
}

/** Draw an event timeline, not an inferred commit history. Each retained branch
 * has one lane. A fork starts at its stored parent and a merge returns to main.
 * Columns show event order rather than wall-clock duration. */
function branchGraph(rows: Branch[]) {
  const lanes = new Map(rows.map((b, i) => [b.id, i + 1]));
  const events = rows
    .flatMap((b) => [
      { id: b.id, time: Date.parse(b.created), merge: false },
      ...(b.merged_time
        ? [{ id: b.id, time: Date.parse(b.merged_time), merge: true }]
        : []),
    ])
    .sort(
      (a, b) =>
        a.time - b.time || a.id - b.id || Number(a.merge) - Number(b.merge),
    );
  const width = Math.max(710, 310 + events.length * 62),
    height = 72 + rows.length * 46;
  const y = (lane: number) => 36 + lane * 46;
  const colors = ["#ef5874", "#60ccda", "#91abff", "#efb672", "#c49af4"];
  const column = (b: Branch, merge: boolean) =>
    236 + events.findIndex((e) => e.id === b.id && e.merge === merge) * 60;
  const open = rows.filter((b) => b.status === "ready").length;
  return h`<div class="graph-header"><div><h2>Branch history</h2><span class="ip-caption">Select a name to review its changes</span></div>
 <div class="graph-key"><span>${open} ready</span><span>${rows.length - open} merged</span></div></div>
 <div class="branch-canvas" tabindex="0" aria-label="Scroll through branch history">
 <svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="Branch and merge history" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
 <text x="20" y="41" class="lane-title">main</text>
 <path d="M192 36 H${width - 30}" fill="none" stroke="#7ca8cb" stroke-width="3"/>
 <circle cx="192" cy="36" r="6" fill="#b4d0e7"/>
 ${rows.map((b, i) => {
   const color = colors[i % colors.length],
     start = column(b, false),
     lane = y(i + 1),
     parent = b.parent_id ? lanes.get(b.parent_id) : 0;
   const end = b.merged_time ? column(b, true) : width - 42;
   return h`<g class="graph-branch">
   <title>${b.parent_name ?? "main"} → ${b.name}${b.merged_time ? " → main" : ""}</title>
   <line x1="16" y1="${lane - 23}" x2="${width - 15}" y2="${lane - 23}" stroke="currentColor" stroke-opacity=".08"/>
   <a href="#branch-${b.id}" aria-label="Review ${b.name}"><text x="20" y="${lane + 5}" class="lane-title">${b.name.length > 19 ? b.name.slice(0, 18) + "…" : b.name}</text></a>
   ${
     parent === undefined
       ? h`<text x="${start - 25}" y="${lane - 11}" class="lane-caption">Source removed</text>`
       : h`
   <path d="M${start - 27} ${y(parent)} C${start + 2} ${y(parent)} ${start - 28} ${lane} ${start} ${lane}" stroke="${color}" stroke-width="3" fill="none"/>
   <circle cx="${start - 27}" cy="${y(parent)}" r="4" fill="${color}"/>`
   }
   <path d="M${start} ${lane} H${end - 20}" fill="none" stroke="${color}" stroke-width="3"/>
   <circle cx="${start}" cy="${lane}" r="5" fill="${color}"/>
   ${b.merged_time ? h`<path d="M${end - 20} ${lane} C${end + 9} ${lane} ${end - 12} 36 ${end + 18} 36" stroke="${color}" stroke-width="3" fill="none"/><circle cx="${end + 18}" cy="36" r="7" fill="#182a38" stroke="${color}" stroke-width="3"/>` : h`<circle cx="${end - 20}" cy="${lane}" r="8" fill="#182a38" stroke="${color}" stroke-width="3"/>`}
   </g>`;
 })}</svg></div>`;
}

function rowView(branch: Branch, session: Session) {
  const selected = session.selected(branch);
  const ready = branch.status === "ready";
  function action(key: string, title: string, style = "outline-secondary") {
    return h`<button class="btn btn-sm btn-${style}" type="submit" data-branch-id="${branch.id}"
      data-branch-action="${key}" aria-label="${title} · ${branch.name}">${title}</button>`;
  }
  return h`<li class="list-group-item p-3" id="branch-${branch.id}" tabindex="-1" data-branch-row="${branch.id}">
    <div class="d-flex align-items-center flex-wrap gap-2">
      <h3 class="m-0 text-break">${branch.name}</h3>
      <span class="badge text-bg-${ready ? "success" : "secondary"}">${ready ? "Ready" : "Merged"}</span>
      ${selected && ready ? h`<span class="badge text-bg-primary">Active in this tab</span>` : ""}
    </div>
    ${branch.description ? h`<p class="message mb-1 mt-1">${branch.description}</p>` : ""}
    <div class="small text-muted text-break mt-1">From <strong>${branch.parent_name ?? "main"}</strong> · ${branch.change_count ?? 0} ${branch.change_count === 1 ? "change" : "changes"} · <code>${branch.schema_id}</code> · ${branch.owner} · Updated ${session.time(branch.last_updated)}</div>
    <div class="d-flex gap-2 flex-wrap mt-3">
      ${ready && !selected ? action("select", "Use branch", "primary") : ""}
      ${action("diff", "View changes")} ${ready && !session.maintenance ? action("fork", "Branch from here") : ""}
      ${session.maintenance ? "" : ready ? [action("sync", "Preview sync"), action("merge", "Preview merge")] : action("revert", "Preview revert")}
      ${session.maintenance ? "" : action("delete", "Delete", "outline-danger")}
    </div>
  </li>`;
}

export async function branches(session: Session) {
  if (!session.operator)
    return screen(
      "Access denied",
      h`<p>Only administrators can manage branches.</p>`,
    );
  if (!session.enabled)
    return screen(
      "Branching is disabled",
      h`<p>Enable branching in <a href="/admin/settings/branching/">Settings</a> to manage branches.</p>`,
    );

  const { results: rows } = await request<{ count: number; results: Branch[] }>(
    endpoint,
  );
  screen(
    "Branches",
    h`<form id="branch-actions">
    <section aria-label="Branch preview" id="branch-review" tabindex="-1" hidden></section>
    <section id="branch-graph" class="card mb-3"></section>
    <div class="row g-3">
      ${
        session.maintenance
          ? ""
          : h`<div class="col-12 col-xl-4">
        <section class="card">
          <h2 class="card-header">New branch</h2>
          <div class="card-body">
            <p class="text-secondary">Fork main or a ready branch. A merge includes inherited changes and goes directly to main.</p>
            <label class="form-label" for="branch-parent">Start from</label><select class="form-select mb-3" id="branch-parent" form="branch-new"></select>
            <label class="form-label" for="branch-name">Name</label>
            <input class="form-control mb-3" id="branch-name" maxlength="100" required form="branch-new">
            <label class="form-label" for="branch-description">Description</label>
            <textarea class="form-control mb-3" id="branch-description" rows="3" maxlength="200" form="branch-new"></textarea>
            <button type="submit" id="branch-create" form="branch-new" class="btn btn-primary">${icon("plus")} Create branch</button>
          </div>
        </section>
      </div>`
      }
      <section class="col-12 ${session.maintenance ? "" : "col-xl-8"}" aria-label="Inventory branches">
        <div class="card">
          <h2 class="card-header">Inventory branches</h2>
          <ul id="branch-list" class="list-group list-group-flush"></ul>
        </div>
      </section>
    </div>
  </form>
  <form id="branch-new"></form>`,
    {
      subtitle: h`<span class="text-secondary">Choose a branch for this tab. Preview changes before applying them.</span>`,
    },
  );
  const form = $<HTMLFormElement>("#branch-actions");
  const create = $<HTMLFormElement>("#branch-new");
  const review = $("#branch-review");
  let pending: Pending | undefined;
  function draw() {
    session.reconcile(rows);
    mount($("#branch-graph"), branchGraph(rows));
    const parent = document.querySelector<HTMLSelectElement>("#branch-parent");
    if (parent) {
      const value = parent.value;
      mount(
        parent,
        h`<option value="">main</option>${rows.filter((b) => b.status === "ready").map((b) => h`<option value="${b.id}">${b.name}</option>`)}`,
      );
      if (rows.some((b) => b.status === "ready" && String(b.id) === value))
        parent.value = value;
    }
    mount(
      $("#branch-list"),
      rows.length
        ? rows.map((row) => rowView(row, session))
        : h`<li class="list-group-item p-4 text-muted">No branches yet.</li>`,
    );
  }
  function closeReview() {
    pending = undefined;
    review.hidden = true;
    review.replaceChildren();
  }
  function preview(title: string, content: unknown, confirm?: Pending) {
    pending = confirm;
    review.hidden = false;
    const deleting = confirm?.action === "delete";
    mount(
      review,
      h`<div class="card mb-3">
      <h2 class="card-header text-break">${title}</h2>
      <div class="card-body">${content}
        <div class="d-flex gap-2 flex-wrap mt-3">
          <button type="button" class="btn btn-outline-secondary" id="branch-close">Close</button>
          ${
            confirm
              ? h`<button type="submit" id="${deleting ? "branch-delete-confirm" : "branch-commit"}"
            data-branch-action="commit" class="btn btn-${deleting ? "danger" : "primary"}">
            ${confirm.action === "delete" ? "Delete branch" : "Confirm " + confirm.action}
          </button>`
              : ""
          }
        </div>
      </div>
    </div>`,
    );
    $("#branch-close").onclick = closeReview;
    review.focus();
  }
  draw();
  create.onsubmit = (event) => {
    event.preventDefault();
    return submit(form, async () => {
      closeReview();
      const parentId = $<HTMLSelectElement>("#branch-parent").value;
      const branch = await request<Branch>(endpoint, "POST", {
        ...(parentId ? { parent_id: Number(parentId) } : {}),
        name: $<HTMLInputElement>("#branch-name").value.trim(),
        description: $<HTMLTextAreaElement>("#branch-description").value,
      });
      rows.push(branch);
      create.reset();
      draw();
      notify(`Created ${branch.name}.`, "success");
    });
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const control = event.submitter;
    if (!control) return;
    const action = control.dataset.branchAction;
    return submit(form, async () => {
      const previous = pending;
      closeReview();
      if (action === "commit") {
        if (!previous || session.maintenance) return;
        const { branch, action: operation } = previous;
        const index = rows.indexOf(branch);
        if (index < 0) return;
        const path = endpoint + branch.id + "/";
        if (operation === "delete") {
          await request(path, "DELETE");
          rows.splice(index, 1);
          draw();
          notify(`Deleted ${branch.name}.`, "success");
        } else {
          const result = await request<Outcome>(
            path + operation + "/",
            "POST",
            { commit: true },
          );
          if (
            !result.committed ||
            result.action !== operation ||
            result.branch.id !== branch.id
          )
            throw new Error(
              "The branch action was not confirmed. Refresh before continuing.",
            );
          rows[index] = result.branch;
          draw();
          notify(
            `${actions[operation].title} complete for ${branch.name}.`,
            "success",
          );
        }
        return;
      }
      const branch = rows.find(
        (row) => row.id === Number(control.dataset.branchId),
      );
      if (!branch) return;
      const path = endpoint + branch.id + "/";
      if (action === "fork") {
        $<HTMLSelectElement>("#branch-parent").value = String(branch.id);
        $("#branch-name").focus();
        return;
      }
      if (action === "select") {
        const current = await request<Branch>(path);
        if (current.schema_id !== branch.schema_id)
          throw new Error("Refresh the branch list.");
        session.select(current);
        draw();
        notify(`Using ${current.name} in this tab.`, "success");
      } else if (action === "delete" && !session.maintenance) {
        preview(
          `Delete ${branch.name}?`,
          h`<p>This removes the branch and its history permanently. Any merged changes stay in main and can no longer be reverted through this branch.</p>`,
          { branch, action },
        );
      } else if (action === "diff") {
        const report = await request<Diff>(path + "diff/");
        preview(`Changes · ${branch.name}`, diffView(report, false));
      } else if (
        !session.maintenance &&
        (action === "sync" || action === "merge" || action === "revert")
      ) {
        const report = await request<Outcome>(path + action + "/", "POST", {
          commit: false,
        });
        if (
          report.committed !== false ||
          report.action !== action ||
          report.branch.id !== branch.id
        )
          throw new Error(
            "Could not verify the preview. Refresh before continuing.",
          );
        preview(
          `${actions[action].title} preview · ${branch.name}`,
          [
            h`<p>${actions[action].hint} No changes have been applied.</p>`,
            diffView(report, action === "revert"),
          ],
          report.conflicts ? undefined : { branch, action },
        );
      }
    });
  };
}
