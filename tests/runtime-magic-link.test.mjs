import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("Google and Firebase JWT dependencies load and verify signatures without SlowBuffer", () => {
  const script = `
    require("buffer").SlowBuffer = undefined;
    require("firebase-admin");
    require("googleapis");
    const jwt = require("jsonwebtoken");
    const token = jwt.sign({ user: "test" }, "test-secret", { algorithm: "HS256" });
    if (jwt.verify(token, "test-secret").user !== "test") process.exit(1);
    const jws = require("jws");
    const signed = jws.sign({ header: { alg: "HS256" }, payload: "test", secret: "test-secret" });
    if (!jws.verify(signed, "HS256", "test-secret")) process.exit(1);
  `;
  const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("magic link email service does not log tokens, email addresses or private keys", () => {
  const source = readFileSync(new URL("../app/api/magicLink.server.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /console\.(?:log|error|warn)\([^\n]*(?:magicUrl|token|privateKey|credentials|email\b)/i);
  assert.doesNotMatch(source, /console\.(?:log|error|warn)\([^\n]*error\.(?:message|stack|response)/);
});
