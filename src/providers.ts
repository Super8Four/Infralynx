// Protocol adapters only. The server controls route selection, rate limiting,
// one-time state consumption and session creation. Neither adapter issues a session.
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";
import { Client } from "ldapts";
import * as oidc from "openid-client";
import { matches } from "./auth.ts";
import { ApiError, invalid, object } from "./catalog.ts";

export interface ProviderSettings {
  AUTH_MODE: "local" | "ad" | "oidc";
  AD_URL: string;
  AD_DOMAIN: string;
  AD_USERS: readonly string[];
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_SUBJECTS: readonly string[];
}
export interface OidcState {
  state: string;
  nonce: string;
  verifier: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
}
export interface ExternalIdentity {
  provider: "ad" | "oidc";
  subject: string;
  write: false;
}
type DirectoryOptions = ConstructorParameters<typeof Client>[0];
interface Transport {
  directory(options: DirectoryOptions): {
    bind(upn: string, password: string): Promise<void>;
    unbind(): Promise<void>;
  };
  request: oidc.CustomFetch;
  secret(): string | undefined;
}
function denied(): never {
  throw new ApiError(403, { detail: "External sign-in was not accepted." });
}
function unavailable(): never {
  throw new ApiError(503, { detail: "External sign-in is unavailable." });
}
function secureUrl(value: unknown, protocol = "https:"): URL {
  if (
    typeof value !== "string" ||
    !value.toLowerCase().startsWith(protocol + "//") ||
    /[\s\\#]/.test(value) ||
    !value.isWellFormed() ||
    value.length > 2048 ||
    !/^[^@/?]+$/.test(value.slice(protocol.length + 2).split(/[/?]/, 1)[0]) ||
    !URL.canParse(value)
  )
    unavailable();
  const url = new URL(value);
  if (
    url.protocol !== protocol ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.port === "0"
  )
    unavailable();
  return url;
}
function callbackUri(publicUrl: string) {
  const app = secureUrl(publicUrl);
  if (app.href !== app.origin + "/") unavailable();
  return new URL("/auth/oidc/callback", app).href;
}
function directoryOptions(value: string): DirectoryOptions {
  const url = secureUrl(value, "ldaps:");
  if ((url.pathname && url.pathname !== "/") || value.includes("?"))
    unavailable();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!isIP(host) && !validDomain(host)) unavailable();
  return {
    url: url.href,
    // Create a fresh connection for one UPN bind. Never cache bind credentials.
    autoRebind: false,
    connectTimeout: 5000,
    timeout: 8000,
    tlsOptions: {
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
      ...(isIP(host) ? {} : { servername: host }),
      checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert),
    },
  };
}
function validDomain(domain: string) {
  return (
    domain.length <= 253 &&
    domain
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}
function issuerUrl(issuer: string) {
  const url = secureUrl(issuer);
  // Passing the discovery document instead of the issuer disables the
  // library's issuer check. Permit only the issuer identifier.
  if (issuer.includes("?") || url.pathname.includes("/.well-known/"))
    unavailable();
  return url;
}
const simpleUsername = /^[A-Za-z0-9_.-]{1,128}$/;
const identifier = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim() === value &&
  /^[ -~]{1,255}$/.test(value);

/** Check the complete effective settings before persistence, including dormant providers. */
export function validateProviderSettings(settings: ProviderSettings): void {
  if (!["local", "ad", "oidc"].includes(settings.AUTH_MODE))
    invalid("AUTH_MODE", "Choose local, ad or oidc.");
  const ad = settings.AUTH_MODE === "ad";
  const oidc = settings.AUTH_MODE === "oidc";
  if (ad || settings.AD_URL !== "") {
    try {
      directoryOptions(settings.AD_URL);
    } catch {
      invalid(
        "AD_URL",
        "Enter an LDAPS server URL without credentials, a path or a query.",
      );
    }
  }
  if (
    (ad || settings.AD_DOMAIN !== "") &&
    (typeof settings.AD_DOMAIN !== "string" || !validDomain(settings.AD_DOMAIN))
  )
    invalid("AD_DOMAIN", "Enter a valid directory domain.");
  if (
    !Array.isArray(settings.AD_USERS) ||
    (ad && !settings.AD_USERS.length) ||
    !settings.AD_USERS.every(
      (name) => typeof name === "string" && simpleUsername.test(name),
    ) ||
    new Set(settings.AD_USERS.map((name) => name.toLowerCase())).size !==
      settings.AD_USERS.length
  )
    invalid(
      "AD_USERS",
      "Allow distinct simple usernames using letters, digits, dot, underscore or hyphen.",
    );
  if (oidc || settings.OIDC_ISSUER !== "") {
    try {
      issuerUrl(settings.OIDC_ISSUER);
    } catch {
      invalid(
        "OIDC_ISSUER",
        "Enter an HTTPS issuer, without credentials, query or fragment.",
      );
    }
  }
  if (
    (oidc || settings.OIDC_CLIENT_ID !== "") &&
    !identifier(settings.OIDC_CLIENT_ID)
  )
    invalid(
      "OIDC_CLIENT_ID",
      "Enter a client ID of up to 255 printable ASCII characters.",
    );
  if (
    !Array.isArray(settings.OIDC_SUBJECTS) ||
    (oidc && !settings.OIDC_SUBJECTS.length) ||
    !settings.OIDC_SUBJECTS.every(identifier) ||
    new Set(settings.OIDC_SUBJECTS).size !== settings.OIDC_SUBJECTS.length
  )
    invalid(
      "OIDC_SUBJECTS",
      "Allow distinct subject identifiers of up to 255 printable ASCII characters.",
    );
}
function configured(settings: ProviderSettings) {
  try {
    validateProviderSettings(settings);
  } catch {
    unavailable();
  }
}
function oidcRegistration(settings: ProviderSettings, publicUrl: string) {
  if (settings.AUTH_MODE !== "oidc") denied();
  configured(settings);
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId } = settings;
  return { issuer, clientId, redirectUri: callbackUri(publicUrl) };
}
type Registration = ReturnType<typeof oidcRegistration>;
function validateCallback(
  callback: URL,
  pending: OidcState,
  registration: Registration,
) {
  if (
    !pending ||
    pending.issuer !== registration.issuer ||
    pending.clientId !== registration.clientId ||
    pending.redirectUri !== registration.redirectUri ||
    typeof pending.state !== "string" ||
    !pending.state ||
    typeof pending.nonce !== "string" ||
    !pending.nonce ||
    typeof pending.verifier !== "string" ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(pending.verifier)
  )
    denied();
  const destination = new URL(callback.href);
  const params = callback.searchParams;
  destination.search = "";
  if (
    destination.href !== registration.redirectUri ||
    params.has("error") ||
    params.getAll("code").length !== 1 ||
    !params.get("code") ||
    params.getAll("state").length !== 1 ||
    !matches(params.get("state"), pending.state) ||
    (params.has("iss") &&
      (params.getAll("iss").length !== 1 ||
        params.get("iss") !== registration.issuer))
  )
    denied();
}

// The test transport only supplies network boundaries. URL checks, PKCE,
// nonce, issuer, signature and claims verification always run in these adapters.
export function createProviders(transport: Transport) {
  async function authenticateAd(
    settings: ProviderSettings,
    publicUrl: string,
    username: unknown,
    password: unknown,
  ): Promise<ExternalIdentity> {
    if (settings.AUTH_MODE !== "ad") denied();
    callbackUri(publicUrl);
    configured(settings);
    const options = directoryOptions(settings.AD_URL);
    if (
      typeof username !== "string" ||
      !simpleUsername.test(username) ||
      typeof password !== "string" ||
      !password.trim() ||
      password.length > 4096 ||
      password.includes("\0") ||
      !password.isWellFormed()
    )
      denied();
    const subject = username.toLowerCase();
    if (!settings.AD_USERS.some((user) => user.toLowerCase() === subject))
      denied();
    let client: ReturnType<Transport["directory"]> | undefined;
    try {
      client = transport.directory(options);
      await client.bind(subject + "@" + settings.AD_DOMAIN, password);
      return { provider: "ad", subject, write: false };
    } catch (error) {
      // Never forward LDAP diagnostics, the UPN or a library error cause.
      if (object(error) && error.code === 49) denied();
      return unavailable();
    } finally {
      if (client) {
        try {
          await client.unbind();
        } catch {
          /* The socket may already have closed. */
        }
      }
    }
  }
  async function configuration({ issuer, clientId }: Registration) {
    const secret = transport.secret();
    if (!secret?.trim() || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      unavailable();
    const request: oidc.CustomFetch = (input, options) => {
      secureUrl(input);
      return transport.request(input, { ...options, redirect: "manual" });
    };
    try {
      const discovery = await oidc.discovery(
        new URL(issuer),
        clientId,
        undefined,
        undefined,
        { timeout: 8, [oidc.customFetch]: request },
      );
      const meta = discovery.serverMetadata();
      if (
        meta.issuer !== issuer ||
        (meta.code_challenge_methods_supported &&
          !meta.code_challenge_methods_supported.includes("S256"))
      )
        unavailable();
      for (const endpoint of [
        meta.authorization_endpoint,
        meta.token_endpoint,
        meta.jwks_uri,
      ])
        secureUrl(endpoint);
      const methods = meta.token_endpoint_auth_methods_supported ?? [
        "client_secret_basic",
      ];
      const auth = methods.includes("client_secret_basic")
        ? oidc.ClientSecretBasic(secret)
        : methods.includes("client_secret_post")
          ? oidc.ClientSecretPost(secret)
          : unavailable();
      const config = new oidc.Configuration(meta, clientId, undefined, auth);
      config.timeout = 8;
      config[oidc.customFetch] = request;
      oidc.enableNonRepudiationChecks(config);
      return config;
    } catch {
      unavailable();
    }
  }
  async function startOidc(
    settings: ProviderSettings,
    publicUrl: string,
  ): Promise<{ url: string; pending: OidcState }> {
    const registration = oidcRegistration(settings, publicUrl);
    const config = await configuration(registration);
    const pending = {
      ...registration,
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
    };
    try {
      const url = oidc.buildAuthorizationUrl(config, {
        scope: "openid",
        response_type: "code",
        redirect_uri: registration.redirectUri,
        state: pending.state,
        nonce: pending.nonce,
        code_challenge_method: "S256",
        code_challenge: await oidc.calculatePKCECodeChallenge(pending.verifier),
      });
      return { url: url.href, pending };
    } catch {
      unavailable();
    }
  }
  async function finishOidc(
    settings: ProviderSettings,
    publicUrl: string,
    callback: URL,
    pending: OidcState,
  ): Promise<ExternalIdentity> {
    const registration = oidcRegistration(settings, publicUrl);
    validateCallback(callback, pending, registration);
    const config = await configuration(registration);
    try {
      const response = await oidc.authorizationCodeGrant(config, callback, {
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        pkceCodeVerifier: pending.verifier,
        idTokenExpected: true,
      });
      const claims = response.claims();
      if (
        !claims ||
        claims.iss !== registration.issuer ||
        typeof claims.sub !== "string" ||
        !claims.sub ||
        !settings.OIDC_SUBJECTS.includes(claims.sub)
      )
        denied();
      return { provider: "oidc", subject: claims.sub, write: false };
    } catch {
      // Never include a provider error description, response body or token in logs.
      denied();
    }
  }
  return { authenticateAd, startOidc, finishOidc };
}
export const { authenticateAd, startOidc, finishOidc } = createProviders({
  directory: (options) => new Client(options),
  request: (input, options) =>
    fetch(input, {
      ...options,
      body:
        options.body instanceof Uint8Array
          ? Uint8Array.from(options.body)
          : options.body,
    }),
  secret: () => process.env.OIDC_CLIENT_SECRET,
});
