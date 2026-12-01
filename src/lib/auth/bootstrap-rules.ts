export const WORKSPACE_INITIAL_PASSWORD_MIN_LENGTH = 12;
export const WORKSPACE_INITIAL_PASSWORD_MAX_LENGTH = 1024;

/** A fresh database may only be bootstrapped from an explicit server-side secret. */
export function isWorkspaceInitialPassword(value: unknown): value is string {
  return typeof value === "string" &&
    value.length >= WORKSPACE_INITIAL_PASSWORD_MIN_LENGTH &&
    value.length <= WORKSPACE_INITIAL_PASSWORD_MAX_LENGTH;
}
