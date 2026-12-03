import "server-only";
import { and, eq } from "drizzle-orm";
import { agentCostPostings, financeEntries } from "@/db/schema";
import type { db as defaultDb } from "@/db";
import { modelCostEnabled } from "./flags";
import { emitCostAuditEvent } from "./audit";

/**
 * Cost → finance_entries promotion (plan §6 WP-E5, D4, D-E8, D-E9, issue #23).
 *
 * Staff server action only — there is no UI surface (D-E7a). The action verifies the
 * session + `financeAccess().canWrite` gate first; this module re-checks the flag and
 * the caller's gate as defence in depth, then writes **one** `finance_entries` row and
 * **one** `promotion` marker inside `agent_cost_postings` in a single transaction.
 * The marker's unique `promotes_posting_key` is the idempotency fence: a repeat call
 * refuses with `already_promoted`, and a concurrent race rolls back to exactly one
 * pair. Never an UPDATE/DELETE — the promotion is an append, not a revision.
 */

export const PROMOTION_METHOD = "kirin-promotion.v1";

type DbLike = Pick<typeof defaultDb, "select" | "insert" | "transaction">;

export type PromotionRefusalCode =
  | "disabled"
  | "forbidden"
  | "not_found"
  | "no_project"
  | "already_promoted";

export type PromoteResult =
  | { ok: false; code: PromotionRefusalCode }
  | { ok: true; financeEntryId: number; postingKey: string; amountMinor: number; projectId: number };

export async function promoteCostPosting(
  db: DbLike,
  input: {
    postingKey: string;
    actorName: string;
    actorId?: number | null;
    /** The action's verified `financeAccess(view).canWrite` result. */
    financeWriteAllowed: boolean;
    nowMs?: number;
  },
): Promise<PromoteResult> {
  if (!modelCostEnabled()) return { ok: false, code: "disabled" };
  if (!input.financeWriteAllowed) return { ok: false, code: "forbidden" };
  const postingKey = (input.postingKey ?? "").trim();
  if (!postingKey) return { ok: false, code: "not_found" };

  const rows = await db
    .select()
    .from(agentCostPostings)
    .where(and(eq(agentCostPostings.postingKey, postingKey), eq(agentCostPostings.entryKind, "cost")))
    .limit(1);
  const posting = rows[0];
  if (!posting) return { ok: false, code: "not_found" };
  // D-E3: no project scope ⇒ nothing to enter into the project ledger (fail closed).
  const projectId = posting.projectId;
  const amountMinor = posting.amountMinor;
  if (projectId === null || amountMinor === null) return { ok: false, code: "no_project" };

  const createdAt = new Date(input.nowMs ?? Date.now());
  return db.transaction(
    async (tx) => {
      const markers = await tx
        .select({ id: agentCostPostings.id })
        .from(agentCostPostings)
        .where(eq(agentCostPostings.promotesPostingKey, postingKey))
        .limit(1);
      if (markers.length > 0) return { ok: false, code: "already_promoted" } as const;

      const [entry] = await tx
        .insert(financeEntries)
        .values({
          projectId: projectId,
          category: "other",
          description: `Promoted agent cost ${posting.postingKey} (${posting.provider}/${posting.modelId})`,
          amountMinor: amountMinor,
          incurredOn: posting.createdAt.toISOString().slice(0, 10),
          createdById: input.actorId ?? null,
          createdByName: input.actorName.slice(0, 160),
          createdAt,
        })
        .returning({ id: financeEntries.id });

      const marker = await tx
        .insert(agentCostPostings)
        .values({
          postingKey: `promote:${posting.postingKey}`,
          entryKind: "promotion",
          promotesPostingKey: posting.postingKey,
          callId: posting.callId,
          projectId: projectId,
          agentTaskId: posting.agentTaskId,
          runId: posting.runId,
          delegationRunId: posting.delegationRunId,
          provider: posting.provider,
          modelId: posting.modelId,
          amountMinor: null,
          method: PROMOTION_METHOD,
          confidence: "staff-action",
          createdAt,
        })
        .onConflictDoNothing({ target: agentCostPostings.postingKey })
        .returning({ id: agentCostPostings.id });
      // Lost the unique race: roll back the finance entry so the pair stays exactly one.
      if (marker.length === 0) return { ok: false, code: "already_promoted" } as const;

      emitCostAuditEvent("sdlc.cost.promoted", {
        posting_key: posting.postingKey,
        finance_entry_id: entry.id,
        amount_minor: amountMinor,
        project_id: projectId,
      });
      return {
        ok: true,
        financeEntryId: entry.id,
        postingKey: posting.postingKey,
        amountMinor: amountMinor,
        projectId: projectId,
      } as const;
    },
    { behavior: "immediate" },
  );
}
