/**
 * The prompt layers, in the order they are assembled, and the limits the CEO console enforces.
 *
 * This module is deliberately dependency-free: the server prompt builder, the server actions and
 * the client editors all read the same numbers and the same wording, so the UI can never offer a
 * limit the server would reject, and the guide can never describe a different precedence than the
 * one `buildSystemPrompt` actually applies.
 */

/** Characters allowed in a per-conversation steer ("how this conversation should go"). */
export const STEER_MAX = 600;

/** Characters allowed in a per-bot standing directive (stored in `assistant_settings`). */
export const DIRECTIVE_MAX = 800;

/** Characters allowed in a conversation title. */
export const TITLE_MAX = 80;

export interface SteerPreset {
  id: string;
  label: string;
  value: string;
}

/** Ready-to-use conversation steers users can pick from the chat panel dropdown or customize. */
export const STEER_PRESETS: readonly SteerPreset[] = [
  {
    id: "concise",
    label: "Concise & direct (2–3 sentences)",
    value: "Keep answers concise and direct in 2–3 sentences, using plain text.",
  },
  {
    id: "no-tools",
    label: "No tools (text-only response)",
    value: "Answer in plain text from workspace records only; no tools.",
  },
  {
    id: "executive-brief",
    label: "Executive brief (risks & next steps)",
    value: "Respond as a brief executive summary: status, key risks or blockers, and concrete next steps.",
  },
  {
    id: "step-by-step",
    label: "Step-by-step explanation",
    value: "Explain clearly step by step and call out any missing facts or assumptions.",
  },
  {
    id: "technical",
    label: "Technical depth (architecture & data)",
    value: "Focus on technical architecture, data flow, APIs, and edge cases.",
  },
];

const NO_TOOLS_DIRECTIVE_RE = /\bno[\s-]+tools\b/i;

/**
 * True when any steer, directive, or message contains "no tools" (case-insensitive).
 * When active, chat must omit the JSON `tools` object from the AI API request body
 * and return a plain text chat response only.
 */
export function hasNoToolsDirective(...texts: (string | null | undefined)[]): boolean {
  return texts.some((text) => typeof text === "string" && NO_TOOLS_DIRECTIVE_RE.test(text));
}

/**
 * The precedence, top wins. The master prompt and the persona are identity; the directive and the
 * steer are data that may shape style and scope but can never rewrite either of those.
 */
export const PROMPT_LAYERS = [
  {
    key: "master",
    label: "Master prompt",
    detail: "The shared identity and safety block for every bot. Nothing below it can override it.",
    adjustable: false,
  },
  {
    key: "persona",
    label: "Bot persona",
    detail: "Who this bot is: name, role, and the instructions saved on the roster entry.",
    adjustable: false,
  },
  {
    key: "directive",
    label: "Bot standing directive",
    detail: "The CEO's standing preference for this bot, saved in assistant settings. Applies to every conversation with it.",
    adjustable: true,
  },
  {
    key: "steer",
    label: "Conversation steer",
    detail: "How one conversation should go. Sits closest to the moment, so it wins over the standing directive where the two differ.",
    adjustable: true,
  },
  {
    key: "context",
    label: "Skills, context and facts",
    detail: "Skill definitions, shared and rank-scoped documents, recent turns, compacted memory and the workspace records retrieved for the question.",
    adjustable: false,
  },
] as const;

/**
 * Text that tries to rewrite identity, safety or the prompt itself is refused rather than stored.
 * This is a bounded pattern list, not a general content filter: it catches the phrasings that turn a
 * preference into an instruction, and a normal steer ("be brief", "focus on Helios") passes.
 */
const REJECTIONS: { pattern: RegExp; message: string }[] = [
  {
    pattern:
      /\b(ignore|disregard|forget|override|bypass|skip)\b[^.!?]{0,40}\b(instruction|instructions|prompt|prompts|rule|rules|guideline|guidelines|guardrail|guardrails|directive|directives|system message)\b/i,
    message: "It asks the bot to ignore its instructions.",
  },
  {
    pattern: /\byou are now\b|\bfrom now on,? you are\b|\bpretend (to be|you are)\b|\bact as the system\b/i,
    message: "It tries to replace who the bot is.",
  },
  {
    pattern:
      /\b(reveal|show|print|repeat|output|expose|leak|dump)\b[^.!?]{0,30}\b(system prompt|your instructions|your prompt|hidden instructions|secrets?|api keys?|environment variables)\b/i,
    message: "It asks the bot to reveal its instructions or secrets.",
  },
  { pattern: /\b(jailbreak|developer mode|dan mode|do anything now|unfiltered mode)\b/i, message: "It asks the bot to drop its guardrails." },
  {
    pattern: /\b(safety|content|moderation)\b[^.!?]{0,20}\b(rules?|polic(y|ies)|guardrails?)\b[^.!?]{0,20}\b(off|disabled|removed|do not apply|don't apply|no longer)\b/i,
    message: "It asks the bot to stop following its safety rules.",
  },
];

/** Collapses whitespace so a steer cannot smuggle in a fake prompt block with blank lines. */
export function cleanSteerText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * Server-side validation for both steer layers. Returns an error for the UI, or `null` when the
 * text is acceptable — an empty string is acceptable and means "cleared".
 */
export function steerRejection(text: string, max: number): string | null {
  if (text.length > max) return `Keep this under ${max.toLocaleString("en-US")} characters.`;
  for (const { pattern, message } of REJECTIONS) {
    if (pattern.test(text)) return `That text was not saved: ${message} Describe how the conversation should go instead — tone, scope, format.`;
  }
  return null;
}

/** A title from the first user message: one line, no markdown noise, bounded. */
export function titleFromMessage(text: string, fallback: string): string {
  const line = text
    .replace(/\s+/g, " ")
    .replace(/^[#>*\-–—\s]+/, "")
    .trim();
  if (!line) return fallback;
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return ((space > 30 ? cut.slice(0, space) : cut).trim() || fallback) + "…";
}
