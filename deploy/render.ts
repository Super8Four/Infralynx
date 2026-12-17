import { writeFileSync, mkdirSync } from "node:fs";
import { stringify, parseAllDocuments } from "yaml";
import { lanAddress, nodeName } from "./target.ts";
const dir = process.argv[2] || "deploy/rendered";
const tag = process.argv[3] || "test-001-arm64";
if (!/^[a-z0-9][a-z0-9-]{0,50}[a-z0-9]$/.test(tag))
  throw Error("Invalid image tag");
const namespace = "infralynx-test";
const label = "app.kubernetes.io/part-of";
const labels = { [label]: "infralynx" };
const metadata = (name: string) => ({
  namespace,
  name,
  labels: { ...labels, app: name },
});
const object = (
  kind: string,
  name: string,
  spec: object,
  apiVersion = "v1",
) => ({
  apiVersion,
  kind,
  metadata: metadata(name),
  spec,
});
const secret = (name: string, key = name) => ({
  name,
  valueFrom: { secretKeyRef: { name: "infralynx-test-config", key } },
});
const env = (name: string, value: string) => ({ name, value });
const securityContext = {
  allowPrivilegeEscalation: false,
  capabilities: { drop: ["ALL"] },
  seccompProfile: { type: "RuntimeDefault" },
};
interface PodSpec {
  automountServiceAccountToken: boolean;
  enableServiceLinks: boolean;
  nodeSelector: Record<string, string>;
  containers: object[];
  hostname: string;
  volumes?: object[];
  securityContext?: object;
  restartPolicy?: string;
}
const base = (name: string): PodSpec => ({
  automountServiceAccountToken: false,
  enableServiceLinks: false,
  nodeSelector: { "kubernetes.io/arch": "arm64" },
  containers: [],
  hostname: name,
});
const refs = ["reference", "infralynx"];
const service = (name: string, port: number) =>
  object("Service", name, {
    type: "ClusterIP",
    selector: { app: name },
    ports: [{ port, targetPort: port }],
  });
function workload(
  name: string,
  container: Record<string, unknown>,
  port: number,
  volumes: object[] = [],
  local = false,
) {
  const pod = base(name);
  if (local) pod.nodeSelector["kubernetes.io/hostname"] = nodeName();
  const probe = container.readinessProbe ?? {
    tcpSocket: { port },
    periodSeconds: 4,
    timeoutSeconds: 2,
  };
  pod.containers = [
    {
      name,
      ports: [{ containerPort: port }],
      securityContext,
      resources: {
        requests: { cpu: "50m", memory: "64Mi" },
        limits: { cpu: "1", memory: "512Mi" },
      },
      ...container,
      readinessProbe: probe,
    },
  ];
  pod.volumes = volumes;
  if (name.endsWith("-db")) pod.securityContext = { fsGroup: 999 };
  return [
    service(name, port),
    object(
      "Deployment",
      name,
      {
        replicas: 1,
        strategy:
          name === "infralynx"
            ? {
                type: "RollingUpdate",
                rollingUpdate: { maxUnavailable: 0, maxSurge: 1 },
              }
            : { type: "Recreate" },
        selector: { matchLabels: { app: name } },
        template: { metadata: { labels: metadata(name).labels }, spec: pod },
      },
      "apps/v1",
    ),
  ];
}
const policy = object(
  "NetworkPolicy",
  "namespace-only",
  {
    podSelector: {},
    policyTypes: ["Ingress"],
    ingress: [{ from: [{ podSelector: {} }] }],
  },
  "networking.k8s.io/v1",
);
const referenceImage = "docker.io/library/infralynx-reference:4.7.7-r2-arm64";
const targetImage = "docker.io/library/infralynx:" + tag;
const common = [secret("ADMIN_PASSWORD")];
const referenceEnv = [
  ...common,
  secret("BASE_TOKEN"),
  secret("PGPASSWORD", "REF_DB"),
  secret("CACHE_PASSWORD", "REF_CACHE"),
  secret("SECRET_KEY"),
];
const targetEnv = [
  ...common,
  secret("API_TOKEN", "TARGET_TOKEN"),
  secret("READ_TOKEN"),
  secret("PGPASSWORD", "APP_DB"),
  secret("REDIS_PASSWORD", "APP_CACHE"),
  env("PGHOST", "infralynx-db"),
  env("PGDATABASE", "infralynx"),
  env("PGUSER", "infralynx"),
  env("REDIS_HOST", "infralynx-cache"),
  env("PUBLIC_URL", "http://" + lanAddress() + ":8300"),
  env("INTERNAL_URL", "http://infralynx:3000"),
  env("COOKIE_SECURE", "false"),
];
function database(name: string) {
  const ref = name === "reference";
  const db = ref ? "netbox" : "infralynx";
  const password = secret("POSTGRES_PASSWORD", ref ? "REF_DB" : "APP_DB");
  const volume = ref
    ? { emptyDir: { sizeLimit: "2Gi" } }
    : { persistentVolumeClaim: { claimName: "infralynx-data" } };
  return [
    ...(!ref
      ? [
          object("PersistentVolumeClaim", "infralynx-data", {
            storageClassName: "local-path",
            accessModes: ["ReadWriteOnce"],
            resources: { requests: { storage: "2Gi" } },
          }),
        ]
      : []),
    ...workload(
      name + "-db",
      {
        image: "postgres:17-bookworm",
        env: [
          password,
          env("POSTGRES_USER", db),
          env("POSTGRES_DB", db),
          env("PGDATA", "/var/lib/postgresql/data/pgdata"),
        ],
        securityContext: {
          ...securityContext,
          runAsUser: 999,
          runAsGroup: 999,
        },
        volumeMounts: [{ name: "data", mountPath: "/var/lib/postgresql/data" }],
        readinessProbe: {
          exec: { command: ["pg_isready", "-U", db, "-h", "127.0.0.1"] },
          periodSeconds: 4,
        },
      },
      5432,
      [{ name: "data", ...volume }],
    ),
    ...workload(
      name + "-cache",
      {
        image: "valkey/valkey:8-alpine",
        securityContext: {
          ...securityContext,
          runAsUser: 999,
          runAsGroup: 999,
        },
        command: [
          "sh",
          "-ec",
          'exec valkey-server --save "" --appendonly no --requirepass "$CACHE_PASSWORD"',
        ],
        env: [secret("CACHE_PASSWORD", ref ? "REF_CACHE" : "APP_CACHE")],
      },
      6379,
    ),
  ];
}
const baseline = {
  image: referenceImage,
  imagePullPolicy: "Never",
  env: referenceEnv,
  resources: {
    requests: { cpu: "150m", memory: "256Mi" },
    limits: { cpu: "1500m", memory: "1500Mi" },
  },
};
const application = {
  image: targetImage,
  imagePullPolicy: "Never",
  env: targetEnv,
  command: ["sh", "-ec", "node dist/migrate.js && exec node dist/main.js"],
  readinessProbe: {
    httpGet: { path: "/health/ready", port: 3000 },
    periodSeconds: 3,
    timeoutSeconds: 3,
  },
};
function job(name: string, container: Record<string, unknown>) {
  const pod = base(name);
  pod.nodeSelector["kubernetes.io/hostname"] = nodeName();
  pod.restartPolicy = "Never";
  pod.containers = [{ name, securityContext, ...container }];
  return object(
    "Job",
    name,
    {
      backoffLimit: 0,
      activeDeadlineSeconds: 7200,
      template: { metadata: { labels: metadata(name).labels }, spec: pod },
    },
    "batch/v1",
  );
}
function save(file: string, items: object[]) {
  const text = items
    .map((x) => stringify(x, { lineWidth: 0, compat: "yaml-1.1" }))
    .join("---\n");
  for (const doc of parseAllDocuments(text)) {
    if (doc.errors.length) throw doc.errors[0];
    const item = doc.toJS();
    if (
      !item.metadata.name ||
      item.metadata.namespace !== namespace ||
      (item.kind === "Service" && item.spec.type !== "ClusterIP")
    )
      throw Error("Scope violation");
  }
  writeFileSync(dir + "/" + file + ".yaml", text);
}
mkdirSync(dir, { recursive: true });
save("network", [policy]);
for (const name of refs) save(name + "-data", database(name));
save("reference", workload("reference", baseline, 8000, [], true));
save("suite", [
  job("upstream-suite-r2", {
    ...baseline,
    env: [...referenceEnv, env("RUN_SUITE", "yes")],
  }),
]);
save("infralynx", workload("infralynx", application, 3000, [], true));
save("comparison", [
  job("compare-" + tag, {
    image: "docker.io/library/infralynx-verifier:" + tag,
    imagePullPolicy: "Never",
    env: [
      ...common,
      secret("BASE_TOKEN"),
      secret("TARGET_TOKEN"),
      env("BASE_URL", "http://reference:8000"),
      env("TARGET_URL", "http://infralynx:3000"),
      env("ALLOW_TEST_WRITES", "true"),
      env("RETURN_CAPTURE", "yes"),
    ],
    command: [
      "sh",
      "-c",
      'node tools/differential.ts; api=$?; node tools/visual.ts; ui=$?; echo "COMPARISON api=$api ui=$ui"; test "$api" = 0 && test "$ui" = 0',
    ],
    resources: {
      requests: { cpu: "100m", memory: "200Mi" },
      limits: { cpu: "1500m", memory: "1400Mi" },
    },
  }),
]);
console.log("Manifests rendered for", namespace, referenceImage, targetImage);
