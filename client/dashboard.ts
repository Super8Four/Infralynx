import { siteMap } from "./site-map.js";
import { addressMap } from "./ip-map.js";
import { screen, notify } from "./common.js";
import type { Preferences } from "./settings.js";
import type { Data, Resource, User } from "./types.js";
import {
  $,
  api,
  display,
  getPref,
  setPref,
  h,
  mount,
  icon,
  page,
  request,
  title,
} from "./common.js";

// Paths and groups from extras.constants.DEFAULT_DASHBOARD. Only references,
// never object names or returned API data, are stored for browser bookmarks.
const groups: Record<string, string[]> = {
  "Address space": [],
  "Site map": [],
  Bookmarks: [],
  Organization: ["dcim/sites", "tenancy/tenants", "tenancy/contacts"],

  IPAM: [
    "ipam/vrfs",
    "ipam/aggregates",
    "ipam/prefixes",
    "ipam/ip-ranges",
    "ipam/ip-addresses",
    "ipam/vlans",
  ],
  Circuits: [
    "circuits/providers",
    "circuits/circuits",
    "circuits/provider-networks",
    "circuits/provider-accounts",
  ],
  DCIM: [
    "dcim/sites",
    "dcim/racks",
    "dcim/device-types",
    "dcim/devices",
    "dcim/cables",
  ],
  Virtualization: [
    "virtualization/clusters",
    "virtualization/virtual-machines",
  ],
};

interface Bookmark {
  path: string;
  id: number;
}
function refs(user: User): Bookmark[] {
  const value = getPref<unknown[]>("infralynx:bookmarks:" + user.username, []);
  return Array.isArray(value)
    ? value.filter(
        (item: unknown): item is Bookmark =>
          item !== null &&
          typeof item === "object" &&
          "path" in item &&
          "id" in item &&
          typeof item.path === "string" &&
          Number.isSafeInteger(item.id),
      )
    : [];
}

export function bookmark(user: User, path: string, id: string) {
  const button = $("#bookmark");
  const items = refs(user);
  const index = () =>
    items.findIndex((item) => item.path === path && item.id === Number(id));
  function update() {
    const saved = index() !== -1;
    button.title = saved ? "Remove bookmark" : "Bookmark";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", String(saved));
    mount(button, icon(saved ? "bookmark" : "bookmark-outline"));
  }
  update();
  button.onclick = () => {
    if (index() === -1) items.push({ path, id: Number(id) });
    else items.splice(index(), 1);
    setPref("infralynx:bookmarks:" + user.username, items);
    update();
  };
}

export async function dashboard(
  catalog: Resource[],
  user: User,
  _prefs?: Preferences,
) {
  const models = new Map(catalog.map((r) => [r.path, r]));
  const items = refs(user).filter((item) => models.has(item.path));
  const key = "infralynx:dashboard:" + user.username;
  const endpoint = "/api/extras/dashboard/";
  const layout = user.write
    ? await request<{ layout?: string[]; config?: { name?: string } }>(endpoint)
    : {};
  const saved = layout.layout?.length
    ? layout.layout
    : getPref<string[]>(key, []);
  const visible = new Set(
    Array.isArray(saved) && saved.some((v) => Object.hasOwn(groups, v))
      ? saved
      : Object.keys(groups),
  );
  let heading = layout.config?.name || getPref(key + ":name", "Dashboard");
  let saving = false;
  const counts = new Map<string, Promise<Data>>();
  let unlocked = false;
  function body(name: string) {
    if (name === "Bookmarks")
      return items.length
        ? h`<div class="list-group list-group-flush">
      ${items.map(({ path, id }) => h`<a href="${page(path)}${id}/" class="list-group-item list-group-item-action px-1 py-2" data-path="${path}" data-id="${id}">${models.get(path)?.name ?? path} #${id}</a>`)}
    </div>`
        : h`<p class="text-center text-muted">${icon("information-outline")} No bookmarks have been added yet.</p>`;
    return h`<div class="list-group list-group-flush">${groups[name]
      .filter((path) => models.has(path))
      .map(
        (path) =>
          h`<a href="${page(path)}" class="list-group-item list-group-item-action px-1 py-2">
        <div class="d-flex w-100 justify-content-between align-items-center">${title(models.get(path)?.name ?? path)}
          <strong data-path="${path}" aria-live="polite">…</strong>
        </div></a>`,
      )}</div>`;
  }
  async function draw() {
    const headings = Object.keys(groups).filter(
      (name) => unlocked || visible.has(name),
    );
    screen(
      heading,
      h`<div id="dashboard" class="overview-grid">
        ${headings.map((name) =>
          name === "Site map"
            ? h`<article class="card" id="site-widget">${unlocked ? h`<label class="p-2"><input type="checkbox" class="form-check-input" aria-label="Display site map" name="widget" value="${name}" ${visible.has(name) ? h`checked` : ""}> Show site map</label>` : ""}<div id="site-map" role="region" aria-label="Site map">Loading site map…</div></article>`
            : name === "Address space"
              ? h`<article id="address-space" class="card">${unlocked ? h`<label class="p-2"><input type="checkbox" class="form-check-input" aria-label="Display address space" name="widget" value="${name}" ${visible.has(name) ? h`checked` : ""}> Show address space</label>` : ""}<div id="map-root"><div class="p-3" role="status">Loading address space…</div></div></article>`
              : h`<article class="card infra-widget">
          <div class="card-header px-3 py-2">
            ${unlocked ? h`<input type="checkbox" class="form-check-input me-2" aria-label="Display ${name}" name="widget" value="${name}" ${visible.has(name) ? h`checked` : ""}>` : ""}
            <h2 class="card-title fs-4 fw-bold">${name}</h2>
          </div><div class="card-body p-3">${body(name)}</div></article>`,
        )}
      </div>`,
      {
        controls: h`<button type="button" class="btn btn-outline-secondary" id="unlock_dashboard">${unlocked ? "Cancel" : "Customize dashboard"}</button>
          ${
            unlocked
              ? h`<button type="button" class="btn btn-primary" id="save_dashboard">${icon("content-save-outline")} Save layout</button>
          <button type="button" class="btn btn-outline-secondary" id="reset_dashboard">Reset</button>`
              : ""
          }`,
        subtitle: unlocked
          ? h`<label class="form-label">Name<input class="form-control mt-1" id="dashboard-name" value="${heading}" maxlength="64" required></label><p>Choose the widgets to display. ${user.write ? "Your layout is saved to your account." : "Your layout is saved in this browser."}</p>`
          : h`<span class="text-muted">Network and inventory overview</span>`,
      },
    );
    const map = document.querySelector<HTMLElement>("#map-root");
    const atlas = document.querySelector<HTMLElement>("#site-map");
    const places = atlas ? siteMap(atlas, user.write) : Promise.resolve();
    const loaded = map ? addressMap(map) : Promise.resolve();
    async function persist(next: string[], name: string) {
      if (saving || !next.length || !name.trim()) {
        notify("Enter a dashboard name and choose one or more widgets.");
        return;
      }
      saving = true;
      const last = [...visible],
        previous = heading;
      visible.clear();
      for (const widget of next) visible.add(widget);
      heading = name.trim();
      unlocked = false;
      void draw();
      try {
        if (user.write)
          await request(endpoint, "PUT", {
            layout: next,
            config: { name: heading },
          });
        setPref(key, next);
        setPref(key + ":name", heading);
      } catch (error) {
        heading = previous;
        visible.clear();
        for (const widget of last) visible.add(widget);
        unlocked = true;
        void draw();
        notify(
          error instanceof Error ? error.message : "Unable to save dashboard.",
        );
      } finally {
        saving = false;
      }
    }
    $("#unlock_dashboard").onclick = () => {
      unlocked = !unlocked;
      draw();
    };
    if (unlocked) {
      $("#save_dashboard").onclick = () => {
        const selected = [
          ...document.querySelectorAll<HTMLInputElement>(
            "input[name=widget]:checked",
          ),
        ].map((c) => c.value);
        if (!selected.length) return;
        void persist(selected, $<HTMLInputElement>("#dashboard-name").value);
      };
      $("#reset_dashboard").onclick = () =>
        void persist(Object.keys(groups), "Dashboard");
      $("#dashboard").onchange = () => {
        $<HTMLButtonElement>("#save_dashboard").disabled =
          !document.querySelector("#dashboard input:checked");
      };
    }
    const queue = [
      ...document.querySelectorAll<HTMLElement>("#dashboard [data-path]"),
    ];
    async function fill() {
      while (queue.length) {
        const node = queue.shift();
        if (!node?.isConnected) return;
        const { path, id } = node.dataset;
        if (!path) continue;
        const url = api(path) + (id ? `${id}/` : "?limit=1");
        const pending = counts.get(url) ?? request<Data>(url);
        counts.set(url, pending);
        try {
          const row = await pending;
          node.textContent = id ? display(row) : String(row.count);
        } catch (error) {
          node.title = error instanceof Error ? error.message : String(error);
          node.textContent = id ? node.textContent : "Unavailable";
        }
      }
    }
    await Promise.all([loaded, places, ...Array.from({ length: 4 }, fill)]);
  }
  await draw();
}
