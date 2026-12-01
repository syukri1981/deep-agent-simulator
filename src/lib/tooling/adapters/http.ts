import "server-only";
import { z } from "zod";
import type { RegisteredToolEntry } from "../contracts";
import { ToolExecutionError } from "../errors";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 32_768;

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
  }
  return false;
}

function validateHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ToolExecutionError("validation", "Invalid argument: url must be a valid HTTP/HTTPS URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ToolExecutionError("validation", "Invalid argument: only http and https URLs are allowed.");
  }
  if (process.env.TOOL_HTTP_ALLOW_PRIVATE !== "1" && isPrivateOrLocalHost(parsed.hostname)) {
    throw new ToolExecutionError("validation", "Private or localhost URLs are blocked by HTTP policy.");
  }
  return parsed;
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function readBoundedText(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const raw = await res.text();
  const buf = Buffer.from(raw, "utf8");
  if (buf.length <= maxBytes) {
    return { text: raw, truncated: false };
  }
  return { text: buf.subarray(0, maxBytes).toString("utf8"), truncated: true };
}

const httpBrowseSchema = z
  .object({
    url: z.string().trim().min(1).max(2_000),
    timeoutMs: z.number().int().min(500).max(MAX_TIMEOUT_MS).optional(),
  })
  .strict();

export const httpBrowseTool: RegisteredToolEntry = {
  name: "http.browse",
  version: 1,
  capability: "http",
  risk: "write",
  approval: "required",
  timeoutMs: MAX_TIMEOUT_MS,
  maxResultBytes: MAX_RESPONSE_BYTES * 2,
  description: "Fetch a web page over HTTP/HTTPS and return bounded readable text for summarization.",
  inputJsonSchema: {
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties: {
      url: { type: "string", description: "Target HTTP or HTTPS URL to browse." },
      timeoutMs: {
        type: "integer",
        minimum: 500,
        maximum: MAX_TIMEOUT_MS,
        description: "Request timeout in milliseconds (default 10000, max 20000).",
      },
    },
  },
  parseInput(raw: unknown) {
    const parsed = httpBrowseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ToolExecutionError("validation", "Invalid argument: expected { url, timeoutMs? }.");
    }
    return parsed.data;
  },
  async authorize(args) {
    if (!args) return { ok: true };
    const parsed = httpBrowseSchema.safeParse(args);
    if (!parsed.success) return { ok: false, reason: "Invalid browse arguments." };
    try {
      validateHttpUrl(parsed.data.url);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : "URL blocked." };
    }
    return { ok: true };
  },
  async execute(rawArgs: unknown) {
    const input = httpBrowseSchema.parse(rawArgs);
    const url = validateHttpUrl(input.url);
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const res = await fetch(url, {
      method: "GET",
      headers: { "user-agent": "radof-ai-ceo-browser/1.0", accept: "text/html,text/plain,application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const contentType = res.headers.get("content-type") ?? "";
    const { text, truncated } = await readBoundedText(res, MAX_RESPONSE_BYTES * 2);
    const cleanText = contentType.includes("html") ? stripHtmlToText(text) : text;
    const bounded = cleanText.slice(0, MAX_RESPONSE_BYTES);

    return {
      url: url.toString(),
      status: res.status,
      contentType,
      text: bounded,
      truncated: truncated || cleanText.length > MAX_RESPONSE_BYTES,
    };
  },
};

const httpRequestSchema = z
  .object({
    url: z.string().trim().min(1).max(2_000),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    headers: z.record(z.string(), z.string().max(2_000)).optional(),
    body: z.string().max(32_768).optional(),
    timeoutMs: z.number().int().min(500).max(MAX_TIMEOUT_MS).optional(),
  })
  .strict();

export const httpRequestTool: RegisteredToolEntry = {
  name: "http.request",
  version: 1,
  capability: "http",
  risk: "write",
  approval: "required",
  timeoutMs: MAX_TIMEOUT_MS,
  maxResultBytes: MAX_RESPONSE_BYTES * 2,
  description: "Send a bounded REST HTTP/HTTPS request and return status, headers, and body.",
  inputJsonSchema: {
    type: "object",
    additionalProperties: false,
    required: ["url"],
    properties: {
      url: { type: "string", description: "Target HTTP or HTTPS URL." },
      method: {
        type: "string",
        enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"],
        description: "HTTP method (default GET).",
      },
      headers: {
        type: "object",
        description: "Optional HTTP request headers.",
      },
      body: { type: "string", description: "Optional request body string (e.g. JSON)." },
      timeoutMs: {
        type: "integer",
        minimum: 500,
        maximum: MAX_TIMEOUT_MS,
        description: "Request timeout in milliseconds (default 10000, max 20000).",
      },
    },
  },
  parseInput(raw: unknown) {
    const parsed = httpRequestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ToolExecutionError("validation", "Invalid argument: expected { url, method?, headers?, body?, timeoutMs? }.");
    }
    return parsed.data;
  },
  async authorize(args) {
    if (!args) return { ok: true };
    const parsed = httpRequestSchema.safeParse(args);
    if (!parsed.success) return { ok: false, reason: "Invalid HTTP request arguments." };
    try {
      validateHttpUrl(parsed.data.url);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : "URL blocked." };
    }
    return { ok: true };
  },
  async execute(rawArgs: unknown) {
    const input = httpRequestSchema.parse(rawArgs);
    const url = validateHttpUrl(input.url);
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const res = await fetch(url, {
      method: input.method,
      headers: input.headers,
      body: input.method === "GET" || input.method === "HEAD" ? undefined : input.body,
      signal: AbortSignal.timeout(timeoutMs),
    });

    const { text, truncated } = await readBoundedText(res, MAX_RESPONSE_BYTES);
    const responseHeaders: Record<string, string> = {};
    for (const [k, v] of res.headers.entries()) {
      if (k.toLowerCase() === "set-cookie") continue;
      responseHeaders[k] = v;
    }

    return {
      url: url.toString(),
      method: input.method,
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
      body: text,
      truncated,
    };
  },
};

export const HTTP_TOOLS: readonly RegisteredToolEntry[] = [httpBrowseTool, httpRequestTool];
