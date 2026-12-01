import type { ToolRisk, ToolSource } from "./contracts.ts";
import { TOOL_TERMINAL_STATUSES } from "./contracts.ts";
import type { ToolPrincipal } from "./policy.ts";

/**
 * Browser-safe vocabulary for the M2 tool loop. Nothing here reaches a database, a provider or
 * a secret: the console and the guide read the same sentences the server enforces, so the
 * documentation cannot drift from the behaviour.
 */

/** Hard budgets per chat turn. Exceeding one ends the turn safely with a readable message. */
export const MAX_PROVIDER_ROUNDS = 10;
export const MAX_TOOL_CALLS_PER_TURN = 10;
export const MAX_TOOL_RESULT_BYTES = 50_000;
export const MAX_BUDGET_MESSAGE_LENGTH = 300;

/**
 * One switch per capability. Every flag defaults to off; a flag that is not exactly "1" is off.
 * `aiToolCalls` is a second gate on top of the harness flag, so the harness can be live for
 * approvals without being advertised to any model.
 */
export interface ToolHarnessFlags {
  harness: boolean;
  aiToolCalls: boolean;
  files: boolean;
  database: boolean;
}

function on(value: string | undefined): boolean {
  return value === "1";
}

export function toolHarnessFlags(env: Record<string, string | undefined>): ToolHarnessFlags {
  return {
    harness: on(env.TOOL_HARNESS_ENABLED),
    aiToolCalls: on(env.AI_TOOL_CALLS_ENABLED),
    files: on(env.TOOL_FILES_ENABLED),
    database: on(env.TOOL_DATABASE_ENABLED),
  };
}

/** Readable flag state for the approvals page and the guide. No values, only on/off. */
export interface ToolHarnessFlagLine {
  label: string;
  on: boolean;
}

export function toolHarnessFlagLines(env: Record<string, string | undefined>): ToolHarnessFlagLine[] {
  const flags = toolHarnessFlags(env);
  // Read once into a local so the check reads as a length test, never as a fallback value.
  const approvalSecret = env.APPROVAL_TOKEN_SECRET;
  const telegramSecret = env.TELEGRAM_WEBHOOK_SECRET;
  return [
    { label: "Tool harness (TOOL_HARNESS_ENABLED)", on: flags.harness },
    { label: "AI tool calling (AI_TOOL_CALLS_ENABLED)", on: flags.aiToolCalls },
    { label: "File capability (TOOL_FILES_ENABLED)", on: flags.files },
    { label: "Database capability (TOOL_DATABASE_ENABLED)", on: flags.database },
    { label: "Approval links (APPROVAL_TOKEN_SECRET)", on: typeof approvalSecret === "string" && approvalSecret.length >= 32 },
    { label: "Approver recipients (TOOL_APPROVER_EMAILS)", on: (env.TOOL_APPROVER_EMAILS ?? "").trim().length > 0 },
    { label: "Email channel (EMAIL_ENABLED + SMTP host)", on: (env.EMAIL_ENABLED === "1" || env.EMAIL_ENABLED === "true" || env.EMAIL_ENABLED === "yes") && (env.EMAIL_SMTP_HOST ?? "").trim().length > 0 },
    { label: "Telegram channel (TELEGRAM_ENABLED + bot token)", on: env.TELEGRAM_ENABLED === "1" && (env.TELEGRAM_BOT_TOKEN ?? "").trim().length > 0 },
    { label: "Telegram approver ids (TOOL_APPROVER_TELEGRAM_IDS)", on: (env.TOOL_APPROVER_TELEGRAM_IDS ?? "").trim().length > 0 },
    { label: "Telegram webhook secret (TELEGRAM_WEBHOOK_SECRET)", on: typeof telegramSecret === "string" && telegramSecret.length >= 32 },
  ];
}

/** The sentence a chat turn returns when a tool needed a human. */
export function pendingApprovalNotice(summary: string, requestId: string, delivered: boolean): string {
  const text = delivered
    ? `${summary} An approval notice is on its way to the workspace operator; nothing runs until it is approved on the tool approvals page.`
    : `${summary} The operator must open Tool approvals in RADOF-Ai to approve it; no approval notice could be sent.`;
  const reference = ` Request ${requestId}.`;
  return `${text}${reference}`.slice(0, MAX_BUDGET_MESSAGE_LENGTH);
}

/** The sentence a chat turn returns when a budget is exhausted. */
export function budgetExceededNotice(kind: "rounds" | "calls"): string {
  return kind === "rounds"
    ? `Tool budget exceeded — at most ${MAX_PROVIDER_ROUNDS} provider rounds are allowed per message. Ask a narrower question.`
    : `Tool budget exceeded — at most ${MAX_TOOL_CALLS_PER_TURN} tool calls are allowed per message. Ask a narrower question.`;
}

export type ToolLoopOutcomeStatus =
  | "succeeded"
  | "failed"
  | "awaiting_approval"
  | "denied"
  | "rejected"
  | "expired"
  | "pending"
  | "skipped";

/** One tool call as the chat turn saw it. Arguments and results are never included. */
export interface ToolLoopOutcome {
  name: string;
  status: ToolLoopOutcomeStatus;
  requestId?: string;
  /** Bounded error text safe to show the user (≤300 characters). */
  error?: string;
  /** True when the email approval notice actually reached a configured approver's inbox. */
  approvalEmailSent?: boolean;
  /** True when the Telegram approval notice actually reached a configured approver's chat. */
  approvalTelegramSent?: boolean;
}

/** One-line summary for the chat response and the approval notice. */
export function describeToolOutcomes(outcomes: ToolLoopOutcome[]): string {
  if (!outcomes.length) return "";
  const ran = outcomes.filter((o) => o.status === "succeeded");
  const pending = outcomes.filter((o) => o.status === "awaiting_approval" || o.status === "pending");
  const failed = outcomes.filter((o) => o.status === "failed" || o.status === "denied" || o.status === "rejected" || o.status === "expired");
  const parts: string[] = [];
  if (ran.length) parts.push(`${ran.length} tool ${ran.length === 1 ? "call ran" : "calls ran"}`);
  if (pending.length) parts.push(`${pending.length} awaiting the operator`);
  if (failed.length) parts.push(`${failed.length} refused`);
  return parts.join(", ");
}

export function isTerminalOutcome(status: ToolLoopOutcomeStatus): boolean {
  return (TOOL_TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** Which capability a tool belongs to, for the flag lines in the guide. */
export function riskPhrase(risk: ToolRisk): string {
  if (risk === "read") return "reads without approval";
  if (risk === "write") return "writes only after a human approval";
  return "destructive actions are not registered";
}

export type { ToolPrincipal, ToolSource };
