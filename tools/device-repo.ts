import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Writable } from "node:stream";
import {
  type DeviceRepo,
  inspectDeviceRepo,
  regularDirectory,
  verifiedFiles,
} from "../src/library/repository.ts";

export function githubUrl(repo: string) {
  if (
    !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(
      repo,
    ) ||
    repo.includes("..") ||
    repo.endsWith(".") ||
    /\.git$/i.test(repo)
  )
    throw Error(
      "Expected a public GitHub owner/repository, without a URL or .git suffix.",
    );
  return "https://github.com/" + repo + ".git";
}

function publicCheckout(repo: string, output: string) {
  const url = githubUrl(repo);
  using scratch = mkdtempDisposableSync(join(tmpdir(), "infralynx-public-"));
  const source = join(scratch.path, "checkout");
  const template = join(scratch.path, "empty");
  mkdirSync(template, { mode: 0o700 });
  // No inherited credentials, SSH agents, extra request headers, Git
  // configuration, global filters, hooks or interactive prompts.
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: scratch.path,
    TMP: scratch.path,
    HOME: scratch.path,
    USERPROFILE: scratch.path,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_ALLOW_PROTOCOL: "https",
  };
  try {
    execFileSync(
      "git",
      [
        "-c",
        "credential.helper=",
        "-c",
        "http.followRedirects=false",
        "-c",
        "core.hooksPath=" + template,
        "clone",
        "--quiet",
        "--depth=1",
        "--single-branch",
        "--no-tags",
        "--no-recurse-submodules",
        "--template=" + template,
        "--",
        url,
        source,
      ],
      {
        cwd: scratch.path,
        env,
        stdio: "ignore",
        timeout: 600_000,
        windowsHide: true,
      },
    );
  } catch {
    throw Error(
      "Anonymous GitHub checkout failed. Supply a regular local checkout instead.",
    );
  }
  return copyDeviceRepo(source, output);
}

export function copyDeviceRepo(
  input: string,
  destination: string,
  allowFlat = false,
): DeviceRepo {
  const source = regularDirectory(input);
  const target = resolve(destination);
  const parent = regularDirectory(dirname(target));
  const nested = relative(source, target);
  if (!isAbsolute(nested) && nested !== ".." && !nested.startsWith(".." + sep))
    throw Error("The new directory must be outside the source.");
  if (lstatSync(target, { throwIfNoEntry: false }))
    throw Error("Destination already exists.");
  const { index, files } = inspectDeviceRepo(source, allowFlat);
  using scratch = mkdtempDisposableSync(join(parent, ".infralynx-stage-"));
  const staged = join(scratch.path, "library");
  mkdirSync(staged, { mode: 0o700 });
  for (const { path, bytes } of verifiedFiles(files)) {
    const file = join(staged, path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
  }
  writeFileSync(join(staged, "index.json"), JSON.stringify(index) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  if (lstatSync(target, { throwIfNoEntry: false }))
    throw Error("Destination already exists.");
  renameSync(staged, target);
  return index;
}

export async function streamDeviceRepo(input: string, output: Writable) {
  const { index, files } = inspectDeviceRepo(input);
  for (const { path, bytes } of verifiedFiles(files)) {
    const line =
      JSON.stringify({ path, content: bytes.toString("base64") }) + "\n";
    if (!output.write(line, "utf8")) await once(output, "drain");
  }
  return index.summary;
}

async function main(args: string[]) {
  const [action, source, destination, output] = args;
  if (action === "stream" && source && args.length === 2) {
    const result = await streamDeviceRepo(source, process.stdout);
    console.error(JSON.stringify(result));
    return;
  }
  if (action === "check" && source && args.length === 2) {
    console.log(JSON.stringify(inspectDeviceRepo(source).index.summary));
    return;
  }
  if (
    action === "import" &&
    source === "--github" &&
    destination &&
    output &&
    args.length === 4
  ) {
    console.log(JSON.stringify(publicCheckout(destination, output).summary));
    return;
  }
  if (
    (action === "import" || action === "export") &&
    source &&
    destination &&
    args.length === 3
  ) {
    console.log(
      JSON.stringify(
        copyDeviceRepo(source, destination, action === "export").summary,
      ),
    );
    return;
  }
  throw Error(
    "Use check <checkout> | stream <checkout> | import <checkout> <new-directory> | import --github owner/repo <new-directory> | export <directory> <new-directory>",
  );
}

if (import.meta.main) {
  process.stdout.on("error", () => {
    process.exitCode = 1;
  });
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof Error && !("code" in error)
        ? error.message
        : "Repository operation failed. Check file paths, permissions, free space and stream destination.",
    );
    process.exitCode = 1;
  }
}
