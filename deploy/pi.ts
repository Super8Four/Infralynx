/**
 * Node 24 entry point on the selected ARM64 host. Privileged processes are the
 * operator's local Docker, containerd, kubectl and optional temporary forward.
 * No kubeconfig or service-account token enters the build context or pods.
 */
import { spawnSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { lanAddress, requirePi } from "./target.ts";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const ns = "infralynx-test";
const k = ["sudo", "-n", "k3s", "kubectl", "-n", ns];
const docker = ["sudo", "-n", "docker"];
const root = resolve(import.meta.dirname, "..");
const address = lanAddress();
const unit = "infralynx-test-forward";
const referenceImage = "infralynx-reference:4.7.7-r2-arm64";
const [stage, tag, flag] = process.argv.slice(2);
requirePi();
process.chdir(root);
process.umask(0o077);

// Always pass argv directly. Capture sensitive stdin only inside the child.
function command(
  args: string[],
  capture = false,
  input?: string | Buffer,
  probe = false,
) {
  const result = spawnSync(args[0], args.slice(1), {
    stdio: [
      input === undefined ? "inherit" : "pipe",
      capture ? "pipe" : "inherit",
      probe ? "ignore" : "inherit",
    ],
    encoding: "utf8",
    input,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (probe) return "";
    throw Error(
      args[0] + " " + args.slice(1, 5).join(" ") + " exited " + result.status,
    );
  }
  return capture ? result.stdout.trim() : "ok";
}
function K(...args: string[]) {
  return command([...k, ...args]);
}
function exists(kind: string, name: string) {
  return Boolean(
    command([...k, "get", kind, name, "-o", "name"], true, undefined, true),
  );
}
function manifest(name: string, check = false) {
  K(
    "apply",
    ...(check ? ["--dry-run=server", "--validate=strict"] : []),
    "-f",
    "deploy/rendered/" + name + ".yaml",
  );
}
function rollout(name: string) {
  K("rollout", "status", "deployment/" + name, "--timeout=600s");
}
async function forward() {
  if (
    !command(
      ["systemctl", "is-active", "--quiet", unit],
      false,
      undefined,
      true,
    )
  )
    command([
      "sudo",
      "-n",
      "systemd-run",
      "--unit=" + unit,
      "--collect",
      "--property=Restart=on-failure",
      "--property=RestartSec=5",
      "--property=RuntimeMaxSec=86400",
      "/usr/local/bin/k3s",
      "kubectl",
      "-n",
      ns,
      "port-forward",
      "--address=" + address,
      "service/infralynx",
      "8300:3000",
    ]);
  for (let i = 0; i < 20; i++) {
    try {
      const response = await fetch("http://" + address + ":8300/health/ready", {
        signal: AbortSignal.timeout(2500),
      });
      if (response.ok) {
        console.log("LAN readiness HTTP", response.status);
        return;
      }
    } catch {
      /* port-forward reconnects when its original pod terminates */
    }
    await delay(1000);
  }
  throw Error("LAN forward did not become ready.");
}
async function build(image: string, file: string, target?: string) {
  command([
    ...docker,
    "build",
    "--progress=plain",
    "--platform",
    "linux/arm64",
    ...(target ? ["--target", target] : []),
    "-t",
    image,
    "-f",
    file,
    ".",
  ]);
  if (
    command(
      [...docker, "inspect", "--format", "{{.Architecture}}", image],
      true,
    ) !== "arm64"
  )
    throw Error("Expected ARM64");
  const save = spawn("sudo", ["-n", "docker", "save", image], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const load = spawn("sudo", ["-n", "k3s", "ctr", "images", "import", "-"], {
    stdio: ["pipe", "inherit", "inherit"],
  });
  const done = Promise.all([once(save, "close"), once(load, "close")]);
  load.stdin.on("error", () => save.kill());
  save.stdout.pipe(load.stdin);
  if ((await done).some(([code]) => code !== 0))
    throw Error("Local image import failed");
}
function guard() {
  if (!exists("namespace", ns)) {
    const spec = JSON.stringify({
      apiVersion: "v1",
      kind: "Namespace",
      metadata: {
        name: ns,
        labels: { "app.kubernetes.io/part-of": "infralynx" },
      },
    });
    for (const dry of [true, false])
      command(
        [
          ...k,
          "create",
          ...(dry ? ["--dry-run=server", "--validate=strict"] : []),
          "-f",
          "-",
        ],
        false,
        spec,
      );
  }
  if (
    command(
      [
        ...k,
        "get",
        "namespace",
        ns,
        "-o",
        "jsonpath={.metadata.labels.app\\.kubernetes\\.io/part-of}",
      ],
      true,
    ) !== "infralynx"
  )
    throw Error("Unexpected namespace ownership");
}
function initialize() {
  if (!exists("secret", "infralynx-test-config")) {
    const keys = [
      "APP_DB",
      "REF_DB",
      "APP_CACHE",
      "REF_CACHE",
      "BASE_TOKEN",
      "TARGET_TOKEN",
      "READ_TOKEN",
      "ADMIN_PASSWORD",
      "SECRET_KEY",
    ];
    const data =
      keys
        .map(
          (key) =>
            key +
            "=" +
            randomBytes(key === "BASE_TOKEN" ? 20 : 32).toString("hex"),
        )
        .join("\n") + "\n";
    command(
      [
        ...k,
        "create",
        "secret",
        "generic",
        "infralynx-test-config",
        "--from-env-file=/dev/stdin",
      ],
      false,
      data,
    );
  }
}
async function deploy(name: "infralynx" | "reference") {
  const ref = name === "reference";
  for (const item of [
    "network",
    name + "-data",
    name,
    ref ? "suite" : "comparison",
  ])
    manifest(item, true);
  const image = ref ? referenceImage : "infralynx:" + tag;
  const declared = readFileSync(
    "deploy/rendered/" + name + ".yaml",
    "utf8",
  ).replaceAll("\r\n", "\n");
  if (!declared.includes("docker.io/library/" + image + "\n"))
    throw Error("Image and manifest tags differ");
  await build(image, ref ? "deploy/reference/Dockerfile" : "Dockerfile");
  manifest("network");
  initialize();
  manifest(name + "-data");
  for (const suffix of ["-db", "-cache"]) rollout(name + suffix);
  manifest(name);
  rollout(name);
  K("get", "pods", "-o", "wide");
  K("get", "svc", name);
  if (ref) return;
  K(
    "exec",
    "deployment/infralynx",
    "--",
    "node",
    "-e",
    'console.log("Runtime",process.version,process.arch);fetch("http://127.0.0.1:3000/health/ready").then(async r=>{console.log("Readiness HTTP",r.status,await r.text());if(!r.ok)process.exitCode=1})',
  );
  if (flag === "--lan") await forward();
  // Stream tests into Node's TS loader. No test packages enter the final image.
  command(
    [
      ...k,
      "exec",
      "-i",
      "deployment/infralynx",
      "--",
      "env",
      "TARGET_URL=http://infralynx:3000",
      "ALLOW_TEST_WRITES=true",
      "sh",
      "-c",
      'export TARGET_TOKEN="$API_TOKEN"; exec node --input-type=module-typescript -',
    ],
    false,
    readFileSync("tests/cluster.ts"),
  );
  console.log("SMOKE EXIT 0");
}
async function compare() {
  rollout("reference");
  manifest("comparison", true);
  await build("infralynx-verifier:" + tag, "Dockerfile", "verifier");
  manifest("comparison");
  const job = "job/compare-" + tag;
  K("logs", "--follow", job, "--pod-running-timeout=180s");
  K("wait", "--for=condition=complete", job, "--timeout=20s");
}
async function main() {
  if (stage === "access") {
    rollout("infralynx");
    return forward();
  }
  if (!tag || !/^[a-z0-9][a-z0-9-]{0,50}[a-z0-9]$/.test(tag))
    throw Error("Invalid image tag");
  if (stage === "compare") return compare();
  if (stage !== "reference" && stage !== "infralynx")
    throw Error("Invalid stage");
  guard();
  if (stage === "infralynx" && existsSync("artifacts/netbox.tar.gz")) {
    mkdirSync("baseline");
    command(["tar", "-xzf", "artifacts/netbox.tar.gz", "-C", "baseline"]);
    cpSync("deploy", "baseline/deploy", { recursive: true });
    process.chdir("baseline");
    try {
      await deploy("reference");
    } finally {
      process.chdir(root);
    }
  }
  await deploy(stage);
}
await main();
