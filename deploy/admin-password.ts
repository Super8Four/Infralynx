/**
 * Local K3s operator tool. Only the test service consumes this login.
 * Run on the configured Pi with an interactive terminal and a valid sudo ticket.
 * No credential is passed in argv, included in an error or written to a file.
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { requirePi } from "./target.ts";

const namespace = "infralynx-test";
const config = "infralynx-test-config";
const deployment = "deployment/infralynx";

function kubectl(args: string[], input?: string): string {
  // Node creates a socket for a piped child. kubectl reopens /dev/stdin as
  // a file, which needs a real Unix pipe. cat bridges the two descriptors.
  // The shell program is constant. All arguments stay positional.
  const command = ["sudo", "-n", "k3s", "kubectl", "-n", namespace, ...args];
  const result = spawnSync(
    input === undefined ? "sudo" : "/bin/sh",
    input === undefined
      ? command.slice(1)
      : ["-c", 'cat | "$@"', "password-patch", ...command],
    {
      input,
      encoding: "utf8",
      timeout: 205000,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  // Kubernetes can quote an invalid patch in its diagnostic. Never forward it.
  if (result.status !== 0)
    throw Error(
      "K3s " + args[0] + " failed. Check sudo -v and the test deployment.",
    );
  return result.stdout.trim();
}

async function promptPassword() {
  // Readline handles editing in raw mode. Discard its terminal rendering so
  // neither pasted text nor keystrokes are echoed to the operator's screen.
  const sink = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const reader = createInterface({
    input: process.stdin,
    output: sink,
    terminal: true,
    historySize: 0,
  });
  const cancel = new AbortController();
  reader.on("SIGINT", () => cancel.abort());
  reader.on("close", () => cancel.abort());
  const ask = async (label: string) => {
    process.stdout.write(label);
    const answer = await reader.question("", { signal: cancel.signal });
    process.stdout.write("\n");
    return answer;
  };
  try {
    const value = await ask(
      "New local admin password (16 to 256 characters): ",
    );
    if (
      value.length < 16 ||
      value.length > 256 ||
      !value.trim() ||
      /[\r\n\0]/.test(value)
    )
      throw Error("Use a unique password with 16 to 256 characters.");
    if (value !== (await ask("Repeat new password: ")))
      throw Error("Entries differ. No change made.");
    return Buffer.from(value).toString("base64");
  } finally {
    reader.close();
    sink.end();
  }
}

async function run() {
  requirePi();
  const mode = process.argv[2];
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.argv.length !== 3 ||
    !["show", "change", "check"].includes(mode)
  )
    throw Error(
      "Use a private terminal. Choose show, change or check. Never supply a password as an argument.",
    );
  const owner = kubectl([
    "get",
    "namespace",
    namespace,
    "-o",
    "jsonpath={.metadata.labels.app\\.kubernetes\\.io/part-of}",
  ]);
  if (owner !== "infralynx") throw Error("Unexpected namespace ownership.");
  kubectl(["get", deployment, "-o", "name"]);
  const read = (field: string) =>
    kubectl(["get", "secret", config, "-o", "jsonpath={." + field + "}"]);
  if (mode === "show") {
    const password = read("data.ADMIN_PASSWORD");
    if (!password) throw Error("Missing ADMIN_PASSWORD.");
    process.stdout.write(
      "admin\n" + Buffer.from(password, "base64").toString("utf8") + "\n",
    );
    return;
  }
  const resourceVersion = read("metadata.resourceVersion");
  if (!resourceVersion) throw Error("Missing Secret revision.");
  const encoded =
    mode === "change" ? await promptPassword() : read("data.ADMIN_PASSWORD");
  if (
    !encoded ||
    ["TARGET_TOKEN", "READ_TOKEN"].some(
      (key) => encoded === read("data." + key),
    )
  )
    throw Error("Choose a different password.");
  if (mode === "change" && encoded === read("data.ADMIN_PASSWORD"))
    throw Error("No change made. Choose a new password.");
  // Optimistic concurrency rejects simultaneous edits. Merge just this key.
  const patch = JSON.stringify({
    metadata: { resourceVersion },
    data: { ADMIN_PASSWORD: encoded },
  });
  const args = [
    "patch",
    "secret",
    config,
    "--type=merge",
    "--patch-file=/dev/stdin",
    "-o",
    "name",
  ];
  kubectl([...args, "--dry-run=server"], patch);
  if (mode === "check") {
    console.log("Secret patch validation passed. Nothing changed.");
    return;
  }
  kubectl(args, patch);
  console.log("Password stored. Restarting the Infralynx application.");
  kubectl(["rollout", "restart", deployment]);
  kubectl(["rollout", "status", deployment, "--timeout=180s"]);
  console.log("Rollout complete. Sign in as admin with the new password.");
}
run().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : "Password operation failed.",
  );
  process.exitCode = 1;
});
