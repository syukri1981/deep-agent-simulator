const TOKEN_SECRET_MIN_LENGTH = 32;
const reportedMissingSecrets = new Set<string>();

/**
 * Token-signing capabilities are disabled unless a stable, sufficiently long secret is
 * configured. The warning names only the setting, never the configured value.
 */
export function getTokenSecret(name: "APPROVAL_TOKEN_SECRET" | "COMMAND_TOKEN_SECRET"): string | null {
  const value = process.env[name];
  if (typeof value === "string" && value.length >= TOKEN_SECRET_MIN_LENGTH) return value;

  if (!reportedMissingSecrets.has(name)) {
    reportedMissingSecrets.add(name);
    console.warn(
      `[notifications] ${name} is missing or shorter than ${TOKEN_SECRET_MIN_LENGTH} characters; the related token capability is disabled.`,
    );
  }
  return null;
}
