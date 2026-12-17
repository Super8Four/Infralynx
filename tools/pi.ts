import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { expectedHost, lanAddress, nodeName } from "../deploy/target.ts";

type Stage = "reference" | "infralynx";
const root = resolve(import.meta.dirname, "..");
const artifacts = join(root, "artifacts");
function sshTarget() {
  const value = process.env.INFRALYNX_SSH;
  if (
    !value ||
    !/^[a-zA-Z_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(value)
  )
    throw Error("Set INFRALYNX_SSH to the exact user@host destination.");
  return value;
}
const sshOptions = [
  "-o",
  "StrictHostKeyChecking=yes",
  "-o",
  "ConnectTimeout=10",
];
const revision = "7bc9aa6a9edf6f4f1ef0fa8fc226babfb3c5bb8e";
const tar = process.platform === "win32" ? "tar.exe" : "tar";

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function baseline(path: string, format: "tar" | "tar.gz") {
  const cwd = join(root, ".upstream/netbox");
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
  if (head !== revision) throw Error("Unexpected NetBox revision.");
  execFileSync(
    "git",
    [
      "archive",
      "--format=" + format,
      "--output=" + path,
      revision,
      "netbox",
      "docs",
      "requirements.txt",
      "requirements_testing.txt",
    ],
    { cwd, stdio: "inherit" },
  );
}

// Stage only build inputs. Never follow links into worktrees, credentials or local caches.
function stageFiles(out: string, path: string, allowed: RegExp) {
  const source = join(root, path);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink()) throw Error("Unexpected symlink in " + path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(source)) {
      if (
        !name.startsWith(".") &&
        name !== "node_modules" &&
        path + "/" + name !== "deploy/rendered"
      )
        stageFiles(out, path + "/" + name, allowed);
    }
  } else if (stat.isFile() && allowed.test(path)) {
    const destination = join(out, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
}

async function bundle(
  stage: Stage,
  tag: string,
  includeBaseline: boolean,
  name: string,
) {
  const temporary = mkdtempDisposableSync(join(artifacts, "bundle-"));
  try {
    const out = join(temporary.path, "context");
    stageFiles(out, "deploy", /^deploy\/[^/]+\.ts$/);
    if (stage === "reference" || includeBaseline)
      stageFiles(
        out,
        "deploy/reference",
        /^deploy\/reference\/(?:configuration\.py|Dockerfile|entry\.sh)$/,
      );
    execFileSync(
      process.execPath,
      [join(root, "deploy/render.ts"), "deploy/rendered", tag],
      { cwd: out, stdio: "inherit" },
    );
    if (!existsSync(join(out, "deploy/pi.ts")))
      throw Error("Missing deploy/pi.ts host adapter.");
    const archive = join(temporary.path, name);
    if (stage === "reference") {
      const source = join(temporary.path, "reference.tar");
      baseline(source, "tar");
      execFileSync(tar, ["-rf", source, "deploy"], {
        cwd: out,
        stdio: "inherit",
      });
      await pipeline(
        createReadStream(source),
        createGzip(),
        createWriteStream(archive),
      );
    } else {
      for (const path of [
        "NOTICE",
        "LICENSE",
        "Dockerfile",
        ".dockerignore",
        "package.json",
        "pnpm-workspace.yaml",
        "pnpm-lock.yaml",
        "tsconfig.json",
        "tsconfig.build.json",
        "tsconfig.client.json",
      ])
        stageFiles(out, path, /./);
      for (const path of ["tests", "client", "tools"])
        stageFiles(out, path, /\.ts$/);
      stageFiles(out, "src", /\.(ts|json|yaml|txt)$/);
      stageFiles(
        out,
        "public",
        /(?:\.(css|woff2?|ttf|eot|svg|png|txt)|\/NOTICE)$/,
      );
      stageFiles(out, "licenses", /\.txt$/);
      stageFiles(out, "migrations", /\.sql$/);
      stageFiles(
        out,
        "library-data",
        /^library-data\/(?:manifest\.json|(?:index|chunk-[\w-]+)\.json\.gz)$/,
      );
      if (includeBaseline) {
        mkdirSync(join(out, "artifacts"));
        baseline(join(out, "artifacts/netbox.tar.gz"), "tar.gz");
      }
      execFileSync(tar, ["-czf", archive, ...readdirSync(out)], {
        cwd: out,
        stdio: "inherit",
      });
    }
    const digest = (await sha256(archive)) + "  " + name + "\n";
    const file = join(artifacts, name);
    renameSync(archive, file);
    writeFileSync(file + ".sha256", digest);
    process.stdout.write(digest);
  } finally {
    temporary.remove();
  }
}

const redact =
  /pass(word|phrase)|try again|sudo\]|Bearer |Token |(?:secret_key|[a-z_]+_token|app_db|ref_db|app_cache|ref_cache)\s*[:=]|secretKeyRef|(?:rediss?|postgres(?:ql)?):\/\//i;
function capture(line: string, tag: string) {
  const match = /^CAPTURE ([a-z-]+\.png) ([a-zA-Z0-9+/=]+)$/.exec(line);
  if (!match || match[2].length > 6_666_668) return;
  const png = Buffer.from(match[2], "base64");
  if (
    png.length <= 5_000_000 &&
    png.toString("hex", 0, 8) === "89504e470d0a1a0a"
  )
    writeFileSync(join(artifacts, tag + "-" + match[1]), png);
}

async function remote(command: string, stage?: Stage, tag?: string) {
  const log = stage ? join(artifacts, stage + "-" + tag + ".log") : undefined;
  const checks: string[] = [];
  // OpenSSH handles the terminal directly. No credentials pass through the logger.
  const child = spawn("ssh.exe", ["-tt", ...sshOptions, sshTarget(), command], {
    stdio: ["inherit", "pipe", "inherit"],
  });
  const done = once(child, "close");
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
  output.on("line", (line) => {
    if (line.startsWith("CAPTURE ")) {
      if (tag) capture(line, tag);
      return;
    }
    if (redact.test(line)) {
      if (/Enter sudo password|try again/i.test(line)) console.log(line);
      return;
    }
    console.log(line);
    if (log) appendFileSync(log, line + "\n");
    else checks.push(line);
  });
  const [status] = await done;
  const code = typeof status === "number" ? status : 1;
  if (log) appendFileSync(log, "SSH_EXIT=" + code + "\n");
  else if (code === 0)
    writeFileSync(
      join(artifacts, "cluster-check.txt"),
      checks.join("\n") + "\n",
    );
  console.log("Infralynx", stage ?? "check", "exit code", code);
  process.exitCode = code;
}

function localGuard() {
  if (
    process.platform !== "win32" ||
    hostname() !== process.env.INFRALYNX_WORKSTATION
  )
    throw Error("Remote actions require the exact INFRALYNX_WORKSTATION host.");
  expectedHost();
  sshTarget();
}

async function check() {
  localGuard();
  console.log("Read-only K3s check. Use the interactive SSH and sudo prompts.");
  await remote(
    [
      'test "$(hostname)" = ' + expectedHost(),
      "hostname",
      "sudo -p 'Enter sudo password for this read-only check:\n' k3s kubectl config current-context",
      "sudo k3s kubectl get nodes -o wide",
      "sudo k3s kubectl get namespaces",
      "sudo k3s kubectl get storageclass",
      "uname -m",
      "(command -v docker || command -v podman || command -v buildah || true)",
      "df -h /tmp",
    ].join(" && "),
  );
}

async function run(stage: Stage, tag: string, name: string) {
  localGuard();
  const hostEnv =
    "INFRALYNX_HOST=" +
    expectedHost() +
    " INFRALYNX_LAN=" +
    lanAddress() +
    " INFRALYNX_NODE=" +
    nodeName(true);
  const file = join(artifacts, name);
  const digest = await sha256(file);
  if (
    existsSync(file + ".sha256") &&
    readFileSync(file + ".sha256", "utf8").trim() !== digest + "  " + name
  )
    throw Error("The bundle differs from its SHA-256 manifest.");
  const transfer = "infralynx-" + name;
  console.log(
    "Use the interactive SSH prompts for transfer and execution. Sudo prompts separately.",
  );
  execFileSync(
    "scp.exe",
    [...sshOptions, "artifacts/" + name, sshTarget() + ":" + transfer],
    { cwd: root, stdio: "inherit" },
  );
  await remote(
    [
      "set -eu",
      "umask 077",
      'test "$(hostname)" = ' + expectedHost(),
      "echo '" + digest + "  " + transfer + "' | sha256sum -c -",
      'work=$(mktemp -d "$HOME/infralynx-' + stage + '.XXXXXX")',
      "tar -xzf " + transfer + ' -C "$work"',
      'cd "$work"',
      "sudo -p 'Enter sudo password for scoped K3s testing:\n' -v",
      hostEnv + " node deploy/pi.ts " + stage + " " + tag,
    ].join("; "),
    stage,
    tag,
  );
}

async function main(args: string[]) {
  const [action, stage, tag, option] = args;
  mkdirSync(artifacts, { recursive: true });
  if (action === "check" && args.length === 1) return check();
  if (
    (stage === "reference" || stage === "infralynx") &&
    tag &&
    /^[a-z0-9][a-z0-9.-]{0,50}[a-z0-9]$/.test(tag)
  ) {
    const name = stage + "-" + tag + ".tar.gz";
    if (action === "run" && args.length === 3) return run(stage, tag, name);
    const includeBaseline =
      args.length === 4 &&
      option === "--with-baseline" &&
      stage === "infralynx";
    if (
      action === "bundle" &&
      !tag.includes(".") &&
      (args.length === 3 || includeBaseline)
    )
      return bundle(stage, tag, includeBaseline, name);
  }
  throw Error(
    "Use node tools/pi.ts check | bundle infralynx <tag> [--with-baseline] | bundle reference <tag> | run <reference|infralynx> <tag>",
  );
}

await main(process.argv.slice(2));
