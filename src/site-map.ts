import places from "./places.json" with { type: "json" };
import type { Inventory } from "./inventory.ts";
import type { Data } from "./catalog.ts";

const normalize = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const states =
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|DC District of Columbia";
const us = new Map(
  states
    .split("|")
    .map((s) => [normalize(s.slice(3)), s.slice(0, 2).toLowerCase()]),
);
const stateCodes = new Set(us.values());
const countries = new Map<string, string>([
  ["united states", "US"],
  ["usa", "US"],
  ["u s", "US"],
  ["u s a", "US"],
  ["uk", "GB"],
  ["u k", "GB"],
  ["great britain", "GB"],
]);
const cities = new Map<string, typeof places>();
for (const place of places) {
  countries.set(normalize(place[2]), String(place[3]));
  countries.set(normalize(place[3]), String(place[3]));
  const name = normalize(place[0]);
  const list = cities.get(name) ?? [];
  list.push(place);
  cities.set(name, list);
}

// Never disclose inventory addresses to an external geocoder. Accept a city
// only as a complete address segment and require unambiguous regional context.
export function locateSite(site: Data) {
  const { latitude: lat, longitude: lon } = site;
  if (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  )
    return { latitude: lat, longitude: lon, precision: "coordinates" };
  if (lat != null || lon != null) return null;
  const parts = String(site.physical_address ?? "")
    .split(/[,;\n]+/)
    .map(normalize)
    .filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const options = cities.get(parts[i]);
    if (!options) continue;
    const terms = parts
      .slice(i + 1)
      .map((p) => p.replace(/\s+\d{4,}(?: \d+)?$/, ""));
    if (!terms.length) continue;
    const country = countries.get(terms[terms.length - 1]);
    const separateCountry = country && terms.length > 1;
    const region = terms[separateCountry ? terms.length - 2 : 0];
    const stateCode =
      us.get(region) ?? (stateCodes.has(region) ? region : undefined);
    const matches = options.filter(([, state, , iso]) => {
      // A named country must agree with the state. With a lone abbreviation
      // such as CA consider both California and Canada, then reject ambiguity.
      if (separateCountry && country !== iso) return false;
      if (iso === "US" && stateCode)
        return us.get(normalize(state)) === stateCode;
      return Boolean(country && country === iso);
    });
    if (matches.length === 1)
      return {
        latitude: Number(matches[0][4]),
        longitude: Number(matches[0][5]),
        precision: "city",
      };
  }
  return null;
}
export function siteMap(inv: Inventory) {
  const regions = new Map(
    inv.all("dcim/regions").map((row) => [row.id, String(row.data.name)]),
  );
  const sites = inv.all("dcim/sites").map(({ id, data }) => ({
    id,
    name: String(data.name),
    status: String(data.status ?? ""),
    region: regions.get(Number(data.region)) ?? "",
    address: String(data.physical_address ?? ""),
    point: locateSite(data),
    devices: 0,
    racks: 0,
    locations: 0,
    prefixes: 0,
    clusters: 0,
  }));
  const index = new Map(sites.map((site) => [site.id, site]));
  for (const [kind, path] of [
    ["devices", "dcim/devices"],
    ["racks", "dcim/racks"],
    ["locations", "dcim/locations"],
    ["prefixes", "ipam/prefixes"],
    ["clusters", "virtualization/clusters"],
  ] as const) {
    for (const { data } of inv.all(path)) {
      const site = index.get(
        Number(data.scope_type === "dcim.site" ? data.scope_id : data.site),
      );
      if (site) site[kind]++;
    }
  }
  return { sites: sites.sort((a, b) => a.name.localeCompare(b.name)) };
}
