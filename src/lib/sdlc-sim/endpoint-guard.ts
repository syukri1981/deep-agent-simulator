/**
 * Allow-list for the simulator's optional live endpoint.
 *
 * The proxy route exists so the browser can talk to Gemini without CORS or key exposure.
 * It deliberately refuses to act as an SSRF primitive: only Google Generative Language
 * hosts over HTTPS are permitted, private/link-local targets are rejected, and the base path
 * is normalised so `.../v1beta/models/x:generateContent` cannot be smuggled in a suffix.
 */

const ALLOWED_HOSTS = new Set([
  "generativelanguage.googleapis.com",
]);

/** Only a bare API version root is accepted; resource suffixes belong to the proxy. */
const ALLOWED_PATH = /^\/(v1|v1alpha|v1beta)$/i;

export type EndpointGuardResult = { ok: true; normalizedBase: string } | { ok: false; reason: string };

export function guardSdlcEndpoint(rawBaseUrl: string): EndpointGuardResult {
  let url: URL;
  try {
    url = new URL(rawBaseUrl.trim());
  } catch {
    return { ok: false, reason: "Base URL must be an absolute https URL." };
  }

  if (url.protocol !== "https:") return { ok: false, reason: "Only https endpoints are allowed." };
  if (url.username || url.password) return { ok: false, reason: "Credentials must not be embedded in the URL." };
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    return {
      ok: false,
      reason: `Host "${url.hostname}" is not an allowed Gemini endpoint. Use https://generativelanguage.googleapis.com/v1beta.`,
    };
  }

  const trimmedPath = url.pathname.replace(/\/+$/, "") || "/v1beta";
  if (!ALLOWED_PATH.test(trimmedPath)) {
    return { ok: false, reason: "Path must be a Gemini API version root, e.g. /v1beta." };
  }
  if (url.search || url.hash) return { ok: false, reason: "Query strings and fragments are not allowed on the base URL." };

  return { ok: true, normalizedBase: `https://${url.hostname.toLowerCase()}${trimmedPath}` };
}
