import { resolveCeo } from "./auth/ceo.ts";

export const ENTERPRISE_SCOPES = ["clean_projects", "clean_enterprise"] as const;
export type EnterpriseScope = (typeof ENTERPRISE_SCOPES)[number];
export const CLEAN_CONFIRM_PHRASE = "CLEAN START";

export function cleanStartHasWork(scope: EnterpriseScope, activeProjects: number, retireableStaff: number): boolean {
  return Number.isInteger(activeProjects) && activeProjects >= 0 && Number.isInteger(retireableStaff) && retireableStaff >= 0 &&
    (activeProjects > 0 || (scope === "clean_enterprise" && retireableStaff > 0));
}

export function isOwnerCeo(actor: { isOwner?: unknown; rank?: unknown; isRetired?: unknown } | null | undefined): boolean {
  if (!actor) return false;
  return resolveCeo([actor as { isOwner: boolean; rank: string; isRetired?: boolean }]) === actor;
}

export function shouldRunDemoSeeds(mode: unknown): boolean {
  return mode !== "clean";
}

/** Pure validation shared by the server action and tests. */
export function validateCleanStartInput(input: unknown): { scope: EnterpriseScope } | null {
  if (!input || typeof input !== "object") return null;
  const value = input as { scope?: unknown; confirm?: unknown };
  if (typeof value.scope !== "string" || !ENTERPRISE_SCOPES.includes(value.scope as EnterpriseScope)) return null;
  if (typeof value.confirm !== "string" || value.confirm.trim().toUpperCase() !== CLEAN_CONFIRM_PHRASE) return null;
  return { scope: value.scope as EnterpriseScope };
}
