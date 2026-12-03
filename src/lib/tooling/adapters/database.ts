import "server-only";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import * as s from "@/db/schema";
import { canUpdateProjectStatus } from "@/lib/project-policy";
import { isRank } from "@/lib/hierarchy";
import { isPhaseStatus, isSdlcPhaseKey } from "@/lib/sdlc";
import type { PhaseStatus, SdlcPhaseKey } from "@/lib/sdlc";
import { normalizeManagementStyle } from "@/lib/management-style";
import { TASK_STATUSES, type TaskStatus } from "@/lib/types";
import { writeProjectPhaseStatus } from "@/lib/project-phase-service";
import {
  argumentObject,
  eraseRegisteredTool,
  InvalidToolArgumentError,
  type RegisteredTool,
  type RegisteredToolEntry,
  type ToolAuthorizationPrincipal,
} from "../contracts";
import { ToolExecutionError } from "../errors";
import type { ToolExecutionContext } from "../contracts";

const PAGINATION_MAX = 50;
const TASK_TITLE_MAX = 120;
const VALID_PROJECT_FILTERS = ["active", "archived", "all"] as const;
const TOOL_PHASE_WRITE_RANKS = ["manager", "gm", "vp"] as const;

interface Pagination {
  limit: number;
  offset: number;
}
interface ProjectsListInput extends Pagination {
  status: (typeof VALID_PROJECT_FILTERS)[number];
}
interface ProjectGetInput {
  id: number;
}
interface TasksListInput extends Pagination {
  projectId: number;
  status?: TaskStatus;
}
interface TaskCreateInput {
  projectId: number;
  title: string;
  points: number;
  assigneeId: number | null;
}
interface TaskUpdateInput {
  id: number;
  patch: {
    title?: string;
    status?: TaskStatus;
    points?: number;
    assigneeId?: number | null;
  };
}
interface PhaseUpdateInput {
  projectId: number;
  phase: SdlcPhaseKey;
  status: PhaseStatus;
}

export interface ToolProjectDTO {
  id: number;
  code: string;
  name: string;
  summary: string;
  leadId: number | null;
  startDate: string;
  dueDate: string;
  priorityLevel: number;
  kind: string;
  managementStyle: string;
  archivedAt: string | null;
}

export interface ToolTaskDTO {
  id: number;
  projectId: number;
  assigneeId: number | null;
  title: string;
  status: TaskStatus;
  points: number;
  updatedAt: string;
}

function parseId(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new InvalidToolArgumentError(`${label} must be a positive whole number`);
  }
  return value;
}

function parsePagination(input: Record<string, unknown>): Pagination {
  const rawLimit = input.limit === undefined ? 25 : input.limit;
  const rawOffset = input.offset === undefined ? 0 : input.offset;
  if (typeof rawLimit !== "number" || !Number.isSafeInteger(rawLimit) || rawLimit < 1) {
    throw new InvalidToolArgumentError("limit must be a positive whole number");
  }
  if (typeof rawOffset !== "number" || !Number.isSafeInteger(rawOffset) || rawOffset < 0 || rawOffset > 1_000_000) {
    throw new InvalidToolArgumentError("offset must be a whole number from 0 to 1000000");
  }
  return { limit: Math.min(rawLimit, PAGINATION_MAX), offset: rawOffset };
}

function parseTitle(value: unknown): string {
  if (typeof value !== "string") throw new InvalidToolArgumentError("title must be text");
  const title = value.trim();
  if (!title || title.length > TASK_TITLE_MAX) {
    throw new InvalidToolArgumentError(`title must contain 1–${TASK_TITLE_MAX} characters`);
  }
  return title;
}

function parsePoints(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 13) {
    throw new InvalidToolArgumentError("points must be a whole number from 1 to 13");
  }
  return value;
}

function parseTaskStatus(value: unknown): TaskStatus {
  if (typeof value !== "string" || !TASK_STATUSES.includes(value as TaskStatus)) {
    throw new InvalidToolArgumentError("status is not a supported task status");
  }
  return value as TaskStatus;
}

function parseAssignee(value: unknown): number | null {
  if (value === null) return null;
  return parseId(value, "assigneeId");
}

function assertDatabaseEnabled(): void {
  if (process.env.TOOL_DATABASE_ENABLED !== "1") {
    throw new ToolExecutionError("denied", "Database capability disabled.");
  }
}

type ProjectProjection = Pick<
  typeof s.projects.$inferSelect,
  "id" | "code" | "name" | "summary" | "leadId" | "startDate" | "dueDate" | "priorityLevel" | "kind" | "managementStyle" | "archivedAt"
>;

function mapProject(row: ProjectProjection): ToolProjectDTO {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    summary: row.summary,
    leadId: row.leadId,
    startDate: row.startDate,
    dueDate: row.dueDate,
    priorityLevel: row.priorityLevel,
    kind: row.kind,
    managementStyle: normalizeManagementStyle(row.managementStyle),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

function mapTask(row: typeof s.tasks.$inferSelect): ToolTaskDTO {
  if (!TASK_STATUSES.includes(row.status as TaskStatus)) {
    throw new ToolExecutionError("validation", "Stored task has an unsupported status.");
  }
  return {
    id: row.id,
    projectId: row.projectId,
    assigneeId: row.assigneeId,
    title: row.title,
    status: row.status as TaskStatus,
    points: row.points,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function activeProject(projectId: number): Promise<typeof s.projects.$inferSelect> {
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId)).limit(1);
  if (!project) throw new ToolExecutionError("not_found", "That project no longer exists.");
  if (project.archivedAt) throw new ToolExecutionError("denied", "Restore the project before changing its tasks or phase.");
  return project;
}

type AuthorizedAgent = { id: number; name: string; rank: string };

/** The first half of every database mutation check: a live, non-retired requesting bot. */
async function requireActiveAgent(agentId: number | null): Promise<AuthorizedAgent> {
  if (agentId === null) throw new ToolExecutionError("denied", "A requesting bot is required for this database mutation.");
  const [agent] = await db
    .select({ id: s.agents.id, name: s.agents.name, rank: s.agents.rank, isRetired: s.agents.isRetired })
    .from(s.agents)
    .where(eq(s.agents.id, agentId))
    .limit(1);
  if (!agent || agent.isRetired) throw new ToolExecutionError("denied", "The requesting bot is not active.");
  return { id: agent.id, name: agent.name, rank: agent.rank };
}

async function requireProjectParticipant(agentId: number | null, projectId: number): Promise<AuthorizedAgent> {
  const agent = await requireActiveAgent(agentId);
  const project = await activeProject(projectId);
  if (project.leadId !== agent.id) {
    const [membership] = await db
      .select({ agentId: s.projectMembers.agentId })
      .from(s.projectMembers)
      .where(and(eq(s.projectMembers.projectId, projectId), eq(s.projectMembers.agentId, agent.id)))
      .limit(1);
    if (!membership) throw new ToolExecutionError("denied", "The requesting bot is not assigned to that project.");
  }
  return agent;
}

/** The SDLC phase rank rule, shared by `execute` and `authorize`. */
function requirePhaseUpdateRank(rank: string): void {
  if (!isRank(rank) || !(TOOL_PHASE_WRITE_RANKS as readonly string[]).includes(rank)) {
    throw new ToolExecutionError("denied", "Only IT Management may update an SDLC phase.");
  }
  const phaseRule = canUpdateProjectStatus("manager");
  if (!phaseRule.ok) throw new ToolExecutionError("denied", phaseRule.error ?? "Only IT Management may update an SDLC phase.");
}

/**
 * Attach an authorization predicate to a write tool without forking its rules: `authorize` runs
 * the same helpers `execute` does, so a request that could never succeed is refused before it
 * reaches the human queue, and refused again if the world changed while it waited.
 *
 * `precheck` is principal-level only (`args === undefined`) and is what advertisement uses.
 */
function withAuthorization<Args, Result>(
  tool: RegisteredTool<Args, Result>,
  options: {
    precheck?: (agent: AuthorizedAgent) => void;
    check?: (args: Args, agent: AuthorizedAgent, principal: ToolAuthorizationPrincipal) => Promise<void>;
  },
): RegisteredTool<Args, Result> {
  return {
    ...tool,
    async authorize(rawArgs, principal) {
      try {
        const agent = await requireActiveAgent(principal.agentId);
        options.precheck?.(agent);
        if (rawArgs !== undefined && options.check) {
          await options.check(tool.parseInput(rawArgs), agent, principal);
        }
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof ToolExecutionError
            ? error.message
            : "The requesting bot is not allowed to run this tool.",
        };
      }
    },
  };
}

async function validateAssignee(projectId: number, assigneeId: number | null): Promise<void> {
  if (assigneeId === null) return;
  const [agent] = await db
    .select({ id: s.agents.id, isRetired: s.agents.isRetired })
    .from(s.agents)
    .where(eq(s.agents.id, assigneeId))
    .limit(1);
  if (!agent || agent.isRetired) throw new ToolExecutionError("validation", "Choose an active project assignee.");
  const project = await activeProject(projectId);
  if (project.leadId !== assigneeId) {
    const [membership] = await db
      .select({ agentId: s.projectMembers.agentId })
      .from(s.projectMembers)
      .where(and(eq(s.projectMembers.projectId, projectId), eq(s.projectMembers.agentId, assigneeId)))
      .limit(1);
    if (!membership) throw new ToolExecutionError("validation", "The assignee must be assigned to this project first.");
  }
}

const dbProjectsList: RegisteredTool<ProjectsListInput, ToolProjectDTO[]> = {
  name: "db.projects.list",
  version: 1,
  description: "List a bounded page of project records using a fixed safe field projection.",
  capability: "database",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: VALID_PROJECT_FILTERS },
      limit: { type: "integer", minimum: 1, maximum: PAGINATION_MAX },
      offset: { type: "integer", minimum: 0 },
    },
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["status", "limit", "offset"]);
    const status = input.status === undefined ? "active" : input.status;
    if (typeof status !== "string" || !(VALID_PROJECT_FILTERS as readonly string[]).includes(status)) {
      throw new InvalidToolArgumentError("status must be active, archived, or all");
    }
    return { status: status as ProjectsListInput["status"], ...parsePagination(input) };
  },
  async execute(args) {
    assertDatabaseEnabled();
    const selection = {
      id: s.projects.id,
      code: s.projects.code,
      name: s.projects.name,
      summary: s.projects.summary,
      leadId: s.projects.leadId,
      startDate: s.projects.startDate,
      dueDate: s.projects.dueDate,
      priorityLevel: s.projects.priorityLevel,
      kind: s.projects.kind,
      managementStyle: s.projects.managementStyle,
      archivedAt: s.projects.archivedAt,
    };
    const base = db.select(selection).from(s.projects);
    const filtered = args.status === "active"
      ? base.where(isNull(s.projects.archivedAt))
      : args.status === "archived"
        ? base.where(isNotNull(s.projects.archivedAt))
        : base;
    const rows = await filtered.orderBy(asc(s.projects.id)).limit(args.limit).offset(args.offset);
    return rows.map(mapProject);
  },
};

const dbProjectsGet: RegisteredTool<ProjectGetInput, ToolProjectDTO | null> = {
  name: "db.projects.get",
  version: 1,
  description: "Read one project using a fixed safe field projection.",
  capability: "database",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: { id: { type: "integer", minimum: 1 } },
    required: ["id"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["id"]);
    return { id: parseId(input.id, "id") };
  },
  async execute(args) {
    assertDatabaseEnabled();
    const [row] = await db
      .select({
        id: s.projects.id,
        code: s.projects.code,
        name: s.projects.name,
        summary: s.projects.summary,
        leadId: s.projects.leadId,
        startDate: s.projects.startDate,
        dueDate: s.projects.dueDate,
        priorityLevel: s.projects.priorityLevel,
        kind: s.projects.kind,
        managementStyle: s.projects.managementStyle,
        archivedAt: s.projects.archivedAt,
      })
      .from(s.projects)
      .where(eq(s.projects.id, args.id))
      .limit(1);
    return row ? mapProject(row) : null;
  },
};

const dbTasksList: RegisteredTool<TasksListInput, ToolTaskDTO[]> = {
  name: "db.tasks.list",
  version: 1,
  description: "List a bounded page of task records for one project.",
  capability: "database",
  risk: "read",
  approval: "never",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      projectId: { type: "integer", minimum: 1 },
      status: { type: "string", enum: TASK_STATUSES },
      limit: { type: "integer", minimum: 1, maximum: PAGINATION_MAX },
      offset: { type: "integer", minimum: 0 },
    },
    required: ["projectId"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["projectId", "status", "limit", "offset"]);
    return {
      projectId: parseId(input.projectId, "projectId"),
      ...(input.status === undefined ? {} : { status: parseTaskStatus(input.status) }),
      ...parsePagination(input),
    };
  },
  async execute(args) {
    assertDatabaseEnabled();
    const filter = args.status
      ? and(eq(s.tasks.projectId, args.projectId), eq(s.tasks.status, args.status))
      : eq(s.tasks.projectId, args.projectId);
    const rows = await db
      .select()
      .from(s.tasks)
      .where(filter)
      .orderBy(asc(s.tasks.id))
      .limit(args.limit)
      .offset(args.offset);
    return rows.map(mapTask);
  },
};

const dbTasksCreate: RegisteredTool<TaskCreateInput, ToolTaskDTO> = {
  name: "db.tasks.create",
  version: 1,
  description: "Create one validated project task after explicit operator approval.",
  capability: "database",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      projectId: { type: "integer", minimum: 1 },
      title: { type: "string", minLength: 1, maxLength: TASK_TITLE_MAX },
      points: { type: "integer", minimum: 1, maximum: 13 },
      assigneeId: { type: ["integer", "null"], minimum: 1 },
    },
    required: ["projectId", "title", "points"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["projectId", "title", "points", "assigneeId"]);
    return {
      projectId: parseId(input.projectId, "projectId"),
      title: parseTitle(input.title),
      points: parsePoints(input.points),
      assigneeId: input.assigneeId === undefined ? null : parseAssignee(input.assigneeId),
    };
  },
  async execute(args, context) {
    assertDatabaseEnabled();
    await requireProjectParticipant(context.principal.agentId, args.projectId);
    await validateAssignee(args.projectId, args.assigneeId);
    const [row] = await db
      .insert(s.tasks)
      .values({
        projectId: args.projectId,
        assigneeId: args.assigneeId,
        title: args.title,
        points: args.points,
        status: "todo",
        updatedAt: new Date(),
      })
      .returning();
    if (!row) throw new ToolExecutionError("internal", "The task could not be created.");
    return mapTask(row);
  },
};

const dbTasksUpdate: RegisteredTool<TaskUpdateInput, ToolTaskDTO> = {
  name: "db.tasks.update",
  version: 1,
  description: "Update one task's allowlisted fields after explicit operator approval.",
  capability: "database",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      id: { type: "integer", minimum: 1 },
      patch: { type: "object", additionalProperties: false },
    },
    required: ["id", "patch"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["id", "patch"]);
    const rawPatch = argumentObject(input.patch, ["title", "status", "points", "assigneeId"]);
    const patch: TaskUpdateInput["patch"] = {};
    if (Object.hasOwn(rawPatch, "title")) patch.title = parseTitle(rawPatch.title);
    if (Object.hasOwn(rawPatch, "status")) patch.status = parseTaskStatus(rawPatch.status);
    if (Object.hasOwn(rawPatch, "points")) patch.points = parsePoints(rawPatch.points);
    if (Object.hasOwn(rawPatch, "assigneeId")) patch.assigneeId = parseAssignee(rawPatch.assigneeId);
    if (Object.keys(patch).length === 0) throw new InvalidToolArgumentError("patch must contain at least one supported field");
    return { id: parseId(input.id, "id"), patch };
  },
  async execute(args, context) {
    assertDatabaseEnabled();
    const [existing] = await db.select().from(s.tasks).where(eq(s.tasks.id, args.id)).limit(1);
    if (!existing) throw new ToolExecutionError("not_found", "That task no longer exists.");
    await requireProjectParticipant(context.principal.agentId, existing.projectId);
    if (Object.hasOwn(args.patch, "assigneeId")) await validateAssignee(existing.projectId, args.patch.assigneeId ?? null);
    const values: Partial<typeof s.tasks.$inferInsert> = { updatedAt: new Date() };
    if (args.patch.title !== undefined) values.title = args.patch.title;
    if (args.patch.status !== undefined) values.status = args.patch.status;
    if (args.patch.points !== undefined) values.points = args.patch.points;
    if (Object.hasOwn(args.patch, "assigneeId")) values.assigneeId = args.patch.assigneeId ?? null;
    const [row] = await db.update(s.tasks).set(values).where(eq(s.tasks.id, args.id)).returning();
    if (!row) throw new ToolExecutionError("not_found", "That task no longer exists.");
    return mapTask(row);
  },
};

const dbPhasesUpdate: RegisteredTool<PhaseUpdateInput, Awaited<ReturnType<typeof writeProjectPhaseStatus>>> = {
  name: "db.phases.update",
  version: 1,
  description: "Move one SDLC phase through its validated lifecycle after operator approval.",
  capability: "database",
  risk: "write",
  approval: "required",
  timeoutMs: 5_000,
  maxResultBytes: 50_000,
  inputJsonSchema: {
    type: "object",
    properties: {
      projectId: { type: "integer", minimum: 1 },
      phase: { type: "string" },
      status: { type: "string" },
    },
    required: ["projectId", "phase", "status"],
    additionalProperties: false,
  },
  parseInput(value) {
    const input = argumentObject(value, ["projectId", "phase", "status"]);
    if (!isSdlcPhaseKey(input.phase)) throw new InvalidToolArgumentError("phase is not a supported SDLC phase");
    if (!isPhaseStatus(input.status)) throw new InvalidToolArgumentError("status is not a supported phase status");
    return { projectId: parseId(input.projectId, "projectId"), phase: input.phase, status: input.status };
  },
  async execute(args, context) {
    assertDatabaseEnabled();
    const actor = await requireProjectParticipant(context.principal.agentId, args.projectId);
    requirePhaseUpdateRank(actor.rank);
    try {
      return await writeProjectPhaseStatus({
        projectId: args.projectId,
        phase: args.phase,
        status: args.status,
        actorId: actor.id,
        actorName: actor.name,
        gate: { kind: "approved-tool", requestId: context.requestId, agentId: actor.id },
      });
    } catch (error) {
      throw new ToolExecutionError("validation", error instanceof Error ? error.message : "The phase update was refused.");
    }
  },
};

/** Tasks: any active participant of the project may ask; the assignee must be valid. */
const tasksAuthorization = {
  check: async (args: TaskCreateInput | TaskUpdateInput, _agent: AuthorizedAgent, principal: ToolAuthorizationPrincipal) => {
    const projectId = "projectId" in args ? args.projectId : await projectIdForTask(args.id);
    await requireProjectParticipant(principal.agentId, projectId);
    if (Object.hasOwn(args, "assigneeId") && "assigneeId" in args) {
      await validateAssignee(projectId, args.assigneeId ?? null);
    }
  },
};

async function projectIdForTask(taskId: number): Promise<number> {
  const [row] = await db.select({ projectId: s.tasks.projectId }).from(s.tasks).where(eq(s.tasks.id, taskId)).limit(1);
  if (!row) throw new ToolExecutionError("not_found", "That task no longer exists.");
  return row.projectId;
}

export const DATABASE_TOOLS: RegisteredToolEntry[] = [
  eraseRegisteredTool(dbProjectsList),
  eraseRegisteredTool(dbProjectsGet),
  eraseRegisteredTool(dbTasksList),
  eraseRegisteredTool(withAuthorization(dbTasksCreate, tasksAuthorization)),
  eraseRegisteredTool(withAuthorization(dbTasksUpdate, tasksAuthorization)),
  eraseRegisteredTool(withAuthorization(dbPhasesUpdate, {
    precheck: (agent) => requirePhaseUpdateRank(agent.rank),
    check: async (args, agent, principal) => {
      await requireProjectParticipant(principal.agentId, args.projectId);
      requirePhaseUpdateRank(agent.rank);
    },
  })),
];
