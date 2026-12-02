/**
 * Phase 3 CR-3B (issue #20), WP-B2: compose a meeting transcript from bounded child findings.
 *
 * Pure composition, like `reports.ts`: no `@/db`, no `next/cache`, no server action. The caller
 * (`conveneMeeting`) owns the only write, so a transcript built here can never appear in the
 * database on its own.
 *
 * Two rules this module exists to enforce:
 *
 * - **Only the DB-resolved child may speak.** Every line's `agentId`, `name` and `rank` come from
 *   the child DTO the dispatcher resolved from `agents ⋈ project_members`, never from model
 *   text. A finding that writes `Name: Someone Else` cannot add a participant, and the legacy
 *   `parseTranscript` name-matching rule is not relied on at all (T-7).
 * - **No fabricated answers.** A child that timed out, errored or returned nothing contributes a
 *   line that says so, or no line at all — never an invented opinion.
 */

import type { MeetingLine } from "@/lib/types";
import type { Rank } from "@/lib/hierarchy";
import type { DelegationChildOutcome } from "./dispatch";

/** Fixed, honest label for a multi-child transcript. Never a single model's name (plan D-B5). */
export const FANOUT_MEETING_LABEL = "Sub-agent panel";

/** One line stays readable in the org-chart view; the legacy `short()` cap is 320. */
export const FANOUT_MEETING_LINE_MAX_CHARS = 320;
export const FANOUT_MEETING_MAX_LINES = 9;

const oneLine = (text: string, max = FANOUT_MEETING_LINE_MAX_CHARS): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

export interface FanoutTranscriptInput {
  kind: "discussion" | "summon" | "smallTalk";
  /** The agenda, already validated by `validateAgenda`. Rendered as data only. */
  agenda: string;
  /** e.g. "the scrum room" — the caller's phrase, already resolved. */
  placeLabel: string;
  caller: { agentId: number; name: string; rank: Rank };
  /** Admitted child outcomes, in admission order. */
  children: readonly DelegationChildOutcome[];
}

export interface FanoutTranscriptResult {
  transcript: MeetingLine[];
  source: "model" | "local";
  sourceLabel: string;
}

/**
 * Builds the transcript. Returns `null` when no child produced a validated finding, which is the
 * caller's signal to keep the deterministic `localDiscussion` transcript (plan D-B4: zero
 * survivors ⇒ the legacy local artifact, never a half-model transcript).
 */
export function composeFanoutTranscript(input: FanoutTranscriptInput): FanoutTranscriptResult | null {
  const withFindings = input.children.filter(
    (child) => child.code === "completed" && child.findings !== null && child.findings.findings.length > 0,
  );
  if (!withFindings.length) return null;

  const verb =
    input.kind === "summon"
      ? "called this urgent meeting"
      : input.kind === "smallTalk"
        ? "asked you over for a quick chat"
        : "convened this discussion";
  // The opening line is derived from records, not from any model: caller identity is the
  // DB-resolved operator, and the topic is the validated agenda.
  const lines: MeetingLine[] = [
    {
      agentId: input.caller.agentId,
      name: input.caller.name,
      rank: input.caller.rank,
      text: oneLine(`${input.caller.name} ${verb} in ${input.placeLabel}. Topic: ${input.agenda}`),
    },
  ];

  for (const child of withFindings.slice(0, FANOUT_MEETING_MAX_LINES - 1)) {
    // Identity comes from the DB-resolved DTO; the model only supplies the words.
    const lead = child.findings!.findings[0].summary;
    const support = child.findings!.findings
      .slice(1, 3)
      .map((finding) => finding.summary)
      .filter(Boolean);
    const risks = child.findings!.risks.slice(0, 1).map((risk) => `Risk: ${risk.description}`);
    const text = [lead, ...support, ...risks].join("; ");
    lines.push({ agentId: child.childAgentId, name: child.name, rank: child.rank, text: oneLine(text) });
  }

  // A failed child is disclosed to the room rather than silently omitted, so a reader can tell
  // "said nothing" from "was never asked". It contributes no words of its own.
  for (const child of input.children) {
    if (withFindings.some((done) => done.childAgentId === child.childAgentId)) continue;
    if (lines.length >= FANOUT_MEETING_MAX_LINES) break;
    lines.push({
      agentId: child.childAgentId,
      name: child.name,
      rank: child.rank,
      text: oneLine(`(no usable contribution: ${child.code.replace(/_/g, " ")})`),
    });
  }

  return { transcript: lines, source: "model", sourceLabel: FANOUT_MEETING_LABEL };
}
