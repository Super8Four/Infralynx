import { randomInt } from "node:crypto";

// NetBox utilities/secret_key.py uses a uniform, independent choice for each character.
export const alphabet =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*(-_=+)";
export function generateSecretKey() {
  return Array.from(
    { length: 50 },
    () => alphabet[randomInt(alphabet.length)],
  ).join("");
}
