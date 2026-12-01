import type { OrganizationDTO } from "./types";

export function normalizeOrganizations(input: unknown, departments: string[]): OrganizationDTO[] {
  const fallbackCounts = new Map<string, number>();
  for (const department of departments) {
    const name = department.trim() || "General";
    fallbackCounts.set(name, (fallbackCounts.get(name) ?? 0) + 1);
  }
  const defaults = [...fallbackCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, requiredBots]) => ({ id: name, name, requiredBots }));
  if (!Array.isArray(input)) return defaults;

  const orgs: OrganizationDTO[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const entry of input.slice(0, 50)) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || typeof raw.name !== "string" || typeof raw.requiredBots !== "number" || !Number.isInteger(raw.requiredBots)) continue;
    const id = raw.id.trim().slice(0, 80);
    const name = raw.name.trim().slice(0, 60);
    const lower = name.toLowerCase();
    if (!id || name.length < 2 || raw.requiredBots < 0 || raw.requiredBots > 200 || ids.has(id) || names.has(lower)) continue;
    ids.add(id);
    names.add(lower);
    orgs.push({ id, name, requiredBots: raw.requiredBots });
  }
  for (const org of defaults) {
    if (!names.has(org.name.toLowerCase())) orgs.push(org);
  }
  return orgs;
}

export function validateOrganizations(input: unknown): { organizations?: OrganizationDTO[]; error?: string } {
  if (!Array.isArray(input) || input.length > 50) return { error: "Use no more than 50 organizations." };
  const organizations: OrganizationDTO[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const entry of input) {
    if (!entry || typeof entry !== "object") return { error: "One or more organizations are invalid." };
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || typeof raw.name !== "string" || typeof raw.requiredBots !== "number" || !Number.isInteger(raw.requiredBots)) {
      return { error: "One or more organizations are invalid." };
    }
    const id = raw.id.trim();
    const name = raw.name.trim();
    if (id.length < 2 || id.length > 80 || name.length < 2 || name.length > 60 || raw.requiredBots < 0 || raw.requiredBots > 200) {
      return { error: "Organization names must be 2–60 characters and required bots must be between 0 and 200." };
    }
    if (ids.has(id) || names.has(name.toLowerCase())) return { error: "Organization IDs and names must be unique." };
    ids.add(id);
    names.add(name.toLowerCase());
    organizations.push({ id, name, requiredBots: raw.requiredBots });
  }
  return { organizations };
}
