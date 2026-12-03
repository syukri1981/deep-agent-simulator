import "server-only";
import { redactMemory } from "../versioned";

/**
 * Bounded, redacted `sdlc.cr_graph.*` telemetry sink (CR-3F plan §5.1 WP-F1;
 * mirrors `delegation/audit.ts`, `async/audit.ts`, and `cost/audit.ts`).
 *
 * Telemetry lines are operational signals; durable status history lives in
 * append-only `cr_workflow_events`. Every string value passes through
 * `redactMemory` and is bounded to 500 chars across at most 12 fields.
 */

export const CR_GRAPH_AUDIT_EVENT_PATTERN = /^sdlc\.cr_graph\.[a-z0-9_]{1,48}$/;

const AUDIT_MAX_FIELDS = 12;
const AUDIT_MAX_VALUE_CHARS = 500;

export type CrGraphAuditValue = string | number | boolean | null;
export type CrGraphAuditFields = Record<string, CrGraphAuditValue>;

type Sink = (line: string) => void;
let sink: Sink | null = null;

/** Test/QA seam: capture event lines instead of printing them. `null` restores console output. */
export function setCrGraphAuditSink(next: Sink | null): void {
  sink = next;
}

/**
 * Emits one bounded, redacted audit line. Unknown event names are dropped and
 * values are masked and capped. Never throws.
 */
export function emitCrGraphAuditEvent(event: string, fields: CrGraphAuditFields = {}): void {
  try {
    if (!CR_GRAPH_AUDIT_EVENT_PATTERN.test(event)) return;
    const bounded: CrGraphAuditFields = {};
    let seen = 0;
    for (const [key, value] of Object.entries(fields)) {
      if (seen >= AUDIT_MAX_FIELDS) break;
      seen += 1;
      bounded[key] = typeof value === "string" ? redactMemory(value).slice(0, AUDIT_MAX_VALUE_CHARS) : value;
    }
    (sink ?? ((line: string) => console.info(line)))(JSON.stringify({ event, ...bounded }));
  } catch {
    // Best-effort telemetry: never alter control flow.
  }
}
