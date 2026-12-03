import "server-only";
import { redactMemory } from "../versioned";

/**
 * Closed error vocabulary and bounded, redacted `sdlc.async.*` telemetry sink
 * (CR-3C.2 plan §4.1 & WP-C2.3; mirrors `delegation/audit.ts` and `cost/audit.ts`).
 *
 * Telemetry lines are best-effort operational logs, never governance-ledger rows:
 * authoritative durable history lives in `agent_async_task_events`. Every string
 * value and event detail passes through `redactMemory` before emission or storage.
 */

export const ASYNC_ERROR_CODES = [
  "disabled",
  "validation",
  "conflict",
  "not_authorized",
  "paused",
  "not_claimable",
  "not_found",
  "deadline",
  "cancelled",
  "stale",
  "executor_failure",
  "unsafe_retry",
  "exhausted",
  "resumption_failed",
] as const;

export type AsyncErrorCode = (typeof ASYNC_ERROR_CODES)[number];

/** Registered event names only — anything else is dropped rather than emitted. */
export const ASYNC_AUDIT_EVENT_PATTERN = /^sdlc\.async\.[a-z0-9_]{1,48}$/;

const AUDIT_MAX_FIELDS = 12;
const AUDIT_MAX_VALUE_CHARS = 500;

export type AsyncAuditValue = string | number | boolean | null;
export type AsyncAuditFields = Record<string, AsyncAuditValue>;

type Sink = (line: string) => void;
let sink: Sink | null = null;

/** Test/QA seam: capture event lines instead of printing them. `null` restores console output. */
export function setAsyncAuditSink(next: Sink | null): void {
  sink = next;
}

/** Redacts secret-shaped patterns and caps detail text written to `agent_async_task_events`. */
export function sanitizeAsyncDetail(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  return redactMemory(raw).slice(0, AUDIT_MAX_VALUE_CHARS);
}

/**
 * Emits one bounded, redacted audit line. Unknown event names are dropped and
 * values are masked and capped. Never throws: telemetry must not alter control flow.
 */
export function emitAsyncAuditEvent(event: string, fields: AsyncAuditFields = {}): void {
  try {
    if (!ASYNC_AUDIT_EVENT_PATTERN.test(event)) return;
    const bounded: AsyncAuditFields = {};
    let seen = 0;
    for (const [key, value] of Object.entries(fields)) {
      if (seen >= AUDIT_MAX_FIELDS) break;
      seen += 1;
      bounded[key] = typeof value === "string" ? redactMemory(value).slice(0, AUDIT_MAX_VALUE_CHARS) : value;
    }
    (sink ?? ((line: string) => console.info(line)))(JSON.stringify({ event, ...bounded }));
  } catch {
    // Best-effort telemetry: a broken sink must never surface to the caller.
  }
}
