import "server-only";
import { z } from "zod";
import type { Response as UndiciResponse } from "undici";
import type { RegisteredToolEntry } from "../contracts";
import { ToolExecutionError } from "../errors";
import {
  withEgressGuard,
  type HttpEgressDependencies,
} from "../http-egress";
import {
  assertDestinationNameAllowed,
  isPrivateHttpOverrideAllowed,
  parseHttpUrl,
} from "../net-guard";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 32_768;

function validateDestination(rawUrl: string): URL {
  const destination = parseHttpUrl(rawUrl);
  assertDestinationNameAllowed(destination, {
    allowPrivate: isPrivateHttpOverrideAllowed(process.env),
  });
  return destination.url;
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

async function readBoundedText(res: UndiciResponse, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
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

function createBrowseTool(dependencies?: HttpEgressDependencies): RegisteredToolEntry {
  return {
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
        validateDestination(parsed.data.url);
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : "URL blocked." };
      }
      return { ok: true };
    },
    async execute(rawArgs: unknown) {
      const input = httpBrowseSchema.parse(rawArgs);
      const approvedUrl = validateDestination(input.url).toString();
      const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      return withEgressGuard(approvedUrl, {
        method: "GET",
        headers: {
          "user-agent": "radof-ai-ceo-browser/1.0",
          accept: "text/html,text/plain,application/json",
        },
        timeoutMs,
      }, async (res, metadata) => {
        const contentType = res.headers.get("content-type") ?? "";
        const { text, truncated } = await readBoundedText(res, MAX_RESPONSE_BYTES * 2);
        const cleanText = contentType.includes("html") ? stripHtmlToText(text) : text;
        const bounded = cleanText.slice(0, MAX_RESPONSE_BYTES);
        return {
          url: approvedUrl,
          finalUrl: metadata.finalUrl.toString(),
          redirectCount: metadata.redirectCount,
          status: res.status,
          contentType,
          text: bounded,
          truncated: truncated || cleanText.length > MAX_RESPONSE_BYTES,
        };
      }, dependencies);
    },
  };
}

const httpRequestSchema = z
  .object({
    url: z.string().trim().min(1).max(2_000),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).default("GET"),
    headers: z.record(z.string(), z.string().max(2_000)).optional(),
    body: z.string().max(32_768).optional(),
    timeoutMs: z.number().int().min(500).max(MAX_TIMEOUT_MS).optional(),
  })
  .strict();

function createRequestTool(dependencies?: HttpEgressDependencies): RegisteredToolEntry {
  return {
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
        validateDestination(parsed.data.url);
      } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : "URL blocked." };
      }
      return { ok: true };
    },
    async execute(rawArgs: unknown) {
      const input = httpRequestSchema.parse(rawArgs);
      const approvedUrl = validateDestination(input.url).toString();
      const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      return withEgressGuard(approvedUrl, {
        method: input.method,
        headers: input.headers ?? {},
        body: input.body,
        timeoutMs,
      }, async (res, metadata) => {
        const { text, truncated } = await readBoundedText(res, MAX_RESPONSE_BYTES);
        const responseHeaders: Record<string, string> = {};
        for (const [k, v] of res.headers.entries()) {
          if (k.toLowerCase() === "set-cookie") continue;
          responseHeaders[k] = v;
        }
        return {
          url: approvedUrl,
          finalUrl: metadata.finalUrl.toString(),
          redirectCount: metadata.redirectCount,
          method: input.method,
          status: res.status,
          statusText: res.statusText,
          headers: responseHeaders,
          body: text,
          truncated,
        };
      }, dependencies);
    },
  };
}

export function createHttpTools(
  dependencies?: HttpEgressDependencies,
): readonly [RegisteredToolEntry, RegisteredToolEntry] {
  return [createBrowseTool(dependencies), createRequestTool(dependencies)];
}

export const HTTP_TOOLS = createHttpTools();
export const httpBrowseTool = HTTP_TOOLS[0];
export const httpRequestTool = HTTP_TOOLS[1];
