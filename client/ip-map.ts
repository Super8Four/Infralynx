import { $, h, icon, mount, page, request } from "./common.js";

type Block = { id: number; label: string; description: string };
type Capacity = { total: string; used: number };
type Kind = "prefix" | "aggregate" | "range";
interface Cell extends Capacity {
  label: string;
  detail: string;
  status: "free" | "assigned" | "reserved" | "mixed";
  prefixId?: number;
  rangeId?: number;
  addressId?: number;
}
interface AddressMap extends Capacity {
  aggregates: Block[];
  area: (Block & { kind: Kind }) | null;
  prefixes: (Block & Capacity)[];
  ranges: (Block & Capacity)[];
  cells: Cell[];
}
const paths = {
  prefix: "ipam/prefixes",
  range: "ipam/ip-ranges",
  aggregate: "ipam/aggregates",
  address: "ipam/ip-addresses",
};
const href = (type: keyof typeof paths, id: number) =>
  page(paths[type]) + id + "/";
const states = {
  assigned: "Assigned",
  reserved: "Reserved",
  mixed: "Mixed",
  free: "Free",
};
function percent({ total, used }: Capacity) {
  if (BigInt(total) === 0n) return 0;
  return Number((1000n * BigInt(used)) / BigInt(total)) / 10;
}
function addressLabel(c: Cell) {
  const address = c.label;
  if (c.total !== "1") return "";
  return address.includes(".")
    ? address.split(".").pop()
    : address.split(":").pop() || "0";
}
function cell(c: Cell, index: number) {
  const title = [c.label, states[c.status], c.detail]
    .filter(Boolean)
    .join(" · ");
  const url = c.addressId
    ? href("address", c.addressId)
    : c.rangeId
      ? href("range", c.rangeId)
      : c.prefixId
        ? href("prefix", c.prefixId)
        : null;
  return url
    ? h`<a data-cell="${index}" class="ip-cell ${c.status}" href="${url}" title="${title}" aria-label="${title}">${addressLabel(c)}</a>`
    : h`<button type="button" data-cell="${index}" class="ip-cell ${c.status}" title="${title}" aria-label="${title}">${addressLabel(c)}</button>`;
}
function segments(
  rows: (Block & Capacity)[],
  kind: "prefix" | "range",
  map: AddressMap,
) {
  return rows.map(
    (row) => h`<div class="ip-segment">
 <button type="button" aria-pressed="${map.area?.kind === kind && map.area.id === row.id}" data-area="${kind}=${row.id}" title="Focus on ${row.label}">
 <span class="ip-segment-top"><b>${row.label}</b><span>${row.used} / ${row.total}</span></span>
 <span class="ip-track"><span style="width:${percent(row)}%"></span></span>
 <span class="ip-caption">${row.description || kind}</span></button>
 <a href="${href(kind, row.id)}" aria-label="Open ${row.label}" title="Open record">${icon("chevron-right")}</a></div>`,
  );
}

/** Each response is bounded by the number of display cells. Large IPv6 networks
 * never produce a per-host array. A new selection cancels any previous fetch. */
export async function addressMap(root: HTMLElement) {
  let pending: AbortController | undefined;
  async function draw(selection = "") {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    root.setAttribute("aria-busy", "true");
    let data: AddressMap;
    try {
      data = await request<AddressMap>(
        "/api/ipam/map/" + (selection ? "?" + selection : ""),
        "GET",
        undefined,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted || !root.isConnected) return;
      mount(
        root,
        h`<div class="card-body"><p role="alert">${error instanceof Error ? error.message : "Unable to load address space."}</p><button type="button" id="map-reload" class="btn">Reload address space</button></div>`,
      );
      $("#map-reload").onclick = () => void draw();
      return;
    } finally {
      if (!controller.signal.aborted) root.removeAttribute("aria-busy");
    }
    if (controller.signal.aborted || !root.isConnected) return;
    const area = data.area;
    if (!area) {
      mount(
        root,
        h`<div class="card-body"><h2>Address space</h2><p>Choose an <a href="${page(paths.aggregate)}">aggregate</a> or add a <a href="${page(paths.prefix)}">prefix</a> to populate the map.</p></div>`,
      );
      return;
    }
    const current =
      data.aggregates.find(
        (a) =>
          a.id === Number(selection.split("=")[1]) &&
          selection.startsWith("aggregate="),
      ) ?? (area.kind === "aggregate" ? area : null);
    mount(
      root,
      h`<div class="map-head">
   <div><div class="ip-eyebrow">Address space · Global</div>
   <h2><a class="map-title" href="${href(area.kind, area.id)}">${area.label}${icon("chevron-right")}</a></h2>
   <span class="ip-caption">${area.description || "Inventory overview"}</span></div>
   <label>Aggregate<select id="map-aggregate" class="form-select mt-1">
   ${current ? "" : h`<option value="">Choose aggregate</option>`}
   ${data.aggregates.map((a) => h`<option value="${a.id}" ${a.id === current?.id ? h`selected` : ""}>${a.label} · ${a.description}</option>`)}</select></label>
   </div>
   <div class="map-layout"><div class="map-core">
   <div class="map-stats"><div><b>${data.used.toLocaleString()}</b> recorded IPs</div><div><b>${BigInt(data.total).toLocaleString()}</b> addresses</div><div><b>${percent(data)}%</b> recorded</div></div>
   <div class="map-key">${Object.entries(states).map(([id, label]) => h`<span><i class="ip-cell ${id}"></i>${label}</span>`)}</div>
   <div id="ip-grid" aria-label="Addresses in ${area.label}">${data.cells.map(cell)}</div>
   <div id="ip-inspector" role="status">Point to a block for details. Select it to open the address, range or prefix.</div></div>
   <div class="map-blocks"><h3>Prefixes <span>${data.prefixes.length}</span></h3>
   ${segments(data.prefixes, "prefix", data)}
   <h3>Ranges <span>${data.ranges.length}</span></h3>${segments(data.ranges, "range", data)}</div></div>`,
    );
    const selector = $<HTMLSelectElement>("#map-aggregate");
    selector.onchange = () =>
      void draw(selector.value ? "aggregate=" + selector.value : "");
    for (const block of root.querySelectorAll<HTMLButtonElement>("[data-area]"))
      block.onclick = () => void draw(block.dataset.area);
    for (const item of root.querySelectorAll<HTMLElement>("[data-cell]")) {
      const c = data.cells[Number(item.dataset.cell)];
      const show = () =>
        mount(
          $("#ip-inspector"),
          h`<b>${c.label}</b> · ${states[c.status]} ${c.detail ? " · " + c.detail : ""}
     ${c.prefixId ? h`<a href="${href("prefix", c.prefixId)}">Prefix</a>` : ""} ${c.rangeId ? h`<a href="${href("range", c.rangeId)}">Range</a>` : ""}`,
        );
      item.onmouseenter = show;
      item.onfocus = show;
      if (item.tagName === "BUTTON") item.onclick = show;
    }
  }
  await draw();
}
