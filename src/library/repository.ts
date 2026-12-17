import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseLibrary } from "./index.ts";

export interface RepoDevice {
  path: string;
  manufacturer: string;
  model: string;
  slug: string;
  front?: string;
  rear?: string;
}
export interface DeviceRepo {
  version: 1;
  devices: RepoDevice[];
  summary: {
    definitions: number;
    images: number;
    linked: number;
    unlinked: number;
    missing: number;
    unflagged: number;
    correctedExtensions: number;
    bytes: number;
  };
}

const yamlFile = /\.ya?ml$/i;
const imageFile = /\.(png|jpe?g|webp)$/i;
const decoder = new TextDecoder("utf-8", { fatal: true });
const maxFiles = 60_000;
const maxBytes = 3 * 1024 ** 3;

// Accept portable file names, including spaces and punctuation used by
// the public device library. Never trust paths supplied by an index.
function segment(name: string) {
  if (
    !/^[\p{L}\p{N}_()+&-][\p{L}\p{N}_()+& .-]{0,179}$/u.test(name) ||
    /[ .]$/.test(name) ||
    /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  )
    throw Error("Unsafe or unsupported repository path component.");
  return name;
}
export function repositoryPath(path: string) {
  const parts = path.split("/");
  if (
    parts.length !== 3 ||
    !(
      (parts[0] === "device-types" && yamlFile.test(parts[2])) ||
      (parts[0] === "elevation-images" && imageFile.test(parts[2]))
    )
  )
    throw Error("Expected a device definition or elevation image path.");
  segment(parts[1]);
  segment(parts[2]);
  return path;
}

export function regularDirectory(input: string) {
  const root = resolve(input);
  for (let dir = root; ; dir = dirname(dir)) {
    const info = lstatSync(dir);
    if (info.isSymbolicLink() || !info.isDirectory())
      throw Error("Expected a directory without symbolic links.");
    if (dirname(dir) === dir) break;
  }
  return root;
}

function fileBytes(file: string, limit: number) {
  const before = lstatSync(file);
  if (
    !before.isFile() ||
    before.nlink !== 1 ||
    !before.size ||
    before.size > limit
  )
    throw Error("Expected a nonempty, bounded regular file without links.");
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.dev !== before.dev ||
      stat.ino !== before.ino ||
      stat.size !== before.size
    )
      throw Error("Repository file changed during validation.");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) throw Error("Truncated repository file.");
      offset += count;
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function readNames(dir: string) {
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.length > maxFiles)
    throw Error("Too many entries in one directory.");
  return entries.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

function* vendorFiles(root: string, kind: "device-types" | "elevation-images") {
  const base = join(root, kind);
  const info = lstatSync(base, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory() || info.isSymbolicLink())
    throw Error("Expected a regular repository directory.");
  const extension = kind === "device-types" ? yamlFile : imageFile;
  for (const vendor of readNames(base)) {
    if (vendor.isFile() && !extension.test(vendor.name)) continue;
    if (!vendor.isDirectory() || vendor.isSymbolicLink())
      throw Error("Expected a vendor directory without links.");
    const folder = segment(vendor.name);
    for (const item of readNames(join(base, folder))) {
      if (!item.isFile() || item.isSymbolicLink())
        throw Error(
          "Expected regular files directly inside the vendor folder.",
        );
      if (!extension.test(item.name)) continue;
      yield {
        vendor: folder,
        name: segment(item.name),
        file: join(base, folder, item.name),
      };
    }
  }
}

// Recognize supported raster containers by their bytes. No image decoder
// or subprocess runs on data from a checkout.
export function imageExtension(bytes: Buffer) {
  if (
    bytes.length >= 45 &&
    bytes.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" &&
    bytes.readUInt32BE(16) > 0 &&
    bytes.readUInt32BE(20) > 0 &&
    bytes.toString("hex", bytes.length - 12) === "0000000049454e44ae426082"
  )
    return "png";
  if (
    bytes.length >= 16 &&
    bytes.toString("hex", 0, 3) === "ffd8ff" &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9
  )
    return "jpg";
  if (
    bytes.length >= 20 &&
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.readUInt32LE(4) === bytes.length - 8 &&
    bytes.toString("latin1", 8, 12) === "WEBP" &&
    ["VP8 ", "VP8X", "VP8L"].includes(bytes.toString("latin1", 12, 16))
  )
    return "webp";
  throw Error(
    "Expected PNG, JPEG or WebP image data. Check for missing Git LFS content.",
  );
}

type CheckedFile = {
  path: string;
  source: string;
  digest: string;
};
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const key = (value: string) => value.normalize("NFC").toLowerCase();
const maxImage = 16 * 1024 ** 2;
const maxYaml = 2_621_440;

// Flat inputs are the individual YAML responses of /device-types/{id}/export/.
// The normal repository layout always takes precedence.
export function inspectDeviceRepo(input: string, allowFlat = false) {
  const root = regularDirectory(input);
  const flat =
    allowFlat &&
    !lstatSync(join(root, "device-types"), { throwIfNoEntry: false });
  const files: CheckedFile[] = [];
  const devices: RepoDevice[] = [];
  const paths = new Set<string>();
  const models = new Set<string>();
  const identities = new Set<string>();
  const expected = new Set<string>();
  const lookup = new Map<string, RepoDevice>();
  const summary = {
    definitions: 0,
    images: 0,
    linked: 0,
    unlinked: 0,
    missing: 0,
    unflagged: 0,
    correctedExtensions: 0,
    bytes: 0,
  };
  function record(source: string, path: string, bytes: Buffer) {
    repositoryPath(path);
    const id = key(path);
    if (paths.has(id)) throw Error("Duplicate output path: " + path);
    paths.add(id);
    summary.bytes += bytes.length;
    if (summary.bytes > maxBytes || files.length >= maxFiles)
      throw Error("Repository size or file count limit exceeded.");
    files.push({ source, path, digest: digest(bytes) });
  }
  const definitions = flat
    ? readNames(root)
        .filter((f) => yamlFile.test(f.name))
        .map((f) => ({
          file: join(root, segment(f.name)),
          vendor: "",
          name: f.name,
        }))
    : vendorFiles(root, "device-types");

  for (const { file, vendor, name } of definitions) {
    const bytes = fileBytes(file, maxYaml);
    let parsed: Record<string, unknown>[];
    try {
      parsed = parseLibrary(decoder.decode(bytes), "device-types");
    } catch {
      throw Error("Invalid device type YAML: " + name);
    }
    if (parsed.length !== 1)
      throw Error("Expected one device definition per YAML file: " + name);
    const data = parsed[0];
    const manufacturer = String(data.manufacturer);
    const model = String(data.model);
    const slug = String(data.slug);
    const folder = flat ? segment(manufacturer) : vendor;
    const path =
      "device-types/" + folder + "/" + (flat ? slug + ".yaml" : name);
    const identity = key(manufacturer + "\0" + slug);
    const modelKey = key(manufacturer + "\0" + model);
    const imageKey = key(folder + "/" + slug);
    if (
      identities.has(identity) ||
      models.has(modelKey) ||
      lookup.has(imageKey)
    )
      throw Error("Duplicate device model or slug: " + path);
    identities.add(identity);
    models.add(modelKey);
    const item: RepoDevice = { path, manufacturer, model, slug };
    for (const side of ["front", "rear"] as const)
      if (data[side + "_image"] === true) expected.add(imageKey + "." + side);
    lookup.set(imageKey, item);
    devices.push(item);
    record(file, path, bytes);
  }
  summary.definitions = devices.length;
  if (!devices.length) throw Error("No device type definitions found.");

  for (const { file, vendor, name } of vendorFiles(root, "elevation-images")) {
    const bytes = fileBytes(file, maxImage);
    const extension = imageExtension(bytes);
    const dot = name.lastIndexOf(".");
    const original = name.slice(dot + 1).toLowerCase();
    const suffix =
      extension === "jpg" && original === "jpeg" ? "jpeg" : extension;
    if (suffix !== original) summary.correctedExtensions++;
    const stem = name.slice(0, dot);
    const match = /^(.+)\.(front|rear)$/i.exec(stem);
    const imageKey = key(vendor + "/" + (match?.[1] ?? ""));
    const item = lookup.get(imageKey);
    let path = "elevation-images/" + vendor + "/" + stem + "." + suffix;
    if (match && item) {
      const side = match[2].toLowerCase() as "front" | "rear";
      if (item[side])
        throw Error("Multiple image files for one device face: " + name);
      path =
        "elevation-images/" +
        item.path.split("/")[1] +
        "/" +
        item.slug +
        "." +
        side +
        "." +
        suffix;
      item[side] = path;
      if (!expected.delete(imageKey + "." + side)) summary.unflagged++;
      summary.linked++;
    } else summary.unlinked++;
    record(file, path, bytes);
    summary.images++;
  }
  summary.missing = expected.size;
  const index: DeviceRepo = { version: 1, devices, summary };
  return { index, files };
}

export function scanDeviceRepo(root: string): DeviceRepo {
  return inspectDeviceRepo(root).index;
}

export function* verifiedFiles(files: readonly CheckedFile[]) {
  for (const item of files) {
    // Re-check parent directories and the exact file immediately before
    // copying or sending. A changed checkout requires a fresh scan.
    regularDirectory(dirname(item.source));
    const bytes = fileBytes(
      item.source,
      item.path.startsWith("device-types/") ? maxYaml : maxImage,
    );
    if (digest(bytes) !== item.digest)
      throw Error("File changed after validation: " + item.path);
    yield { path: item.path, bytes };
  }
}

export function deviceFiles(root: string) {
  return verifiedFiles(inspectDeviceRepo(root).files);
}
