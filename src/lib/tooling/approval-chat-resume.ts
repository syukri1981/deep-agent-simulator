import "server-only";
import { db } from "@/db";
import { chatMessages } from "@/db/schema";
import { getToolRequest } from "./persistence";

export interface PendingApprovalChat {
  requestId: string;
  sessionId: string;
  agentId: number;
}

const globalStore = globalThis as typeof globalThis & {
  __radofPendingApprovalChats?: Map<string, PendingApprovalChat>;
};

function getStore(): Map<string, PendingApprovalChat> {
  if (!globalStore.__radofPendingApprovalChats) {
    globalStore.__radofPendingApprovalChats = new Map();
  }
  return globalStore.__radofPendingApprovalChats;
}

export function registerPendingApprovalChat(entry: PendingApprovalChat): void {
  getStore().set(entry.requestId, entry);
}

function formatResultForChat(
  toolName: string,
  status: string,
  resultJson: unknown,
  errorDetail: string | null,
): string {
  if (status !== "succeeded" || resultJson == null) {
    return `Approved \`${toolName}\` finished with status \`${status}\`${errorDetail ? `: ${errorDetail}` : "."}`;
  }

  let parsed: Record<string, unknown> | null = null;
  if (typeof resultJson === "string") {
    try {
      parsed = JSON.parse(resultJson) as Record<string, unknown>;
    } catch {
      return `Approved \`${toolName}\` succeeded:\n\n${resultJson.slice(0, 1500)}`;
    }
  } else if (typeof resultJson === "object" && !Array.isArray(resultJson)) {
    parsed = resultJson as Record<string, unknown>;
  }

  if (parsed && typeof parsed.stdout === "string") {
    const out = parsed.stdout.trim() || "(no stdout)";
    const err = typeof parsed.stderr === "string" && parsed.stderr.trim() ? `\n\nstderr:\n${parsed.stderr.trim().slice(0, 500)}` : "";
    return `Approved \`${toolName}\` completed (exit ${parsed.exitCode ?? 0}):\n\n\`\`\`\n${out.slice(0, 2000)}\n\`\`\`${err}`;
  }

  if (parsed && typeof parsed.url === "string" && typeof parsed.artifactId === "string") {
    return `Approved \`${toolName}\` generated artifact: ${parsed.url}`;
  }

  if (parsed && typeof parsed.text === "string") {
    return `Approved \`${toolName}\` (${parsed.status ?? "ok"}):\n\n${parsed.text.slice(0, 2000)}`;
  }

  if (parsed && typeof parsed.body === "string") {
    return `Approved \`${toolName}\` (HTTP ${parsed.status ?? "ok"}):\n\n\`\`\`\n${parsed.body.slice(0, 2000)}\n\`\`\``;
  }

  return `Approved \`${toolName}\` succeeded:\n\n\`\`\`json\n${JSON.stringify(parsed, null, 2).slice(0, 2000)}\n\`\`\``;
}

export async function resumeApprovalInChat(requestId: string): Promise<boolean> {
  const entry = getStore().get(requestId);
  if (!entry) return false;
  getStore().delete(requestId);

  const row = await getToolRequest(requestId).catch(() => null);
  if (!row) return false;

  const content = formatResultForChat(row.toolName, row.status, row.resultJson, row.errorDetail);
  await db.insert(chatMessages).values({
    sessionId: entry.sessionId,
    agentId: entry.agentId,
    role: "assistant",
    content,
    source: "local",
    sourceLabel: "Tool approval result",
  });
  return true;
}
