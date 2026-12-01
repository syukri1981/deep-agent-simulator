import { resolveCeo } from "./auth/ceo.ts";

export interface EnterprisePerson {
  id: number;
  name: string;
  title: string;
  rank: string;
  department: string;
  isOwner: boolean;
}

export interface EnterpriseUnit {
  name: string;
  requiredBots: number;
}

export const ENTERPRISE_RANK_LABEL: Record<string, string> = {
  ceo: "CEO", cfo: "CFO", cto: "CTO", coo: "COO", director: "Director", vp: "Vice President",
  gm: "General Manager", manager: "Manager", officer: "Officer", staff: "Staff",
};

export function currentCeoAgent<T extends EnterprisePerson>(agents: T[]): T | null {
  return resolveCeo(agents);
}

/** Deterministic local answer for CEO questions; returns null for unrelated questions. */
export function answerCeoQuestion(question: string, agents: EnterprisePerson[]): string | null {
  const q = question.toLowerCase();
  if (!/\bwho\b.*\b(ceo|chief executive|owner)\b|\b(ceo|chief executive|owner)\b.*\b(who|name)\b/.test(q)) return null;
  const ceo = currentCeoAgent(agents);
  return ceo
    ? `The current CEO is ${ceo.name}, ${ceo.title}${ceo.department ? ` in ${ceo.department}` : ""}. This comes from the active owner bot's workspace record.`
    : "I can’t identify a current CEO: no active bot is recorded as both workspace owner and CEO rank.";
}

export function formatEnterpriseOrganizationContext(
  agents: EnterprisePerson[],
  organizations: EnterpriseUnit[],
  managerNames: Map<number, string | null>,
): string {
  const ceo = currentCeoAgent(agents);
  const staff = [...agents]
    .sort((a, b) => (rankLevel(a.rank) - rankLevel(b.rank)) || a.name.localeCompare(b.name))
    .map((agent) => {
      const manager = managerNames.get(agent.id) ?? null;
      const department = agent.department ? ` · Department: ${agent.department}` : "";
      const reportsTo = agent.isOwner ? " · reports to nobody (owner)" : manager ? ` · reports to ${manager}` : " · no manager assigned";
      return `- ${agent.name} — ${agent.title} (${ENTERPRISE_RANK_LABEL[agent.rank] ?? agent.rank})${department}${reportsTo}`;
    });
  const units = organizations.length
    ? organizations.map((organization) => `- ${organization.name}: planned headcount ${organization.requiredBots}`).join("\n")
    : "_No organization units are configured._";
  return [
    "## Enterprise organization (authoritative live workspace records)",
    ceo
      ? `Current CEO: ${ceo.name}, ${ceo.title}${ceo.department ? `, ${ceo.department}` : ""}. This is the active bot whose workspace record is both owner and rank CEO.`
      : "Current CEO: no active owner at CEO rank is recorded; do not guess a name.",
    `Active roster (${agents.length}):\n${staff.join("\n") || "- No active staff are recorded."}`,
    `Organization units (planned headcount, not actual roster count):\n${units}`,
  ].join("\n\n");
}

function rankLevel(rank: string): number {
  const order = ["ceo", "cfo", "cto", "coo", "director", "vp", "gm", "manager", "officer", "staff"];
  const index = order.indexOf(rank);
  return index < 0 ? order.length : index;
}
