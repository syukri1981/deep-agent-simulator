import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { RegisteredToolEntry } from "../contracts";
import { ToolExecutionError } from "../errors";

const DEFAULT_ARTIFACTS_DIR = path.resolve(process.cwd(), "toolspace-dev", "artifacts");

export function getArtifactsDir(): string {
  const custom = process.env.TOOL_MEDIA_ARTIFACTS_DIR?.trim();
  return custom ? path.resolve(custom) : DEFAULT_ARTIFACTS_DIR;
}

async function saveArtifact(ext: string, data: Buffer | string): Promise<{
  artifactId: string;
  url: string;
  downloadUrl: string;
}> {
  const dir = getArtifactsDir();
  await mkdir(dir, { recursive: true });
  const artifactId = `${randomUUID().replace(/-/g, "").slice(0, 16)}.${ext}`;
  const target = path.join(dir, artifactId);
  await writeFile(target, data);
  return {
    artifactId,
    url: `/api/tools/artifacts/${artifactId}`,
    downloadUrl: `/api/tools/artifacts/${artifactId}?download=1`,
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const renderChartSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    type: z.enum(["bar", "line"]).default("bar"),
    labels: z.array(z.string().trim().min(1).max(40)).min(1).max(24),
    values: z.array(z.number().finite()).min(1).max(24),
  })
  .strict()
  .refine((d) => d.labels.length === d.values.length, {
    message: "labels and values must have the same length.",
  });

export const mediaRenderChartTool: RegisteredToolEntry = {
  name: "media.render_chart",
  version: 1,
  capability: "media",
  risk: "write",
  approval: "required",
  timeoutMs: 10_000,
  maxResultBytes: 16_384,
  description:
    "Render a deterministic, data-accurate SVG bar or line chart and return its display and download URLs.",
  inputJsonSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "labels", "values"],
    properties: {
      title: { type: "string", description: "Chart title." },
      type: { type: "string", enum: ["bar", "line"], description: "Chart type (bar or line)." },
      labels: { type: "array", items: { type: "string" }, description: "X-axis category labels." },
      values: { type: "array", items: { type: "number" }, description: "Numeric values matching labels." },
    },
  },
  parseInput(raw: unknown) {
    const parsed = renderChartSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ToolExecutionError("validation", "Invalid argument: expected { title, type?, labels, values }.");
    }
    return parsed.data;
  },
  async authorize(args) {
    if (!args) return { ok: true };
    const parsed = renderChartSchema.safeParse(args);
    if (!parsed.success) return { ok: false, reason: "Invalid chart arguments." };
    return { ok: true };
  },
  async execute(rawArgs: unknown) {
    const input = renderChartSchema.parse(rawArgs);
    const width = 720;
    const height = 400;
    const padL = 64;
    const padR = 32;
    const padT = 56;
    const padB = 64;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxVal = Math.max(1, ...input.values);
    const minVal = Math.min(0, ...input.values);
    const span = maxVal - minVal || 1;
    const n = input.values.length;

    const elements: string[] = [];
    elements.push(`<rect width="${width}" height="${height}" fill="#0f172a" rx="12"/>`);
    elements.push(
      `<text x="${width / 2}" y="32" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="18" font-weight="600">${escapeXml(input.title)}</text>`,
    );
    elements.push(
      `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="#475569" stroke-width="1.5"/>`,
    );
    elements.push(
      `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#475569" stroke-width="1.5"/>`,
    );

    if (input.type === "bar") {
      const slot = plotW / n;
      const barW = Math.max(12, slot * 0.6);
      input.values.forEach((v, i) => {
        const barH = ((v - minVal) / span) * plotH;
        const x = padL + i * slot + (slot - barW) / 2;
        const y = padT + plotH - barH;
        elements.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" fill="#38bdf8" rx="4"/>`);
        elements.push(
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-family="sans-serif" font-size="11">${v}</text>`,
        );
        elements.push(
          `<text x="${(x + barW / 2).toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="11">${escapeXml(input.labels[i])}</text>`,
        );
      });
    } else {
      const step = n > 1 ? plotW / (n - 1) : 0;
      const pts = input.values.map((v, i) => {
        const x = padL + (n > 1 ? i * step : plotW / 2);
        const y = padT + plotH - ((v - minVal) / span) * plotH;
        return { x, y, v, label: input.labels[i] };
      });
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      elements.push(`<polyline fill="none" stroke="#38bdf8" stroke-width="3" points="${poly}"/>`);
      for (const p of pts) {
        elements.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#f8fafc" stroke="#38bdf8" stroke-width="2"/>`);
        elements.push(
          `<text x="${p.x.toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-family="sans-serif" font-size="11">${p.v}</text>`,
        );
        elements.push(
          `<text x="${p.x.toFixed(1)}" y="${padT + plotH + 20}" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="11">${escapeXml(p.label)}</text>`,
        );
      }
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${elements.join("")}</svg>`;
    const saved = await saveArtifact("svg", svg);
    return {
      ...saved,
      mimeType: "image/svg+xml",
      title: input.title,
      type: input.type,
    };
  },
};

const generateImageSchema = z
  .object({
    prompt: z.string().trim().min(1).max(2_000),
    size: z.enum(["1024x1024", "1024x1792", "1792x1024"]).default("1024x1024"),
  })
  .strict();

export const mediaGenerateImageTool: RegisteredToolEntry = {
  name: "media.generate_image",
  version: 1,
  capability: "media",
  risk: "write",
  approval: "required",
  timeoutMs: 30_000,
  maxResultBytes: 16_384,
  description:
    "Generate an image using the configured multimodal AI API and return its display and download URLs.",
  inputJsonSchema: {
    type: "object",
    additionalProperties: false,
    required: ["prompt"],
    properties: {
      prompt: { type: "string", description: "Detailed text-to-image prompt." },
      size: {
        type: "string",
        enum: ["1024x1024", "1024x1792", "1792x1024"],
        description: "Output image dimensions.",
      },
    },
  },
  parseInput(raw: unknown) {
    const parsed = generateImageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ToolExecutionError("validation", "Invalid argument: expected { prompt, size? }.");
    }
    return parsed.data;
  },
  async authorize() {
    if (!process.env.TOOL_MEDIA_IMAGE_ENDPOINT?.trim()) {
      return { ok: false, reason: "TOOL_MEDIA_IMAGE_ENDPOINT is not configured." };
    }
    return { ok: true };
  },
  async execute(rawArgs: unknown) {
    const input = generateImageSchema.parse(rawArgs);
    const endpoint = process.env.TOOL_MEDIA_IMAGE_ENDPOINT?.trim();
    if (!endpoint) {
      throw new ToolExecutionError("validation", "TOOL_MEDIA_IMAGE_ENDPOINT is not configured.");
    }
    const apiKey = process.env.TOOL_MEDIA_API_KEY?.trim();
    const model = process.env.TOOL_MEDIA_IMAGE_MODEL?.trim() || "gpt-image-1";

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        prompt: input.prompt,
        size: input.size,
        n: 1,
      }),
      signal: AbortSignal.timeout(28_000),
    });

    if (!res.ok) {
      throw new ToolExecutionError("internal", `Multimodal API returned HTTP ${res.status}.`);
    }

    const contentType = res.headers.get("content-type") ?? "";
    let imageBuffer: Buffer;
    if (contentType.includes("application/json")) {
      const json = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      const first = json.data?.[0];
      if (first?.b64_json) {
        imageBuffer = Buffer.from(first.b64_json, "base64");
      } else if (first?.url) {
        const imgRes = await fetch(first.url, { signal: AbortSignal.timeout(15_000) });
        if (!imgRes.ok) {
          throw new ToolExecutionError("internal", "Failed to download generated image.");
        }
        imageBuffer = Buffer.from(await imgRes.arrayBuffer());
      } else {
        throw new ToolExecutionError("internal", "Multimodal API response contained no image data.");
      }
    } else {
      imageBuffer = Buffer.from(await res.arrayBuffer());
    }

    const saved = await saveArtifact("png", imageBuffer);
    return {
      ...saved,
      mimeType: "image/png",
      prompt: input.prompt,
      size: input.size,
    };
  },
};

export const MEDIA_TOOLS: readonly RegisteredToolEntry[] = [
  mediaRenderChartTool,
  mediaGenerateImageTool,
];
