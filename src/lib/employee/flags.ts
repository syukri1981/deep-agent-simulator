/**
 * Edge-safe feature flags for the employee view. Deliberately dependency-free (no database,
 * no `server-only` import) so `src/proxy.ts` can read them if it ever needs to.
 */

/** Exact "1" enables the employee view. Anything else (including unset) fails closed. */
export const isEmployeeViewEnabled = (): boolean =>
  process.env.EMPLOYEE_VIEW_ENABLED?.trim() === "1";

/** Shown whenever the employee view is off, on every employee route and action. */
export const EMPLOYEE_VIEW_DISABLED_MESSAGE =
  "The employee view is not enabled on this workspace.";
