import "server-only";
import { redactMemory } from "../versioned";

/**
 * Bounded, redacted `sdlc.cost.*` audit events (plan §1.3 "audit" surface, §10.3
 * monitoring list; decision D-E10 — the delegation sink pattern, copied so the cost
 * modules add no table and change no existing trail).
 *
 * These are telemetry lines, not governance-ledger rows: the durable state is the
 * postings ledger and the 3C control row. Every value passes through the same masker
 * used for memory previews, so a secret that slips into a call site can never reach
 * the line. Call sites pass literal field names; only the values are data.
 */

/** Registered event names only — anything else is dropped rather than emitted. */
export const COST_AUDIT_EVENT_PATTERN = /^sdlc\.cost\.[a-z0-9_]{1,48}$/;

const AUDIT_MAX_FIELDS = 12;
const AUDIT_MAX_VALUE_CHARS = 500;

export type CostAuditValue = string | number | boolean | null;
export type CostAuditFields = Record<string, CostAuditValue>;

type Sink = (line: string) => void;
let sink: Sink | null = null;

/** Test/QA seam: capture event lines instead of printing them. `null` restores console output. */
export function setCostAuditSink(next: Sink | null): void {
  sink = next;
}

/**
 * Emits one bounded audit line. Unknown event names are dropped and values are redacted
 * and capped. Never throws: audit telemetry must not alter a refusal or success path.
 */
export function emitCostAuditEvent(event: string, fields: CostAuditFields = {}): void {
  try {
    if (!COST_AUDIT_EVENT_PATTERN.test(event)) return;
    const bounded: CostAuditFields = {};
    let seen = 0;
    for (const [key, value] of Object.entries(fields)) {
      if (seen >= AUDIT_MAX_FIELDS) break;
      seen += 1;
      bounded[key] = typeof value === "string" ? redactMemory(value).slice(0, AUDIT_MAX_VALUE_CHARS) : value;
    }
    (sink ?? ((line: string) => console.info(line)))(JSON.stringify({ event, ...bounded }));
  } catch {
    // Best-effort telemetry: a broken line must never surface to the caller.
  }
}
