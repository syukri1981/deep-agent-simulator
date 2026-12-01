import type { RegisteredToolEntry, ToolSource } from "./contracts";

export type ToolTrustTier = "standard" | "operator_direct";

export interface ToolPrincipal {
  agentId: number | null;
  source: ToolSource;
  trustTier?: ToolTrustTier;
}

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
}

function capabilityEnabled(capability: string): boolean {
  if (capability === "files") return process.env.TOOL_FILES_ENABLED === "1";
  if (capability === "database") return process.env.TOOL_DATABASE_ENABLED === "1";
  if (capability === "cli") return process.env.TOOL_CLI_ENABLED === "1";
  if (capability === "http") return process.env.TOOL_HTTP_ENABLED === "1";
  if (capability === "media") return process.env.TOOL_MEDIA_ENABLED === "1";
  return false;
}

/**
 * Policy table: the harness flag denies every request; capability flags gate their
 * registered tools; reads run without approval; every write/destructive action requires
 * an operator decision unless the principal is `operator_direct` (owner-CEO or CTO chat,
 * which enforces its own ephemeral challenge-token gate).
 */
export function decide(
  tool: RegisteredToolEntry | undefined,
  principal: ToolPrincipal,
  _args: unknown,
): PolicyDecision {
  if (process.env.TOOL_HARNESS_ENABLED !== "1") {
    return { allowed: false, requiresApproval: false, reason: "Tool harness disabled." };
  }
  if (!tool) return { allowed: false, requiresApproval: false, reason: "Tool not found." };
  if (!capabilityEnabled(tool.capability)) {
    const label =
      tool.capability === "files"
        ? "File"
        : tool.capability === "database"
          ? "Database"
          : tool.capability === "cli"
            ? "CLI"
            : tool.capability === "http"
              ? "HTTP"
              : "Tool";
    return { allowed: false, requiresApproval: false, reason: `${label} capability disabled.` };
  }
  if (tool.risk === "read") {
    return { allowed: true, requiresApproval: false, reason: "Read capability granted." };
  }
  if (principal.trustTier === "operator_direct") {
    return {
      allowed: true,
      requiresApproval: false,
      reason: "Operator-direct CEO chat granted (subject to challenge-token gate).",
    };
  }
  return { allowed: true, requiresApproval: true, reason: "Mutation requires operator approval." };
}

export function isKnownToolSource(value: unknown): value is ToolSource {
  return value === "ai" || value === "mcp" || value === "email" || value === "telegram" || value === "system";
}
