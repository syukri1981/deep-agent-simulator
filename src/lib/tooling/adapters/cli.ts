import "server-only";
import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { RegisteredToolEntry } from "../contracts";
import { ToolExecutionError } from "../errors";

const DEFAULT_TOOLSPACE_ROOT = "/toolspace";
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 30_000;
const MAX_STREAM_BYTES = 16_384;
const CHILD_ENV_PASSTHROUGH = ["PATH", "LANG", "TZ"] as const;

const cliRunSchema = z
  .object({
    command: z.string().trim().min(1).max(200),
    args: z.array(z.string().max(1_000)).max(50).optional(),
    cwd: z.string().trim().max(260).optional(),
    timeoutMs: z.number().int().min(500).max(MAX_TIMEOUT_MS).optional(),
  })
  .strict();

function configuredCliRoot(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.TOOLSPACE_ROOT?.trim() || DEFAULT_TOOLSPACE_ROOT);
}

function parseCommandAllowlist(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

function cliDenied(detail: string): ToolExecutionError {
  return new ToolExecutionError("denied", detail);
}

async function resolveSafeCwd(relativeCwd?: string): Promise<{ root: string; cwd: string }> {
  try {
    const root = await realpath(/* turbopackIgnore: true */ configuredCliRoot());
    if (!(await stat(root)).isDirectory()) throw new Error("Root is not a directory");

    if (relativeCwd && path.isAbsolute(relativeCwd)) {
      throw cliDenied("CLI working directory must stay inside the configured toolspace.");
    }
    const candidate = path.resolve(root, relativeCwd || ".");
    const lexicalRelative = path.relative(root, candidate);
    if (lexicalRelative.startsWith("..") || path.isAbsolute(lexicalRelative)) {
      throw cliDenied("CLI working directory must stay inside the configured toolspace.");
    }

    const cwd = await realpath(/* turbopackIgnore: true */ candidate);
    if (!(await stat(cwd)).isDirectory()) throw new Error("Working directory is not a directory");
    const realRelative = path.relative(root, cwd);
    if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) {
      throw cliDenied("CLI working directory must stay inside the configured toolspace.");
    }
    return { root, cwd };
  } catch (error) {
    if (error instanceof ToolExecutionError) throw error;
    throw cliDenied("CLI working directory must stay inside the configured toolspace.");
  }
}

function buildChildEnvironment(root: string): NodeJS.ProcessEnv {
  // Next's ProcessEnv augmentation marks NODE_ENV as required at type level. The
  // child deliberately must not inherit it, so keep the runtime object minimal.
  const env = { HOME: root } as unknown as NodeJS.ProcessEnv;
  for (const key of CHILD_ENV_PASSTHROUGH) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function parseCliInput(raw: unknown) {
  const parsed = cliRunSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ToolExecutionError("validation", "Invalid argument: expected CLI command object.");
  }
  return parsed.data;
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
    "Run an explicitly allowlisted CLI command with stdio capture (no shell) inside the configured toolspace.",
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
      cwd: { type: "string", description: "Optional relative working directory inside the toolspace." },
      timeoutMs: {
        type: "integer",
        minimum: 500,
        maximum: MAX_TIMEOUT_MS,
        description: "Execution timeout in milliseconds (default 10000, max 30000).",
      },
    },
  },
  parseInput(raw: unknown) {
    return parseCliInput(raw);
  },
  async authorize(args) {
    const allowed = parseCommandAllowlist(process.env.TOOL_CLI_ALLOWLIST);
    if (allowed.size === 0) {
      return { ok: false, reason: "CLI command is not allowed by TOOL_CLI_ALLOWLIST." };
    }
    if (!args) return { ok: true };
    const parsed = cliRunSchema.safeParse(args);
    if (!parsed.success) return { ok: false, reason: "Invalid CLI arguments." };
    if (!allowed.has(parsed.data.command)) {
      return { ok: false, reason: "CLI command is not allowed by TOOL_CLI_ALLOWLIST." };
    }
    try {
      await resolveSafeCwd(parsed.data.cwd);
      return { ok: true };
    } catch {
      return { ok: false, reason: "CLI working directory must stay inside the configured toolspace." };
    }
  },
  async execute(rawArgs: unknown) {
    const input = parseCliInput(rawArgs);
    const allowed = parseCommandAllowlist(process.env.TOOL_CLI_ALLOWLIST);
    if (!allowed.has(input.command)) {
      throw cliDenied("CLI command is not allowed by TOOL_CLI_ALLOWLIST.");
    }
    const { root, cwd } = await resolveSafeCwd(input.cwd);
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const args = input.args ?? [];

    return await new Promise((resolve, reject) => {
      const child = spawn(input.command, args, {
        cwd,
        env: buildChildEnvironment(root),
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

      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        if (error.code === "ENOENT") {
          reject(new ToolExecutionError("not_found", "The allowlisted CLI executable was not found."));
          return;
        }
        reject(new ToolExecutionError("internal", "The tool could not complete safely."));
      });

      child.on("close", (exitCode, signal) => {
        clearTimeout(timer);
        resolve({
          command: input.command,
          args,
          cwd: path.relative(root, cwd) || ".",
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
