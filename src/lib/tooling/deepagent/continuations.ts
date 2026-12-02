import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { chatMessages, deepagentContinuations } from "@/db/schema";
import { getToolRequest } from "@/lib/tooling/persistence";
import { maybeOffloadToolOutput } from "./offload";
import { resumeDurableChatGraph } from "./graph";

export const MAX_CONTINUATION_RETRIES = 3;

export async function enqueueContinuation(input: {
  threadId: string;
  runId: string;
  sessionId: string;
  agentId: number;
  toolRequestId: string;
  principalId: string;
  toolName: string;
  argumentHash: string;
}): Promise<string> {
  const id = randomUUID();
  await db.insert(deepagentContinuations).values({
    id,
    threadId: input.threadId,
    runId: input.runId,
    sessionId: input.sessionId,
    agentId: input.agentId,
    toolRequestId: input.toolRequestId,
    principalId: input.principalId,
    toolName: input.toolName,
    argumentHash: input.argumentHash,
    status: "queued",
  });
  return id;
}

export interface ProcessContinuationResult {
  ok: boolean;
  status: "completed" | "dead_letter" | "noop" | "rejected";
  reason?: string;
}

export async function processContinuationById(
  continuationId: string,
  workerId: string,
  expectedPrincipalId?: string,
): Promise<ProcessContinuationResult> {
  // CAS claim: queued -> running
  const claimed = await db
    .update(deepagentContinuations)
    .set({
      status: "running",
      workerId,
      claimedAt: new Date(),
    })
    .where(and(eq(deepagentContinuations.id, continuationId), eq(deepagentContinuations.status, "queued")))
    .returning();

  const row = claimed[0];
  if (!row) {
    return { ok: true, status: "noop", reason: "already_claimed_or_completed" };
  }

  if (expectedPrincipalId && row.principalId !== expectedPrincipalId) {
    await db
      .update(deepagentContinuations)
      .set({ status: "dead_letter", errorDetail: "principal_mismatch" })
      .where(eq(deepagentContinuations.id, continuationId));
    return { ok: false, status: "rejected", reason: "principal_mismatch" };
  }

  const toolReq = await getToolRequest(row.toolRequestId).catch(() => null);
  if (!toolReq) {
    await db
      .update(deepagentContinuations)
      .set({ status: "dead_letter", errorDetail: "tool_request_not_found" })
      .where(eq(deepagentContinuations.id, continuationId));
    return { ok: false, status: "rejected", reason: "tool_request_not_found" };
  }

  if (toolReq.toolName !== row.toolName) {
    await db
      .update(deepagentContinuations)
      .set({ status: "dead_letter", errorDetail: "tool_name_mismatch" })
      .where(eq(deepagentContinuations.id, continuationId));
    return { ok: false, status: "rejected", reason: "tool_name_mismatch" };
  }

  if (toolReq.status === "expired") {
    await db
      .update(deepagentContinuations)
      .set({ status: "dead_letter", errorDetail: "approval_expired" })
      .where(eq(deepagentContinuations.id, continuationId));
    return { ok: false, status: "rejected", reason: "approval_expired" };
  }

  try {
    const rawResult =
      toolReq.status === "succeeded" && toolReq.resultJson != null
        ? typeof toolReq.resultJson === "string"
          ? toolReq.resultJson
          : JSON.stringify(toolReq.resultJson)
        : `Tool finished with status ${toolReq.status}${toolReq.errorDetail ? `: ${toolReq.errorDetail}` : ""}`;

    const offloaded = await maybeOffloadToolOutput({
      sessionId: row.sessionId,
      principalId: row.principalId,
      content: rawResult,
    });

    const resumedState = await resumeDurableChatGraph({
      threadId: row.threadId,
      resume: {
        requestId: row.toolRequestId,
        status: toolReq.status,
        resultText: offloaded.text,
      },
    });

    await db.insert(chatMessages).values({
      sessionId: row.sessionId,
      agentId: row.agentId,
      role: "assistant",
      content: resumedState.assistantReply || offloaded.text,
      source: "local",
      sourceLabel: "DeepAgent durable resume",
    });

    await db
      .update(deepagentContinuations)
      .set({ status: "completed", completedAt: new Date(), errorDetail: null })
      .where(eq(deepagentContinuations.id, continuationId));

    return { ok: true, status: "completed" };
  } catch (err) {
    const nextRetry = row.retryCount + 1;
    const nextStatus = nextRetry >= MAX_CONTINUATION_RETRIES ? "dead_letter" : "queued";
    await db
      .update(deepagentContinuations)
      .set({
        status: nextStatus,
        retryCount: nextRetry,
        errorDetail: err instanceof Error ? err.message.slice(0, 500) : "unknown_error",
      })
      .where(eq(deepagentContinuations.id, continuationId));
    return { ok: false, status: nextStatus === "dead_letter" ? "dead_letter" : "noop" };
  }
}
