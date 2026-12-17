import Fastify from "fastify";
import cookie from "@fastify/cookie";
import assets from "@fastify/static";
import { fileURLToPath } from "node:url";
import { createClient } from "redis";
import { api } from "./api.ts";
import { credentials, digest } from "./auth.ts";
import { ApiError, object, resources } from "./catalog.ts";
import { database } from "./database.ts";
import { initializePrincipals, type Actor } from "./core.ts";
import { initializeRegistries } from "./registries.ts";
import { render } from "./ui.ts";
import {
  authenticateAd,
  startOidc,
  finishOidc,
  type ExternalIdentity,
  type OidcState,
} from "./providers.ts";
import { sessionActor, linkIdentity } from "./identity.ts";
import { branches, withBranch } from "./branches.ts";
import { loadSettings, updateSettings, timeZones } from "./settings.ts";
import { withPolicy } from "./request-policy.ts";

const config = credentials(process.env);
const publicUrl = new URL(process.env.PUBLIC_URL ?? "http://127.0.0.1:3000");
if (
  !["http:", "https:"].includes(publicUrl.protocol) ||
  publicUrl.href !== publicUrl.origin + "/"
)
  throw Error("PUBLIC_URL must be an HTTP(S) origin.");
const pool = database();
if (!process.env.REDIS_URL && !process.env.REDIS_HOST)
  throw Error("Set REDIS_HOST or REDIS_URL");
const cache = createClient({
  url: process.env.REDIS_URL,
  socket: { host: process.env.REDIS_HOST, connectTimeout: 4000 },
  password: process.env.REDIS_PASSWORD,
  disableOfflineQueue: true,
});
cache.on("error", () => console.error("Session cache unavailable"));
const app = Fastify({
  bodyLimit: 4 * 1024 * 1024,
  requestTimeout: 30000,
  logger: false,
  genReqId: () => crypto.randomUUID(),
});
await app.register(cookie);
app.addHook("onRequest", async (req, reply) => {
  reply
    .header("X-Content-Type-Options", "nosniff")
    .header("X-Frame-Options", "DENY")
    .header("Referrer-Policy", "same-origin")
    .header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
  if (!req.url.startsWith("/static/"))
    reply.header("Cache-Control", "no-store");
  if (req.url.startsWith("/api/")) reply.header("API-Version", "4.7");
});
app.setErrorHandler((error, req, reply) => {
  if (error instanceof ApiError)
    return reply.code(error.status).type("application/json").send(error.body);
  if (
    object(error) &&
    typeof error.statusCode === "number" &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  )
    return reply.code(error.statusCode).send({ detail: "Invalid request." });
  console.error(
    JSON.stringify({
      request: req.id,
      code:
        object(error) && typeof error.code === "string"
          ? error.code
          : "INTERNAL",
    }),
  );
  return reply
    .code(500)
    .type("application/json")
    .send({ detail: "Internal Server Error", request_id: req.id });
});
await app.register(assets, {
  root: fileURLToPath(new URL("../public/", import.meta.url)),
  prefix: "/static/",
  index: false,
  redirect: false,
});
app.get("/health/ready", async (_, reply) => {
  try {
    if (!cache.isReady) throw Error();
    await Promise.all([
      pool.query("SELECT 1 FROM infralynx.objects LIMIT 1"),
      cache.ping(),
    ]);
    return { status: "ok" };
  } catch {
    return reply.code(503).send({ status: "unavailable" });
  }
});
function csrf(req: import("fastify").FastifyRequest) {
  if (
    req.headers["x-requested-with"] !== "XMLHttpRequest" ||
    req.headers["sec-fetch-site"] === "cross-site"
  )
    throw new ApiError(403, { detail: "CSRF verification failed." });
}
const session = "sessionid";
const cookieOpts = {
  httpOnly: true,
  path: "/",
  sameSite: "lax" as const,
  secure: process.env.COOKIE_SECURE !== "false",
};
type LoadedSettings = Awaited<ReturnType<typeof loadSettings>>;
type Request = import("fastify").FastifyRequest;
type Reply = import("fastify").FastifyReply;

async function limitLogin(req: Request) {
  const key = "infralynx:login:" + digest(req.ip);
  const attempts = await cache.incr(key);
  if (attempts === 1) await cache.expire(key, 300);
  if (attempts > 12)
    throw new ApiError(429, { detail: "Too many login attempts." });
  return key;
}
async function issueSession(
  req: Request,
  reply: Reply,
  { settings, epoch }: LoadedSettings,
  external?: ExternalIdentity,
) {
  const sid = config.session();
  const actor: Actor = external
    ? await linkIdentity(pool, settings, external)
    : { username: config.username, write: true };
  if (!external)
    await pool.query(
      "UPDATE infralynx.principals SET last_login=now() WHERE id=1",
    );
  const value = external
    ? JSON.stringify({
        provider: external.provider,
        subject: external.subject,
        principalId: actor.principalId,
        epoch,
      })
    : config.username;
  await cache.set(config.sessionKey(sid), value, {
    expiration: { type: "EX", value: settings.SESSION_COOKIE_AGE },
  });
  if (req.cookies[session])
    await cache.del(config.sessionKey(req.cookies[session]));
  reply.setCookie(session, sid, cookieOpts);
  return { username: actor.username, write: actor.write };
}
function requireSecureOrigin(req: Request) {
  if (
    publicUrl.protocol !== "https:" ||
    !cookieOpts.secure ||
    req.headers.host !== publicUrl.host
  )
    throw new ApiError(503, {
      detail:
        "External sign-in requires a configured HTTPS origin and secure cookies.",
    });
}

app.post("/login/", async (req, reply) => {
  csrf(req);
  const key = await limitLogin(req);
  const body = object(req.body) ? req.body : {};
  const state = await loadSettings(pool);
  let external: ExternalIdentity | undefined;
  // Never forward a local password to a directory after a failed login.
  if (body.provider === "ad") {
    if (state.settings.AUTH_MODE !== "ad")
      throw new ApiError(403, { detail: "Directory login is disabled." });
    requireSecureOrigin(req);
    external = await authenticateAd(
      state.settings,
      publicUrl.href,
      body.username,
      body.password,
    );
  } else if (
    (body.provider !== undefined && body.provider !== "local") ||
    !config.login(body.username, body.password)
  )
    return reply
      .code(401)
      .send({ detail: "Please enter a correct username and password." });
  const identity = await issueSession(req, reply, state, external);
  await cache.del(key);
  return reply.send(identity);
});

// Keep the proof key and nonce in Valkey. A second random, browser-bound
// handle protects against login CSRF. GETDEL prevents callback replay.
const flowCookie = "__Host-infralynx-flow";
const flowKey = (handle: string) => "infralynx:oidc:" + digest(handle);
app.get("/auth/oidc/start", async (req, reply) => {
  const state = await loadSettings(pool);
  if (state.settings.AUTH_MODE !== "oidc")
    throw new ApiError(403, { detail: "SSO is disabled." });
  requireSecureOrigin(req);
  if (req.headers["sec-fetch-site"] === "cross-site")
    throw new ApiError(403, { detail: "Start sign-in in Infralynx." });
  await limitLogin(req);
  const { url, pending } = await startOidc(state.settings, publicUrl.href);
  const handle = config.session();
  await cache.set(
    flowKey(handle),
    JSON.stringify({ epoch: state.epoch, pending }),
    { expiration: { type: "EX", value: 300 } },
  );
  return reply
    .setCookie(flowCookie, handle, { ...cookieOpts, secure: true, maxAge: 300 })
    .redirect(url);
});
app.get("/auth/oidc/callback", async (req, reply) => {
  const state = await loadSettings(pool);
  const denied = () =>
    new ApiError(403, {
      detail: "SSO sign-in has expired or was not accepted.",
    });
  const handle = req.cookies[flowCookie];
  if (!handle || state.settings.AUTH_MODE !== "oidc") throw denied();
  requireSecureOrigin(req);
  reply
    .header("Referrer-Policy", "no-referrer")
    .clearCookie(flowCookie, { ...cookieOpts, secure: true });
  const raw = await cache.getDel(flowKey(handle));
  if (!raw) throw denied();
  const saved = JSON.parse(raw) as { epoch: string; pending: OidcState };
  if (saved.epoch !== state.epoch) throw denied();
  const callback = new URL("/auth/oidc/callback", publicUrl);
  callback.search = new URL(req.url, publicUrl).search;
  const identity = await finishOidc(
    state.settings,
    publicUrl.href,
    callback,
    saved.pending,
  );
  await issueSession(req, reply, state, identity);
  await cache.del("infralynx:login:" + digest(req.ip));
  return reply.redirect("/");
});
app.post("/logout/", async (req, reply) => {
  csrf(req);
  if (req.cookies[session])
    await cache.del(config.sessionKey(req.cookies[session]));
  return reply.clearCookie(session, cookieOpts).code(204).send();
});
// The explorer authenticates its JSON requests with the existing browser session.
app.get("/api/schema/swagger-ui/", async (_, reply) =>
  reply.type("text/html; charset=utf-8").send(render()),
);
app.all("/api/*", async (req, reply) => {
  // Return usable links on both the private service and the configured LAN
  // origin. Never reflect arbitrary Host or forwarded headers into URLs.
  const url = new URL(
    process.env.INTERNAL_URL &&
      req.headers.host === new URL(process.env.INTERNAL_URL).host
      ? process.env.INTERNAL_URL
      : publicUrl,
  );
  const split = req.url.indexOf("?");
  url.pathname = split < 0 ? req.url : req.url.slice(0, split);
  url.search = split < 0 ? "" : req.url.slice(split);
  if (!url.pathname.endsWith("/"))
    return reply.redirect(url.pathname + "/" + url.search, 301);
  const { settings, epoch } = await loadSettings(pool);
  let user: Actor;
  if (req.headers.authorization) user = config.token(req.headers.authorization);
  else {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) csrf(req);
    const sid = req.cookies[session];
    const actor = sid
      ? sessionActor(
          await cache.get(config.sessionKey(sid)),
          config.username,
          settings,
          epoch,
        )
      : undefined;
    if (!actor) {
      if (sid) await cache.del(config.sessionKey(sid));
      if (
        url.pathname === "/api/preferences/" &&
        ["GET", "HEAD"].includes(req.method)
      ) {
        const { BANNER_LOGIN, AUTH_MODE } = settings;
        return { BANNER_LOGIN, AUTH_MODE };
      }
      return reply
        .code(url.pathname === "/api/auth/check/" ? 401 : 403)
        .send({ detail: "Authentication credentials were not provided." });
    }
    user = actor;
  }
  // A selected branch must never silently route writes to main or mutate
  // global controls. Compatibility clients may use the original header.
  const native = req.headers["x-infralynx-branch"],
    legacy = req.headers["x-netbox-branch"];
  const selection = native ?? legacy;
  const controls = url.pathname.startsWith("/api/plugins/branching/");
  if (selection !== undefined) {
    if (native !== undefined && legacy !== undefined)
      throw new ApiError(400, { detail: "Send one branch header." });
    if (!settings.BRANCHING_ENABLED)
      throw new ApiError(409, {
        detail: "Branching is disabled. Return to main.",
      });
    const collection = url.pathname.split("/").slice(2, 4).join("/");
    if (
      url.pathname !== "/api/ipam/map/" &&
      url.pathname !== "/api/dcim/site-map/" &&
      url.pathname !== "/api/search/" &&
      !resources.has(collection) &&
      !["dcim/connected-device", "dcim/cable-terminations"].includes(collection)
    )
      throw new ApiError(400, {
        detail: "Branch selection only applies to inventory.",
      });
  }
  const read = req.method === "GET" || req.method === "HEAD";
  if (url.pathname === "/api/settings/") {
    if (!user.write)
      throw new ApiError(403, { detail: "Administrator access is required." });
    if (read) return { ...settings, timeZones };
    if (req.method === "PATCH")
      return updateSettings(pool, req.body, user.username);
    return reply
      .code(405)
      .header("Allow", "GET, HEAD, PATCH")
      .send({ detail: "Method not allowed." });
  }

  if (url.pathname === "/api/preferences/") {
    if (!read)
      return reply
        .code(405)
        .header("Allow", "GET, HEAD")
        .send({ detail: "Method not allowed." });
    const {
      AUTH_MODE,
      BRANCHING_ENABLED,
      BANNER_TOP,
      BANNER_BOTTOM,
      BANNER_LOGIN,
      MAINTENANCE_MODE,
      TIME_ZONE,
      DATE_FORMAT,
      PAGINATE_COUNT,
      MAX_PAGE_SIZE,
    } = settings;
    return {
      AUTH_MODE,
      BRANCHING_ENABLED,
      BANNER_TOP,
      BANNER_BOTTOM,
      BANNER_LOGIN,
      MAINTENANCE_MODE,
      TIME_ZONE,
      DATE_FORMAT,
      PAGINATE_COUNT,
      MAX_PAGE_SIZE,
    };
  }
  // Settings remain writable so the operator can exit maintenance mode.
  if (settings.MAINTENANCE_MODE && !read && req.method !== "OPTIONS")
    throw new ApiError(503, {
      detail: "Maintenance mode is active. Inventory is read-only.",
    });
  if (controls) {
    if (!settings.BRANCHING_ENABLED)
      throw new ApiError(404, { detail: "Branching is disabled." });
    const result = await withPolicy(settings, () =>
      branches(
        pool,
        user,
        req.method,
        url,
        req.body,
        settings.BRANCH_MAX_DEPTH,
      ),
    );
    return reply.code(result.status).send(result.body);
  }
  return withPolicy(settings, () =>
    withBranch(selection, user, () => api(pool, user, req, reply, url)),
  );
});
app.get("/api", async (_, reply) => reply.redirect("/api/", 301));
app.get("/*", async (_, reply) =>
  reply.type("text/html; charset=utf-8").send(render()),
);
app.addHook("onClose", async () => {
  if (cache.isOpen) await cache.close();
  await pool.end();
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    void app.close();
  });
await cache.connect();
await pool.query("SELECT 1 FROM infralynx.objects LIMIT 1");
await initializePrincipals(
  pool,
  config.username,
  Boolean(process.env.READ_TOKEN),
);
await initializeRegistries(pool);
const address = await app.listen({
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? "0.0.0.0",
});
console.log("Infralynx listening on", address);
