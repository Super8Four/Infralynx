import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { ApiError } from "./catalog.ts";

export function digest(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
export function matches(value: unknown, expected: string) {
  if (typeof value !== "string" || !expected || value.length > 4096)
    return false;
  return timingSafeEqual(
    Buffer.from(digest(value)),
    Buffer.from(digest(expected)),
  );
}
export function credentials(env: NodeJS.ProcessEnv) {
  const { ADMIN_PASSWORD = "", API_TOKEN = "", READ_TOKEN = "" } = env;
  if (
    ADMIN_PASSWORD.length < 16 ||
    API_TOKEN.length < 32 ||
    (READ_TOKEN && READ_TOKEN.length < 32)
  )
    throw Error(
      "Set a strong ADMIN_PASSWORD and API_TOKEN. Token lengths must be at least 32 characters.",
    );
  if (new Set([ADMIN_PASSWORD, API_TOKEN, READ_TOKEN]).size !== 3)
    throw Error("Use distinct credentials");
  const username = env.ADMIN_USERNAME || "admin";
  return {
    username,
    login: (user: unknown, password: unknown) =>
      matches(password, ADMIN_PASSWORD) && matches(user, username),
    session: () => randomBytes(32).toString("base64url"),
    sessionKey: (value: string) =>
      "infralynx:session:" +
      digest(username + ":" + digest(ADMIN_PASSWORD) + ":" + value),
    token: (value: string) => {
      const parts = value.trim().split(/\s+/);
      if (!/^(token|bearer)$/i.test(parts[0]) || parts.length !== 2)
        throw new ApiError(403, {
          detail:
            'Invalid authorization header: Must be in the form "Bearer <key>.<token>" or "Token <token>"',
        });
      if (matches(parts[1], API_TOKEN)) return { username, write: true };
      if (matches(parts[1], READ_TOKEN))
        return { username: "reader", write: false };
      throw new ApiError(403, {
        detail: parts[1].startsWith("nbt_")
          ? "Invalid v2 token"
          : "Invalid v1 token",
      });
    },
  };
}
