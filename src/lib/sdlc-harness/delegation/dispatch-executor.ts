import "server-only";

/**
 * Phase 3 CR-3B (issue #20): the production child executor.
 *
 * Kept in its own module on purpose. `src/lib/ai.ts` imports `ai-calls.ts`, which imports
 * `@/db` and caches the libSQL client on `globalThis` at first import; if the dispatcher
 * imported `ai.ts` directly, then importing the dispatcher — in a test harness, in the
 * operator CLI, or anywhere before `withScratchDatabase` has set `DATABASE_URL` — would pin the
 * database client to the ambient environment (plan finding F-3A-1, observed in CR-3A as
 * `SQLITE_ERROR: no such table: agents`). Separating the edge keeps the dispatcher's admission
 * and bound logic importable without that side effect.
 */

import { callProvider, type ChatTurn, type ProviderModel } from "@/lib/ai";
import type { DelegationChildDTO } from "./identity";

/** What the dispatcher hands to an executor. Nothing here is model- or client-derived. */
export interface DelegationExecutorInput {
  child: DelegationChildDTO;
  /** The child's own provider model, resolved from its `ai_models` slot (name only). */
  model: ProviderModel;
  system: string;
  turns: ChatTurn[];
  sessionId: string;
  /** Always the child: `ai_calls.actor_id` must never be the parent, caller or author. */
  actorId: number;
  actorName: string;
  workflow: "meeting" | "sdlc_report";
  promptComponents: { systemChars: number; contextChars: number; userTurnChars: number; totalChars: number };
}

/**
 * A child executor. Tests inject fakes; production uses `callProviderExecutor`.
 *
 * The return value is the child's **raw** reply. It is deliberately the only thing that comes
 * back: the dispatcher validates it with `parseDelegationFindings` before anything crosses into
 * the parent, so a fake executor cannot bypass the findings contract either.
 */
export type DelegationExecutor = (input: DelegationExecutorInput) => Promise<string>;

/**
 * The real executor: one bounded inference on the child's own model slot.
 *
 * Everything about the call is the child's — its model, its key slot (resolved to a secret
 * server-side by `provider-request`), its `actorId`/`actorName` for the `ai_calls` row, and the
 * caller's existing workflow label. The parent's rank, session, approval bearer and credentials
 * are never passed in.
 */
export const callProviderExecutor: DelegationExecutor = (input) =>
  callProvider(input.model, input.model.modelId, input.system, input.turns, input.sessionId, {
    workflow: input.workflow,
    actorId: input.actorId,
    actorName: input.actorName,
    promptComponents: input.promptComponents,
  });
