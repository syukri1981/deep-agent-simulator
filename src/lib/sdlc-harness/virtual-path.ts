import "server-only";

const MOUNTS = ["scratch", "memories", "contexts", "artifacts", "skills", "toolspace"] as const;
export type VirtualMount = (typeof MOUNTS)[number];

const INVALID_SEGMENT = /[\\\u0000-\u001f\u007f-\u009f]|[. ]$/u;
const DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu;

/** Parse once, without URL decoding or host-filesystem resolution. */
export function parseVirtualPath(input: unknown): { mount: VirtualMount; relativePath: string } | null {
  if (typeof input !== "string" || !input.startsWith("/") || input.length > 255) return null;
  const normalized = input.normalize("NFC");
  if (normalized.length > 255) return null;
  const segments = normalized.slice(1).split("/");
  if (segments.length > 8 || segments.some((part) => {
    const lower = part.toLowerCase();
    return !part || part.length > 64 || INVALID_SEGMENT.test(part) || DEVICE.test(part)
      || lower.startsWith(".tooling-");
  })) return null;
  const [prefix, ...relative] = segments;
  const mount = MOUNTS.find((name) => name === prefix);
  return mount ? { mount, relativePath: relative.join("/") } : null;
}
