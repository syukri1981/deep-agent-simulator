import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { agents, agentLongTermMemories as memories, projects, projectMembers, sdlcArtifacts as artifacts } from "@/db/schema";
import { RANK_META, isRank, type Rank } from "../hierarchy";
import { isSdlcPhaseKey } from "../sdlc";
import { PREVIEW_MASK, isSecretShapedKey } from "../tooling/approval-preview-format";
import type { db as database } from "@/db";
import type { VirtualFsPrincipal } from "./composite-backend";

type Tx = Parameters<Parameters<typeof database.transaction>[0]>[0];
export type VersionedInput = { content?: string; expectedHash?: string; oldText?: string; newText?: string };
export type VersionedOperation = "ls" | "read" | "write" | "edit" | "glob" | "grep" | "delete";
type Row = { path: string; content: string };
type Outcome = { rows: Row[]; truncated: boolean } | { contentHash: string; bytes: number; version: number }
  | { error: "validation" | "denied" | "not_found" | "conflict" | "quota_exceeded" | "unsupported_operation" };
export type MemoryScope = { type: "agent" } | { type: "project" | "project_department"; projectId: number };
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const canSee = (viewer: Rank, audience: string | null) => isRank(audience) && RANK_META[audience].level >= RANK_META[viewer].level;

/** Redact keyed secrets, recognizable standalone credential formats, and sensitive filenames. */
export function redactMemory(text: string): string {
  const maskValue = (value: string) => value.replace(/\b(?:Bearer\s+\S+|(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-|AKIA)[\w-]{8,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, PREVIEW_MASK);
  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 12) return PREVIEW_MASK;
    if (typeof value === "string") return maskValue(value);
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [maskValue(key), isSecretShapedKey(key) ? PREVIEW_MASK : walk(item, depth + 1)]));
    return value;
  };
  try { return JSON.stringify(walk(JSON.parse(text), 0)); } catch { /* Plain markdown/text. */ }
  // Free-form secret assignments can span lines (for example YAML block scalars).
  // Mask the complete value rather than guessing where an assignment ends.
  if (/[\w.-]*(?:password|passphrase|secret|token|key|auth|credential|cookie)[\w.-]*["']?\s*[:=]/i.test(text)
    || /-----BEGIN [^-\r\n]*PRIVATE KEY-----/i.test(text)) return PREVIEW_MASK;
  return maskValue(text);
}

function replacement(op: VersionedOperation, input: VersionedInput, prior?: { content: string; contentSha256: string }, cap = 65_536): string | Outcome {
  if (op === "delete") return "";
  if (op === "edit") {
    if (!prior) return { error: "not_found" };
    const { oldText, newText, expectedHash } = input;
    if (typeof oldText !== "string" || !oldText || typeof newText !== "string") return { error: "validation" };
    if (Buffer.byteLength(oldText) > cap || Buffer.byteLength(newText) > cap) return { error: "quota_exceeded" };
    const at = prior.content.indexOf(oldText);
    if (expectedHash !== prior.contentSha256 || at < 0 || prior.content.indexOf(oldText, at + oldText.length) >= 0) return { error: "conflict" };
    return prior.content.slice(0, at) + newText + prior.content.slice(at + oldText.length);
  }
  return typeof input.content === "string" ? input.content : { error: "validation" };
}

async function member(tx: Tx, projectId: number, agentId: number) {
  const [row] = await tx.select({ projectId: projects.id }).from(projectMembers).innerJoin(projects, eq(projectMembers.projectId, projects.id))
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.agentId, agentId), isNull(projects.archivedAt))).limit(1);
  return !!row;
}

export async function versionedOperation(tx: Tx, principal: Pick<VirtualFsPrincipal, "agentId" | "threadId" | "rank">,
  mount: "memories" | "artifacts", path: string, op: VersionedOperation, input: VersionedInput, scope?: MemoryScope): Promise<Outcome> {
  const [agent] = await tx.select().from(agents).where(eq(agents.id, principal.agentId));
  if (!agent || agent.isRetired || agent.rank !== principal.rank) return { error: "denied" };
  const mutation = op === "write" || op === "edit" || op === "delete";
  const author = { authorAgentId: principal.agentId, sourceThreadId: principal.threadId, createdAt: Date.now() };
  if (mount === "memories") {
    if (!scope || !["agent", "project", "project_department"].includes(scope.type)) return { error: "denied" };
    const department = scope.type === "project_department" ? agent.department.trim().toLowerCase().normalize("NFC") : "";
    if (scope.type !== "agent" && (!Number.isSafeInteger(scope.projectId) || !(await member(tx, scope.projectId, principal.agentId)))) return { error: "denied" };
    if (scope.type === "project_department" && !department) return { error: "denied" };
    const scopeKey = scope.type === "agent" ? `agent:${agent.id}` : `project:${scope.projectId}${department ? `|department:${department}` : ""}`;
    const where = and(eq(memories.scopeType, scope.type), eq(memories.scopeKey, scopeKey));
    if (mutation) {
      if (!path || redactMemory(path) !== path || path.split("/").some(isSecretShapedKey)) return { error: "validation" };
      const [prior] = await tx.select().from(memories).where(and(where, eq(memories.path, path))).orderBy(desc(memories.version)).limit(1);
      if (prior && !canSee(principal.rank, prior.audience)) return { error: "not_found" };
      if (op === "delete" && (!prior || prior.deleted)) return { error: "not_found" };
      const raw = replacement(op, input, prior?.deleted ? undefined : prior, 32768);
      if (typeof raw !== "string") return raw;
      if (Buffer.byteLength(raw) > 32768) return { error: "quota_exceeded" };
      if (raw.includes("\0")) return { error: "validation" };
      const content = redactMemory(raw);
      const byteLength = Buffer.byteLength(content);
      const version = (prior?.version ?? 0) + 1;
      const [usage] = await tx.select({ bytes: sql<number>`coalesce(sum(${memories.byteLength}), 0)`, rows: sql<number>`count(*)` }).from(memories).where(where);
      if (version > 20 || byteLength > 32768 || usage.bytes + byteLength > 524288 || usage.rows >= 4096) return { error: "quota_exceeded" };
      const contentSha256 = digest(content);
      await tx.insert(memories).values({ ...author, scopeType: scope.type, scopeKey, path, version, content, contentSha256, byteLength, audience: principal.rank, deleted: op === "delete" });
      return { contentHash: contentSha256, bytes: byteLength, version };
    }
    const rows = await tx.select().from(memories).where(and(where, op === "read" ? eq(memories.path, path) : undefined))
      .orderBy(asc(memories.path), desc(memories.version)).limit(4097);
    const latest = new Map<string, typeof memories.$inferSelect>();
    for (const row of rows) if (canSee(principal.rank, row.audience) && !latest.has(row.path)) latest.set(row.path, row);
    return { rows: [...latest.values()].filter((row) => !row.deleted).map(({ path, content }) => ({ path, content })), truncated: rows.length >= 4097 };
  }

  const [code, phase, ...segments] = path.split("/");
  if (!code || !isSdlcPhaseKey(phase)) return { error: "not_found" };
  const resolved = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.code, code), isNull(projects.archivedAt))).limit(2);
  if (resolved.length !== 1) return { error: "not_found" };
  const projectId = resolved[0].id;
  if (!(await member(tx, projectId, principal.agentId))) return { error: "not_found" };
  const file = segments.join("/");
  const where = and(eq(artifacts.projectId, projectId), eq(artifacts.phase, phase));
  if (op === "delete") return { error: "unsupported_operation" };
  if (mutation) {
    if (!file) return { error: "validation" };
    const [prior] = await tx.select().from(artifacts)
      .where(and(where, eq(artifacts.path, file))).orderBy(desc(artifacts.version)).limit(1);
    if (prior && !canSee(principal.rank, prior.audience)) return { error: "not_found" };
    const raw = replacement(op, input, prior);
    if (typeof raw !== "string") return raw;
    const byteLength = Buffer.byteLength(raw);
    if (raw.includes("\0")) return { error: "validation" };
    const version = (prior?.version ?? 0) + 1;
    const [usage] = await tx.select({ count: sql<number>`count(*)` }).from(tx.select({ phase: artifacts.phase, path: artifacts.path }).from(artifacts)
      .where(eq(artifacts.projectId, projectId)).groupBy(artifacts.phase, artifacts.path).as("paths"));
    if (byteLength > 65536 || version > 20 || (!prior && usage.count >= 200)) return { error: "quota_exceeded" };
    const contentSha256 = digest(raw);
    await tx.insert(artifacts).values({ ...author, projectId, phase, path: file, version, audience: principal.rank, content: raw, contentSha256, byteLength });
    return { contentHash: contentSha256, bytes: byteLength, version };
  }
  const rows = await tx.select({ id: artifacts.id, path: artifacts.path }).from(artifacts)
    .where(and(where, op === "read" ? eq(artifacts.path, file) : undefined,
      inArray(artifacts.audience, Object.keys(RANK_META).filter((rank) => canSee(principal.rank, rank)))))
    .orderBy(asc(artifacts.path), desc(artifacts.version)).limit(4001);
  const latest = new Map<string, number>();
  for (const row of rows) if (!latest.has(row.path)) latest.set(row.path, row.id);
  if (!latest.size) return { rows: [], truncated: false };
  const selected = await tx.select({ path: artifacts.path, content: artifacts.content }).from(artifacts)
    .where(inArray(artifacts.id, [...latest.values()])).orderBy(asc(artifacts.path));
  return { rows: selected.map((row) => ({ ...row, path: `${code}/${phase}/${row.path}` })), truncated: rows.length >= 4001 };
}
