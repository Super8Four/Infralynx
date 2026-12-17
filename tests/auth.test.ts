import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { credentials } from "../src/auth.ts";

const secret = () => randomBytes(32).toString("hex");
test("fail closed for absent, short and repeated secrets", () => {
  assert.throws(() => credentials({}));
  const token = secret();
  assert.throws(() =>
    credentials({
      ADMIN_PASSWORD: secret(),
      API_TOKEN: token,
      READ_TOKEN: token,
    }),
  );
  assert.throws(() =>
    credentials({ ADMIN_PASSWORD: "test", API_TOKEN: token }),
  );
});
test("separate read-only credentials, malformed headers and password rotation", () => {
  const env = {
    ADMIN_PASSWORD: secret(),
    API_TOKEN: secret(),
    READ_TOKEN: secret(),
  };
  const user = credentials(env);
  assert.ok(user.login("admin", env.ADMIN_PASSWORD));
  assert.ok(!user.login("Admin", env.ADMIN_PASSWORD));
  assert.equal(user.token("token " + env.READ_TOKEN).write, false);
  assert.equal(user.token("BeArEr " + env.API_TOKEN).write, true);
  assert.throws(() => user.token("Bearer " + env.API_TOKEN + " extra"));
  assert.throws(() => user.token("Token " + secret()));
  const sid = user.session();
  assert.notEqual(sid, user.session());
  assert.notEqual(
    user.sessionKey(sid),
    credentials({ ...env, ADMIN_PASSWORD: secret() }).sessionKey(sid),
  );
});
