import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { authUsers } from "@/db/schema";
import { resolveAuthOperator, type IdentityAgent, type OperatorResolutionState } from "./ceo";

export interface StoredOperatorResolution<T> {
  state: OperatorResolutionState;
  operator: T | null;
}

/** Read `auth_users.is_operator` and validate its linked owner-CEO against the fresh workspace. */
export async function getStoredOperator<T extends IdentityAgent>(
  workspace: { agents: readonly T[] },
  requiredRanks: readonly string[] = ["ceo"],
): Promise<StoredOperatorResolution<T>> {
  const rows = await db.select({
    agentId: authUsers.agentId,
    isOperator: authUsers.isOperator,
    isActive: authUsers.isActive,
  }).from(authUsers).where(eq(authUsers.isOperator, true)).limit(2);

  if (rows.length === 0) return { state: "unconfigured", operator: null };
  if (rows.length !== 1) return { state: "invalid", operator: null };
  const operator = requiredRanks.includes("ceo") ? resolveAuthOperator(workspace.agents, rows[0]) : null;
  return { state: operator ? "ready" : "invalid", operator };
}

export function operatorResolutionError(state: OperatorResolutionState, operation: string): string {
  if (state === "unconfigured") {
    return `No authenticated owner-CEO workspace operator is configured to ${operation}.`;
  }
  return `The authenticated operator is inactive or is no longer linked to the active owner-CEO; sign in again after the owner-CEO account is repaired before you ${operation}.`;
}
