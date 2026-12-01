import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import type { RegisteredToolEntry } from "../contracts";
import { ToolExecutionError } from "../errors";

const WORKSPACE_ROOT = process.cwd();
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_STREAM_BYTES = 16_384;

const cliRunSchema = z
  .object({
    command: z.string().trim().min(1).max(200),
    args: z.array(z.string().max(1_000)).max(50).optional(),
    cwd: z.string().trim().max(260).optional(),
    timeoutMs: z.number().int().min(500).max(MAX_TIMEOUT_MS).optional(),
  })
  .strict();

function resolveSafeCwd(relativeCwd?: string): string {
  if (!relativeCwd || relativeCwd === ".") return WORKSPACE_ROOT;
  const resolved = path.resolve(WORKSPACE_ROOT, relativeCwd);
  const rel = path.relative(WORKSPACE_ROOT, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Working directory must stay inside the workspace root.");
  }
  return resolved;
}

function isCommandAllowed(command: string): boolean {
  const raw = process.env.TOOL_CLI_ALLOWLIST?.trim();
  if (!raw) return true;
  const allowed = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(command);
}

export const cliRunTool: RegisteredToolEntry = {
  name: "cli.run",
  version: 1,
  capability: "cli",
  risk: "write",
  approval: "required",
  timeoutMs: MAX_TIMEOUT_MS,
  maxResultBytes: MAX_STREAM_BYTES * 2,
  description:
    "Run a bounded CLI command with stdio capture (no shell) inside the workspace root.",
  inputJsonSchema: {
    type: "object",
    additionalProperties: false,
    required: ["command"],
    properties: {
      command: { type: "string", description: "Executable name (e.g. 'git', 'node', 'ls')." },
      args: {
        type: "array",
        items: { type: "string" },
        description: "Explicit argument list passed without shell interpolation.",
      },
      cwd: { type: "string", description: "Optional relative working directory inside workspace." },
      timeoutMs: {
        type: "integer",
        minimum: 500,
        maximum: MAX_TIMEOUT_MS,
        description: "Execution timeout in milliseconds (default 10000, max 30000).",
      },
    },
  },
  parseInput(raw: unknown) {
    const parsed = cliRunSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ToolExecutionError("validation", "Invalid argument: expected CLI command object.");
    }
    return parsed.data;
  },
  async authorize(args) {
    if (!args) return { ok: true };
    const parsed = cliRunSchema.safeParse(args);
    if (!parsed.success) return { ok: false, reason: "Invalid CLI arguments." };
    if (!isCommandAllowed(parsed.data.command)) {
      return { ok: false, reason: `Command '${parsed.data.command}' is not in TOOL_CLI_ALLOWLIST.` };
    }
    try {
      resolveSafeCwd(parsed.data.cwd);
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : "Invalid cwd." };
    }
    return { ok: true };
  },
  async execute(rawArgs: unknown) {
    const input = cliRunSchema.parse(rawArgs);
    if (!isCommandAllowed(input.command)) {
      throw new Error(`Command '${input.command}' is not in TOOL_CLI_ALLOWLIST.`);
    }
    const cwd = resolveSafeCwd(input.cwd);
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const args = input.args ?? [];

    return await new Promise((resolve, reject) => {
      const child = spawn(input.command, args, {
        cwd,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let stdoutTruncated = false;
      let stderrTruncated = false;
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdoutBytes < MAX_STREAM_BYTES) {
          const slice = chunk.subarray(0, MAX_STREAM_BYTES - stdoutBytes);
          stdoutChunks.push(slice);
          stdoutBytes += slice.length;
          if (slice.length < chunk.length) stdoutTruncated = true;
        } else {
          stdoutTruncated = true;
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderrBytes < MAX_STREAM_BYTES) {
          const slice = chunk.subarray(0, MAX_STREAM_BYTES - stderrBytes);
          stderrChunks.push(slice);
          stderrBytes += slice.length;
          if (slice.length < chunk.length) stderrTruncated = true;
        } else {
          stderrTruncated = true;
        }
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on("close", (exitCode, signal) => {
        clearTimeout(timer);
        resolve({
          command: input.command,
          args,
          cwd: path.relative(WORKSPACE_ROOT, cwd) || ".",
          exitCode,
          signal,
          timedOut,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          stdoutTruncated,
          stderrTruncated,
        });
      });
    });
  },
};
