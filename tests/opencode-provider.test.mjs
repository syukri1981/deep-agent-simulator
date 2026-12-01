import test from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, PROVIDER_LABEL } from "@/lib/types";
import {
  isOpenCodeProvider,
  OPENCODE_GO_ENDPOINT,
  OPENCODE_PAYG_ENDPOINT,
  OPENCODE_PAYG_PRESET_MODELS,
  resolveProviderEndpoint,
} from "@/lib/opencode-models";
import { KEY_SLOTS, keySlotIndexFor, keySlotNameAt } from "@/lib/provider-slots";
import { buildRequestShaping, getKeySlots, providerHasKey, resolveKey } from "@/lib/provider-request";
import { providerFamily } from "@/lib/tooling/ai-adapters";
import { extractUsage } from "@/lib/ai-call-format";

const ENV_KEYS = [
  "OPENCODE_API_KEY",
  "OPENCODE_API_KEY_2",
  "OPENCODE_PAYG_API_KEY",
  "OPENCODE_PAYG_API_KEY_2",
];

function withEnv(vars, fn) {
  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("OpenCode Pay-as-you-go provider is registered with distinct label and endpoint", () => {
  assert.ok(PROVIDERS.includes("opencode"));
  assert.ok(PROVIDERS.includes("opencode_payg"));
  assert.equal(PROVIDER_LABEL.opencode, "OpenCode Go");
  assert.equal(PROVIDER_LABEL.opencode_payg, "OpenCode (Pay-as-you-go)");

  assert.equal(isOpenCodeProvider("opencode"), true);
  assert.equal(isOpenCodeProvider("opencode_payg"), true);
  assert.equal(isOpenCodeProvider("openai"), false);

  assert.equal(
    resolveProviderEndpoint("opencode_payg", "claude-sonnet-5-5"),
    OPENCODE_PAYG_ENDPOINT,
  );
  assert.equal(OPENCODE_PAYG_ENDPOINT, "https://opencode.ai/inference/openai/v1/chat/completions");
  assert.equal(
    resolveProviderEndpoint("opencode", "glm-5.3"),
    OPENCODE_GO_ENDPOINT,
  );
  assert.equal(OPENCODE_GO_ENDPOINT, "https://opencode.ai/inference/go/openai/v1/chat/completions");
});

test("OpenCode Pay-as-you-go speaks the OpenAI tool/usage wire format", () => {
  assert.equal(providerFamily("opencode_payg"), "openai");
  const usage = extractUsage("opencode_payg", {
    id: "chatcmpl_123",
    usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
  });
  assert.equal(usage.usageSource, "provider");
  assert.equal(usage.inputTokens, 120);
  assert.equal(usage.outputTokens, 45);
  assert.equal(usage.totalTokens, 165);
  assert.equal(usage.providerRequestId, "chatcmpl_123");
});

test("OpenCode Pay-as-you-go supports dedicated key slots and OPENCODE_API_KEY fallback", () => {
  withEnv({}, () => {
    assert.equal(providerHasKey("opencode_payg"), false);
    assert.equal(resolveKey({ provider: "opencode_payg" }), null);
  });

  // Fallback to shared OPENCODE_API_KEY when dedicated pay-as-you-go key is not set
  withEnv({ OPENCODE_API_KEY: "oc_sk_shared" }, () => {
    assert.equal(providerHasKey("opencode_payg"), true);
    assert.equal(resolveKey({ provider: "opencode_payg" }), "oc_sk_shared");
    const slots = getKeySlots();
    assert.deepEqual(slots.opencode, [true, false, false, false]);
    assert.deepEqual(slots.opencode_payg, [false, false, false, false]);
  });

  // Dedicated OPENCODE_PAYG_API_KEY takes precedence over shared OPENCODE_API_KEY
  withEnv(
    {
      OPENCODE_API_KEY: "oc_sk_go",
      OPENCODE_PAYG_API_KEY: "oc_sk_payg_1",
      OPENCODE_PAYG_API_KEY_2: "oc_sk_payg_2",
    },
    () => {
      assert.equal(resolveKey({ provider: "opencode_payg" }), "oc_sk_payg_1");
      assert.equal(resolveKey({ provider: "opencode_payg", keySlotIndex: 1 }), "oc_sk_payg_2");
      assert.equal(resolveKey({ provider: "opencode" }), "oc_sk_go");
      assert.equal(keySlotNameAt("opencode_payg", 1), KEY_SLOTS.opencode_payg[1]);
      assert.equal(keySlotIndexFor("opencode_payg", "OPENCODE_PAYG_API_KEY_2"), 1);

      const shaped = buildRequestShaping({
        model: { provider: "opencode_payg", keySlotIndex: 1 },
        sessionId: "ses_abc",
      });
      assert.equal(shaped.key, "oc_sk_payg_2");
      assert.equal(shaped.keySlot, "OPENCODE_PAYG_API_KEY_2");
    },
  );
});

test("OpenCode Pay-as-you-go preset models use valid paid chat model IDs", () => {
  assert.ok(OPENCODE_PAYG_PRESET_MODELS.length >= 10);
  const seen = new Set();
  for (const preset of OPENCODE_PAYG_PRESET_MODELS) {
    assert.match(preset.modelId, /^[A-Za-z0-9._:\-/]{2,100}$/);
    assert.ok(preset.label.length >= 2);
    assert.equal(preset.modelId.endsWith("-free"), false);
    assert.notEqual(preset.modelId, "big-pickle");
    assert.equal(seen.has(preset.modelId), false);
    seen.add(preset.modelId);
  }
});
