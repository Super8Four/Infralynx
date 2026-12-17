/**
 * Run independent browser checks using a locally imported Chromium image.
 * Only the check code is embedded. The credential is a namespaced secretKeyRef.
 * Reusing an existing verifier avoids rebuilding Chromium for CSS changes.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { nodeName, requirePi } from "./target.ts";
const tag = process.argv[2];
const run = process.argv.includes("--run");
if (run) requirePi();
const verifier = process.argv[3] === "--run" ? tag : (process.argv[3] ?? tag);
if (
  ![tag, verifier].every(
    (v) => v && /^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/.test(v),
  )
)
  throw Error("Expected app and optional verifier tags");
const name = "browser-" + tag;
const namespace = "infralynx-test";
const labels = { app: name, "app.kubernetes.io/part-of": "infralynx" };
const script = readFileSync(
  new URL("../tests/browser.ts", import.meta.url),
  "utf8",
);
const job = {
  kind: "Job",
  apiVersion: "batch/v1",
  metadata: { name, namespace, labels },
  spec: {
    backoffLimit: 0,
    activeDeadlineSeconds: 480,
    template: {
      metadata: { labels },
      spec: {
        restartPolicy: "Never",
        automountServiceAccountToken: false,
        enableServiceLinks: false,
        nodeSelector: {
          "kubernetes.io/hostname": nodeName(run),
          "kubernetes.io/arch": "arm64",
        },
        containers: [
          {
            name,
            image: "docker.io/library/infralynx-verifier:" + verifier,
            imagePullPolicy: "Never",
            command: [
              "node",
              "--input-type=module-typescript",
              "--eval",
              script,
            ],
            securityContext: {
              allowPrivilegeEscalation: false,
              capabilities: { drop: ["ALL"] },
              seccompProfile: { type: "RuntimeDefault" },
            },
            resources: {
              requests: { cpu: "100m", memory: "200Mi" },
              limits: { cpu: "1200m", memory: "1200Mi" },
            },
            env: [
              { name: "TARGET_URL", value: "http://infralynx:3000" },
              {
                name: "ADMIN_PASSWORD",
                valueFrom: {
                  secretKeyRef: {
                    name: "infralynx-test-config",
                    key: "ADMIN_PASSWORD",
                  },
                },
              },
            ],
          },
        ],
      },
    },
  },
};
const output = "deploy/rendered/" + name + ".json";
mkdirSync("deploy/rendered", { recursive: true });
writeFileSync(output, JSON.stringify(job, null, 2) + "\n");
if (run) {
  const k = (...args: string[]) =>
    execFileSync("sudo", ["-n", "k3s", "kubectl", "-n", namespace, ...args], {
      stdio: "inherit",
    });
  k("create", "--dry-run=server", "--validate=strict", "-f", output);
  k("create", "-f", output);
  k("logs", "--follow", "job/" + name, "--pod-running-timeout=100s");
  k("wait", "--for=condition=complete", "job/" + name, "--timeout=20s");
}
