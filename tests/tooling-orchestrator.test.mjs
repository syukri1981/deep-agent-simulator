import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const APPEND_SCRIPT = (file) => `require('node:fs').appendFileSync(${JSON.stringify(file)}, 'x')`;

test("orchestrator security controls survive real scratch-database integration", { timeout: 180_000 }, async (t) => {
  await withScratchDatabase(async ({ db, schema, toolspace }) => {
    const [owner] = await db.insert(schema.agents).values({
      name: "Test Owner",
      title: "Owner CEO",
      tier: "c_level",
      rank: "ceo",
      room: "test",
      isOwner: true,
    }).returning();
    const [requester] = await db.insert(schema.agents).values({
      name: "Test Requester",
      title: "Requester Bot",
      tier: "employee",
      rank: "staff",
      room: "test",
    }).returning();
    await db.insert(schema.authUsers).values({
      agentId: owner.id,
      username: "test-only-operator",
      passwordHash: "not-a-real-password-hash",
      passwordSalt: "not-a-real-password-salt",
      isActive: true,
      isOperator: true,
    });

    await withEnv({
      TOOL_HARNESS_ENABLED: "1",
      TOOL_CLI_ENABLED: "1",
      TOOL_CLI_ALLOWLIST: "node",
    }, async () => {
      const orchestrator = await import("@/lib/tooling/orchestrator");
      const persistence = await import("@/lib/tooling/persistence");
      const { sha256Hex } = await import("@/lib/tooling/contracts");
      const principal = { agentId: requester.id, source: "ai" };
      let sequence = 0;

      function cliRequest(file, key = `phase0-${++sequence}`) {
        return {
          toolName: "cli.run",
          toolVersion: 1,
          arguments: { command: "node", args: ["-e", APPEND_SCRIPT(file)] },
          principal,
          source: "ai",
          idempotencyKey: key,
        };
      }

      function decision(row, overrides = {}) {
        return {
          requestId: row.requestId,
          decision: "approved",
          authenticatedApprover: { id: owner.id, name: owner.name, isOperator: true },
          tokenHash: sha256Hex(`test-only-token:${row.requestId}:${++sequence}`),
          argumentsHashAtDecision: row.argumentsHash,
          channelEvidence: { source: "ai", channelRef: "test-only-channel-reference" },
          expiresAt: new Date(Date.now() + 60_000),
          ...overrides,
        };
      }

      async function rowsFor(requestId) {
        return {
          requests: await db.select().from(schema.toolExecutionRequests).where(eq(schema.toolExecutionRequests.requestId, requestId)),
          approvals: await db.select().from(schema.toolApprovals).where(eq(schema.toolApprovals.requestId, requestId)),
          events: await persistence.listToolExecutionEvents(requestId),
        };
      }

      await t.test("envelope, source, principal, idempotency, and unknown-tool validation fail closed", async () => {
        const valid = cliRequest("not-executed.txt");
        const invalid = [
          [null, 400],
          [{ ...valid, toolName: "Cli.run" }, 400],
          [{ ...valid, toolVersion: 0 }, 400],
          [{ ...valid, principal: null }, 400],
          [{ ...valid, principal: { ...principal, agentId: 0 } }, 400],
          [{ ...valid, principal: { ...principal, source: "browser" } }, 400],
          [{ ...valid, source: "mcp" }, 400],
          [{ ...valid, idempotencyKey: "../escape" }, 400],
          [{ ...valid, toolName: "unknown.tool", arguments: {} }, 404],
        ];
        for (const [input, statusCode] of invalid) {
          const result = await orchestrator.submitToolRequest(input);
          assert.equal(result.ok, false);
          assert.equal(result.statusCode, statusCode);
        }
        assert.equal((await db.select().from(schema.toolExecutionRequests)).length, 0);
      });

      await t.test("deny-listed resource is rejected before tool lookup or execution", async () => {
        const table = orchestrator.validateRequestedTool("db.auth_users.list", 1, {});
        assert.equal(table.ok, false);
        assert.equal(table.statusCode, 403);
        assert.equal(table.error, "Resource denied.");
        const argument = orchestrator.validateRequestedTool("files.read", 1, { resource: "auth_users" });
        assert.equal(argument.ok, false);
        assert.equal(argument.statusCode, 403);
        assert.equal((await db.select().from(schema.toolExecutionRequests)).length, 0);
      });

      await t.test("write queues once; exact replay keeps its ID and different canonical arguments conflict", async () => {
        const input = cliRequest("queued-only.txt", "phase0-idempotent-write");
        const submitted = await orchestrator.submitToolRequest(input);
        assert.equal(submitted.ok, true);
        assert.equal(submitted.data.status, "awaiting_approval");
        assert.equal(submitted.data.requiresApproval, true);
        const requestId = submitted.data.requestId;
        const replay = await orchestrator.submitToolRequest(input);
        assert.equal(replay.ok, true);
        assert.equal(replay.data.requestId, requestId);
        assert.equal(replay.data.status, "awaiting_approval");
        const conflict = await orchestrator.submitToolRequest({
          ...input,
          arguments: { command: "node", args: ["-e", APPEND_SCRIPT("different.txt")] },
        });
        assert.equal(conflict.ok, false);
        assert.equal(conflict.statusCode, 409);
        const evidence = await rowsFor(requestId);
        assert.equal(evidence.requests.length, 1);
        assert.equal(evidence.approvals.length, 0);
        assert.deepEqual(evidence.events.map((event) => event.toStatus), ["awaiting_approval"]);
        await assert.rejects(access(path.join(toolspace, "queued-only.txt")));
      });

      await t.test("policy revocation while pending denies without an approval or execution", async () => {
        const submitted = await orchestrator.submitToolRequest(cliRequest("revoked.txt"));
        const row = await persistence.getToolRequest(submitted.data.requestId);
        const result = await withEnv({ TOOL_CLI_ENABLED: "0" }, () => orchestrator.submitApprovalDecision(decision(row)));
        assert.equal(result.ok, false);
        assert.equal(result.statusCode, 403);
        const current = await persistence.getToolRequest(row.requestId);
        assert.equal(current.status, "denied");
        assert.equal(current.errorCategory, "denied");
        const evidence = await rowsFor(row.requestId);
        assert.equal(evidence.approvals.length, 0);
        assert.deepEqual(evidence.events.map((event) => event.toStatus), ["awaiting_approval", "denied"]);
        await assert.rejects(access(path.join(toolspace, "revoked.txt")));
      });

      await t.test("argument-hash mismatch denies before approval or execution", async () => {
        const submitted = await orchestrator.submitToolRequest(cliRequest("hash-mismatch.txt"));
        const row = await persistence.getToolRequest(submitted.data.requestId);
        const result = await orchestrator.submitApprovalDecision(decision(row, { argumentsHashAtDecision: "f".repeat(64) }));
        assert.equal(result.ok, false);
        assert.equal(result.statusCode, 403);
        assert.match(result.error, /does not match the stored arguments/);
        assert.equal((await persistence.getToolRequest(row.requestId)).status, "denied");
        const evidence = await rowsFor(row.requestId);
        assert.equal(evidence.approvals.length, 0);
        assert.deepEqual(evidence.events.map((event) => event.toStatus), ["awaiting_approval", "denied"]);
        await assert.rejects(access(path.join(toolspace, "hash-mismatch.txt")));
      });

      await t.test("expired decision records one expired approval and follows the 410 path", async () => {
        const submitted = await orchestrator.submitToolRequest(cliRequest("expired.txt"));
        const row = await persistence.getToolRequest(submitted.data.requestId);
        const result = await orchestrator.submitApprovalDecision(decision(row, { expiresAt: new Date(Date.now() - 1) }));
        assert.equal(result.ok, false);
        assert.equal(result.statusCode, 410);
        assert.equal(result.error, "Approval expired.");
        assert.equal((await persistence.getToolRequest(row.requestId)).status, "expired");
        const evidence = await rowsFor(row.requestId);
        assert.equal(evidence.approvals.length, 1);
        assert.equal(evidence.approvals[0].decision, "expired");
        assert.deepEqual(evidence.events.map((event) => event.toStatus), ["awaiting_approval", "expired"]);
        await assert.rejects(access(path.join(toolspace, "expired.txt")));
      });

      await t.test("concurrent double approval has one winner, one CAS trail, and one-byte execution", async () => {
        const input = cliRequest("approved-once.txt", "phase0-concurrent-approval");
        const submitted = await orchestrator.submitToolRequest(input);
        const row = await persistence.getToolRequest(submitted.data.requestId);
        const results = await Promise.all([
          orchestrator.submitApprovalDecision(decision(row)),
          orchestrator.submitApprovalDecision(decision(row)),
        ]);
        assert.equal(results.filter((result) => result.ok).length, 1);
        assert.equal(results.filter((result) => !result.ok && result.statusCode === 409).length, 1);
        const current = await persistence.getToolRequest(row.requestId);
        assert.equal(current.status, "succeeded");
        assert.equal(await readFile(path.join(toolspace, "approved-once.txt"), "utf8"), "x");
        const evidence = await rowsFor(row.requestId);
        assert.equal(evidence.requests.length, 1);
        assert.equal(evidence.approvals.length, 1);
        assert.equal(evidence.approvals[0].decision, "approved");
        assert.deepEqual(evidence.events.map((event) => event.toStatus), [
          "awaiting_approval",
          "approved",
          "running",
          "succeeded",
        ]);
        assert.deepEqual(evidence.events.map((event) => event.fromStatus), [
          null,
          "awaiting_approval",
          "approved",
          "running",
        ]);

        const terminalReplay = await orchestrator.submitToolRequest(input);
        assert.equal(terminalReplay.ok, true);
        assert.equal(terminalReplay.data.requestId, row.requestId);
        assert.equal(terminalReplay.data.status, "succeeded");
        const repeatedDecision = await orchestrator.submitApprovalDecision(decision(row));
        assert.equal(repeatedDecision.ok, false);
        assert.equal(repeatedDecision.statusCode, 409);
        assert.equal(await readFile(path.join(toolspace, "approved-once.txt"), "utf8"), "x");
        const finalEvidence = await rowsFor(row.requestId);
        assert.equal(finalEvidence.requests.length, 1);
        assert.equal(finalEvidence.approvals.length, 1);
        assert.equal(finalEvidence.events.length, 4);
      });
    });
  });
});
