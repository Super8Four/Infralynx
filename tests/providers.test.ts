import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { ApiError } from "../src/catalog.ts";
import {
  createProviders,
  validateProviderSettings,
  type OidcState,
  type ProviderSettings,
} from "../src/providers.ts";

const random = () => randomBytes(32).toString("base64url");
const publicUrl = "https://inventory.example.invalid";
const issuer = "https://id.example.invalid/tenant";
const clientId = "inventory-fixture";
const subject = "fixture-subject";
const settings: ProviderSettings = {
  AUTH_MODE: "oidc",
  AD_URL: "ldaps://directory.example.invalid:636",
  AD_DOMAIN: "example.invalid",
  AD_USERS: ["reader"],
  OIDC_ISSUER: issuer,
  OIDC_CLIENT_ID: clientId,
  OIDC_SUBJECTS: [subject],
};
const ad: ProviderSettings = { ...settings, AUTH_MODE: "ad" };
test("Settings validation checks inactive fields without requiring network or secrets", () => {
  const local: ProviderSettings = {
    AUTH_MODE: "local",
    AD_URL: "",
    AD_DOMAIN: "",
    AD_USERS: [],
    OIDC_ISSUER: "",
    OIDC_CLIENT_ID: "",
    OIDC_SUBJECTS: [],
  };
  for (const valid of [
    local,
    settings,
    ad,
    { ...settings, OIDC_SUBJECTS: ["Example", "example"] },
  ])
    assert.doesNotThrow(() => validateProviderSettings(valid));
  for (const invalid of [
    { ...local, AUTH_MODE: "ad" as const },
    { ...local, AUTH_MODE: "oidc" as const },
    { ...local, AD_URL: "ldap://directory.example.invalid" },
    { ...local, AD_URL: "ldaps://directory.example.invalid?query=1" },
    { ...local, AD_DOMAIN: "bad..domain" },
    { ...local, AD_USERS: ["Reader", "reader"] },
    { ...local, AD_USERS: ["reader@example.invalid"] },
    { ...local, OIDC_ISSUER: "http://id.example.invalid" },
    { ...local, OIDC_ISSUER: "https://id.example.invalid/#fragment" },
    { ...local, OIDC_CLIENT_ID: " " },
    { ...local, OIDC_SUBJECTS: ["duplicate", "duplicate"] },
    { ...local, OIDC_SUBJECTS: ["x".repeat(256)] },
    { ...settings, OIDC_CLIENT_ID: "" },
    { ...ad, AD_DOMAIN: "" },
  ])
    assert.throws(
      () => validateProviderSettings(invalid),
      (error) => error instanceof ApiError && error.status === 400,
    );
});
type Transport = Parameters<typeof createProviders>[0];
const noCalls: Transport = {
  directory() {
    throw Error("Directory must not be called");
  },
  request() {
    throw Error("HTTP must not be called");
  },
  secret() {
    return undefined;
  },
};
function status(code: number) {
  return (error: unknown) =>
    error instanceof ApiError &&
    error.status === code &&
    error.message ===
      JSON.stringify({
        detail:
          code === 403
            ? "External sign-in was not accepted."
            : "External sign-in is unavailable.",
      });
}

test("AD authenticates only the configured UPN over verified LDAPS and always unbinds", async () => {
  const expected = random();
  let binds = 0,
    closed = 0;
  const provider = createProviders({
    ...noCalls,
    directory(options) {
      assert.equal(options.url, ad.AD_URL);
      assert.equal(options.tlsOptions?.minVersion, "TLSv1.2");
      assert.equal(options.tlsOptions?.rejectUnauthorized, true);
      assert.equal(options.tlsOptions?.servername, "directory.example.invalid");
      assert.equal(typeof options.tlsOptions?.checkServerIdentity, "function");
      assert.ok(options.timeout && options.connectTimeout);
      return {
        async bind(name, password) {
          binds++;
          assert.equal(name, "reader@example.invalid");
          if (password !== expected)
            throw Object.assign(new Error(password), { code: 49 });
        },
        async unbind() {
          closed++;
        },
      };
    },
  });
  const user = await provider.authenticateAd(ad, publicUrl, "Reader", expected);
  assert.deepEqual(user, { provider: "ad", subject: "reader", write: false });
  await assert.rejects(
    provider.authenticateAd(ad, publicUrl, "reader", random()),
    status(403),
  );
  assert.equal(binds, 2);
  assert.equal(closed, 2);
});
test("Disabled providers, insecure transports, missing configuration and invalid inputs fail before I/O", async () => {
  let calls = 0;
  const provider = createProviders({
    ...noCalls,
    directory() {
      calls++;
      throw Error();
    },
    request() {
      calls++;
      throw Error();
    },
  });
  const secret = random();
  for (const name of [
    "unknown",
    "reader@example.invalid",
    "DOMAIN\\reader",
    "reader\0",
    null,
  ])
    await assert.rejects(
      provider.authenticateAd(ad, publicUrl, name, secret),
      status(403),
    );
  for (const value of ["", " ", "\0", null])
    await assert.rejects(
      provider.authenticateAd(ad, publicUrl, "reader", value),
      status(403),
    );
  for (const conf of [
    { AD_URL: "ldap://directory.example.invalid" },
    { AD_URL: "ldaps://host.example.invalid/base" },
    { AD_DOMAIN: "x@y" },
    { AD_USERS: [] },
  ]) {
    await assert.rejects(
      provider.authenticateAd({ ...ad, ...conf }, publicUrl, "reader", secret),
      status(503),
    );
  }
  await assert.rejects(
    provider.authenticateAd(
      ad,
      "http://inventory.example.invalid",
      "reader",
      secret,
    ),
    status(503),
  );
  await assert.rejects(
    provider.authenticateAd(settings, publicUrl, "reader", secret),
    status(403),
  );
  await assert.rejects(
    provider.startOidc({ ...settings, AUTH_MODE: "local" }, publicUrl),
    status(403),
  );
  await assert.rejects(provider.startOidc(settings, publicUrl), status(503));
  assert.equal(calls, 0);
});
test("Directory connection errors are sanitized without retry or fallback", async () => {
  const sensitive = random();
  let closed = false;
  const provider = createProviders({
    ...noCalls,
    directory: () => ({
      async bind() {
        throw Error(sensitive);
      },
      async unbind() {
        closed = true;
        throw Error(sensitive);
      },
    }),
  });
  await assert.rejects(
    provider.authenticateAd(ad, publicUrl, "reader", sensitive),
    status(503),
  );
  assert.ok(closed);
});

// Local provider responses exercise openid-client's JWT verifier and protocol
// checks. Signing material, authorization codes and tokens live only in memory.
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const exportsJwk = {
  ...keys.publicKey.export({ format: "jwk" }),
  kid: "test",
  use: "sig",
  alg: "RS256",
};
function jwt(payload: Record<string, unknown>) {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = encode({ alg: "RS256", kid: "test" }) + "." + encode(payload);
  return (
    input +
    "." +
    sign("RSA-SHA256", Buffer.from(input), keys.privateKey).toString(
      "base64url",
    )
  );
}
function fixture() {
  const secret = random();
  const code = random();
  const metadata = {
    issuer,
    authorization_endpoint: issuer + "/authorize",
    token_endpoint: issuer + "/token",
    jwks_uri: issuer + "/keys",
    response_types_supported: ["code"],
    id_token_signing_alg_values_supported: ["RS256"],
    subject_types_supported: ["public"],
    token_endpoint_auth_methods_supported: ["client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
  };
  const overrides: Record<string, unknown> = {};
  const calls: string[] = [];
  let state: OidcState | undefined;
  let corrupt = false;
  const provider = createProviders({
    ...noCalls,
    secret: () => secret,
    async request(url, options) {
      calls.push(url);
      assert.equal(options.redirect, "manual");
      assert.ok(url.startsWith(issuer + "/"));
      if (url === issuer + "/.well-known/openid-configuration")
        return Response.json(metadata);
      if (url === issuer + "/keys")
        return Response.json({ keys: [exportsJwk] });
      if (url !== issuer + "/token" || !state)
        throw Error("Unexpected provider endpoint");
      const params = new URLSearchParams(String(options.body));
      assert.equal(options.method, "POST");
      assert.ok(
        params.get("code") === code &&
          params.get("code_verifier") === state.verifier,
      );
      assert.equal(
        params.get("redirect_uri"),
        publicUrl + "/auth/oidc/callback",
      );
      assert.ok(
        new Headers(options.headers).get("Authorization")?.startsWith("Basic "),
      );
      const iat = Math.floor(Date.now() / 1000);
      const id = jwt({
        iss: issuer,
        sub: subject,
        aud: clientId,
        iat,
        exp: iat + 300,
        nonce: state.nonce,
        ...overrides,
      });
      return Response.json({
        token_type: "Bearer",
        access_token: random(),
        id_token: corrupt ? id.slice(0, -8) + "AAAAAAAA" : id,
      });
    },
  });
  async function start() {
    const { url, pending } = await provider.startOidc(settings, publicUrl);
    state = pending;
    const callback = new URL(pending.redirectUri);
    callback.search = new URLSearchParams({
      code,
      state: pending.state,
    }).toString();
    return { redirect: new URL(url), pending, callback };
  }
  return {
    provider,
    metadata,
    overrides,
    calls,
    start,
    corruptSignature() {
      corrupt = true;
    },
  };
}
test("OIDC binds a code to state, nonce, S256 verifier and fixed callback and returns a read-only identity", async () => {
  const idp = fixture();
  const { redirect, pending, callback } = await idp.start();
  const params = redirect.searchParams;
  assert.equal(redirect.origin + redirect.pathname, issuer + "/authorize");
  assert.equal(params.get("scope"), "openid");
  assert.equal(params.get("response_type"), "code");
  assert.equal(params.get("client_id"), clientId);
  assert.equal(params.get("redirect_uri"), publicUrl + "/auth/oidc/callback");
  assert.ok(
    params.get("state") === pending.state &&
      params.get("nonce") === pending.nonce,
  );
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.ok(
    params.get("code_challenge") ===
      createHash("sha256").update(pending.verifier).digest("base64url"),
  );
  assert.ok(
    !redirect.href.includes(pending.verifier) && !params.has("client_secret"),
  );
  const user = await idp.provider.finishOidc(
    settings,
    publicUrl,
    callback,
    pending,
  );
  assert.deepEqual(user, { provider: "oidc", subject, write: false });
  assert.ok(idp.calls.includes(issuer + "/keys"));
  const next = await idp.start();
  for (const key of ["state", "nonce", "verifier"] as const)
    assert.ok(next.pending[key] !== pending[key]);
});
test("OIDC rejects insecure URLs, missing allowlists, invalid issuer metadata and explicit PKCE downgrade", async () => {
  const idp = fixture();
  await assert.rejects(
    idp.provider.startOidc(settings, "http://inventory.example.invalid"),
    status(503),
  );
  for (const OIDC_ISSUER of [
    "http://id.example.invalid",
    issuer + "?query=1",
    issuer + "/.well-known/openid-configuration",
  ]) {
    await assert.rejects(
      idp.provider.startOidc({ ...settings, OIDC_ISSUER }, publicUrl),
      status(503),
    );
  }
  await assert.rejects(
    idp.provider.startOidc({ ...settings, OIDC_SUBJECTS: [] }, publicUrl),
    status(503),
  );
  assert.equal(idp.calls.length, 0);
  for (const change of [
    { issuer: issuer + "/other" },
    { token_endpoint: "http://id.example.invalid/token" },
    { code_challenge_methods_supported: ["plain"] },
  ]) {
    const local = fixture();
    Object.assign(local.metadata, change);
    await assert.rejects(local.start(), status(503));
    assert.equal(local.calls.length, 1);
  }
});
test("OIDC rejects wrong callback origin, state, issuer and provider registration changes before code exchange", async () => {
  const idp = fixture();
  const { callback, pending } = await idp.start();
  for (const change of [
    { state: random() },
    { iss: issuer + "/other" },
    { error: "access_denied" },
  ]) {
    const url = new URL(callback);
    for (const [k, v] of Object.entries(change)) url.searchParams.set(k, v);
    await assert.rejects(
      idp.provider.finishOidc(settings, publicUrl, url, pending),
      status(403),
    );
  }
  const changed = new URL(callback);
  changed.hostname = "other.example.invalid";
  await assert.rejects(
    idp.provider.finishOidc(settings, publicUrl, changed, pending),
    status(403),
  );
  await assert.rejects(
    idp.provider.finishOidc(
      { ...settings, OIDC_CLIENT_ID: "other" },
      publicUrl,
      callback,
      pending,
    ),
    status(403),
  );
  assert.equal(idp.calls.length, 1);
});
test("OIDC rejects incorrect signatures, nonce, issuer, audience, expiry and unlisted stable subjects", async () => {
  for (const change of [
    { nonce: random() },
    { iss: issuer + "/other" },
    { aud: "other" },
    { exp: 1 },
    { sub: "unlisted" },
    null,
  ]) {
    const idp = fixture();
    const { callback, pending } = await idp.start();
    if (change) Object.assign(idp.overrides, change);
    else idp.corruptSignature();
    await assert.rejects(
      idp.provider.finishOidc(settings, publicUrl, callback, pending),
      status(403),
    );
  }
});
