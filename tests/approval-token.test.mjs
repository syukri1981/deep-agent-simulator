import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import {
  TOOL_APPROVAL_TOKEN_PREFIX,
  TOOL_APPROVAL_TTL_MS,
  approverAudience,
  hashApprovalToken,
  isToolApprovalConfigured,
  signApprovalToken,
  toolApprovalSecret,
  verifyApprovalToken,
} from "../src/lib/tooling/token.ts";
import { withEnv } from "./support/tooling-test-utils.mjs";

const SECRET = "phase0-test-secret-that-is-long-enough";
const OTHER_SECRET = "another-test-secret-that-is-long-enough";
const REQUEST_ID = "123e4567-e89b-42d3-a456-426614174000";
const ARGUMENTS_HASH = "a".repeat(64);
const EXPIRES_AT = 1_900_000_000_000;
const input = {
  requestId: REQUEST_ID,
  decision: "approved",
  toolVersion: 1,
  argumentsHash: ARGUMENTS_HASH,
  expiresAt: new Date(EXPIRES_AT),
  approverEmail: "Owner@Example.test",
};

function signedPayload(payload, secret = SECRET) {
  const encoded = Buffer.from(payload).toString("base64url");
  const signature = createHmac("sha256", secret).update(`${TOOL_APPROVAL_TOKEN_PREFIX}.${encoded}`).digest("hex");
  return `${TOOL_APPROVAL_TOKEN_PREFIX}:${encoded}.${signature}`;
}

test("missing or short approval secret disables signing without exposing a value", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await withEnv({ APPROVAL_TOKEN_SECRET: undefined }, async () => {
      assert.equal(toolApprovalSecret(), null);
      assert.equal(isToolApprovalConfigured(), false);
      assert.equal(signApprovalToken(input), null);
      assert.equal(verifyApprovalToken("anything").error, "disabled");
    });
    await withEnv({ APPROVAL_TOKEN_SECRET: "short-but-sensitive-value" }, async () => {
      assert.equal(toolApprovalSecret(), null);
      assert.equal(signApprovalToken(input), null);
    });
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(warnings.length <= 1, "safe configuration diagnostic is reported at most once");
  assert.doesNotMatch(warnings.join("\n"), /short-but-sensitive-value/);
  assert.match(warnings.join("\n"), /APPROVAL_TOKEN_SECRET/);
});

test("approve and reject UUIDv4 challenges round trip with stable hashes and normalized audiences", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    for (const decision of ["approved", "rejected"]) {
      const raw = signApprovalToken({ ...input, decision });
      assert.ok(raw.startsWith("approval-v1:"));
      const verified = verifyApprovalToken(raw, EXPIRES_AT - 1);
      assert.equal(verified.ok, true);
      assert.equal(verified.claims.requestId, REQUEST_ID);
      assert.equal(verified.claims.decision, decision);
      assert.equal(verified.claims.toolVersion, 1);
      assert.equal(verified.claims.argumentsHash, ARGUMENTS_HASH);
      assert.equal(verified.claims.expiresAt, EXPIRES_AT);
      assert.equal(verified.claims.audience, approverAudience(" owner@example.TEST "));
      assert.equal(raw.includes("Owner@Example.test"), false);
      assert.equal(hashApprovalToken(raw), createHash("sha256").update(raw).digest("hex"));
      assert.equal(hashApprovalToken(raw), hashApprovalToken(raw));
    }
    assert.equal(TOOL_APPROVAL_TTL_MS, 24 * 60 * 60 * 1_000);
    assert.notEqual(approverAudience("owner@example.test"), approverAudience("other@example.test"));
    assert.match(approverAudience("owner@example.test"), /^[a-f0-9]{32}$/);
  });
});

test("tampered payload, signature, and prefix fail closed", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    const raw = signApprovalToken(input);
    const [head, tail] = raw.split(":");
    const [encoded, signature] = tail.split(".");
    const replacement = encoded[0] === "A" ? "B" : "A";
    const changedPayload = `${head}:${replacement}${encoded.slice(1)}.${signature}`;
    const changedSignature = `${head}:${encoded}.${signature[0] === "a" ? "b" : "a"}${signature.slice(1)}`;
    assert.equal(verifyApprovalToken(changedPayload, 0).error, "forged");
    assert.equal(verifyApprovalToken(changedSignature, 0).error, "forged");
    assert.equal(verifyApprovalToken(raw.replace("approval-v1", "approval-v2"), 0).error, "forged");
    assert.equal(verifyApprovalToken(`x${raw}`, 0).ok, false);
  });
});

test("malformed base64 and every signed claim class are rejected", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    assert.equal(verifyApprovalToken(signedPayload("!!!"), 0).error, "malformed");
    assert.equal(verifyApprovalToken(signedPayload("null"), 0).error, "malformed");
    assert.equal(verifyApprovalToken(signedPayload("[]"), 0).error, "malformed");
    const validClaims = {
      v: 1,
      requestId: REQUEST_ID,
      decision: "approved",
      toolVersion: 1,
      argumentsHash: ARGUMENTS_HASH,
      expiresAt: EXPIRES_AT,
      audience: approverAudience(input.approverEmail),
    };
    const invalidClaims = [
      { ...validClaims, v: 2 },
      { ...validClaims, requestId: "not-a-uuid" },
      { ...validClaims, requestId: "123e4567-e89b-12d3-a456-426614174000" },
      { ...validClaims, decision: "maybe" },
      { ...validClaims, toolVersion: 0 },
      { ...validClaims, toolVersion: 1.5 },
      { ...validClaims, argumentsHash: "not-a-hash" },
      { ...validClaims, expiresAt: "tomorrow" },
      { ...validClaims, expiresAt: 1.5 },
      { ...validClaims, audience: "owner@example.test" },
      { ...validClaims, audience: "A".repeat(32) },
    ];
    for (const claims of invalidClaims) {
      assert.equal(verifyApprovalToken(signedPayload(JSON.stringify(claims)), 0).error, "malformed");
    }
    assert.equal(verifyApprovalToken("approval-v1:no-separator", 0).error, "malformed");
    assert.equal(verifyApprovalToken(null, 0).error, "malformed");
    assert.equal(verifyApprovalToken("x".repeat(2_049), 0).error, "malformed");
  });
});

test("invalid signing claims, wrong secrets, and expiry equality fail closed", async () => {
  await withEnv({ APPROVAL_TOKEN_SECRET: SECRET }, async () => {
    assert.equal(signApprovalToken({ ...input, requestId: "bad" }), null);
    assert.equal(signApprovalToken({ ...input, decision: "maybe" }), null);
    assert.equal(signApprovalToken({ ...input, toolVersion: 0 }), null);
    assert.equal(signApprovalToken({ ...input, argumentsHash: "bad" }), null);
    assert.equal(signApprovalToken({ ...input, expiresAt: new Date(Number.NaN) }), null);
    assert.equal(signApprovalToken({ ...input, approverEmail: "   " }), null);
    const raw = signApprovalToken(input);
    assert.equal(verifyApprovalToken(raw, EXPIRES_AT).error, "expired");
    assert.equal(verifyApprovalToken(raw, EXPIRES_AT + 1).error, "expired");
    assert.equal(verifyApprovalToken(raw, EXPIRES_AT - 1).ok, true);
    await withEnv({ APPROVAL_TOKEN_SECRET: OTHER_SECRET }, async () => {
      assert.equal(verifyApprovalToken(raw, 0).error, "forged");
    });
  });
});
