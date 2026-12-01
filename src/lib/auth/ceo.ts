/** The shared workspace login may act only through its linked owner-CEO. */
export const OPERATOR_ALLOWED_RANKS = ["ceo"] as const;

export type OperatorResolutionState = "ready" | "unconfigured" | "invalid";

export interface OwnerCeoCandidate {
  rank: string;
  isOwner: boolean;
  /** Retired rows are normally omitted from Workspace, but callers may supply them. */
  isRetired?: boolean;
}

export interface IdentityAgent extends OwnerCeoCandidate {
  id: number;
}

export interface AuthOperatorAccount {
  agentId: number | null;
  isOperator: boolean;
  isActive: boolean;
}

/**
 * The owner-CEO rule is dependency-free so server authorization can be unit-tested.
 * The account flag is authoritative; the legacy M1 setting is never read here.
 */
export function resolveAuthOperator<T extends IdentityAgent>(
  agents: readonly T[],
  account: AuthOperatorAccount | null | undefined,
): T | null {
  if (!account?.isOperator || !account.isActive || !Number.isSafeInteger(account.agentId)) return null;
  const linked = agents.find((agent) => agent.id === account.agentId);
  if (!linked || linked.isRetired === true || linked.isOwner !== true || linked.rank !== "ceo") return null;
  return linked;
}

/** The owner-CEO bot is the sole valid linked identity for the shared operator account. */
export function resolveCeo<T extends OwnerCeoCandidate>(agents: readonly T[]): T | null {
  return agents.find((agent) => agent.isRetired !== true && agent.isOwner === true && agent.rank === "ceo") ?? null;
}

/**
 * Strict parser used only to detect disagreement while importing M1's transitional row.
 * Authorization and all later identity reads use `auth_users.is_operator` instead.
 */
export function parseOperatorIdentity(value: unknown): { agentId: number } | null {
  let decoded = value;
  if (typeof decoded === "string") {
    try {
      decoded = JSON.parse(decoded) as unknown;
    } catch {
      return null;
    }
  }

  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return null;
  const record = decoded as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, "agentId")) return null;
  const agentId = record.agentId;
  return typeof agentId === "number" && Number.isSafeInteger(agentId) && agentId > 0 ? { agentId } : null;
}
