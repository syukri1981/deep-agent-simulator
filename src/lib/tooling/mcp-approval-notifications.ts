import "server-only";
import { getToolRequest } from "./persistence";

export interface PendingApprovalNotifications {
  emailSent: boolean;
  telegramSent: boolean;
}

/**
 * Best-effort delivery for any adapter that submits through the shared orchestrator.
 * The durable approval request already exists before either channel is touched.
 */
export async function notifyPendingToolApproval(requestId: string): Promise<PendingApprovalNotifications> {
  const result: PendingApprovalNotifications = { emailSent: false, telegramSent: false };
  const row = await getToolRequest(requestId).catch(() => null);
  if (!row || row.status !== "awaiting_approval") return result;

  try {
    if (!row.approvalTokenHash) {
      const { deliverToolApprovalChallenge } = await import("./approval-delivery");
      const delivery = await deliverToolApprovalChallenge({
        requestId: row.requestId,
        toolName: row.toolName,
        toolVersion: row.toolVersion,
        principalNameSnapshot: row.principalNameSnapshot,
        argumentsHash: row.argumentsHash,
        createdAt: row.createdAt,
      });
      result.emailSent = delivery.sent;
    } else {
      result.emailSent = true;
    }
  } catch {
    // The request remains resolvable from the in-app approvals page.
  }

  try {
    if (!row.telegramCallbackRefHash) {
      const { deliverToolApprovalTelegram } = await import("./telegram-delivery");
      const delivery = await deliverToolApprovalTelegram({
        requestId: row.requestId,
        toolName: row.toolName,
        toolVersion: row.toolVersion,
        principalNameSnapshot: row.principalNameSnapshot,
        argumentsHash: row.argumentsHash,
        createdAt: row.createdAt,
        approvalExpiresAt: row.approvalExpiresAt,
      });
      result.telegramSent = delivery.sent;
    } else {
      result.telegramSent = true;
    }
  } catch {
    // Telegram is optional; failure never changes the pending request.
  }

  return result;
}
