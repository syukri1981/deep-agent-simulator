import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { agents, projectMembers, projects, sdlcArtifacts } from "@/db/schema";
import { requireStaffAccess } from "@/lib/auth/session";
import { RANKS, RANK_META, type Rank } from "@/lib/hierarchy";
import { isSdlcPhaseKey } from "@/lib/sdlc";
import { parseVirtualPath } from "./virtual-path";
import { SandboxClientError, executeSandboxTransportOnce } from "./sandbox-transport";

const ALLOWED_EXECUTABLES = new Set(["wc", "sha256sum"] as const);
const SAFE_FILE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const projectAllowlist = () => new Set((process.env.SANDBOX_ALLOWED_PROJECTS ?? "").split(",").filter((item) => /^\d+$/.test(item)).map(Number));
const executableAllowlist = () => new Set((process.env.SANDBOX_ALLOWED_COMMANDS ?? "").split(",").filter(Boolean));

/** Execute a human-requested read-only inspection over published, audience-visible project artifacts. */
export async function executeAuthorizedSandboxArtifacts(input: {
  projectId: number;
  agentId: number;
  executable: "wc" | "sha256sum";
  files: Array<{ artifactPath: string; as: string }>;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const access = await requireStaffAccess();
  if (access.mode !== "session" || process.env.SANDBOX_ENABLED !== "true"
    || process.env.SANDBOX_GOVERNANCE_ENABLED !== "true"
    || process.env.SDLC_VFS_ENABLED !== "true" || process.env.SDLC_VFS_ARTIFACTS_ENABLED !== "true"
    || !Number.isSafeInteger(input.projectId) || input.projectId < 1
    || !Number.isSafeInteger(input.agentId) || input.agentId < 1
    || !projectAllowlist().has(input.projectId)
    || !ALLOWED_EXECUTABLES.has(input.executable)
    || !executableAllowlist().has(input.executable)
    || !Array.isArray(input.files) || input.files.length < 1 || input.files.length > 32) {
    throw new SandboxClientError("sandbox_unavailable");
  }
  const [project] = await db.select({ code: projects.code }).from(projects)
    .where(and(eq(projects.id, input.projectId), isNull(projects.archivedAt))).limit(1);
  const [member] = await db.select({ id: agents.id, rank: agents.rank, department: agents.department })
    .from(projectMembers).innerJoin(agents, eq(agents.id, projectMembers.agentId))
    .where(and(eq(projectMembers.projectId, input.projectId), eq(projectMembers.agentId, input.agentId), eq(agents.isRetired, false))).limit(1);
  if (!project || !member || !RANKS.includes(member.rank as Rank)) throw new SandboxClientError("sandbox_unavailable");
  const rank = member.rank as Rank;
  const seenNames = new Set<string>();
  const staged: Array<{ name: string; content: Buffer }> = [];
  let totalBytes = 0;
  for (const file of input.files) {
    if (!file || typeof file.artifactPath !== "string" || typeof file.as !== "string"
      || file.as.length > 255 || file.as.split("/").some((part) => !SAFE_FILE.test(part) || part.endsWith("."))
      || seenNames.has(file.as)) throw new SandboxClientError("sandbox_unavailable");
    const parsed = parseVirtualPath(file.artifactPath);
    const segments = parsed?.mount === "artifacts" ? parsed.relativePath.split("/") : [];
    if (!parsed || segments.length < 3 || segments[0] !== project.code || !isSdlcPhaseKey(segments[1])) {
      throw new SandboxClientError("sandbox_unavailable");
    }
    const artifactPath = segments.slice(2).join("/");
    const [artifact] = await db.select({ content: sdlcArtifacts.content, byteLength: sdlcArtifacts.byteLength, audience: sdlcArtifacts.audience })
      .from(sdlcArtifacts)
      .where(and(eq(sdlcArtifacts.projectId, input.projectId), eq(sdlcArtifacts.phase, segments[1]),
        eq(sdlcArtifacts.path, artifactPath), eq(sdlcArtifacts.status, "published")))
      .orderBy(desc(sdlcArtifacts.version)).limit(1);
    if (!artifact || !artifact.audience || !RANKS.includes(artifact.audience as Rank)
      || RANK_META[artifact.audience as Rank].level < RANK_META[rank].level) throw new SandboxClientError("sandbox_unavailable");
    const content = Buffer.from(artifact.content, "utf8");
    if (content.length !== artifact.byteLength || content.length > 1_048_576) throw new SandboxClientError("sandbox_unavailable");
    totalBytes += content.length;
    if (totalBytes > 1_048_576) throw new SandboxClientError("sandbox_unavailable");
    seenNames.add(file.as);
    staged.push({ name: file.as, content });
  }
  const requestId = randomBytes(18).toString("base64url");
  const request = {
    contractVersion: "sandbox.v1",
    requestId,
    principal: { agentId: input.agentId, projectId: input.projectId },
    command: { executable: input.executable, args: staged.map(({ name }) => name), cwd: "." },
    timeoutMs: 30_000,
    limits: { maxOutputBytes: 16_384, maxArtifactBytes: 0, maxArtifacts: 0 },
    inputs: staged.map(({ name, content }) => ({ name, contentBase64: content.toString("base64") })),
  };
  return executeSandboxTransportOnce({ request, timeoutMs: 40_000, signal: input.signal });
}
