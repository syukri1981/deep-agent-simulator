/**
 * The pages a bot reply may offer as a chat button. This catalogue is code-owned: a model may
 * name one of these paths in its reply, but it never supplies the label, the target or a handler.
 * It is deliberately separate from `OFFICE_OBJECT_HREFS` — a floor-plan screen and a chat chip are
 * different surfaces with different allowlists, and neither may widen the other by accident.
 */
export interface ChatActionLink {
  href: string;
  label: string;
  hint: string;
}

export const CHAT_ACTIONS: readonly ChatActionLink[] = [
  { href: "/dashboard", label: "Project dashboard", hint: "portfolio, phases and stand-ups" },
  { href: "/management", label: "Management dashboard", hint: "Gantt, Scrum and Kanban views" },
  { href: "/finance", label: "Finance", hint: "budgets, ledgers and the money forecast" },
  { href: "/notifications", label: "Notifications", hint: "the bot inbox" },
  { href: "/chats", label: "Conversations", hint: "saved chats with the bots" },
  { href: "/skills", label: "Skills library", hint: "skill definitions and assignments" },
  { href: "/contexts", label: "Context documents", hint: "shared and rank-scoped notes" },
  { href: "/organization", label: "Organization chart", hint: "ranks, reporting lines and meetings" },
  { href: "/visitors", label: "Visitor log", hint: "check-ins and guest passes" },
  { href: "/tool-approvals", label: "Tool approvals", hint: "pending harness requests" },
  { href: "/audit", label: "Audit log", hint: "the read-only activity trail" },
  { href: "/guide", label: "Feature guide", hint: "how the workspace works" },
];

/** At most this many navigation chips may be rendered from one reply. */
export const CHAT_ACTION_MAX = 3;

/** The only marker grammar a reply may use; anything else stays literal text. */
export const CHAT_ACTION_MARKER = "[[open:<path>]]";

export type ChatActionHref = (typeof CHAT_ACTIONS)[number]["href"];

export function isChatActionHref(value: unknown): value is ChatActionHref {
  return typeof value === "string" && CHAT_ACTIONS.some((action) => action.href === value);
}

/** The catalogue entry for an exact path, or null for anything the model invented. */
export function chatActionForHref(value: string): ChatActionLink | null {
  return CHAT_ACTIONS.find((action) => action.href === value) ?? null;
}

/** The short list embedded in the system prompt, generated from the same catalogue as the UI. */
export function chatActionPromptList(): string {
  return CHAT_ACTIONS.map((action) => `[[open:${action.href}]] = ${action.label}`).join("; ");
}
