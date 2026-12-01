/**
 * Bounded, credential-free approval copy shared by the email and Telegram challenge deliveries.
 *
 * The same sentences describe a pending request on every channel: the tool name and version, who
 * asked, and a short summary. Arguments, file bodies, database rows and bearer values never enter
 * this module.
 */
export const TOOL_APPROVAL_SUMMARY_MAX = 120;
export const TOOL_APPROVAL_TITLE_MAX = 200;
export const TELEGRAM_APPROVAL_TEXT_MAX = 1_000;

/** A short, safe description of a pending request. Never includes arguments or a bearer. */
export function approvalSummary(toolName: string, principalName: string): string {
  const summary = `${principalName || "A bot"} requests ${toolName}.`;
  return summary.length > TOOL_APPROVAL_SUMMARY_MAX
    ? `${summary.slice(0, TOOL_APPROVAL_SUMMARY_MAX - 1)}…`
    : summary;
}

/** A bounded title for a delivery record or a Telegram message. */
export function approvalTitle(toolName: string, toolVersion: number): string {
  return `Approval required: ${toolName} v${toolVersion}`.slice(0, TOOL_APPROVAL_TITLE_MAX);
}

/** The plain-text Telegram notice. No Markdown/HTML is used, so names cannot inject formatting. */
export function telegramApprovalText(input: {
  toolName: string;
  toolVersion: number;
  principalName: string;
  expiresAt: Date;
  reviewUrl?: string;
}): string {
  const lines = [
    approvalTitle(input.toolName, input.toolVersion),
    `Requested by: ${input.principalName || "A bot"}`,
    `Expires: ${input.expiresAt.toISOString()}`,
    "",
    "Nothing runs until you press a button. Approve only if you expected this request.",
    input.reviewUrl ? `Review in RADOF-Ai: ${input.reviewUrl}` : "Review it on the Tool approvals page in RADOF-Ai.",
  ];
  return lines.join("\n").slice(0, TELEGRAM_APPROVAL_TEXT_MAX);
}
