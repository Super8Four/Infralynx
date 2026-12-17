import {
  ApiError,
  type Data,
  catalog,
  invalid,
  object,
  resource,
} from "./catalog.ts";
import type { Inventory, Row } from "./inventory.ts";
import { pageLinks, pagination } from "./pagination.ts";
import { display, list, serialize } from "./serialize.ts";

type Side = "A" | "B";
interface End {
  id: number;
  cable: Row;
  side: Side;
  node: Row;
  type: string;
  connector: number | null;
  positions: number[] | null;
}
const portTypes = new Map(
  catalog
    .filter((r) => r.fields.cable && r.fields.cable_end)
    .map((r) => [r.path.split("/")[0] + "." + r.model.toLowerCase(), r.path]),
);
const byObject = new Map(
  [...portTypes.keys()].map((type) => [type.split(".")[1] + "_id", type]),
);
const brief = [
  "id",
  "url",
  "display",
  "cable",
  "cable_end",
  "connector",
  "positions",
  "termination_type",
  "termination_id",
];

function missing(): never {
  throw new ApiError(404, { detail: "Not found." });
}

// Inline ends have no independent sequence. Reserve the ordinary A/B pair for each cable,
// and keep additional connectors in disjoint ranges above the 32-bit ID space.
function allEnds(inv: Inventory): End[] {
  const rows: End[] = [];
  for (const cable of inv.all("dcim/cables")) {
    const specs = [
      ...String(cable.data.profile ?? "").matchAll(/(\d+)c(\d+)p/g),
    ];
    for (const side of ["A", "B"] as const) {
      const ends = cable.data[side.toLowerCase() + "_terminations"];
      if (!Array.isArray(ends)) continue;
      const profile = side === "B" && specs[1] ? specs[1] : specs[0];
      for (const [index, end] of ends.entries()) {
        if (!object(end)) continue;
        const type = String(end.object_type);
        const path = portTypes.get(type);
        const node = path && inv.maybe(path, Number(end.object_id));
        if (!node || (profile && index >= Number(profile[1]))) continue;
        const id = index * 2 ** 32 + 2 * cable.id - (side === "A" ? 1 : 0);
        rows.push({
          id,
          cable,
          side,
          node,
          type,
          connector: profile ? index + 1 : null,
          positions: profile
            ? Array.from({ length: Number(profile[2]) }, (_, i) => i + 1)
            : null,
        });
      }
    }
  }
  return rows;
}

function filter(inv: Inventory, ends: End[], q: URLSearchParams) {
  for (const key of new Set(q.keys())) {
    const type = byObject.get(key);
    const values = q.getAll(key).filter(Boolean);
    if (!values.length) continue;
    if (key === "termination_type") {
      ends = ends.filter((e) => values.includes(e.type));
    } else if (key === "cable_end") {
      ends = ends.filter((e) => values.includes(e.side));
    } else if (
      type ||
      ["id", "cable", "cable_id", "termination_id"].includes(key)
    ) {
      if (values.some((v) => !/^\d+$/.test(v))) invalid(key, "Enter a number.");
      const ids = new Set(values.map(Number));
      if (key === "cable" || key === "cable_id") {
        for (const id of ids)
          if (!inv.maybe("dcim/cables", id))
            invalid(
              key,
              "Select a valid choice. " +
                id +
                " is not one of the available choices.",
            );
        ends = ends.filter((e) => ids.has(e.cable.id));
      } else if (key === "id") ends = ends.filter((e) => ids.has(e.id));
      else
        ends = ends.filter(
          (e) => (!type || e.type === type) && ids.has(e.node.id),
        );
    }
  }
  return ends;
}

function sort(rows: End[], order?: string) {
  const keys = order?.split(",") ?? [];
  function value(row: End, key: string) {
    switch (key) {
      case "id":
        return row.id;
      case "cable":
      case "cable_id":
        return row.cable.id;
      case "cable_end":
        return row.side;
      case "termination_type":
        return row.type;
      case "termination_id":
        return row.node.id;
      case "connector":
        return row.connector ?? 0;
      case "created":
        return row.cable.created;
      case "last_updated":
        return row.cable.last_updated;
      default:
        return 0;
    }
  }
  rows.sort((a, b) => {
    for (const key of [...keys, "cable", "cable_end", "connector", "id"]) {
      const field = key.replace(/^-/, "");
      const x = value(a, field),
        y = value(b, field);
      if (x !== y) return (x < y ? -1 : 1) * (key.startsWith("-") ? -1 : 1);
    }
    return 0;
  });
}

function project(inv: Inventory, ends: End[], url: URL) {
  const q = url.searchParams;
  const include = q.getAll("fields").at(-1)?.split(",");
  const omit = q.getAll("omit").at(-1)?.split(",");
  const selected = (key: string) =>
    include
      ? include.includes(key)
      : omit
        ? !omit.includes(key)
        : !q.getAll("brief").at(-1) || brief.includes(key);
  const nested = new Map<Row, Data>();
  if (selected("termination")) {
    // Share the serializer's relationship indexes across all objects of each type on the current page.
    for (const path of new Set(ends.map((e) => e.node.path))) {
      const u = new URL(url);
      // The outer page already observed the request policy and may exceed its default size.
      u.search = "?limit=" + ends.length + "&brief=1";
      const r = resource(path);
      if (r.brief.length) u.searchParams.set("fields", r.brief.join(","));
      for (const end of ends)
        if (end.node.path === path)
          u.searchParams.append("id", String(end.node.id));
      for (const result of list(inv, r, u).results)
        nested.set(inv.get(path, Number(result.id)), result);
    }
  }
  const base =
    url.origin +
    url.pathname.slice(0, url.pathname.lastIndexOf("/cable-terminations/")) +
    "/cable-terminations/";
  return ends.map((e) => {
    const values: Data = {
      id: e.id,
      url: base + e.id + "/",
      display: "Cable " + display(e.cable) + " to " + display(e.node),
      cable: e.cable.id,
      cable_end: e.side,
      termination_type: e.type,
      termination_id: e.node.id,
      termination: nested.get(e.node) ?? null,
      connector: e.connector,
      positions: e.positions,
      created: e.cable.created,
      last_updated: e.cable.last_updated,
    };
    return Object.fromEntries(
      Object.entries(values).filter(([key]) => selected(key)),
    );
  });
}

// Position mappings follow the single, trunk, breakout and shuffle profiles in dcim/cable_profiles.py.
function mapped(end: End, position: number): [number, number] {
  const profile = String(end.cable.data.profile),
    connector = end.connector ?? 1;
  if (profile === "trunk-4c4p-shuffle") return [position, connector];
  if (profile === "trunk-2c4p-shuffle")
    return [
      Math.ceil(position / 2),
      (connector - 1) * 2 + ((position - 1) % 2) + 1,
    ];
  if (profile === "breakout-2c4p-8c1p-shuffle") {
    const legs = [1, 2, 5, 6, 3, 4, 7, 8];
    if (end.side === "A") return [legs[(connector - 1) * 4 + position - 1], 1];
    const index = legs.indexOf(connector);
    return [Math.floor(index / 4) + 1, (index % 4) + 1];
  }
  if (profile.startsWith("breakout-"))
    return end.side === "A" ? [position, 1] : [1, connector];
  return [connector, position];
}

type Step = { node: Row; position?: number };
type Hop = Step & { from?: number };
function trace(inv: Inventory, ends: End[], start: Row) {
  const sides = new Map<Row, End[]>();
  const links = new Map<Row, End>();
  const patches = new Map<Row, Hop[]>();
  function pair(a: Row, b: Row, from?: number, to?: number) {
    const add = (port: Row, hop: Hop) =>
      patches.set(port, [...(patches.get(port) ?? []), hop]);
    add(a, { node: b, from, position: to });
    add(b, { node: a, from: to, position: from });
  }
  for (const e of ends) {
    sides.set(e.cable, [...(sides.get(e.cable) ?? []), e]);
    links.set(e.node, e);
  }
  for (const front of inv.all("dcim/front-ports")) {
    if (!Array.isArray(front.data.rear_ports)) continue;
    for (const mapping of front.data.rear_ports) {
      if (!object(mapping)) continue;
      const rear = inv.maybe("dcim/rear-ports", Number(mapping.rear_port));
      if (rear)
        pair(
          front,
          rear,
          Number(mapping.position),
          Number(mapping.rear_port_position),
        );
    }
  }
  const circuits = new Map<unknown, Row>();
  for (const port of inv.all("circuits/circuit-terminations")) {
    const opposite = circuits.get(port.data.circuit);
    if (opposite && port.data.term_side !== opposite.data.term_side)
      pair(port, opposite);
    circuits.set(port.data.circuit, port);
  }
  const interfaces = inv.all("dcim/interfaces");
  const first = start.data.channel_id
    ? inv.maybe(start.path, Number(start.data.parent))
    : start;
  if (!first) return;
  const queue: Step[] = [
    { node: first, position: Number(start.data.channel_id) || undefined },
  ];
  const seen = new Set<string>();
  for (const step of queue) {
    const end = links.get(step.node);
    if (!end) continue;
    const key = end.id + "/" + step.position;
    if (seen.has(key)) continue;
    seen.add(key);
    const opposite =
      sides.get(end.cable)?.filter((e) => e.side !== end.side) ?? [];
    const peers: Step[] = [];
    if (!end.positions) {
      for (const peer of opposite)
        peers.push({ node: peer.node, position: step.position });
    } else
      for (const position of end.positions) {
        if (step.position && step.position !== position) continue;
        const [number, remote] = mapped(end, position);
        const peer = opposite.find((e) => e.connector === number);
        if (peer) peers.push({ node: peer.node, position: remote });
      }
    for (const peer of peers) {
      if (peer.node.path === "dcim/interfaces") {
        if (!peer.node.data.channels) return peer.node;
        const child = interfaces.find(
          (i) =>
            i.data.parent === peer.node.id &&
            i.data.channel_id === peer.position,
        );
        if (child) return child;
      }
      for (const next of patches.get(peer.node) ?? []) {
        if (
          Number(peer.node.data.positions) > 1 &&
          peer.position &&
          next.from !== peer.position
        )
          continue;
        queue.push({
          node: next.node,
          position:
            Number(next.node.data.positions) > 1 ? next.position : undefined,
        });
      }
    }
  }
}

function connected(inv: Inventory, url: URL) {
  const device = url.searchParams.getAll("peer_device").at(-1);
  const name = url.searchParams.getAll("peer_interface").at(-1);
  if (!device || !name)
    throw new ApiError(400, {
      detail:
        'Request must include "peer_device" and "peer_interface" filters.',
    });
  const matches = inv
    .all("dcim/devices")
    .filter((row) => row.data.name === device);
  if (matches.length !== 1) return missing();
  const start = inv
    .all("dcim/interfaces")
    .find((row) => row.data.device === matches[0].id && row.data.name === name);
  if (!start) return missing();
  const remote = trace(inv, allEnds(inv), start);
  if (!remote) return missing();
  const result = inv.maybe("dcim/devices", Number(remote.data.device));
  if (!result) return missing();
  const clean = new URL(url);
  clean.search = "";
  return serialize(inv, result, clean);
}

export function topology(inv: Inventory, url: URL): Data {
  if (url.pathname.endsWith("/api/dcim/connected-device/"))
    return connected(inv, url);
  const path = /\/api\/dcim\/cable-terminations\/(?:(\d+)\/)?$/.exec(
    url.pathname,
  );
  if (!path) return missing();
  let ends = filter(inv, allEnds(inv), url.searchParams);
  if (path[1]) {
    const end = ends.find((e) => e.id === Number(path[1]));
    if (!end) return missing();
    return project(inv, [end], url)[0];
  }
  const page = pagination(url);
  if (page.start !== undefined) {
    const start = page.start;
    ends = ends.filter((e) => e.id >= start);
  }
  sort(
    ends,
    page.start === undefined
      ? url.searchParams.getAll("ordering").at(-1)
      : "id",
  );
  const rows = ends.slice(page.offset, page.offset + page.limit);
  return {
    ...pageLinks(
      url,
      page,
      ends.length,
      rows.map((e) => e.id),
    ),
    results: project(inv, rows, url),
  };
}
