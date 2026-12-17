import {
  ApiError,
  catalog,
  invalid,
  object,
  resource,
  type Data,
} from "./catalog.ts";
import { Inventory, type Row } from "./inventory.ts";
import { formatAddress, parseAddress } from "./ipam.ts";
import { serialize } from "./serialize.ts";
import { policy } from "./request-policy.ts";

function exhausted(): never {
  throw new ApiError(409, {
    detail: "Insufficient resources are available to satisfy the request",
  });
}
function readLimit(url: URL) {
  const { PAGINATE_COUNT, MAX_PAGE_SIZE } = policy();
  const value = url.searchParams.getAll("limit").at(-1)?.trim();
  const limit =
    value && /^\+?\d+$/.test(value) && Number.isSafeInteger(Number(value))
      ? Number(value)
      : PAGINATE_COUNT;
  return Math.min(limit || MAX_PAGE_SIZE, MAX_PAGE_SIZE);
}
function nested(inv: Inventory, path: string, id: unknown, url: URL) {
  if (id == null) return null;
  const link = new URL(url);
  link.search = new URLSearchParams({
    fields: resource(path).brief.join(","),
  }).toString();
  return serialize(inv, inv.get(path, Number(id)), link);
}

// Exclude sorted, possibly overlapping children and emit maximal CIDR blocks.
// No enumeration of individual IPv6 addresses is required.
function prefixBlocks(inv: Inventory, parent: Row) {
  const p = parseAddress(parent.data.prefix, "prefix");
  const used = inv
    .all(parent.path)
    .filter((r) => r.data.vrf === parent.data.vrf)
    .map((r) => parseAddress(r.data.prefix, "prefix"))
    .filter(
      (c) =>
        p.family === c.family &&
        p.mask < c.mask &&
        p.network <= c.network &&
        c.last <= p.last,
    )
    .sort((a, b) =>
      a.network < b.network ? -1 : a.network > b.network ? 1 : 0,
    );
  const free: { start: bigint; mask: number }[] = [];
  let next = p.network;
  function gap(stop: bigint) {
    while (next < stop) {
      let size = 1n,
        mask = p.bits;
      while ((next & (size * 2n - 1n)) === 0n && next + size * 2n <= stop) {
        size *= 2n;
        mask--;
      }
      free.push({ start: next, mask });
      next += size;
    }
  }
  for (const interval of used) {
    gap(interval.network);
    if (next <= interval.last) next = interval.last + 1n;
  }
  gap(p.last + 1n);
  return { p, free };
}
function numbered(inv: Inventory, parent: Row, limit: number) {
  const result: number[] = [];
  const vlan = parent.path === "ipam/vlan-groups";
  const used = new Set(
    vlan
      ? inv
          .all("ipam/vlans")
          .filter((r) => r.data.group === parent.id)
          .map((r) => r.data.vid)
      : inv.all("ipam/asns").map((r) => r.data.asn),
  );
  const config = parent.data.vid_ranges;
  const ranges: unknown[] = vlan
    ? Array.isArray(config) && config.length
      ? config
      : [[1, 4094]]
    : [[parent.data.start, parent.data.end]];
  const pairs = ranges
    .map((pair) => {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !pair.every(Number.isSafeInteger) ||
        pair[0] < 1 ||
        pair[0] > pair[1] ||
        pair[1] > (vlan ? 4094 : 4294967295)
      )
        invalid(vlan ? "vid_ranges" : "start", "Invalid allocation range.");
      return pair as [number, number];
    })
    .sort(([a], [b]) => a - b);
  let previous = 0;
  for (const [lo, hi] of pairs) {
    for (
      let n = Math.max(previous + 1, lo);
      n <= hi && result.length < limit;
      n++
    )
      if (!used.has(n)) result.push(n);
    previous = Math.max(previous, hi);
  }
  return result;
}
function hosts(inv: Inventory, parent: Row, limit: number) {
  const p = parseAddress(parent.data.start_address, "start_address");
  const end = parseAddress(parent.data.end_address, "end_address");
  const used = new Set<bigint>();
  const free: bigint[] = [];
  if (!parent.data.mark_populated) {
    for (const row of inv.all("ipam/ip-addresses")) {
      if (row.data.vrf !== parent.data.vrf) continue;
      const address = parseAddress(row.data.address, "address");
      if (address.family === p.family) used.add(address.value);
    }
    for (let ip = p.value; ip <= end.value && free.length < limit; ip++)
      if (!used.has(ip)) free.push(ip);
  }
  return { p, free };
}

function checked<T>(
  requests: Data[],
  work: (entry: Data, index: number) => T,
  firstPass = true,
) {
  let failed = false;
  const errors: unknown[] = requests.map(() => ({}));
  const result: T[] = [];
  requests.forEach((req, index) => {
    try {
      if (!object(req))
        invalid("non_field_errors", "Expected a dictionary of items.");
      result.push(work(req, index));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 400) throw e;
      failed = true;
      errors[index] = e.body;
    }
  });
  if (failed)
    throw new ApiError(
      400,
      firstPass || requests.length > 1 ? errors : errors[0],
    );
  return result;
}

function create(inv: Inventory, path: string, items: Data[], url: URL) {
  // Validate against a private view so a later invalid member cannot create a partial batch.
  const stage = new Inventory(
    catalog.flatMap((r) => inv.all(r.path)),
    new Map(inv.ids),
  );
  checked(items, (item) => stage.save(path, structuredClone(item)), false);
  const created = items.map((item) => inv.save(path, item));
  return created.map((r) => serialize(inv, r, url));
}

export function allocate(
  inv: Inventory,
  parent: Row,
  action: string,
  requests: Data[] | undefined,
  url: URL,
): Data[] {
  const count = requests?.length ?? readLimit(url);
  if (!count)
    throw new ApiError(400, {
      non_field_errors: ["This list may not be empty."],
    });
  const d = parent.data;
  if (
    (parent.path === "ipam/asn-ranges" && action === "available-asns") ||
    (parent.path === "ipam/vlan-groups" && action === "available-vlans")
  ) {
    const vlan = action === "available-vlans";
    const path = vlan ? "ipam/vlans" : "ipam/asns";
    const ids = numbered(inv, parent, count);
    if (!requests) {
      const ref = vlan
        ? nested(inv, parent.path, parent.id, url)
        : nested(inv, "ipam/rirs", d.rir, url);
      return ids.map((n) =>
        vlan ? { vid: n, group: ref } : { asn: n, rir: ref },
      );
    }
    checked(requests, (entry) => {
      if (vlan && !Object.hasOwn(entry, "name"))
        invalid("name", "This field is required.");
      if (vlan && entry.name === null)
        invalid("name", "This field may not be null.");
      if (vlan && !String(entry.name).trim())
        invalid("name", "This field may not be blank.");
      if (!vlan && entry.description === "")
        invalid("description", "This field may not be blank.");
    });
    if (ids.length < count) exhausted();
    return create(
      inv,
      path,
      requests.map((entry, i) =>
        vlan
          ? { ...entry, vid: ids[i], group: parent.id }
          : { ...entry, asn: ids[i], rir: d.rir },
      ),
      url,
    );
  }
  if (parent.path === "ipam/prefixes" && action === "available-prefixes") {
    const { p, free } = prefixBlocks(inv, parent);
    if (!requests) {
      const vrf = nested(inv, "ipam/vrfs", d.vrf, url);
      return free.map((b) => ({
        family: p.family,
        prefix: formatAddress(b.start, p.bits, b.mask),
        vrf,
      }));
    }
    const masks = checked(requests, (entry) => {
      const n = entry.prefix_length;
      if (n == null) invalid("prefix_length", "this field can not be missing");
      if (typeof n !== "number" || !Number.isInteger(n))
        invalid("prefix_length", "this field must be int type");
      if (n > p.bits)
        invalid(
          "prefix_length",
          `Invalid prefix length (${n}) for IPv${p.family}`,
        );
      return n;
    });
    return create(
      inv,
      parent.path,
      requests.map((entry, i) => {
        const mask = masks[i];
        const index = free.findIndex((block) => block.mask <= mask);
        if (index < 0) exhausted();
        const [b] = free.splice(index, 1);
        // Each split retains its right half in ascending order ahead of subsequent blocks.
        for (let m = b.mask + 1; m <= mask; m++)
          free.splice(index, 0, {
            start: b.start + (1n << BigInt(p.bits - m)),
            mask: m,
          });
        return {
          ...entry,
          prefix: formatAddress(b.start, p.bits, mask),
          vrf: d.vrf,
        };
      }),
      url,
    );
  }
  if (parent.path === "ipam/ip-ranges" && action === "available-ips") {
    const { p, free } = hosts(inv, parent, count);
    if (!requests) {
      const vrf = nested(inv, "ipam/vrfs", d.vrf, url);
      return free.map((ip) => ({
        family: p.family,
        address: formatAddress(ip, p.bits, p.mask),
        vrf,
      }));
    }
    const masks = checked(requests, (entry) => {
      if (entry.prefix_length === undefined) return p.mask;
      if (entry.prefix_length === null)
        invalid("prefix_length", "This field may not be null.");
      const text = String(entry.prefix_length).trim();
      if (!/^[+-]?\d+(?:\.0+)?$/.test(text))
        invalid("prefix_length", "A valid integer is required.");
      const n = Number(text);
      if (n < p.mask)
        invalid(
          "prefix_length",
          `Prefix length must be greater than or equal to the parent mask length (${p.mask})`,
        );
      // The source release reverses the family name only in this error message.
      if (n > p.bits)
        invalid(
          "prefix_length",
          `Invalid prefix length (${n}) for IPv${p.family === 4 ? 6 : 4}`,
        );
      return n;
    });
    if (free.length < count) exhausted();
    return create(
      inv,
      "ipam/ip-addresses",
      requests.map((entry, i) => ({
        ...entry,
        address: formatAddress(free[i], p.bits, masks[i]),
        vrf: d.vrf,
      })),
      url,
    );
  }
  throw new ApiError(404, { detail: "Not found." });
}
