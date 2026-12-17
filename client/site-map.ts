import { h, icon, mount, request } from "./common.js";
import type { Data } from "./types.js";

type Point = { latitude: number; longitude: number; precision: string };
type Site = {
  id: number;
  name: string;
  address: string;
  region: string;
  status: string;
  point: Point | null;
  devices: number;
  racks: number;
  locations: number;
  prefixes: number;
  clusters: number;
};
export function coordinates(source: string) {
  let input = source.trim();
  if (input.startsWith("https://")) {
    const url = new URL(input);
    if (
      !/^(?:(?:maps|www)\.)?google\.(?:com|[a-z]{2}|co\.[a-z]{2})$/.test(
        url.hostname,
      )
    )
      return;
    const target = url.pathname.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);
    input = target
      ? target[1] + "," + target[2]
      : url.searchParams.get("query") ||
        url.searchParams.get("q") ||
        url.pathname.match(/\/place\/(-?[\d.]+,-?[\d.]+)/)?.[1] ||
        "";
  }
  const m = input.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) return;
  return {
    latitude: +Number(m[1]).toFixed(6),
    longitude: +Number(m[2]).toFixed(6),
  };
}
export function locationField() {
  return h`<div class="row mb-3 g-2"><label for="location-source" class="col-sm-3 text-lg-end col-form-label">Map pin</label><div class="col-sm-9 col-lg-7">
 <div class="input-group"><input class="form-control" type="text" id="location-source" placeholder="Coordinates or Google Maps place URL" autocomplete="off"><button type="button" id="set-pin" class="btn btn-outline-secondary">Set pin</button></div>
 <div id="pin-status" role="status" class="form-text">Optional. Paste latitude, longitude or a full Google Maps link with a pin. Review the fields before saving.</div></div></div>`;
}
export function bindLocation(form: HTMLFormElement) {
  const source = form.querySelector<HTMLInputElement>("#location-source");
  if (!source) return;
  const apply = () => {
    const status = form.querySelector<HTMLElement>("#pin-status");
    if (!status) return;
    try {
      const point = coordinates(source.value);
      if (!point) throw Error();
      for (const key of ["latitude", "longitude"] as const) {
        const field = form.querySelector<HTMLInputElement>(
          '[name="' + key + '"]',
        );
        if (!field) throw Error();
        field.value = String(point[key]);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      status.textContent =
        "Pin set to " +
        point.latitude +
        ", " +
        point.longitude +
        ". Save the site to update the dashboard.";
    } catch {
      status.textContent =
        "Use a latitude and longitude pair or a full place link with coordinates. Short links and map center URLs cannot identify a site.";
    }
  };
  form
    .querySelector<HTMLButtonElement>("#set-pin")
    ?.addEventListener("click", apply);
  source.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      apply();
    }
  };
}
function maps(query: string) {
  return h`<a class="site-google" referrerpolicy="no-referrer" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(query)}">${icon("map-marker-outline")} Open in Google Maps</a>`;
}
export function siteLink(row: Data) {
  const q =
    row.latitude != null && row.longitude != null
      ? row.latitude + "," + String(row.longitude)
      : String(row.physical_address || "");
  return q ? h`<div class="p-3">${maps(q)}</div>` : "";
}
const xy = (p: Point) => [(180 + p.longitude) / 360, (90 - p.latitude) / 180];
export async function siteMap(root: HTMLElement, canEdit: boolean) {
  try {
    const { sites } = await request<{ sites: Site[] }>("/api/dcim/site-map/");
    const placed = sites.filter(
      (s): s is Site & { point: Point } => s.point !== null,
    );
    let active: Site | undefined = placed[0] ?? sites[0];
    mount(
      root,
      h`<div class="site-top"><div><h2>Site map</h2><span>${placed.length} of ${sites.length} sites mapped · ${sites.filter((s) => s.point?.precision === "city").length} city estimates</span></div>
 <div class="btn-group" aria-label="Map controls"><button type="button" class="btn btn-outline-secondary" id="map-less" aria-label="Zoom out">−</button><button type="button" id="map-fit" class="btn btn-outline-secondary">Fit sites</button><button type="button" class="btn btn-outline-secondary" id="map-more" aria-label="Zoom in">+</button></div></div>
 <div class="sites-content"><div class="atlas" role="group" aria-label="Site locations" tabindex="0">
 <div class="atlas-land"></div>
 ${placed.map((s) => h`<button type="button" class="map-pin" data-site="${s.id}" aria-label="${s.name}" title="${s.name} · ${s.devices} devices"><svg aria-hidden="true" viewBox="0 0 32 40"><path d="M16 39C11 32 1 23 1 15a15 15 0 0 1 30 0c0 8-10 17-15 24Z"/><circle cx="16" cy="15" r="5"/></svg><span>${s.name.replace(/^Demo · /, "")}</span></button>`)}
 <small>Natural Earth</small></div>
 <div class="site-detail"><label class="form-label" for="site-selector">Locations</label>
 <select class="form-select" id="site-selector" ${!sites.length ? h`disabled` : ""}>${sites.map((s) => h`<option value="${s.id}">${s.name}${s.point ? "" : " · No pin"}</option>`)}</select>
 <div id="pin-detail" aria-live="polite"></div></div></div>`,
    );
    const find = <T extends HTMLElement = HTMLElement>(selector: string) => {
      const node = root.querySelector<T>(selector);
      if (!node) throw Error("Missing map control.");
      return node;
    };
    const view = find(".atlas"),
      land = find(".atlas-land"),
      selector = find<HTMLSelectElement>("#site-selector");
    const buttons = [...view.querySelectorAll<HTMLButtonElement>(".map-pin")];
    let x = 0.5,
      y = 0.5,
      zoom = 1;
    function position() {
      const w = view.clientWidth || 640,
        t = view.clientHeight || 300;
      const width = Math.min(w, t * 2) * zoom,
        height = width / 2;
      const left = w / 2 - x * width,
        top = t / 2 - y * height;
      Object.assign(land.style, {
        width: width + "px",
        height: height + "px",
        left: left + "px",
        top: top + "px",
      });
      const labels: { x: number; y: number }[] = [];
      buttons.forEach((button, i) => {
        const [a, b] = xy(placed[i].point);
        const px = left + a * width,
          py = top + b * height;
        button.style.left = px + "px";
        button.style.top = py + "px";
        button.hidden = px < 0 || px > w || py < 0 || py > t;
        const chosen = placed[i] === active;
        button.setAttribute("aria-pressed", String(chosen));
        const busy = labels.some(
          (p) => Math.abs(p.x - px) < 130 && Math.abs(p.y - py) < 52,
        );
        const label = button.querySelector("span");
        if (label)
          label.hidden = !chosen && (busy || px < 64 || px > w - 64 || w < 450);
        labels.push({ x: px, y: py });
      });
    }
    function fit() {
      if (placed.length) {
        const pts = placed.map((s) => xy(s.point)),
          xs = pts.map((p) => p[0]),
          ys = pts.map((p) => p[1]);
        const minX = Math.min(...xs),
          maxX = Math.max(...xs),
          minY = Math.min(...ys),
          maxY = Math.max(...ys);
        x = (minX + maxX) / 2;
        y = (minY + maxY) / 2;
        zoom = Math.min(
          14,
          0.68 / (maxX - minX || 0.001),
          0.52 / (maxY - minY || 0.001),
        );
        zoom = Math.max(1, zoom);
        if (zoom === 1) {
          x = 0.5;
          y = 0.5;
        }
      }
      position();
    }
    function select(site: Site, focus = false) {
      active = site;
      selector.value = String(site.id);
      const p = site.point;
      if (focus && p) {
        [x, y] = xy(p);
        zoom = Math.max(zoom, 6);
      }
      const query =
        p?.precision === "coordinates"
          ? p.latitude + "," + p.longitude
          : site.address;
      mount(
        find("#pin-detail"),
        h`<h3><a href="/dcim/sites/${site.id}/">${site.name}</a></h3>
    <p>${[site.region, site.address, site.status].filter(Boolean).join(" · ")}</p>
    <div class="site-numbers">${(
      [
        ["devices", "Devices"],
        ["racks", "Racks"],
        ["locations", "Locations"],
      ] as const
    ).map(
      ([key, label]) =>
        h`<a href="/dcim/${key}/?site_id=${site.id}"><b>${site[key]}</b>${label}</a>`,
    )}</div>
    <p>${site.prefixes} prefixes · ${site.clusters} clusters</p>
    <p class="small">${!p ? "No verified location. Add coordinates to place this pin." : p.precision === "city" ? "Approximate city center" : p.latitude + ", " + p.longitude}</p>
    ${query ? maps(query) : ""} ${canEdit ? h`<a href="/dcim/sites/${site.id}/edit/" class="ms-2">Edit site</a>` : ""}`,
      );
      position();
    }
    buttons.forEach((button, i) => {
      button.onclick = () => select(placed[i]);
    });
    selector.onchange = () => {
      const site = sites.find((s) => s.id === Number(selector.value));
      if (site) select(site, true);
    };
    find("#map-more").onclick = () => {
      zoom = Math.min(80, zoom * 1.7);
      position();
    };
    find("#map-less").onclick = () => {
      zoom = Math.max(1, zoom / 1.7);
      if (zoom === 1) {
        x = 0.5;
        y = 0.5;
      }
      position();
    };
    find("#map-fit").onclick = fit;
    let drag: { x: number; y: number } | undefined;
    view.onpointerdown = (e) => {
      if ((e.target as Element).closest("button")) return;
      drag = { x: e.clientX, y: e.clientY };
      view.setPointerCapture(e.pointerId);
    };
    view.onpointermove = (e) => {
      if (!drag) return;
      x = Math.min(1, Math.max(0, x + (drag.x - e.clientX) / land.offsetWidth));
      y = Math.min(
        1,
        Math.max(0, y + (drag.y - e.clientY) / land.offsetHeight),
      );
      drag = { x: e.clientX, y: e.clientY };
      position();
    };
    view.onlostpointercapture = () => {
      drag = undefined;
    };
    view.onkeydown = (e) => {
      if (e.target !== view || !e.key.startsWith("Arrow")) return;
      e.preventDefault();
      x = Math.max(
        0,
        Math.min(
          1,
          x + ({ ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key] ?? 0) / zoom,
        ),
      );
      y = Math.max(
        0,
        Math.min(1, y + ({ ArrowUp: -0.1, ArrowDown: 0.1 }[e.key] ?? 0) / zoom),
      );
      position();
    };
    if (active) select(active);
    else
      mount(
        find("#pin-detail"),
        h`<p class="mt-3">No sites yet. ${canEdit ? h`<a href="/dcim/sites/add/">Add a site</a>` : ""}</p>`,
      );
    fit();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        if (!root.isConnected) observer.disconnect();
        else position();
      });
      observer.observe(view);
    }
  } catch {
    root.textContent = "Unable to load site locations.";
  }
}
