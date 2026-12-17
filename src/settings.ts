import type { Pool } from "pg";
import { ApiError, invalid, object } from "./catalog.ts";

import {
  validateProviderSettings,
  type ProviderSettings,
} from "./providers.ts";

// One server-owned list keeps the picker and API aligned with the database
// deployment's Node/ICU version. UTC is always available but is omitted by ICU.
export const timeZones = Object.freeze([
  "UTC",
  ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC"),
]);
export type Settings = ProviderSettings & {
  BRANCHING_ENABLED: boolean;
  BRANCH_MAX_DEPTH: number;
  PAGINATE_COUNT: number;
  MAX_PAGE_SIZE: number;
  BANNER_TOP: string;
  BANNER_BOTTOM: string;
  BANNER_LOGIN: string;
  MAINTENANCE_MODE: boolean;
  TIME_ZONE: string;
  DATE_FORMAT: "YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY";
  SESSION_COOKIE_AGE: number;
  ENFORCE_GLOBAL_UNIQUE: boolean;
};

export function defaultSettings(): Settings {
  return {
    AUTH_MODE: "local",
    AD_URL: "",
    AD_DOMAIN: "",
    AD_USERS: [],
    OIDC_ISSUER: "",
    OIDC_CLIENT_ID: "",
    OIDC_SUBJECTS: [],
    BRANCHING_ENABLED: true,
    BRANCH_MAX_DEPTH: 6,
    PAGINATE_COUNT: 50,
    MAX_PAGE_SIZE: 1000,
    BANNER_TOP: "",
    BANNER_BOTTOM: "",
    BANNER_LOGIN: "",
    MAINTENANCE_MODE: false,
    TIME_ZONE: "UTC",
    DATE_FORMAT: "YYYY-MM-DD",
    SESSION_COOKIE_AGE: 43200,
    ENFORCE_GLOBAL_UNIQUE: process.env.ENFORCE_GLOBAL_UNIQUE === "true",
  };
}

function integer(key: string, value: unknown, min: number, max: number) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    invalid(key, "Enter an integer from " + min + " to " + max + ".");
  return value;
}

function parse(value: unknown, existing = false): Partial<Settings> {
  if (
    !object(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    invalid("non_field_errors", "Expected a settings object.");
  const clean: Partial<Settings> = {};
  for (const [name, item] of Object.entries(value)) {
    switch (name) {
      case "BRANCH_MAX_DEPTH":
        clean[name] = integer(name, item, 1, 12);
        break;
      case "PAGINATE_COUNT":
      case "MAX_PAGE_SIZE":
        clean[name] = integer(name, item, 1, 1000);
        break;
      case "SESSION_COOKIE_AGE":
        clean[name] = integer(name, item, 300, 2592000);
        break;
      case "BANNER_TOP":
      case "BANNER_BOTTOM":
      case "BANNER_LOGIN":
        if (
          typeof item !== "string" ||
          item.length > 2000 ||
          !item.isWellFormed() ||
          [...item].some((c) => {
            const code = c.charCodeAt(0);
            return (
              (code < 32 && ![9, 10, 13].includes(code)) ||
              (code >= 127 && code <= 159)
            );
          })
        )
          invalid(name, "Enter up to 2,000 characters of plain text.");
        clean[name] = item;
        break;
      case "AUTH_MODE":
        if (item !== "local" && item !== "ad" && item !== "oidc")
          invalid(name, "Select a sign-in method.");
        clean[name] = item;
        break;
      case "AD_URL":
      case "AD_DOMAIN":
      case "OIDC_ISSUER":
      case "OIDC_CLIENT_ID":
        if (
          typeof item !== "string" ||
          item.length > 2048 ||
          !item.isWellFormed()
        )
          invalid(name, "Enter a valid connection setting.");
        clean[name] = item;
        break;
      case "AD_USERS":
      case "OIDC_SUBJECTS":
        if (
          !Array.isArray(item) ||
          item.length > 1000 ||
          item.some((v) => typeof v !== "string")
        )
          invalid(name, "Enter up to 1,000 account identifiers.");
        clean[name] = [...item];
        break;
      case "TIME_ZONE": {
        const error = "Enter a valid IANA time zone.";
        if (
          typeof item !== "string" ||
          item.length > 100 ||
          !/^[A-Za-z][A-Za-z0-9_+./-]*$/.test(item)
        )
          invalid(name, error);
        // Older releases allowed valid IANA aliases. Read those until the next
        // explicit zone change. New selections must come from the dropdown.
        if (!existing && !timeZones.includes(item)) invalid(name, error);
        try {
          new Intl.DateTimeFormat("en", { timeZone: item });
        } catch {
          invalid(name, error);
        }
        clean.TIME_ZONE = item;
        break;
      }
      case "DATE_FORMAT":
        if (
          item !== "YYYY-MM-DD" &&
          item !== "MM/DD/YYYY" &&
          item !== "DD/MM/YYYY"
        )
          invalid(name, "Use YYYY-MM-DD, MM/DD/YYYY or DD/MM/YYYY.");
        clean[name] = item;
        break;
      case "BRANCHING_ENABLED":
      case "MAINTENANCE_MODE":
      case "ENFORCE_GLOBAL_UNIQUE":
        if (typeof item !== "boolean") invalid(name, "Enter a boolean.");
        clean[name] = item;
        break;
      default:
        // Do not echo unknown keys or values, which could include credentials.
        invalid("non_field_errors", "Unsupported setting.");
    }
  }
  return clean;
}

function effective(overrides: Partial<Settings>): Settings {
  const result = { ...defaultSettings(), ...overrides };
  if (result.PAGINATE_COUNT > result.MAX_PAGE_SIZE)
    invalid(
      "PAGINATE_COUNT",
      "Default page size must not exceed MAX_PAGE_SIZE.",
    );
  validateProviderSettings(result);
  return result;
}

function stored(value: unknown): Partial<Settings> {
  try {
    const settings = parse(value, true);
    effective(settings);
    return settings;
  } catch {
    throw new ApiError(503, { detail: "Settings are unavailable." });
  }
}
const select =
  "SELECT overrides, auth_epoch FROM infralynx.settings WHERE id = 1";

export async function loadSettings(pool: Pool) {
  const { rows } = await pool.query<{ overrides: unknown; auth_epoch: string }>(
    select,
  );
  return {
    settings: effective(stored(rows[0]?.overrides)),
    epoch: rows[0].auth_epoch,
  };
}

export async function getSettings(pool: Pool): Promise<Settings> {
  return (await loadSettings(pool)).settings;
}

// Incremented in the same transaction as any authentication change. A session
// issued before a removal cannot revive when the account is re-added.
const changesAuthentication = (patch: Partial<Settings>) =>
  Object.keys(patch).some(
    (name) =>
      name === "AUTH_MODE" ||
      name.startsWith("AD_") ||
      name.startsWith("OIDC_"),
  );

export async function updateSettings(
  pool: Pool,
  patch: unknown,
  userName: string,
): Promise<Settings> {
  if (userName !== (process.env.ADMIN_USERNAME || "admin"))
    throw new ApiError(403, {
      detail: "You do not have permission to perform this action.",
    });
  const changes = parse(patch);
  if (!Object.keys(changes).length)
    invalid("non_field_errors", "Specify at least one setting.");
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ overrides: unknown }>(
      select + " FOR UPDATE",
    );
    const overrides = { ...stored(rows[0]?.overrides), ...changes };
    const result = effective(overrides);
    await client.query(
      "UPDATE infralynx.settings SET overrides = $1::jsonb, updated_by = $2, auth_epoch=auth_epoch+$3::bigint, updated_at = now() WHERE id = 1",
      [
        JSON.stringify(overrides),
        userName,
        changesAuthentication(changes) ? 1 : 0,
      ],
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
