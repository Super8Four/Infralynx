import { ApiError, invalid, positiveId } from "./catalog.ts";
import type { Inventory, Row } from "./inventory.ts";
import { formatAddress, parseAddress } from "./ipam.ts";

type Item = { id: number; label: string; description: string };
type Area = Item & { kind: "aggregate" | "prefix" | "range" };
type Usage = { total: string; used: number };
export type IPMapCell = Usage & {
  label: string;
  status: "free" | "assigned" | "reserved" | "mixed";
  addressId?: number;
  prefixId?: number;
  rangeId?: number;
  detail: string;
};
export type IPMap = Usage & {
  aggregates: Item[];
  area: Area | null;
  prefixes: (Item & Usage)[];
  ranges: (Item & Usage)[];
  cells: IPMapCell[];
};

type Span = { lo: bigint; hi: bigint };
type Block = Span & { bits: number; area: Area; reserved: boolean };
type Host = { value: bigint; row: Row };

function host(value: bigint, bits: number) {
  return formatAddress(value, bits, bits).split("/")[0];
}
function interval(lo: bigint, hi: bigint, bits: number) {
  return lo === hi ? host(lo, bits) : host(lo, bits) + " - " + host(hi, bits);
}
function block({ id, data }: Row, kind: Area["kind"]): Block {
  const range = kind === "range";
  const start = range
    ? parseAddress(data.start_address, "start_address")
    : parseAddress(data.prefix, "prefix");
  const lo = range ? start.value : start.network;
  const hi = range
    ? parseAddress(data.end_address, "end_address").value
    : start.last;
  const label = range ? interval(lo, hi, start.bits) : start.text;
  return {
    lo,
    hi,
    bits: start.bits,
    reserved: range || data.status === "reserved",
    area: { kind, id, label, description: String(data.description ?? "") },
  };
}
function compare(a: bigint, b: bigint) {
  return a === b ? 0 : a < b ? -1 : 1;
}
function order(a: Block, b: Block) {
  return (
    a.bits - b.bits ||
    compare(a.lo, b.lo) ||
    compare(b.hi, a.hi) ||
    a.area.id - b.area.id
  );
}
function contains(a: Span, b: Span) {
  return a.lo <= b.lo && a.hi >= b.hi;
}
function size(a: Span) {
  return a.hi - a.lo + 1n;
}
function item({ area: { id, label, description } }: Block): Item {
  return { id, label, description };
}
function closest(blocks: Block[], cell: Span) {
  let best: Block | undefined;
  for (const b of blocks) {
    if (b.lo > cell.lo) break;
    if (contains(b, cell) && (!best || size(b) < size(best))) best = b;
  }
  return best?.area;
}

// Counts refer to distinct hosts with an explicit address record. A range
// reserves its unassigned space without inventing a record for every IP.
function addresses(
  inv: Inventory,
  root: Block,
  inScope: (row: Row) => boolean,
) {
  const unique = new Map<bigint, Row>();
  for (const row of inv.all("ipam/ip-addresses")) {
    if (!inScope(row)) continue;
    const { bits, value } = parseAddress(row.data.address, "address");
    if (bits !== root.bits || value < root.lo || value > root.hi) continue;
    const prior = unique.get(value);
    // Duplicate hosts are allowed in some VRFs. Prefer an assignment over
    // a reservation, then the lowest record ID for a stable detail link.
    if (
      !prior ||
      Number(row.data.status === "reserved") <
        Number(prior.data.status === "reserved") ||
      ((row.data.status === "reserved") ===
        (prior.data.status === "reserved") &&
        row.id < prior.id)
    )
      unique.set(value, row);
  }
  return Array.from(unique, ([value, row]) => ({ value, row })).sort((a, b) =>
    compare(a.value, b.value),
  );
}
function lowerBound(hosts: Host[], value: bigint) {
  let low = 0,
    high = hosts.length;
  while (low < high) {
    const i = Math.floor((low + high) / 2);
    if (hosts[i].value < value) low = i + 1;
    else high = i;
  }
  return low;
}
function reservations(blocks: Block[], hosts: Host[]) {
  const spans: Span[] = blocks
    .filter((b) => b.reserved)
    .map(({ lo, hi }) => ({ lo, hi }));
  for (const { value, row } of hosts)
    if (row.data.status === "reserved") spans.push({ lo: value, hi: value });
  spans.sort((a, b) => compare(a.lo, b.lo));
  const merged: Span[] = [];
  for (const span of spans) {
    const prev = merged.at(-1);
    if (!prev || span.lo > prev.hi + 1n) merged.push(span);
    else if (span.hi > prev.hi) prev.hi = span.hi;
  }
  return merged;
}

function render(
  area: Block,
  prefixes: Block[],
  ranges: Block[],
  hosts: Host[],
) {
  const total = size(area);
  const count = total > 256n ? 256n : total;
  const reserved = reservations([...prefixes, ...ranges], hosts);
  const cells: IPMapCell[] = [];
  let cursor = lowerBound(hosts, area.lo);
  let spanIndex = 0;
  for (let i = 0n; i < count; i++) {
    // Split on exact integer boundaries, including the last IP of odd-sized
    // ranges. A /1 and a /120 both require at most 256 iterations.
    const lo = area.lo + (i * total) / count;
    const hi = area.lo + ((i + 1n) * total) / count - 1n;
    const n = hi - lo + 1n;
    const first = cursor;
    let assigned = 0;
    while (cursor < hosts.length && hosts[cursor].value <= hi) {
      if (hosts[cursor].row.data.status !== "reserved") assigned++;
      cursor++;
    }
    const used = cursor - first;
    const address = lo === hi && used ? hosts[first].row : undefined;
    while (spanIndex < reserved.length && reserved[spanIndex].hi < lo)
      spanIndex++;
    const span = reserved[spanIndex];
    let status: IPMapCell["status"] = "free";
    if (BigInt(assigned) === n) status = "assigned";
    else if (assigned) status = "mixed";
    else if (span && span.lo <= hi)
      status = contains(span, { lo, hi }) ? "reserved" : "mixed";
    const prefix = closest(prefixes, { lo, hi });
    const range = closest(ranges, { lo, hi });
    const label = interval(lo, hi, area.bits);
    const detail = address
      ? [address.data.dns_name, address.data.description, address.data.status]
          .filter(Boolean)
          .join(" · ")
      : (lo === hi && (range?.description || prefix?.description)) ||
        used + " of " + n + " recorded · " + status;
    cells.push({
      label,
      status,
      detail,
      total: String(n),
      used,
      ...(prefix ? { prefixId: prefix.id } : {}),
      ...(range ? { rangeId: range.id } : {}),
      ...(address ? { addressId: address.id } : {}),
    });
  }
  return cells;
}

export function ipMap(inv: Inventory, url: URL): IPMap {
  function selector(name: string) {
    const values = url.searchParams.getAll(name);
    if (values.length > 1) invalid(name, "Select a single ID.");
    return values.length ? positiveId(values[0]) : undefined;
  }
  const vrf = selector("vrf");
  const aggregate = selector("aggregate");
  const prefix = selector("prefix");
  const range = selector("range");
  if (prefix && range) invalid("range", "Select a prefix or a range.");
  if (vrf) inv.get("ipam/vrfs", vrf);
  const inScope = (row: Row) => (row.data.vrf ?? undefined) === vrf;
  const aggregates = inv
    .all("ipam/aggregates")
    .map((r) => block(r, "aggregate"))
    .sort(order);
  const prefixes = inv
    .all("ipam/prefixes")
    .filter(inScope)
    .map((r) => block(r, "prefix"))
    .sort(order);
  const ranges = inv
    .all("ipam/ip-ranges")
    .filter(inScope)
    .map((r) => block(r, "range"))
    .sort(order);
  function select(blocks: Block[], id: number | undefined) {
    if (id === undefined) return;
    const found = blocks.find((b) => b.area.id === id);
    if (!found) throw new ApiError(404, { detail: "No matching IP map area." });
    return found;
  }
  const parent = select(aggregates, aggregate);
  const drill = select(prefixes, prefix) ?? select(ranges, range);
  const area = drill ?? parent ?? aggregates[0] ?? prefixes[0] ?? ranges[0];
  if (!area)
    return {
      area: null,
      aggregates: [],
      prefixes: [],
      ranges: [],
      total: "0",
      used: 0,
      cells: [],
    };
  const encloses = (b: Block) => b.bits === area.bits && contains(b, area);
  if (parent && !encloses(parent))
    invalid("aggregate", "The selected area falls outside this aggregate.");
  // Keep sibling navigation and counts stable while drilling into a child.
  const root = parent ?? aggregates.find(encloses) ?? area;
  const hosts = addresses(inv, root, inScope);
  const within = (b: Block) => b.bits === root.bits && contains(root, b);
  const intersects = (b: Block) =>
    b.bits === area.bits && b.lo <= area.hi && b.hi >= area.lo;
  const usage = (b: Block): Usage => ({
    total: String(size(b)),
    used: lowerBound(hosts, b.hi + 1n) - lowerBound(hosts, b.lo),
  });
  const summary = (b: Block) => ({ ...item(b), ...usage(b) });
  return {
    aggregates: aggregates.map(item),
    area: area.area,
    prefixes: prefixes.filter(within).map(summary),
    ranges: ranges.filter(within).map(summary),
    ...usage(area),
    cells: render(
      area,
      prefixes.filter(intersects),
      ranges.filter(intersects),
      hosts,
    ),
  };
}
