import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAllDocuments } from "yaml";
import { expectedHost, lanAddress, nodeName } from "../deploy/target.ts";

test("Pi deployment requires exact host values and a private forwarding address", (t) => {
  const original = process.env;
  process.env = {};
  t.after(() => {
    process.env = original;
  });
  assert.throws(() => expectedHost(), /INFRALYNX_HOST/);
  assert.throws(() => nodeName(true), /INFRALYNX_NODE/);
  assert.equal(nodeName(), "localhost");
  assert.equal(lanAddress(), "127.0.0.1");
  process.env.INFRALYNX_HOST = "example-arm64";
  process.env.INFRALYNX_NODE = "example-node";
  process.env.INFRALYNX_LAN = "10.0.0.2";
  assert.equal(expectedHost(), "example-arm64");
  assert.equal(nodeName(true), "example-node");
  assert.equal(lanAddress(), "10.0.0.2");
  for (const invalid of ["", "two hosts", "0.0.0.0", "192.0.2.1"]) {
    process.env.INFRALYNX_LAN = invalid;
    assert.throws(() => lanAddress(), /INFRALYNX_LAN/);
  }
  process.env.INFRALYNX_HOST = "two hosts";
  assert.throws(() => expectedHost(), /INFRALYNX_HOST/);
});

test("rendered K3s resources are private, scoped, and unambiguous under both YAML versions", (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), "infralynx-render-"));
  t.after(() => dir.remove());
  const root = dir.path;
  execFileSync(process.execPath, ["deploy/render.ts", root], {
    env: { INFRALYNX_NODE: "test-arm64-node" },
  });
  const files = readdirSync(root).filter((f) => f.endsWith(".yaml"));
  assert.ok(files.includes("infralynx.yaml"));
  for (const file of files) {
    const text = readFileSync(root + "/" + file, "utf8");
    const manifests = parseAllDocuments(text).map((d) => d.toJS());
    assert.deepEqual(
      parseAllDocuments(text, { version: "1.1" }).map((d) => d.toJS()),
      manifests,
    );
    for (const m of manifests) {
      assert.equal(m.metadata.namespace, "infralynx-test");
      assert.ok(
        [
          "Service",
          "Deployment",
          "Job",
          "PersistentVolumeClaim",
          "NetworkPolicy",
        ].includes(m.kind),
      );
      if (m.kind === "Service") assert.equal(m.spec.type, "ClusterIP");
      const spec = m.spec.template?.spec;
      if (!spec) continue;
      assert.equal(spec.automountServiceAccountToken, false);
      assert.equal(spec.nodeSelector["kubernetes.io/arch"], "arm64");
      for (const c of spec.containers) {
        assert.match(c.name, /^[a-z0-9-]+$/);
        assert.equal(c.securityContext.allowPrivilegeEscalation, false);
        for (const variable of c.env ?? [])
          if (variable.value !== undefined)
            assert.equal(typeof variable.value, "string");
        if (c.name === "infralynx")
          assert.equal(
            c.env.find((v: { name: string }) => v.name === "PUBLIC_URL").value,
            "http://127.0.0.1:8300",
          );
        if (c.imagePullPolicy === "Never")
          assert.equal(
            spec.nodeSelector["kubernetes.io/hostname"],
            "test-arm64-node",
          );
      }
    }
  }
});
