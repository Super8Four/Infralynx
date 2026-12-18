import { writeFileSync } from "node:fs";

// Both lockups are drawn as paths. The same geometry works in a browser tab,
// in the application and on a document with no access to the app's fonts.
const palettes = {
  dark: { ink: "#eff5fc", blue: "#91b7da", red: "#ff486a", shadow: "#203d55" },
  light: { ink: "#28333d", blue: "#234058", red: "#bb193d", shadow: "#f5f8fc" },
};
const tagline = "IPAM • DCIM • CONNECTED";
type Palette = typeof palettes.dark;

function head(p: Palette) {
  // Coordinates are local to the mark's 176 x 176 artboard.
  return `<g transform="translate(4 4)">
    <path fill="${p.blue}" d="M44 0 96 61Q117 69 138 86L146 102 165 126 150 145 136 160 141 147 126 148 111 144Q92 147 80 168L85 153Q75 155 65 160 82 145 99 141L88 134Q68 128 55 141 44 151 38 167 36 145 44 130 18 136 1 154 10 122 42 94 23 100 11 110 28 80 50 69 48 48 56 24L43 12 54 19Z"/>
    <path fill="${p.ink}" d="M44 0 96 61Q117 69 138 86L146 102 165 126 150 145 136 160 141 147 126 148 111 144Q92 147 80 168L85 153 65 160Q90 136 119 136L103 117 65 96Q45 107 34 124L52 92 57 80Q47 53 56 24L43 12 54 19Z"/>
    <path fill="${p.shadow}" d="M62 31 98 76 97 68Q113 74 134 90L141 105 157 126 146 126 152 134 146 141 127 143 111 138Q93 144 83 150L89 142 68 151 74 145Q60 149 49 155L63 138 52 143Q61 123 85 103 64 107 40 120 52 102 66 90 55 66 62 31Z"/>
    <path fill="${p.ink}" d="M63 49Q68 64 82 79L72 85Q64 72 63 49ZM70 109Q108 111 133 125 98 114 70 109ZM58 118Q94 116 128 128 89 120 58 118ZM55 127Q94 126 123 133 89 128 55 130Z"/>
    <path fill="${p.red}" d="M103 94 128 100 137 117 126 109 117 107 112 101Z"/>
    <path fill="${p.ink}" d="M103 94 129 99 137 117 126 104 112 100Z"/>
  </g>`;
}

// Geometric small capitals. A repeatable baseline and optical spacing keep
// the taglines independent of font fallback and platform text shaping.
const glyphs: Record<string, string> = {
  A: "M0 10 4 0 8 10M1.6 6.3H6.4",
  C: "M8 1.6Q6.7 0 4.3 0C-1.1 0-1.1 10 4.3 10Q6.6 10 8 8.5",
  D: "M.6 0H3.5C9.4 0 9.4 10 3.5 10H.6Z",
  E: "M7.5 0H.7V10H7.5M.7 5H6.2",
  I: "M1 0V10",
  M: "M0 10V0L4.9 6.5 9.8 0V10",
  N: "M0 10V0L8 10V0",
  O: "M4 0C-1.5 0-1.5 10 4 10S9.5 0 4 0Z",
  P: "M.6 10V0H4.5C9 0 9 6 4.5 6H.6",
  T: "M0 0H8M4 0V10",
};
function captionAt(x: number, y: number, p: Palette) {
  const width = 276,
    height = 11,
    ink = p.blue,
    weight = 1.45;
  const letters = Array.from(tagline);
  const advance = (letter: string) =>
    letter === "I"
      ? 2
      : letter === "M"
        ? 10
        : letter === "•"
          ? 4
          : letter === " "
            ? 4
            : 8;
  const unit = height / 10;
  const gap =
    (width / unit - letters.reduce((sum, c) => sum + advance(c), 0)) /
    (letters.length - 1);
  let cursor = 0;
  const paths = letters
    .map((c) => {
      const start = +cursor.toFixed(3);
      cursor += advance(c) + gap;
      if (c === " ") return "";
      if (c === "•")
        return `<circle cx="${start + advance(c) / 2}" cy="5" r="2" stroke="none" fill="${ink}"/>`;
      if (!glyphs[c]) throw Error("Missing brand glyph " + c);
      return `<path transform="translate(${start})" d="${glyphs[c]}"/>`;
    })
    .join("");
  return `<g transform="translate(${x} ${y}) scale(${unit})" fill="none" stroke="${ink}" stroke-width="${weight}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="square">${paths}</g>`;
}

function stacked(p: Palette) {
  return `<g transform="translate(82 0)">${head(p)}</g>
   <g fill="${p.ink}" fill-rule="evenodd">
     <path d="M6 188H11V225H6ZM25 188H30L53 216V188H58V225H53L30 197V225H25ZM72 188H98V193H77V204H96V209H77V225H72Z"/>
     <path d="M109 188H124C142 188 144 207 131 211L141 225H135L125 212H114V225H109ZM114 193V207H124C137 207 137 193 124 193Z"/>
     <path d="M148 225 164 188H170L186 225H180L176 216H158L154 225ZM160 211H174L167 194Z"/>
   </g>
   <path fill="${p.red}" d="M195 188H200V220H218V225H195ZM222 188H228L239 205 250 188H256L241.5 210V225H236.5V210ZM266 188H271L294 216V188H299V225H294L271 197V225H266ZM309 188H315L325 202 335 188H341L328 206 342 225H336L325 210 314 225H308L322 206Z"/>
   ${captionAt(36, 244, p)}`;
}
function wordmark(p: Palette, caption: boolean) {
  return `<g fill="${p.ink}" fill-rule="evenodd">
    <circle cx="8" cy="32" r="5"/>
    <path d="M4 45H12V90H4ZM20 90V45H27.5V51Q32 44 42 44C55 44 61 51 61 64V90H53V65Q53 51 41 51T28 66V90Z"/>
    <path d="M72 90V52H64V45H72V41Q72 25 88 25Q92 25 96 26V33Q92 32 89 32Q80 32 80 41V45H96V52H80V90Z"/>
    <path d="M101 90V45H108.5V52Q113 43 126 44V52Q109 51 109 68V90Z"/>
    <path d="M130 48Q137 44 149 44Q168 44 168 62V90H160.5V85Q155 91 144 91C133 91 127 86 127 77C127 67 135 63 146 63H160V62Q160 51 148 51Q139 51 130 55ZM160 69H146Q135 69 135 77Q135 85 146 85Q159 85 160 75Z"/>
    <path d="M192 40 182 1 221 33 216 38 191 15 196 40ZM268 33 307 1 297 40H293L298 15 273 38Z"/>
  </g>
  <g fill="${p.red}">
    <path d="M177 25H185V76Q185 84 193 84H197V91H191Q177 91 177 77Z"/>
    <path d="M194 45H203L218 80 233 45H241L213 109H205L214 89Z"/>
    <path d="M245 90V45H252.5V51Q257 44 267 44C280 44 286 51 286 64V90H278V65Q278 51 266 51T253 66V90Z"/>
    <path d="M291 45H301L314 62 327 45H337L319 67 338 90H328L314 72 300 90H290L309 67Z"/>
  </g>
  ${caption ? captionAt(33, 122, p) : ""}`;
}
function svg(title: string, width: number, height: number, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">
  <title>${title}</title>
  ${body}
</svg>\n`;
}
export function brandAssets() {
  const files = new Map<string, string>();
  for (const mode of ["dark", "light"] as const) {
    const p = palettes[mode];
    files.set(
      "infralynx-" + mode + ".svg",
      svg("Infralynx — " + tagline, 348, 260, stacked(p)),
    );
    files.set(
      "infralynx-type-" + mode + ".svg",
      svg("Infralynx — " + tagline, 342, 138, wordmark(p, true)),
    );
  }
  files.set(
    "wordmark.svg",
    svg("Infralynx", 342, 112, wordmark(palettes.dark, false)),
  );
  files.set("lynx.svg", svg("Infralynx", 176, 176, head(palettes.dark)));
  return files;
}
if (import.meta.main) {
  for (const [name, art] of brandAssets())
    writeFileSync(new URL("../public/" + name, import.meta.url), art);
}
