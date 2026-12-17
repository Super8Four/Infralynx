import type { Pool } from "pg";
import { digest } from "./auth.ts";
import { ApiError, object } from "./catalog.ts";
import type { Actor } from "./core.ts";
import type { ExternalIdentity, ProviderSettings } from "./providers.ts";

/** External principals are provisioned only after verified authentication.
 * Names are for display. Authority and subject together determine identity.
 * No directory account, password or token is written by this operation. */
export async function linkIdentity(
  pool: Pool,
  settings: ProviderSettings,
  identity: ExternalIdentity,
): Promise<Actor> {
  if (!allowed(settings, identity.provider, identity.subject))
    throw new ApiError(403, { detail: "Sign-in is unavailable." });
  const authority =
    identity.provider === "ad"
      ? settings.AD_DOMAIN.toLowerCase()
      : settings.OIDC_ISSUER;
  const key = digest(
    JSON.stringify([identity.provider, authority, identity.subject]),
  );
  const username = identity.provider + ":" + identity.subject;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO infralynx.principals(username,identity_key,last_login) VALUES ($1,$2,now())
    ON CONFLICT (identity_key) DO UPDATE SET last_login=now() RETURNING id`,
    [username, key],
  );
  return { username, write: false, principalId: rows[0].id };
}
function allowed(s: ProviderSettings, provider: unknown, subject: string) {
  if (provider !== s.AUTH_MODE || !subject) return false;
  if (provider === "ad")
    return s.AD_USERS.some((name) => name.toLowerCase() === subject);
  return provider === "oidc" && s.OIDC_SUBJECTS.includes(subject);
}

/** Local sessions retain the original cache representation across upgrades.
 * External sessions never carry a caller-controlled authorization flag. */
export function sessionActor(
  value: string | null,
  admin: string,
  settings: ProviderSettings,
  epoch: string,
): Actor | undefined {
  if (!value) return;
  if (value === admin) return { username: admin, write: true };
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return;
  }
  if (
    !object(data) ||
    data.epoch !== epoch ||
    typeof data.subject !== "string" ||
    typeof data.principalId !== "number" ||
    !Number.isSafeInteger(data.principalId) ||
    data.principalId < 3 ||
    !allowed(settings, data.provider, data.subject)
  )
    return;
  return {
    username: data.provider + ":" + data.subject,
    write: false,
    principalId: data.principalId,
  };
}
