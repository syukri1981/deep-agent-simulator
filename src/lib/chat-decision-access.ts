import "server-only";

import { resolveCeo } from "@/lib/auth/ceo";
import type { StaffAccess } from "@/lib/auth/session";
import { issueToolCsrfToken } from "@/lib/tooling/csrf";
import { toolHarnessFlags } from "@/lib/tooling/loop-contract";
import { resolveConfiguredToolApprover } from "@/lib/tooling/approvals";
import { toolApproverEmails } from "@/lib/notifications/tool-approver";
import { pendingChatDecisions } from "./chat-decision-actions";
import type { ChatDecisionContextDTO, Workspace } from "./types";

const EMPTY: ChatDecisionContextDTO = { canDecide: false, items: [], csrfToken: "" };

/**
 * The only source of chat decision authority. Reuses the harness's live owner-operator check and
 * the same CSRF token as the review page; demo mode and a bot that is not the owner-CEO get none.
 */
export async function chatDecisionContext({
  access,
  workspace,
  ownerId,
  agentId,
  sessionOwnerId,
}: {
  access: StaffAccess;
  workspace: Workspace;
  ownerId: number | null;
  agentId: number;
  sessionOwnerId: number | null | undefined;
}): Promise<ChatDecisionContextDTO> {
  if (access.mode !== "session") return EMPTY;
  const ceo = resolveCeo(workspace.agents);
  const approver = await resolveConfiguredToolApprover().catch(() => null);
  const flags = toolHarnessFlags(process.env);
  const canDecide =
    !!ceo &&
    ceo.id === ownerId &&
    sessionOwnerId === ownerId &&
    !!approver &&
    approver.id === access.session.agent.id &&
    approver.id === ceo.id &&
    flags.harness &&
    toolApproverEmails().length > 0;
  if (!canDecide) return EMPTY;

  const rows = await pendingChatDecisions(agentId, true).catch(() => []);
  return {
    canDecide: true,
    items: rows.map((row) => ({ requestId: row.requestId, toolName: row.toolName })),
    csrfToken: issueToolCsrfToken(),
  };
}
