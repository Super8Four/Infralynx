import { ApiError, catalog, object, resource, type Data } from "./catalog.ts";
import type { Inventory, Row } from "./inventory.ts";
import { display, serialize } from "./serialize.ts";

// NetBox v4.7.7 dcim/api/views.py and dcim/models/cables.py. Physical paths
// are derived from this transaction's rows, including a selected branch.
const endpoints = [
  "dcim/interfaces",
  "dcim/console-ports",
  "dcim/console-server-ports",
  "dcim/power-ports",
  "dcim/power-outlets",
  "dcim/power-feeds",
];
const front = "dcim/front-ports",
  rear = "dcim/rear-ports",
  circuit = "circuits/circuit-terminations";
const passthrough = [
  front,
  rear,
  circuit,
  "circuits/virtual-circuit-terminations",
];
const attachmentTypes = new Set([
  "dcim/regions",
  "dcim/sites",
  "dcim/site-groups",
  "dcim/locations",
  "circuits/provider-networks",
]);
const typed = new Map(
  catalog.map((r) => [
    r.path.split("/")[0] + "." + r.model.toLowerCase(),
    r.path,
  ]),
);
const distinct = <T>(items: T[]) => [...new Set(items)];
type Step = { row: Row; position?: number };
type Mapping = { from: number; row: Row; to: number };
type Socket = {
  row: Row;
  cable: Row;
  side: "a" | "b";
  number: number;
  width: number;
  opposite: Map<number, Row>;
};
type Path = {
  id: number;
  nodes: Row[][];
  is_active: boolean;
  is_complete: boolean;
  is_split: boolean;
};
type Segment = [Row[], Row[], Row[]];

function mapped(socket: Socket, position: number): [number, number] {
  const n = socket.number,
    profile = String(socket.cable.data.profile);
  // Port/position transpositions from dcim/cable_profiles.py.
  if (profile === "trunk-4c4p-shuffle") return [position, n];
  if (profile === "trunk-2c4p-shuffle")
    return [Math.ceil(position / 2), (n - 1) * 2 + ((position - 1) % 2) + 1];
  if (profile === "breakout-2c4p-8c1p-shuffle") {
    const legs = [1, 2, 5, 6, 3, 4, 7, 8];
    if (socket.side === "a") return [legs[(n - 1) * 4 + position - 1], 1];
    const offset = legs.indexOf(n);
    return [Math.floor(offset / 4) + 1, (offset % 4) + 1];
  }
  if (profile.startsWith("breakout-"))
    return socket.side === "a" ? [position, 1] : [1, n];
  return [n, position];
}

class Graph {
  private sockets = new Map<Row, Socket>();
  private ports = new Map<Row, Mapping[]>();
  private circuits = new Map<Row, Row>();
  private channels = new Map<Row, Map<number, Row>>();
  private origins = new Map<Row, Row[]>();
  inv: Inventory;
  constructor(inv: Inventory) {
    this.inv = inv;
    for (const row of inv.all(endpoints[0])) {
      if (!row.data.channel_id) continue;
      const parent = inv.maybe(row.path, Number(row.data.parent));
      if (!parent) continue;
      const slots = this.channels.get(parent) ?? new Map<number, Row>();
      slots.set(Number(row.data.channel_id), row);
      this.channels.set(parent, slots);
    }
    for (const cable of inv.all("dcim/cables")) this.connect(cable);
    for (const row of inv.all(front)) {
      if (!Array.isArray(row.data.rear_ports)) continue;
      for (const item of row.data.rear_ports) {
        if (!object(item)) continue;
        const other = inv.maybe(rear, Number(item.rear_port));
        if (!other) continue;
        const a = Number(item.position),
          b = Number(item.rear_port_position);
        this.mapPort(row, { from: a, row: other, to: b });
        this.mapPort(other, { from: b, row, to: a });
      }
    }
    const sides = new Map<unknown, Row>();
    for (const row of inv.all(circuit)) {
      const other = sides.get(row.data.circuit);
      if (other && other.data.term_side !== row.data.term_side) {
        this.circuits.set(row, other);
        this.circuits.set(other, row);
      }
      sides.set(row.data.circuit, row);
    }
  }
  private mapPort(row: Row, mapping: Mapping) {
    const list = this.ports.get(row) ?? [];
    list.push(mapping);
    this.ports.set(row, list);
  }
  private connect(cable: Row) {
    const connectors = { a: new Map<number, Row>(), b: new Map<number, Row>() };
    const profiles = [
      ...String(cable.data.profile ?? "").matchAll(/(\d+)c(\d+)p/g),
    ];
    for (const side of ["a", "b"] as const) {
      const links = cable.data[side + "_terminations"];
      if (!Array.isArray(links)) continue;
      const spec = side === "b" && profiles[1] ? profiles[1] : profiles[0];
      const group: Row[] = [];
      for (const [index, link] of links.entries()) {
        if (!object(link)) continue;
        const path = typed.get(String(link.object_type));
        if (!path || !resource(path).fields.cable_end) continue;
        const row = this.inv.maybe(path, Number(link.object_id));
        if (!row || (spec && index >= Number(spec[1]))) continue;
        const number = index + 1;
        connectors[side].set(number, row);
        const socket = {
          row,
          cable,
          side,
          number,
          width: spec ? Number(spec[2]) : 0,
          opposite: connectors[side === "a" ? "b" : "a"],
        };
        this.sockets.set(row, socket);
        if (!endpoints.includes(path)) continue;
        if (row.data.channels) {
          for (const child of this.channels.get(row)?.values() ?? []) {
            this.sockets.set(child, socket);
            this.origins.set(child, [child]);
          }
        } else if (spec) this.origins.set(row, [row]);
        else group.push(row);
      }
      for (const row of group) this.origins.set(row, group);
    }
  }
  private remote(near: Step, socket: Socket): Step[] {
    if (!socket.width)
      return [...socket.opposite.values()].map((row) => ({
        row,
        position: near.position,
      }));
    const peers: Step[] = [];
    for (let pos = 1; pos <= socket.width; pos++) {
      if (near.position && near.position !== pos) continue;
      const [connector, position] = mapped(socket, pos);
      const end = socket.opposite.get(connector);
      if (!end) continue;
      const row = end.data.channels
        ? this.channels.get(end)?.get(position)
        : end;
      if (row) peers.push({ row, position });
    }
    return peers;
  }
  private attachment(row: Row) {
    const path = typed.get(String(row.data.termination_type));
    if (path && attachmentTypes.has(path) && !this.sockets.has(row))
      return this.inv.maybe(path, Number(row.data.termination_id));
  }
  private walk(origins: Row[]): Path {
    const origin = origins[0];
    // Each origin has one derived physical path. Keep IDs stable across unrelated edits.
    const id =
      (origin.id - 1) * endpoints.length + endpoints.indexOf(origin.path) + 1;
    const path: Path = {
      id,
      nodes: [],
      is_active: true,
      is_complete: false,
      is_split: false,
    };
    const seen = new Set<string>();
    let fanout = false;
    let steps: Step[] = origins.map((row) => ({
      row,
      position: Number(row.data.channel_id) || undefined,
    }));
    while (steps.length) {
      const near = distinct(steps.map((s) => s.row));
      const keys = distinct(
        steps.map((s) => [s.row.path, s.row.id, s.position ?? 0].join(":")),
      );
      if (
        keys.some((k) => seen.has(k)) ||
        near.some((n) => n.path !== near[0].path)
      ) {
        path.is_split = true;
        break;
      }
      for (const key of keys) seen.add(key);
      const links = distinct(
        near.flatMap((row) => {
          const socket = this.sockets.get(row);
          return socket ? [socket.cable] : [];
        }),
      );
      if (
        (near[0].path === front || near[0].path === rear) &&
        new Set(near.map((n) => n.data.device)).size > 1
      ) {
        path.is_split = true;
        break;
      }
      path.nodes.push(near);
      if (!links.length) break;
      if (near.some((row) => !this.sockets.has(row))) path.is_split = true;
      if (links.some((c) => c.data.status !== "connected"))
        path.is_active = false;
      path.nodes.push(links);
      const peers = steps.flatMap((step) => {
        const socket = this.sockets.get(step.row);
        return socket ? this.remote(step, socket) : [];
      });
      const far = distinct(peers.map((s) => s.row));
      if (far.some((row) => row.path !== far[0].path)) {
        path.is_split = true;
        path.nodes.push([]);
        break;
      }
      path.nodes.push(far);
      if (!far.length) break;
      if (far[0].path === front || far[0].path === rear) {
        const next = new Map<string, Step>();
        for (const peer of peers) {
          const multiple = Number(peer.row.data.positions) > 1;
          if (multiple && !peer.position) {
            if (peer.row.path === rear) {
              path.is_split = true;
              return path;
            }
            fanout = true;
          }
          for (const mapping of this.ports.get(peer.row) ?? []) {
            if (multiple && peer.position && mapping.from !== peer.position)
              continue;
            const position =
              Number(mapping.row.data.positions) > 1 ? mapping.to : undefined;
            next.set(mapping.row.id + ":" + (position ?? 0), {
              row: mapping.row,
              position,
            });
          }
        }
        steps = [...next.values()];
        continue;
      }
      if (far[0].path === circuit) {
        const opposite = far.flatMap((row) => this.circuits.get(row) ?? []);
        if (!opposite.length) break;
        const attached = opposite
          .map((row) => this.attachment(row))
          .filter((row): row is Row => !!row);
        if (attached.length === opposite.length) {
          path.nodes.push(opposite, attached);
          path.is_complete = attached.every(
            (r) => r.path === "circuits/provider-networks",
          );
          break;
        }
        if (
          opposite.some((row) => {
            const c = this.sockets.get(row);
            return c && links.includes(c.cable);
          })
        ) {
          path.is_split = true;
          break;
        }
        steps = opposite.map((row) => ({ row }));
        continue;
      }
      if (fanout && links.length > 1) path.is_split = true;
      else path.is_complete = true;
      break;
    }
    return path;
  }
  through(node: Row) {
    const paths: Path[] = [];
    for (const group of new Set(this.origins.values())) {
      const path = this.walk(group);
      if (path.nodes.some((nodes) => nodes.includes(node))) paths.push(path);
    }
    return paths.sort((a, b) => a.id - b.id);
  }
  segments(start: Row) {
    const result: Segment[] = [];
    const visited = new Set<Row>();
    let current: Row | undefined = start;
    while (current && !visited.has(current)) {
      visited.add(current);
      const origins = this.origins.get(current);
      if (!origins) break;
      const path = this.walk(origins);
      for (let i = 0; i < path.nodes.length; i += 3) {
        const [near, link, far] = path.nodes.slice(i, i + 3);
        if (!near.length) break;
        if (!far) result.push([near, [], link ?? []]);
        else result.push([near, link, far]);
      }
      const last = path.nodes.at(-1);
      current =
        path.is_complete &&
        last?.length === 1 &&
        last[0].path === endpoints[0] &&
        last[0].data.bridge
          ? this.inv.maybe(endpoints[0], Number(last[0].data.bridge))
          : undefined;
    }
    return result;
  }
}

function missing(): never {
  throw new ApiError(404, { detail: "Not found." });
}
function tracedCable(cable: Row, url: URL) {
  const d = cable.data;
  return {
    id: cable.id,
    url: url.origin + "/api/dcim/cables/" + cable.id + "/",
    display_url: url.origin + "/dcim/cables/" + cable.id + "/",
    type: d.type ?? null,
    status: d.status,
    label: d.label,
    color: d.color,
    length: d.length ?? null,
    length_unit: d.length_unit ?? null,
    description: d.description,
  };
}

const xml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
function drawing(inv: Inventory, start: Row, segments: Segment[], url: URL) {
  const raw = url.searchParams.getAll("width").at(-1)?.trim() ?? "";
  const width =
    /^\+?\d+$/.test(raw) && Number(raw) >= 240 && Number(raw) <= 4096
      ? Number(raw)
      : 400;
  const center = width / 2,
    parts: string[] = [];
  let y = 12;
  const text = (
    value: string,
    position: number,
    size: number,
    color: string,
  ) => {
    const available = Math.floor((width - 56) / (size * 0.6));
    const chars = [...value];
    const shown =
      chars.length > available
        ? chars.slice(0, available - 1).join("") + "…"
        : value;
    parts.push(
      '<text x="' +
        center +
        '" y="' +
        position +
        '" fill="' +
        color +
        '" font-size="' +
        size +
        '" text-anchor="middle">' +
        xml(shown) +
        "</text>",
    );
  };
  function box(row: Row) {
    const parent = row.data.device
      ? inv.maybe("dcim/devices", Number(row.data.device))
      : row.data.circuit
        ? inv.maybe("circuits/circuits", Number(row.data.circuit))
        : row.data.power_panel
          ? inv.maybe("dcim/power-panels", Number(row.data.power_panel))
          : undefined;
    const name =
      row.path === circuit ? "Termination " + row.data.term_side : display(row);
    const title = parent ? display(parent) : resource(row.path).name;
    const href = xml(url.origin + "/" + row.path + "/" + row.id + "/");
    parts.push(
      '<a href="' +
        href +
        '"><title>' +
        xml(title + " / " + name) +
        '</title><rect x="12" y="' +
        y +
        '" rx="7" width="' +
        (width - 24) +
        '" height="54" fill="#eff6ff" stroke="#91b2dd"/>',
    );
    text(title, y + 20, 14, "#162c49");
    text(name, y + 39, 13, "#315277");
    parts.push("</a>");
    y += 60;
  }
  for (const [near, links, far] of segments) {
    near.forEach(box);
    if (!links.length) {
      text(
        far.length ? "Attachment" : "No cable attached",
        y + 18,
        12,
        "#415772",
      );
      y += 32;
    }
    for (const link of links) {
      const active = link.data.status === "connected";
      const color = active ? "#176347" : "#895c10";
      parts.push(
        '<path d="M' +
          center +
          " " +
          (y - 6) +
          'v44" fill="none" stroke="' +
          color +
          '" stroke-width="2"' +
          (active ? "" : ' stroke-dasharray="4 3"') +
          "/>",
      );
      parts.push(
        '<rect x="23" y="' +
          (y + 5) +
          '" width="' +
          (width - 46) +
          '" height="23" rx="11" fill="' +
          (active ? "#d5f1e6" : "#fff1cc") +
          '"/>',
      );
      text(display(link) + " · " + String(link.data.status), y + 21, 12, color);
      y += 38;
    }
    far.forEach(box);
    y += 6;
  }
  if (!segments.length) {
    box(start);
    text("No cable attached", y + 18, 12, "#415772");
    y += 32;
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" role="img" font-family="system-ui, sans-serif" width="' +
    width +
    '" height="' +
    y +
    '" viewBox="0 0 ' +
    width +
    " " +
    y +
    '"><title>Cable trace</title>' +
    parts.join("") +
    "</svg>"
  );
}

export function trace(inv: Inventory, url: URL): unknown {
  const route =
    /^\/api\/((?:dcim|circuits)\/[a-z-]+)\/([1-9]\d*)\/(trace|paths)\/$/.exec(
      url.pathname,
    );
  if (!route) return missing();
  const [, path, id, action] = route;
  if (!(action === "trace" ? endpoints : passthrough).includes(path))
    return missing();
  const target = inv.get(path, Number(id));
  const graph = new Graph(inv);
  const briefUrl = new URL(url);
  briefUrl.search = "?brief=1";
  const cache = new Map<Row, Data>();
  function brief(row: Row) {
    let value = cache.get(row);
    if (!value) {
      value = serialize(inv, row, briefUrl);
      cache.set(row, value);
    }
    return value;
  }
  if (action === "paths")
    return graph
      .through(target)
      .map(({ id, nodes, is_active, is_complete, is_split }) => ({
        id,
        path: nodes.every((n) => n.length)
          ? nodes.map((group) => group.map(brief))
          : [],
        is_active,
        is_complete,
        is_split,
      }));
  const segments = graph.segments(target);
  if (url.searchParams.getAll("render").at(-1) === "svg")
    return drawing(inv, target, segments, url);
  return segments.map(([near, links, far]) => [
    near.map(brief),
    links[0] ? tracedCable(links[0], url) : [],
    far.map(brief),
  ]);
}
