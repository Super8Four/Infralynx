import ipaddr from "ipaddr.js";
import { isIP } from "node:net";
import { type Data, invalid } from "./catalog.ts";

export function parseAddress(input: unknown, field: string) {
  const [address, suffix, ...extra] = String(input).split("/");
  const family = isIP(address);
  const bits = family === 4 ? 32 : 128;
  if (
    !family ||
    address.includes("%") ||
    extra.length ||
    (suffix !== undefined && !/^\d{1,3}$/.test(suffix))
  )
    invalid(field, "Enter a valid IPv4 or IPv6 address.");
  const mask = suffix === undefined ? bits : Number(suffix);
  if (mask > bits) invalid(field, "Invalid prefix length.");
  const ip = ipaddr.parse(address);
  const value = ip.toByteArray().reduce((n, b) => (n << 8n) + BigInt(b), 0n);
  const hostBits = BigInt(bits - mask);
  const network = (value >> hostBits) << hostBits;
  const last = network + (1n << hostBits) - 1n;
  return {
    family,
    bits,
    mask,
    value,
    network,
    last,
    text: ip.toString() + "/" + mask,
  };
}
export function formatAddress(n: bigint, bits: number, mask: number) {
  return (
    ipaddr
      .fromByteArray([
        ...Buffer.from(n.toString(16).padStart(bits / 4, "0"), "hex"),
      ])
      .toString() +
    "/" +
    mask
  );
}
export function normalizeNetwork(model: string, data: Data) {
  if (model === "Prefix" || model === "Aggregate") {
    const p = parseAddress(data.prefix, "prefix");
    if (p.mask === 0)
      invalid(
        "prefix",
        "Cannot create " + model.toLowerCase() + " with /0 mask.",
      );
    data.prefix = formatAddress(p.network, p.bits, p.mask);
  } else if (model === "IPAddress") {
    const p = parseAddress(data.address, "address");
    if (!p.mask) invalid("address", "Cannot create IP address with /0 mask.");
    if (data.assigned_object_id && p.mask < p.bits - 1) {
      if (p.network === p.value)
        invalid(
          "non_field_errors",
          p.text.split("/")[0] +
            " is a network ID, which may not be assigned to an interface.",
        );
      if (p.family === 4 && p.last === p.value)
        invalid(
          "non_field_errors",
          p.text.split("/")[0] +
            " is a broadcast address, which may not be assigned to an interface.",
        );
    }
    data.address = p.text;
  } else if (model === "IPRange") {
    const a = parseAddress(data.start_address, "start_address"),
      b = parseAddress(data.end_address, "end_address");
    if (a.bits !== b.bits)
      invalid(
        "end_address",
        "Starting and ending IP address versions must match",
      );
    if (a.mask !== b.mask)
      invalid("end_address", "Starting and ending IP address masks must match");
    if (a.value > b.value)
      invalid(
        "end_address",
        "Ending address must be greater than or equal to the starting address (" +
          a.text +
          ")",
      );
    data.start_address = a.text;
    data.end_address = b.text;
  }
}
// Walk only occupied intervals, even for a /1 IPv6 prefix.
export function availableIPs(
  prefix: Data,
  addresses: Data[],
  ranges: Data[],
  limit: number,
) {
  const p = parseAddress(prefix.prefix, "prefix");
  const reserve = !prefix.is_pool && p.mask < p.bits - 1;
  let next = p.network + (reserve ? 1n : 0n);
  const last = p.last - (reserve && p.family === 4 ? 1n : 0n);
  const blocked: { lo: bigint; hi: bigint }[] = [];
  for (const d of addresses) {
    if (d.vrf !== prefix.vrf) continue;
    const a = parseAddress(d.address, "address");
    if (a.family === p.family) blocked.push({ lo: a.value, hi: a.value });
  }
  for (const d of ranges) {
    if (d.vrf !== prefix.vrf || !d.mark_populated) continue;
    const a = parseAddress(d.start_address, "start_address");
    if (a.family === p.family)
      blocked.push({
        lo: a.value,
        hi: parseAddress(d.end_address, "end_address").value,
      });
  }
  blocked.sort((a, b) => (a.lo < b.lo ? -1 : a.lo > b.lo ? 1 : 0));
  const result: string[] = [];
  for (const entry of [...blocked, { lo: last + 1n, hi: last + 1n }]) {
    while (next < entry.lo && next <= last && result.length < limit)
      result.push(formatAddress(next++, p.bits, p.mask));
    if (next <= entry.hi) next = entry.hi + 1n;
    if (result.length >= limit || next > last) break;
  }
  return result;
}
