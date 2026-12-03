import assert from "node:assert/strict";
import { test } from "node:test";
import { withEnv, withScratchDatabase } from "./support/tooling-test-utils.mjs";

const env = {
  SDLC_PHASE_GATES_ENABLED: "true",
  SDLC_DELEGATION_ENABLED: "true",
  RASQ_BASE_URL: undefined,
};

test("reviewer separation resolves identity and configured model slots server-side", async () => {
  await withScratchDatabase(async ({ db, schema }) => {
    const loaded = await import("@/lib/sdlc-harness/gates/review");
    const evidence = await import("@/lib/sdlc-harness/gates/evidence");
    await db.insert(schema.aiModels).values([
      { id: 1, label: "Primary A", provider: "openai", modelId: "gpt-a", keySlot: null },
      { id: 2, label: "Secondary B", provider: "openai", modelId: "gpt-b", keySlot: "OPENAI_API_KEY_2" },
      { id: 3, label: "Primary C", provider: "anthropic", modelId: "claude-c", keySlot: null },
      { id: 4, label: "Primary A copy", provider: "openai", modelId: "gpt-a-copy", keySlot: "OPENAI_API_KEY" },
      { id: 5, label: "Primary D", provider: "google", modelId: "gemini-d", keySlot: "GEMINI_API_KEY" },
      { id: 11, label: "A2", provider: "openai", modelId: "a2", keySlot: null },
      { id: 12, label: "B2", provider: "anthropic", modelId: "b2", keySlot: null },
    ]);
    await db.insert(schema.agents).values([
      { id: 1, name: "Author", title: "Engineer", rank: "staff", tier: "employee", room: "office", modelId: 1 },
      { id: 2, name: "Reviewer", title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: 2 },
      { id: 3, name: "Owner", title: "Lead", rank: "manager", tier: "management", room: "office", modelId: 3 },
      { id: 4, name: "Colluder", title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: 4 },
      { id: 5, name: "NoModel", title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: null },
      { id: 6, name: "GooglePrimary", title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: 5 },
      { id: 11, name: "Author Two", title: "Engineer", rank: "staff", tier: "employee", room: "office", modelId: 11 },
      { id: 12, name: "Reviewer Two", title: "Reviewer", rank: "manager", tier: "management", room: "office", modelId: 12 },
    ]);
    await db.insert(schema.projects).values([
      { id: 1, code: "GATE", name: "Gate", startDate: "2026-01-01", dueDate: "2027-01-01", leadId: 3 },
      { id: 11, code: "GATE2", name: "Gate Two", startDate: "2026-01-01", dueDate: "2027-01-01", leadId: 11 },
    ]);
    await db.insert(schema.projectMembers).values([
      ...[1, 2, 3, 4, 5, 6].map((agentId) => ({ projectId: 1, agentId })),
      { projectId: 11, agentId: 11 },
      { projectId: 11, agentId: 12 },
    ]);
    await db.insert(schema.projectPhases).values([
      { projectId: 1, phase: "planning", position: 1, status: "review", ownerId: 3 },
      { projectId: 11, phase: "planning", position: 1, status: "review", ownerId: 11 },
    ]);
    await db.insert(schema.projectReports).values([
      { id: 1, projectId: 1, phase: "planning", kind: "report", body: "deliverable", source: "local", sourceLabel: "SDLC artifact", authorId: 1 },
      { id: 11, projectId: 11, phase: "planning", kind: "report", body: "deliverable", source: "local", sourceLabel: "SDLC artifact", authorId: 11 },
    ]);
    await db.insert(schema.sdlcArtifacts).values([
      {
        id: 1, projectId: 1, phase: "planning", path: "planning/plan.md", version: 1,
        content: "plan", contentSha256: "a".repeat(64), byteLength: 4, status: "published",
        authorAgentId: 1, sourceThreadId: "thread", publishedReportId: 1, createdAt: Date.now(),
      },
      {
        id: 11, projectId: 11, phase: "planning", path: "planning/plan.md", version: 1,
        content: "plan", contentSha256: "a".repeat(64), byteLength: 4, status: "published",
        authorAgentId: 11, sourceThreadId: "thread", publishedReportId: 11, createdAt: Date.now(),
      },
    ]);

    await withEnv(env, async () => {
      const ok = await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 2 });
      assert.equal(ok.ok, true);
      assert.equal(ok.slotCompared, true);
      assert.deepEqual(ok.authorIds, [1]);

      assert.deepEqual(await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 1 }), { ok: false, reason: "same-agent" });
      assert.deepEqual(await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 4 }), { ok: false, reason: "same-model-slot" });
      assert.deepEqual(await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 5 }), { ok: false, reason: "unconfigured-model-slot" });
      assert.deepEqual(await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 999 }), { ok: false, reason: "missing-reviewer" });

      // Advisory rows are excluded from authorship and deliverable evidence.
      await db.insert(schema.projectReports).values({
        projectId: 11, phase: "planning", kind: "review", body: "{}", source: "model",
        sourceLabel: "kirin-advisory-grading.v1", authorId: 12,
      });
      await db.insert(schema.sdlcArtifacts).values({
        projectId: 11, phase: "planning", path: "gate-advisory/digest/12/1", version: 1,
        content: "advisory", contentSha256: "b".repeat(64), byteLength: 8, status: "draft",
        authorAgentId: 12, sourceThreadId: "thread", publishedReportId: null, createdAt: Date.now(),
      });
      const snapshot = await evidence.collectGateEvidence(11, "planning", { now: new Date("2026-12-02T12:00:00Z") });
      assert.deepEqual(snapshot.authorAgentIds, [11]);
      assert.deepEqual(snapshot.artifacts.map((artifact) => artifact.id), [11]);
      const advisoryReviewer = await loaded.resolveReviewerSeparation({ projectId: 11, phase: "planning", reviewerAgentId: 12 });
      assert.equal(advisoryReviewer.ok, true);
    });

    await withEnv({ ...env, SDLC_DELEGATION_ENABLED: undefined }, async () => {
      assert.deepEqual(
        await loaded.resolveReviewerSeparation({ projectId: 1, phase: "planning", reviewerAgentId: 2 }),
        { ok: false, reason: "missing-reviewer" },
      );
    });
  });
});
