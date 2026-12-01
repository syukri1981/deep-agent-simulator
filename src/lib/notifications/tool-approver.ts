/**
 * The configured tool-approval recipients.
 *
 * Dependency-free on purpose: the approval-link module, the email adapter and the delivery
 * module all need the same list, and two of the three must be testable without a database or a
 * secret. `TOOL_APPROVER_EMAILS` is a comma/semicolon/space separated list of addresses; anything
 * that is not an address is dropped, and an empty list means approvals are refused rather than
 * defaulted to somebody.
 */
export function parseApproverEmails(raw: string | undefined): string[] {
  const seen = new Set<string>();
  for (const part of (raw ?? "").split(/[,;\s]+/)) {
    const value = part.trim().toLowerCase();
    if (!value || value.length > 254) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
    seen.add(value);
  }
  return [...seen];
}

export function toolApproverEmails(): string[] {
  return parseApproverEmails(process.env.TOOL_APPROVER_EMAILS);
}

export function isConfiguredToolApprover(email: unknown): boolean {
  if (typeof email !== "string") return false;
  const value = email.trim().toLowerCase();
  return Boolean(value) && toolApproverEmails().includes(value);
}
