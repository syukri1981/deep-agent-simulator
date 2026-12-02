import "server-only";

/**
 * Phase 3 CR-3A (issue #19): the master gate for the delegation identity & context
 * substrate.
 *
 * Same literal convention as the `SDLC_VFS_*` gates in `composite-backend.ts`: only the
 * exact string `true` enables the gate. Every other value — `1`, `True`, `TRUE`,
 * `" true "`, empty, absent — leaves it off, so a misconfigured deployment fails closed.
 * 3A ships the substrate only; no runtime path consumes it until a later approved
 * sub-CR wires a dispatcher, so flipping this flag changes no existing behaviour.
 */
export function delegationEnabled(): boolean {
  return process.env.SDLC_DELEGATION_ENABLED === "true";
}