import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const INVALID_LITERALS = [undefined, "", "false", "0", "1", "True", "TRUE", " true ", "yes", "on"];

test("SDLC_CR_DOGFOOD_ENABLED is exact-literal, default false, documented, and performs zero DB reads when off", async () => {
  await withScratchDatabase(async ({ db }) => {
    const flags = await import("@/lib/sdlc-harness/cr-graph/flags");
    const triage = await import("@/lib/sdlc-harness/cr-graph/triage");
    const audit = await import("@/lib/sdlc-harness/cr-graph/audit");

    const envExample = await readFile(path.join(root, ".env.example"), "utf8");
    assert.match(envExample, /^SDLC_CR_DOGFOOD_ENABLED=false$/m, ".env.example documents flag as default false");

    const statements = [];
    db.session.options.logger = { logQuery: (query) => statements.push(query) };
    audit.setCrGraphAuditSink(() => {});

    const sampleInput = {
      crKey: "cr-24",
      issueNumber: 24,
      projectId: 1,
      childAgentId: 2,
      title: "Sample CR triage",
      body: "Detailed description of the proposed change request for triage.",
    };

    try {
      for (const value of INVALID_LITERALS) {
        await withEnv({ SDLC_CR_DOGFOOD_ENABLED: value, SDLC_DELEGATION_ENABLED: "true" }, async () => {
          const before = statements.length;
          assert.equal(flags.crDogfoodEnabled(), false, JSON.stringify(value));
          assert.equal(flags.crDogfoodChildStagesEnabled(), false, JSON.stringify(value));
          const res = await triage.runCrTriageStage(sampleInput);
          assert.equal(res.ok, false);
          assert.equal(res.code, "disabled");
          assert.equal(statements.length, before, `0 DB reads when SDLC_CR_DOGFOOD_ENABLED=${JSON.stringify(value)}`);
        });
      }

      // Subordinate to SDLC_DELEGATION_ENABLED for child stages (D-F3(a)).
      for (const value of INVALID_LITERALS) {
        await withEnv({ SDLC_CR_DOGFOOD_ENABLED: "true", SDLC_DELEGATION_ENABLED: value }, async () => {
          const before = statements.length;
          assert.equal(flags.crDogfoodEnabled(), true);
          assert.equal(flags.crDogfoodChildStagesEnabled(), false);
          const res = await triage.runCrTriageStage(sampleInput);
          assert.equal(res.ok, false);
          assert.equal(res.code, "disabled");
          assert.equal(statements.length, before, "0 DB reads when delegation master is off");
        });
      }

      await withEnv({ SDLC_CR_DOGFOOD_ENABLED: "true", SDLC_DELEGATION_ENABLED: "true" }, () => {
        assert.equal(flags.crDogfoodEnabled(), true);
        assert.equal(flags.crDogfoodChildStagesEnabled(), true);
      });
    } finally {
      audit.setCrGraphAuditSink(null);
      delete db.session.options.logger;
    }
  });
});
