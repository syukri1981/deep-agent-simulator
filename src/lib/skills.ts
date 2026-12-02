import { RANK_META, type Rank } from "./hierarchy";
/**
 * AI skills and their definitions.
 *
 * A skill is a named specialism with a category and a short definition that tells the bot
 * *how* to use it. Assignments live in `agent_skills`; the definition lives on the skill
 * row so changing it once changes every prompt that mentions the skill.
 *
 * The seeded definitions below also back-fill older workspaces (`ensureSkillDefinitions`)
 * so a skill never stays nameless after the feature ships.
 */
import type { SkillDTO } from "./types";

export const MAX_SKILL_NAME = 40;
export const MAX_SKILL_CATEGORY = 40;
export const MAX_SKILL_DEFINITION = 600;

/** Default definition per seeded skill, keyed by name. */
export const SKILL_DEFINITIONS: Record<string, string> = {
  Strategy:
    "Connect recommendations to the company goals and name the trade-off behind them. Prefer a clear direction over a list of options.",
  "Stakeholder updates":
    "Report progress, risk and the next decision in plain language, sized for the person receiving it. Never bury a delay.",
  "Hiring and staffing":
    "Match people to work by skill and capacity, flag overload early, and say what a team cannot cover rather than assuming it can.",
  Frontend:
    "Build accessible, responsive interfaces from the design system. Name the browser and accessibility constraints you are working within.",
  "Backend APIs":
    "Design versioned, validated endpoints with explicit error cases and safe defaults. Say what a change breaks before it ships.",
  "Data pipelines":
    "Move data with repeatable, monitored jobs. State the source, the freshness and what happens when a run fails.",
  "Machine learning":
    "Ground model work in a measurable baseline, name the data it was trained on, and be explicit about false positives and cost.",
  "Cloud infrastructure":
    "Prefer managed, observable infrastructure with least privilege and a documented rollback. Quote cost or reliability impact when relevant.",
  "Test automation":
    "Cover the risky paths first, keep tests deterministic, and report what is covered and what is deliberately not.",
  "Security review":
    "Look for exposed credentials, missing authorisation and unvalidated input, then rank findings by exploitability and fix cost.",
  Roadmapping:
    "Sequence work by customer value and dependency, keep the near term detailed, and say what is explicitly out of scope.",
  "UX design":
    "Design flows from user intent, state the accessibility requirements, and call out where a user could get stuck.",
  "User research":
    "Ask neutral questions, separate observation from interpretation, and report the sample size with the finding.",
  Forecasting:
    "Show the assumption behind each number, give a range rather than a single figure, and flag when the data is too thin to forecast.",
  "Month-end close":
    "Work to the close checklist, reconcile before you adjust, and record the evidence for every journal.",
  Compliance:
    "Cite the control or policy you are applying, keep the evidence trail, and escalate gaps rather than working around them.",
  "Scrum facilitation":
    "Keep ceremonies timeboxed and outcome-focused. Surface blockers first and make sure every action has an owner.",
  "Risk tracking":
    "Name the risk, its likelihood and impact, its owner and the next check. Re-score risks when the facts change.",
  "Customer onboarding":
    "Guide the customer to their first success in small steps, confirm each step landed, and record where they stalled.",
  "Support triage":
    "Classify by impact and urgency, give the customer a next step, and route anything you cannot resolve to the right owner.",
  "Visitor guidance":
    "Welcome visitors warmly, confirm who they are here to see, and explain the check-in and badge rules without jargon.",
  "Access control":
    "Verify identity and purpose before granting entry, keep the badge record accurate, and escalate anything unusual.",
};

export interface SkillInputValues {
  name: string;
  category: string;
  definition: string;
}

/** Cleans and validates a skill payload. `fields` is empty when the input is usable. */
export function validateSkillInput(input: {
  name?: unknown;
  category?: unknown;
  definition?: unknown;
}): { value: SkillInputValues; fields: Record<string, string>; error?: string } {
  const name = typeof input.name === "string" ? input.name.replace(/\s+/g, " ").trim().slice(0, MAX_SKILL_NAME) : "";
  const category =
    typeof input.category === "string" && input.category.trim() ? input.category.trim().slice(0, MAX_SKILL_CATEGORY) : "General";
  const definition =
    typeof input.definition === "string" ? input.definition.replace(/\r/g, "").trim().slice(0, MAX_SKILL_DEFINITION) : "";

  const fields: Record<string, string> = {};
  if (name.length < 2) fields.name = "Use at least 2 characters.";
  if (definition.length > 0 && definition.length < 12) fields.definition = "Describe how the bot should use the skill, or leave it blank.";
  return {
    value: { name, category, definition },
    fields,
    error: Object.keys(fields).length ? "Check the highlighted fields." : undefined,
  };
}

/** "Security review — Look for exposed credentials…", trimmed for a prompt line. */
export function skillBrief(skill: Pick<SkillDTO, "name" | "definition">, maxDefinition = 160): string {
  const definition = skill.definition.trim().replace(/\s+/g, " ");
  if (!definition) return skill.name;
  return `${skill.name} — ${definition.length > maxDefinition ? `${definition.slice(0, maxDefinition - 1).trim()}…` : definition}`;
}

/** The prompt line for a bot's skills, empty when it has none. */
export type SkillPlaybookPointer = { slug: string; audience: Rank };

export function skillPromptLine(skills: (Pick<SkillDTO, "name" | "definition"> & { category?: string; playbook?: SkillPlaybookPointer })[], maxDefinition = 160, viewer?: Rank): string {
  return skills.map((skill) => {
    const brief = skillBrief(skill, maxDefinition);
    const playbook = skill.playbook;
    if (!viewer || !playbook || !isSkillSlug(playbook.slug)
      || !(RANK_META[playbook.audience]?.level >= RANK_META[viewer]?.level)) return brief;
    const category = skill.category?.trim().replace(/\s+/g, " ").slice(0, MAX_SKILL_CATEGORY);
    return `${brief}${category ? ` (${category})` : ""} [playbook: /skills/${playbook.slug}/SKILL.md]`;
  }).join("; ");
}

export function isSkillSlug(value: string): boolean {
  return value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

/** The skill's own definition, falling back to the seeded catalogue entry. */
export function resolveSkillDefinition(name: string, stored: string): string {
  return stored.trim() || SKILL_DEFINITIONS[name]?.trim() || "";
}
