import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { agentScratchFiles as scratch, agents, agentSkills, contextDocuments, skills } from "@/db/schema";
import { visibleContexts } from "../contexts";
import { RANKS, RANK_META, type Rank } from "../hierarchy";
import { versionedOperation, type MemoryScope } from "./versioned";
import { isSkillSlug } from "../skills";
import { parseVirtualPath } from "./virtual-path";

export interface VirtualFsPrincipal {
  agentId: number;
  rank: Rank;
  department: string;
  threadId: string;
  sessionId: string;
  projectIds: number[];
}

type Operation = "ls" | "read" | "write" | "edit" | "glob" | "grep";
const messages = {
  quota_exceeded: "Virtual filesystem limit exceeded.",
  disabled: "Virtual filesystem is disabled.", denied: "Virtual filesystem access denied.",
  validation: "Invalid virtual filesystem input.", not_found: "File not found.",
  conflict: "File content changed or edit did not match exactly once.", quota: "Virtual filesystem limit exceeded.",
  use_governed_tool: "Use files.create, files.update, files.edit, or files.archive for toolspace mutations.",
  unsupported_operation: "Virtual filesystem operation not supported.", unavailable: "Virtual filesystem is unavailable.",
};
const fail = (code: keyof typeof messages) => ({ ok: false as const, code, message: messages[code] });
const success = (value: unknown) => ({ ok: true as const, value });
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const bytes = (text: string) => Buffer.byteLength(text);
const enabled = (key: string) => process.env[key] === "true";
const bound = (key: string, fallback: number, min: number, max: number) => {
  const raw = process.env[key];
  return raw && /^\d+$/.test(raw) ? Math.max(min, Math.min(max, Number(raw))) : fallback;
};
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || "context";

/** Internal only. The caller must supply a server-resolved durable thread and acting identity. */
export function createCompositeBackend(principal: VirtualFsPrincipal, options: { toolRoot?: string; memoryScope?: MemoryScope } = {}) {
  const flags = {
    scratch: "SDLC_VFS_SCRATCH_ENABLED", contexts: "SDLC_VFS_CONTEXTS_ENABLED", toolspace: "SDLC_VFS_TOOLSPACE_READ_ENABLED", skills: "SDLC_VFS_SKILLS_ENABLED", memories: "SDLC_VFS_MEMORIES_ENABLED", artifacts: "SDLC_VFS_ARTIFACTS_ENABLED",
  } as const;
  const allowed = () => enabled("SDLC_VFS_ENABLED") && Object.values(flags).some(enabled);
  if (!allowed()) return fail("disabled");
  const identity = { agentId: principal.agentId, rank: principal.rank, threadId: principal.threadId };
  const toolRoot = options.toolRoot;
  const memoryScope = options.memoryScope ? { ...options.memoryScope } : undefined;

  async function run(operation: Operation | "execute" | "delete", path: string, args: {
    content?: string; expectedHash?: string; oldText?: string; newText?: string; pattern?: string;
  } = {}) {
    if (!allowed()) return fail("disabled");
    if (!["ls", "read", "write", "edit", "glob", "grep", "delete"].includes(operation) || operation === "execute") return fail("unsupported_operation");
    const parsed = parseVirtualPath(path);
    if (!parsed) return fail("validation");
    const { mount, relativePath } = parsed;
    if ((mount === "skills" && !enabled("SDLC_SKILLS_DISCLOSURE_ENABLED")) || !enabled(flags[mount]) || (mount === "toolspace" && process.env.TOOL_FILES_ENABLED !== "1")) return fail("disabled");
    if (!Number.isSafeInteger(identity.agentId) || !RANKS.includes(identity.rank)
        || typeof identity.threadId !== "string" || !identity.threadId.trim() || identity.threadId.length > 255) return fail("denied");
    try {
      const { db } = await import("@/db");
      const [agent] = await db.select({ rank: agents.rank, retired: agents.isRetired }).from(agents).where(eq(agents.id, identity.agentId));
      if (!agent || agent.retired || agent.rank !== identity.rank) return fail("denied");
      const mutation = operation === "write" || operation === "edit" || operation === "delete";
      const maxMatches = bound("SDLC_VFS_GREP_MAX_MATCHES", 100, 1, 500);
      const maxLines = bound("SDLC_VFS_READ_MAX_LINES", 500, 1, 2000);
      if (mount === "toolspace") {
        if (mutation) return fail("use_governed_tool");
        if (!toolRoot) return fail("denied");
        const { FILE_TOOLS } = await import("../tooling/adapters/files");
        const spec = {
          ls: relativePath ? ["files.list", { path: relativePath }] : ["files.glob", { pattern: "*", limit: 100 }],
          read: ["files.read_range", { path: relativePath, limit: maxLines }],
          glob: ["files.glob", { path: relativePath || undefined, pattern: args.pattern }],
          grep: ["files.grep", { path: relativePath || undefined, pattern: args.pattern, maxMatches }],
        } as const;
        const [name, input] = spec[operation];
        const tool = FILE_TOOLS.find((entry) => entry.name === name)!;
        return success(await tool.execute(tool.parseInput(Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))), {
          principal: { agentId: identity.agentId, source: "system" }, requestId: "vfs", correlationId: "vfs", toolRoot,
        }));
      }
      const versioned = mount === "memories" || mount === "artifacts"
        ? await db.transaction((tx) => versionedOperation(tx, identity, mount, relativePath, operation, args, memoryScope), { behavior: mutation ? "immediate" : "deferred" })
        : undefined;
      if (versioned && "error" in versioned) return fail(versioned.error);
      if (versioned && !("rows" in versioned)) {
        if (mount === "memories") console.info(JSON.stringify({ event: "sdlc.vfs.memory_version", agentId: identity.agentId, operation, version: versioned.version }));
        return success(versioned);
      }
      if (operation === "delete" || ((mount === "contexts" || mount === "skills") && mutation)) return fail("unsupported_operation");
      const now = Date.now();
      const scope = and(eq(scratch.threadId, identity.threadId), eq(scratch.principalId, identity.agentId));
      const live = and(scope, gt(scratch.expiresAt, now));
      if (mount === "scratch" && (operation === "write" || operation === "edit")) {
        if (!relativePath) return fail("validation");
        const maxFile = bound("SDLC_VFS_MAX_FILE_BYTES", 65536, 4096, 262144);
        const ttl = bound("SDLC_VFS_SCRATCH_TTL_SECONDS", 259200, 3600, 2592000) * 1000;
        return await db.transaction(async (tx) => {
          await tx.delete(scratch).where(inArray(scratch.id, tx.select({ id: scratch.id }).from(scratch)
            .where(lte(scratch.expiresAt, now)).orderBy(scratch.expiresAt).limit(64)));
          const [prior] = await tx.select().from(scratch).where(and(live, eq(scratch.path, relativePath)));
          let content = args.content;
          if (operation === "edit") {
            if (typeof args.oldText !== "string" || !args.oldText || typeof args.newText !== "string"
              || bytes(args.oldText) > maxFile || bytes(args.newText) > maxFile) return fail("validation");
            if (!prior) return fail("not_found");
            const offset = prior.content.indexOf(args.oldText);
            if (prior.contentSha256 !== args.expectedHash || offset < 0 || prior.content.indexOf(args.oldText, offset + args.oldText.length) >= 0) return fail("conflict");
            content = prior.content.slice(0, offset) + args.newText + prior.content.slice(offset + args.oldText.length);
          }
          if (typeof content !== "string" || content.includes("\0")) return fail("validation");
          const byteLength = bytes(content);
          const [usage] = await tx.select({ count: sql<number>`count(*)`, bytes: sql<number>`coalesce(sum(${scratch.byteLength}), 0)` }).from(scratch).where(live);
          if (byteLength > maxFile || usage.count + Number(!prior) > bound("SDLC_VFS_MAX_PATHS", 256, 16, 2048)
            || usage.bytes - (prior?.byteLength ?? 0) + byteLength > bound("SDLC_VFS_MAX_THREAD_BYTES", 1048576, 65536, 4194304)) return fail("quota");
          const contentHash = hash(content);
          const values = { content, contentSha256: contentHash, byteLength, updatedAt: now, expiresAt: now + ttl };
          await tx.insert(scratch).values({ ...values, threadId: identity.threadId, principalId: identity.agentId, path: relativePath, createdAt: now })
            .onConflictDoUpdate({ target: [scratch.threadId, scratch.principalId, scratch.path], set: { ...values, createdAt: prior?.createdAt ?? now } });
          return success({ contentHash, bytes: byteLength });
        }, { behavior: "immediate" });
      }
      const audience = RANKS.filter((rank) => RANK_META[rank].level >= RANK_META[identity.rank].level);
      const rows = versioned?.rows ?? (mount === "skills"
        ? (await db.select({ slug: skills.slug, body: skills.playbookMarkdown }).from(agentSkills)
          .innerJoin(skills, eq(agentSkills.skillId, skills.id))
          .where(and(eq(agentSkills.agentId, identity.agentId), inArray(skills.playbookAudience, audience),
            sql`length(trim(${skills.playbookMarkdown})) > 0`, sql`length(${skills.playbookMarkdown}) <= 32000`,
            operation === "read" ? eq(skills.slug, relativePath.split("/")[0]) : undefined))
          .orderBy(asc(skills.slug)).limit(257))
          .flatMap(({ slug, body }) => slug && body && isSkillSlug(slug) ? [{ path: `${slug}/SKILL.md`, content: body }] : [])
        : mount === "scratch"
        ? await db.select({ path: scratch.path, content: scratch.content }).from(scratch)
          .where(and(live, operation === "read" ? eq(scratch.path, relativePath) : undefined)).orderBy(asc(scratch.path)).limit(2049)
        : (await db.select().from(contextDocuments).where(and(inArray(contextDocuments.audience, audience),
          operation === "read" ? eq(contextDocuments.id, Number(/-(\d+)\.md$/.exec(relativePath)?.[1] ?? 0)) : undefined))
          .orderBy(asc(contextDocuments.id)).limit(257)).flatMap((row) => {
            const document = { ...row, audience: row.audience as Rank, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
            return visibleContexts([document], identity.rank).map((doc) => ({ path: `${slug(doc.title)}-${doc.id}.md`, content: doc.body }));
          }));
      if (operation === "read") {
        const row = rows.find((entry) => entry.path === relativePath);
        if (!row) return fail("not_found");
        const lines = row.content.split(/\r?\n/);
        const content = lines.slice(0, maxLines).join("\n");
        return success({ content, contentHash: hash(row.content), truncated: lines.length > maxLines });
      }
      const under = rows.filter((row) => !relativePath || row.path.startsWith(`${relativePath}/`));
      if (operation === "ls") return success({ paths: under.slice(0, 100).map((row) => row.path), truncated: under.length > 100 || (versioned?.truncated ?? (rows.length >= 257)) });
      if (typeof args.pattern !== "string" || !args.pattern.length || args.pattern.length > 200) return fail("validation");
      if (operation === "glob") {
        // Match a bounded pattern using dynamic programming, not user-supplied regex.
        const pattern = args.pattern;
        const matched = under.filter(({ path: name }) => globMatch(pattern, name));
        return success({ paths: matched.slice(0, 100).map((row) => row.path), truncated: matched.length > 100 || (versioned?.truncated ?? (rows.length >= 257)) });
      }
      const matches = [];
      for (const row of under) {
        const lines = row.content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].includes(args.pattern)) continue;
          if (matches.length === maxMatches) return success({ matches, truncated: true });
          matches.push({ path: row.path, line: i + 1, text: lines[i].slice(0, 200) });
        }
      }
      return success({ matches, truncated: (versioned?.truncated ?? (rows.length >= 257)) });
    } catch (error) {
      const code = error instanceof Error && error.name === "ToolExecutionError" && "category" in error ? error.category : undefined;
      if (code === "not_found" || code === "denied" || code === "validation") return fail(code);
      if (error instanceof Error && error.name === "InvalidToolArgumentError") return fail("validation");
      return fail("unavailable");
    }
  }
  return { ok: true as const, dispatch: run, backend: {
    ls: (path: string) => run("ls", path), read: (path: string) => run("read", path),
    write: (path: string, content: string) => run("write", path, { content }),
    edit: (path: string, args: { expectedHash: string; oldText: string; newText: string }) => run("edit", path, args),
    glob: (path: string, pattern: string) => run("glob", path, { pattern }),
    grep: (path: string, pattern: string) => run("grep", path, { pattern }),
  } };
}

function globMatch(pattern: string, value: string) {
  let previous = new Uint8Array(value.length + 1);
  previous[0] = 1;
  for (let i = 0; i < pattern.length; i++) {
    const token = pattern[i];
    const deep = token === "*" && pattern[i + 1] === "*";
    if (deep) i++;
    const next = new Uint8Array(value.length + 1);
    if (token === "*") next[0] = previous[0];
    for (let j = 1; j <= value.length; j++) {
      const c = value[j - 1];
      next[j] = token === "*" ? previous[j] || ((deep || c !== "/") ? next[j - 1] : 0)
        : (token === c || (token === "?" && c !== "/")) ? previous[j - 1] : 0;
    }
    previous = next;
  }
  return previous[value.length] === 1;
}
