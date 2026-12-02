import "server-only";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { sha256Hex } from "./contracts";
import {
  PREVIEW_MAX_CHARS,
  PREVIEW_MAX_DIFF_LINES,
  PREVIEW_MAX_LINES,
  PREVIEW_MAX_VALUE_CHARS,
  boundPreview,
  boundedDiff,
  firstLines,
  formatValue,
  isSecretShapedKey,
  maskSecretShaped,
  safeRelativePath,
} from "./approval-preview-format";

/**
 * The derived approval preview (PR C).
 *
 * A human is asked to approve `files.update` or `db.tasks.update`; a key list is not a review. This
 * module derives a bounded, secret-masked preview from the arguments the request row already
 * stores, at render time only. Nothing here is persisted, and nothing here is added to mail,
 * Telegram, `notification_log`, tool events or AI telemetry.
 *
 * Read-only by construction: it reads the request's target file or row and formats it.
 */

export interface ApprovalPreview {
  toolName: string;
  /** Zero or more bounded lines, already masked and cut to the caps. */
  lines: string[];
  /** True when a line or character cap cut the output. */
  truncated: boolean;
  /** A single safe sentence when no preview can be derived. */
  unavailable: string | null;
}

const FILE_PREVIEW_MAX_BYTES = 64 * 1024;

function unavailable(toolName: string, reason: string): ApprovalPreview {
  return { toolName, lines: [], truncated: false, unavailable: reason };
}

/** Resolve the configured tool root exactly as the harness does, and read one file safely. */
async function readToolFile(relative: string): Promise<
  { ok: true; text: string } | { ok: false; reason: string }
> {
  const safe = safeRelativePath(relative);
  if (!safe) return { ok: false, reason: "path is outside the tool root" };
  const root = path.resolve(process.env.TOOLSPACE_ROOT || "/toolspace");
  const target = path.resolve(root, safe);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    return { ok: false, reason: "path is outside the tool root" };
  }
  try {
    await mkdir(root, { recursive: true });
    const info = await stat(target);
    if (!info.isFile()) return { ok: false, reason: "file not found" };
    if (info.size > FILE_PREVIEW_MAX_BYTES) return { ok: false, reason: "binary or too large" };
    const bytes = await readFile(target);
    if (bytes.includes(0)) return { ok: false, reason: "binary or too large" };
    try {
      return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
    } catch {
      return { ok: false, reason: "not valid UTF-8" };
    }
  } catch {
    return { ok: false, reason: "file not found" };
  }
}

async function filePreview(toolName: string, raw: Record<string, unknown>): Promise<ApprovalPreview> {
  const relative = typeof raw.path === "string" ? raw.path : "";
  const safe = safeRelativePath(relative);
  if (!safe) return unavailable(toolName, "Preview unavailable: the path is outside the tool root.");
  const content = typeof raw.content === "string" ? raw.content : "";
  const bytes = Buffer.byteLength(content, "utf8");
  const digest = sha256Hex(content);
  const head = firstLines(content, PREVIEW_MAX_LINES);
  const lines: string[] = [
    `path: ${safe}`,
    `size: ${bytes} bytes`,
    `sha256: ${digest.slice(0, 12)}…`,
    ...(typeof raw.expectedHash === "string" ? [`expected: ${raw.expectedHash.slice(0, 12)}…`] : []),
    "",
    ...head.lines,
  ];
  let extraTruncated = false;
  // `files.update` can only be reviewed if the approver sees what changes, so the current body is
  // read from the tool root and diffed. A missing or binary target is stated, never guessed.
  if (toolName === "files.update") {
    const current = await readToolFile(safe);
    if (!current.ok) {
      lines.push("", `diff unavailable: ${current.reason}`);
    } else {
      const diff = boundedDiff(current.text, content, PREVIEW_MAX_DIFF_LINES);
      lines.push("", "--- current", "+++ proposed", ...diff.lines);
      extraTruncated = diff.truncated;
    }
  }
  const bounded = boundPreview(lines);
  return {
    toolName,
    lines: bounded.lines,
    truncated: bounded.truncated || head.truncated || extraTruncated,
    unavailable: null,
  };
}

/**
 * `files.edit` (CR-2A): show the expected hash, the bounded old/new text, and a diff between the
 * current file body and the body that would result from the replacement. The current body is read
 * from the tool root; when it cannot be read the diff is stated as unavailable, never guessed.
 */
async function fileEditPreview(toolName: string, raw: Record<string, unknown>): Promise<ApprovalPreview> {
  const relative = typeof raw.path === "string" ? raw.path : "";
  const safe = safeRelativePath(relative);
  if (!safe) return unavailable(toolName, "Preview unavailable: the path is outside the tool root.");
  const oldText = typeof raw.oldText === "string" ? raw.oldText : "";
  const newText = typeof raw.newText === "string" ? raw.newText : "";
  const expectedHash = typeof raw.expectedHash === "string" ? raw.expectedHash : "";
  const replaceAll = raw.replaceAll === true;
  const current = await readToolFile(safe);
  if (!current.ok) {
    return unavailable(toolName, `Preview unavailable: the current file could not be read (${current.reason}).`);
  }
  const proposed = replaceAll ? current.text.split(oldText).join(newText) : current.text.replace(oldText, newText);
  const oldHead = firstLines(oldText, PREVIEW_MAX_LINES);
  const newHead = firstLines(newText, PREVIEW_MAX_LINES);
  const diff = boundedDiff(current.text, proposed, PREVIEW_MAX_DIFF_LINES);
  const lines: string[] = [
    `path: ${safe}`,
    `expected: ${expectedHash ? `${expectedHash.slice(0, 12)}…` : "(missing)"}`,
    `replaceAll: ${replaceAll ? "yes" : "no"}`,
    "",
    "--- oldText",
    ...oldHead.lines,
    "+++ newText",
    ...newHead.lines,
    "",
    "--- current",
    "+++ proposed",
    ...diff.lines,
  ];
  const bounded = boundPreview(lines);
  return {
    toolName,
    lines: bounded.lines,
    truncated: bounded.truncated || oldHead.truncated || newHead.truncated || diff.truncated,
    unavailable: null,
  };
}

/** One `<field>: <current> → <proposed>` line per submitted field, masked and bounded. */
function fieldLines(label: string, current: unknown, proposed: unknown): string {
  return `${label}: ${isSecretShapedKey(label) ? "[masked]" : formatValue(current)} → ${formatValue(proposed, PREVIEW_MAX_VALUE_CHARS)}`;
}

async function taskUpdatePreview(toolName: string, raw: Record<string, unknown>): Promise<ApprovalPreview> {
  const taskId = typeof raw.id === "number" ? raw.id : Number(raw.id);
  if (!Number.isSafeInteger(taskId) || taskId < 1) return unavailable(toolName, "Preview unavailable: the task id is not valid.");
  const [row] = await db.select().from(s.tasks).where(eq(s.tasks.id, taskId)).limit(1);
  if (!row) return unavailable(toolName, "Preview unavailable: the record no longer exists.");
  const patch = raw.patch && typeof raw.patch === "object" && !Array.isArray(raw.patch)
    ? maskSecretShaped(raw.patch) as Record<string, unknown>
    : {};
  const labels: Array<[string, keyof typeof row]> = [
    ["title", "title"],
    ["status", "status"],
    ["points", "points"],
    ["assigneeId", "assigneeId"],
  ];
  const lines = [`task: ${taskId} (project ${row.projectId})`];
  for (const [label, column] of labels) {
    if (!Object.hasOwn(patch, label)) continue;
    lines.push(fieldLines(label, row[column], patch[label]));
  }
  const bounded = boundPreview(lines);
  return { toolName, lines: bounded.lines, truncated: bounded.truncated, unavailable: null };
}

async function taskCreatePreview(toolName: string, raw: Record<string, unknown>): Promise<ApprovalPreview> {
  const projectId = typeof raw.projectId === "number" ? raw.projectId : Number(raw.projectId);
  if (!Number.isSafeInteger(projectId) || projectId < 1) {
    return unavailable(toolName, "Preview unavailable: the project id is not valid.");
  }
  const fields = maskSecretShaped(raw) as Record<string, unknown>;
  const lines = [`project: ${projectId}`];
  for (const label of ["title", "points", "assigneeId"]) {
    if (!Object.hasOwn(fields, label)) continue;
    lines.push(`${label}: (new) → ${formatValue(fields[label])}`);
  }
  const bounded = boundPreview(lines);
  return { toolName, lines: bounded.lines, truncated: bounded.truncated, unavailable: null };
}

async function phaseUpdatePreview(toolName: string, raw: Record<string, unknown>): Promise<ApprovalPreview> {
  const projectId = typeof raw.projectId === "number" ? raw.projectId : Number(raw.projectId);
  const phase = typeof raw.phase === "string" ? raw.phase : "";
  if (!Number.isSafeInteger(projectId) || projectId < 1 || !phase) {
    return unavailable(toolName, "Preview unavailable: the request does not name a project phase.");
  }
  const [phaseRow] = await db
    .select({ status: s.projectPhases.status })
    .from(s.projectPhases)
    .where(and(eq(s.projectPhases.projectId, projectId), eq(s.projectPhases.phase, phase)))
    .limit(1);
  const current = phaseRow?.status ?? "(no row)";
  const lines = [
    `project: ${projectId}`,
    `phase: ${phase}`,
    fieldLines("status", current, raw.status),
  ];
  const bounded = boundPreview(lines);
  return { toolName, lines: bounded.lines, truncated: bounded.truncated, unavailable: null };
}

/** Build the preview for one stored request. Never throws for a normal refusal. */
export async function buildApprovalPreview(input: {
  toolName: string;
  argumentsJson: unknown;
}): Promise<ApprovalPreview> {
  const raw = input.argumentsJson && typeof input.argumentsJson === "object" && !Array.isArray(input.argumentsJson)
    ? input.argumentsJson as Record<string, unknown>
    : null;
  if (!raw) return unavailable(input.toolName, "Preview unavailable: the request carries no argument object.");

  try {
    if (input.toolName === "files.create" || input.toolName === "files.update") {
      return await filePreview(input.toolName, raw);
    }
    if (input.toolName === "files.edit") {
      return await fileEditPreview(input.toolName, raw);
    }
    if (input.toolName === "db.tasks.update") return await taskUpdatePreview(input.toolName, raw);
    if (input.toolName === "db.tasks.create") return await taskCreatePreview(input.toolName, raw);
    if (input.toolName === "db.phases.update") return await phaseUpdatePreview(input.toolName, raw);
    return unavailable(input.toolName, "Preview unavailable for this tool.");
  } catch {
    return unavailable(input.toolName, "Preview unavailable: the target could not be read.");
  }
}
