import "server-only";

/**
 * Phase 3E cost feature flags (plan §3.5 / R4, issue #23).
 *
 * Exact-literal matching only: only the string "true" enables a gate. Both flags
 * default false, are documented in `.env.example`, and are never enabled by CR-3E
 * itself — enablement needs a separate approved operational CR. The budgets gate is
 * subordinate to the cost master (D-E6), mirroring the async flags AND-pattern.
 *
 * The default reads are literal environment reads so the env-example gate can see
 * them. Tests may pass an explicit environment object.
 */

export function modelCostEnabled(env?: NodeJS.ProcessEnv): boolean {
  if (env) return env.SDLC_MODEL_COST_ENABLED === "true";
  return process.env.SDLC_MODEL_COST_ENABLED === "true";
}

/** Effective only when the cost master is also exactly "true" (D-E6). */
export function costBudgetsEnabled(env?: NodeJS.ProcessEnv): boolean {
  if (env) return modelCostEnabled(env) && env.SDLC_COST_BUDGETS_ENABLED === "true";
  return modelCostEnabled() && process.env.SDLC_COST_BUDGETS_ENABLED === "true";
}
