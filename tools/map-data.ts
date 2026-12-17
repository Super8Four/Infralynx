/** Rebuild the local public-domain world map from the pinned Natural Earth release. */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
type Point = [number, number];
type Feature = {
  geometry: { type: string; coordinates: unknown };
  properties: {
    name: string;
    adm1name: string;
    adm0name: string;
    iso_a2: string;
    latitude: number;
    longitude: number;
  };
};
function source(file: string, expected: string): Feature[] {
  const data = readFileSync("artifacts/" + file + ".geojson");
  if (createHash("sha256").update(data).digest("hex") !== expected)
    throw Error("Unexpected map source " + file);
  return JSON.parse(data.toString()).features;
}
function line(points: Point[]) {
  return (
    "M" +
    points
      .map(([x, y]) =>
        [
          Math.round((x + 180) * 100) / 10,
          Math.round((90 - y) * 100) / 10,
        ].join(","),
      )
      .join(" ")
  );
}
const land = source(
  "ne_110m_admin_0_countries",
  "6866c877d39cba9c357620878839b336d569f8c662d3cfab4cb1dbe2d39c977f",
)
  .map(({ geometry: g }) => {
    const polygons = (
      g.type === "Polygon" ? [g.coordinates] : g.coordinates
    ) as Point[][][];
    return polygons.map((p) => p.map((r) => line(r) + "Z").join("")).join("");
  })
  .join("");
const boundaries = source(
  "ne_50m_admin_1_states_provinces_lines",
  "72cca93c850d412628a5da4bc5ebfe21ba4d376eb34611bde6b623ee73f0fdcf",
)
  .map(({ geometry: g }) => {
    const lines = (
      g.type === "LineString" ? [g.coordinates] : g.coordinates
    ) as Point[][];
    return lines.map(line).join("");
  })
  .join("");
writeFileSync(
  "public/world.svg",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 3600 1800" preserveAspectRatio="none"><title>World boundaries from Natural Earth</title><path fill="#2f506d" stroke="#6785a1" stroke-width="1.5" fill-rule="evenodd" d="${land}"/><path fill="none" stroke="#54728e" stroke-width=".75" d="${boundaries}"/></svg>\n`,
);
const places = source(
  "ne_10m_populated_places_simple",
  "fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f",
).map(({ properties: p }) => [
  p.name,
  p.adm1name || "",
  p.adm0name,
  p.iso_a2,
  +p.latitude.toFixed(4),
  +p.longitude.toFixed(4),
]);
writeFileSync("src/places.json", JSON.stringify(places) + "\n");
console.log(places.length, "cities");
