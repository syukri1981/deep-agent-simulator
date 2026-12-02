import "server-only";

export const SIDECAR_CONTRACT_VERSION = "sidecar.v1";
export const SIDECAR_SERVICE_NAME = "deepagent-sidecar";
export const SIDECAR_SERVICE_VERSION = "0.1.0";

const KEY_ID = /^[a-z0-9_-]{1,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface SidecarClientConfig {
  baseUrl: URL;
  timeoutMs: number;
  keyring: Map<string, Buffer>;
  activeKeyId: string;
}

export type SidecarConfigResult =
  | { ok: true; config: SidecarClientConfig }
  | { ok: false; reason: "disabled" | "invalid_config"; message: string };

/** Canonical literal gate: only the exact string "true" enables the client. */
export function isDeepAgentSidecarEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEEPAGENT_SIDECAR_ENABLED === "true";
}

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === "") return fallback;
  if (!/^-?[0-9]{1,10}$/.test(raw)) throw new Error("invalid integer");
  const parsed = Number(raw);
  return Math.max(min, Math.min(max, parsed));
}

export function parseSidecarKeyring(raw: string): Map<string, Buffer> {
  const keyring = new Map<string, Buffer>();
  if (raw === "") return keyring;
  for (const entry of raw.split(",")) {
    const firstColon = entry.indexOf(":");
    if (firstColon <= 0 || firstColon !== entry.lastIndexOf(":")) throw new Error("invalid keyring entry");
    const keyId = entry.slice(0, firstColon);
    const encoded = entry.slice(firstColon + 1);
    if (!KEY_ID.test(keyId) || !BASE64URL.test(encoded) || keyring.has(keyId)) {
      throw new Error("invalid keyring entry");
    }
    const secret = Buffer.from(encoded, "base64url");
    if (secret.length < 32) throw new Error("weak keyring secret");
    keyring.set(keyId, secret);
  }
  return keyring;
}

function parseBaseUrl(env: NodeJS.ProcessEnv): URL {
  const raw = env.DEEPAGENT_SIDECAR_URL?.trim() || "http://deepagent-sidecar:8080";
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("invalid protocol");
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("invalid origin");
  }
  if (env.NODE_ENV === "production" && url.hostname !== "deepagent-sidecar") {
    throw new Error("unexpected production sidecar host");
  }
  return url;
}

export function loadSidecarClientConfig(env: NodeJS.ProcessEnv = process.env): SidecarConfigResult {
  if (!isDeepAgentSidecarEnabled(env)) {
    return { ok: false, reason: "disabled", message: "The DeepAgent sidecar is disabled." };
  }
  try {
    const keyring = parseSidecarKeyring(env.DEEPAGENT_SIDECAR_AUTH_KEYRING ?? "");
    const activeKeyId = env.DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID ?? "";
    if (keyring.size === 0 || !keyring.has(activeKeyId)) throw new Error("active key missing");
    return {
      ok: true,
      config: {
        baseUrl: parseBaseUrl(env),
        timeoutMs: boundedInt(env.DEEPAGENT_SIDECAR_TIMEOUT_MS, 2_000, 100, 5_000),
        keyring,
        activeKeyId,
      },
    };
  } catch {
    return {
      ok: false,
      reason: "invalid_config",
      message: "The DeepAgent sidecar configuration is invalid.",
    };
  }
}