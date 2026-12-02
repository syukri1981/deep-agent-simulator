import test from "node:test";
import assert from "node:assert/strict";
import {
  TOOL_CSRF_TTL_MS,
  issueToolCsrfToken,
  verifyToolCsrfToken,
} from "../src/lib/tooling/csrf.ts";
import { withEnv } from "./support/tooling-test-utils.mjs";

const SECRET = "phase0-csrf-secret-that-is-long-enough";
const OTHER_SECRET = "different-csrf-secret-that-is-long-enough";
const NOW = 1_800_000_000_000;

test("missing or short secret mints no token and verification fails closed", async () => {
  for (const secret of [undefined, "", "too-short"]) {
    await withEnv({ APPROVAL_TOKEN_SECRET: secret }, async () => {
      assert.equal(issueToolCsrfToken(NOW), "");
      assert.equal(verifyToolCsrfToken("anything", NOW), false);
    });
  }
});

test("fixed-time valid token round trips, is unique, and enforces exact expiry", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    const first = issueToolCsrfToken(NOW);
    const second = issueToolCsrfToken(NOW);
    assert.match(first, /^radof-csrf-v1\.\d{13}\.[A-Za-z0-9_-]{20,24}\.[a-f0-9]{64}$/);
    assert.notEqual(first, second);
    assert.equal(verifyToolCsrfToken(first, NOW), true);
    assert.equal(verifyToolCsrfToken(first, NOW + TOOL_CSRF_TTL_MS - 1), true);
    assert.equal(verifyToolCsrfToken(first, NOW + TOOL_CSRF_TTL_MS), false);
    assert.equal(verifyToolCsrfToken(first, NOW + TOOL_CSRF_TTL_MS + 1), false);
    assert.equal(TOOL_CSRF_TTL_MS, 10 * 60 * 1_000);
  });
});

test("wrong prefix, part count, random, and signature are rejected", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    const token = issueToolCsrfToken(NOW);
    const parts = token.split(".");
    assert.equal(verifyToolCsrfToken(token.replace("radof-csrf-v1", "radof-csrf-v2"), NOW), false);
    assert.equal(verifyToolCsrfToken(parts.slice(0, 3).join("."), NOW), false);
    assert.equal(verifyToolCsrfToken(`${token}.extra`, NOW), false);
    assert.equal(verifyToolCsrfToken(`${parts[0]}.${parts[1]}.!.${parts[3]}`, NOW), false);
    const signature = parts[3];
    const changed = `${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`;
    assert.equal(verifyToolCsrfToken(`${parts.slice(0, 3).join(".")}.${changed}`, NOW), false);
    const random = parts[2];
    const changedRandom = `${random[0] === "A" ? "B" : "A"}${random.slice(1)}`;
    assert.equal(verifyToolCsrfToken(`${parts[0]}.${parts[1]}.${changedRandom}.${parts[3]}`, NOW), false);
  });
});

test("non-string, size bounds, and wrong-secret verification fail closed", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    for (const candidate of [undefined, null, 1, {}, [], "", "x".repeat(401)]) {
      assert.equal(verifyToolCsrfToken(candidate, NOW), false);
    }
    const token = issueToolCsrfToken(NOW);
    await withEnv({ APPROVAL_TOKEN_SECRET: OTHER_SECRET }, async () => {
      assert.equal(verifyToolCsrfToken(token, NOW), false);
    });
  });
});
