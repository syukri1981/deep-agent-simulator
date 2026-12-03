import {
  type AnySQLiteColumn,
  index,
  integer,
  real,
  sqliteTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import type { MeetingLine, ModelHeader, ScrumEntry } from "@/lib/types";
import type { ToolErrorCategory, ToolRequestStatus, ToolSource } from "@/lib/tooling/contracts";

/** Catalogue of AI models the CEO can attach to a bot. */
export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});

export const aiModels = sqliteTable("ai_models", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  label: text("label").notNull(),
  provider: text("provider").notNull(), // openai | anthropic | google | opencode | opencode_payg
  modelId: text("model_id").notNull(),
  note: text("note").notNull().default(""),
  // Environment variable slot holding this model's API key, e.g. OPENCODE_API_KEY_2.
  // Null means the provider's primary slot. Secrets are never stored in the database.
  keySlot: text("key_slot"),
  // Custom request headers (name / mode / prefix / value). JSON so a model can carry several.
  headers: text("headers", { mode: "json" }).$type<ModelHeader[]>().notNull().default([]),
  // Per-model User-Agent override; empty falls back to the workspace default.
  userAgent: text("user_agent").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
});

/**
 * Phase 3E: staff-maintained model pricing (plan §3.4 D4 Option A, issue #23).
 * Models never set prices; a missing or unexpired-out row means cost is `unknown`,
 * never a guess. Money is integer minor units per 1M tokens (IDR whole rupiah, same
 * rule as `project_budgets`/`finance_entries`). `effective_to` NULL means the price
 * never expires — the `isExpired` semantics of `sdlc-harness/gates/ledger.ts`.
 */
export const modelPricing = sqliteTable(
  "model_pricing",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    provider: text("provider").notNull(), // openai | anthropic | google | opencode | opencode_payg
    modelId: text("model_id").notNull(),
    currency: text("currency").notNull().default("IDR"),
    /** Price per 1M input tokens, integer minor units. */
    inputPerMillionMinor: integer("input_per_million_minor").notNull(),
    /** Price per 1M output tokens, integer minor units. */
    outputPerMillionMinor: integer("output_per_million_minor").notNull(),
    effectiveFrom: integer("effective_from", { mode: "timestamp_ms" }).notNull(),
    /** NULL = never expires (inclusive expiry boundary at equality, per `isExpired`). */
    effectiveTo: integer("effective_to", { mode: "timestamp_ms" }),
    /** Where the number came from (vendor page, invoice, staff note) — free text, staff-owned. */
    sourceLabel: text("source_label").notNull().default(""),
    createdById: integer("created_by_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("model_pricing_model_idx").on(t.provider, t.modelId)],
);

export const skills = sqliteTable("skills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  category: text("category").notNull().default("General"),
  // How the bot should use the skill. Written into every prompt that mentions the skill,
  // so the CEO can tune behaviour without editing personas one by one.
  definition: text("definition").notNull().default(""),
  slug: text("slug"),
  playbookMarkdown: text("playbook_markdown"),
  recommendedTools: text("recommended_tools", { mode: "json" }).$type<string[]>(),
  sdlcPhases: text("sdlc_phases", { mode: "json" }).$type<string[]>(),
  playbookAudience: text("playbook_audience"),
}, (t) => [uniqueIndex("skills_slug_idx").on(t.slug)]);

export const agents = sqliteTable("agents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  title: text("title").notNull(),
  tier: text("tier").notNull(), // c_level | management | employee | concierge | security
  // Place on the company ladder: ceo | cfo | cto | director | vp | gm | manager | officer | staff
  rank: text("rank").notNull().default("staff"),
  department: text("department").notNull().default(""),
  room: text("room").notNull(), // home room key in the office plan
  deskIndex: integer("desk_index").notNull().default(0),
  modelId: integer("model_id").references(() => aiModels.id, { onDelete: "set null" }),
  persona: text("persona").notNull().default(""),
  gender: text("gender").notNull().default("neutral"),
  avatar: text("avatar").notNull().default(""),
  accent: text("accent").notNull().default("#4fcb9b"),
  shirtColor: text("shirt_color").notNull().default("#3b82f6"),
  hairColor: text("hair_color").notNull().default("#352922"),
  isOwner: integer("is_owner", { mode: "boolean" }).notNull().default(false),
  /** Soft-retired staff remain available to historical records but are excluded from the live roster. */
  isRetired: integer("is_retired", { mode: "boolean" }).notNull().default(false),
  // Working day, in minutes from midnight. 540 working minutes + 60 break minutes by default.
  shiftStartMin: integer("shift_start_min").notNull().default(540),
  breakStartMin: integer("break_start_min").notNull().default(780),
  workMinutes: integer("work_minutes").notNull().default(540),
  breakMinutes: integer("break_minutes").notNull().default(60),
  overtimeMinutes: integer("overtime_minutes").notNull().default(0),
  lunchVenue: text("lunch_venue").notNull().default("cafeteria"), // cafeteria | restaurant
  breakfast: integer("breakfast", { mode: "boolean" }).notNull().default(true),
  smoker: integer("smoker", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const agentSkills = sqliteTable(
  "agent_skills",
  {
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    skillId: integer("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.skillId] })],
);

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull().default(""),
  leadId: integer("lead_id").references(() => agents.id, { onDelete: "set null" }),
  startDate: text("start_date").notNull(),
  dueDate: text("due_date").notNull(),
  standupMin: integer("standup_min").notNull().default(570),
  // Display label derived from `priorityLevel`: high (1–2), medium (3), low (4–5).
  priority: text("priority").notNull().default("medium"), // high | medium | low
  // Numeric priority on a 1–5 scale. 1 is the most critical; levels 1–2 are CTO territory.
  priorityLevel: integer("priority_level").notNull().default(3),
  // feature | bugfix — a bug fix or patch project may always be opened by management.
  kind: text("kind").notNull().default("feature"),
  // Delivery style: prince2 | waterfall | agile | hybrid | kanban. The seven SDLC phases
  // stay shared; the style groups them into stages and picks the management visualisation.
  // Nullable so rows created before styles existed keep rendering (reads default to waterfall).
  managementStyle: text("management_style"),
  // Removing a project archives it, so tasks, phases, reviews, reports and requests stay on record.
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
});

export const projectMembers = sqliteTable(
  "project_members",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.agentId] })],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assigneeId: integer("assignee_id").references(() => agents.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    status: text("status").notNull().default("todo"), // todo | in_progress | review | blocked | done
    points: integer("points").notNull().default(3),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("tasks_project_idx").on(t.projectId)],
);

export const visitors = sqliteTable("visitors", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  fullName: text("full_name").notNull(),
  company: text("company").notNull().default(""),
  purpose: text("purpose").notNull(),
  hostId: integer("host_id").references(() => agents.id, { onDelete: "set null" }),
  badgeCode: text("badge_code").notNull(),
  checkedInAt: integer("checked_in_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  checkedOutAt: integer("checked_out_at", { mode: "timestamp_ms" }),
  gender: text("gender").notNull().default("neutral"),
  accessCode: text("access_code"),
  accessExpiresAt: integer("access_expires_at", { mode: "timestamp_ms" }),
  lastTourAt: integer("last_tour_at", { mode: "timestamp_ms" }),
}, (t) => [uniqueIndex("visitors_access_code_unique_idx").on(t.accessCode)]);

/** One shared, case-folded workspace login. Password material never leaves the server. */
export const authUsers = sqliteTable("auth_users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  agentId: integer("agent_id").references(() => agents.id, { onDelete: "set null" }),
  enterpriseName: text("enterprise_name").notNull().default("RADOF-Ai"),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  isOperator: integer("is_operator", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  lastSignInAt: integer("last_sign_in_at", { mode: "timestamp_ms" }),
}, (t) => [
  index("auth_users_agent_idx").on(t.agentId),
  uniqueIndex("auth_users_single_operator_idx").on(t.isOperator).where(sql`${t.isOperator} = 1`),
]);

/** Opaque, revocable staff sessions; the cookie value is only `id`. */
export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  userAgentHash: text("user_agent_hash").notNull().default(""),
}, (t) => [
  index("auth_sessions_user_idx").on(t.userId),
  index("auth_sessions_expires_idx").on(t.expiresAt),
]);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id").notNull(),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant
    content: text("content").notNull(),
    source: text("source").notNull().default("user"), // user | model | local
    sourceLabel: text("source_label").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("chat_session_idx").on(t.sessionId, t.agentId)],
);

/**
 * A durable conversation: one bot, one owner, one opaque session key that `chat_messages` already
 * uses. Archiving hides a conversation from the active list and freezes the composer; nothing here
 * deletes message history.
 */
export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** The opaque key the browser sends; also the `chat_messages.session_id` this row describes. */
    sessionId: text("session_id").notNull(),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** The owner who started the conversation. Null stays readable but is not listed. */
    ownerId: integer("owner_id").references(() => agents.id, { onDelete: "set null" }),
    /**
     * The human employee whose own workstation chat this conversation is. Null for staff
     * conversations. Employee rows always have `owner_id` NULL, which the staff /chats
     * listings already exclude, so the two principals never read each other's threads.
     */
    employeeAccountId: integer("employee_account_id").references(() => employeeAccounts.id, { onDelete: "set null" }),
    title: text("title").notNull().default(""),
    /** "How this conversation should go", validated server-side before it is stored. */
    steer: text("steer").notNull().default(""),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    uniqueIndex("chat_session_key").on(t.sessionId),
    index("chat_session_owner_idx").on(t.ownerId, t.agentId),
    index("chat_session_employee_idx").on(t.employeeAccountId, t.agentId),
    index("chat_session_archived_idx").on(t.archivedAt),
  ],
);

export const chatMemories = sqliteTable(
  "chat_memories",
  {
    sessionId: text("session_id").notNull(),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    content: text("content").notNull().default(""),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.agentId] })],
);

/**
 * Append-only validation events for chat replies: helpful/not-helpful votes and chip/link clicks.
 * This is a measurement trail, not an audit or AI-call trail. Rows are never edited or deleted;
 * the retention rule marks them `archivedAt` so they leave the summary without vanishing.
 */
export const chatFeedback = sqliteTable(
  "chat_feedback",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id").notNull(),
    agentId: integer("agent_id").references(() => agents.id, { onDelete: "set null" }),
    messageId: integer("message_id").references(() => chatMessages.id, { onDelete: "set null" }),
    ownerId: integer("owner_id").references(() => agents.id, { onDelete: "set null" }),
    kind: text("kind").notNull(), // helpful | not_helpful | clear_vote | click
    targetKind: text("target_kind").notNull().default(""), // page | link | ""
    targetRef: text("target_ref").notNull().default(""), // pathname or hostname only
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("chat_feedback_owner_created_idx").on(t.ownerId, t.createdAt),
    index("chat_feedback_message_idx").on(t.sessionId, t.messageId),
    index("chat_feedback_kind_created_idx").on(t.kind, t.createdAt),
  ],
);

export const assistantSettings = sqliteTable("assistant_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
});

export const dressCodeDays = sqliteTable("dress_code_days", {
  date: text("date").primaryKey(),
  label: text("label").notNull(),
  style: text("style").notNull().default("standard"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
});

export const scrumNotes = sqliteTable(
  "scrum_notes",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    heldAt: integer("held_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    summary: text("summary").notNull(),
    /** The project lead's name when the stand-up was held; the log credits the lead. */
    leadName: text("lead_name").notNull().default(""),
    entries: text("entries", { mode: "json" }).$type<ScrumEntry[]>().notNull().default([]),
    source: text("source").notNull().default("local"), // model | local
    sourceLabel: text("source_label").notNull().default(""),
  },
  (t) => [index("scrum_project_idx").on(t.projectId)],
);

/**
 * Workspace context documents, authored by the CEO and scoped to the company ladder.
 *
 * `audience` is the most junior rank that may read the document: a context written for
 * `manager` is visible to managers and every rank above them, never to officers or staff.
 * Bodies are Markdown. The shared context (see `assistant_settings.shared_context`) is
 * composed from live workspace records for every bot and is not a row here.
 */
export const contextDocuments = sqliteTable(
  "context_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    /** ceo | cfo | cto | coo | director | vp | gm | manager | officer | staff */
    audience: text("audience").notNull().default("staff"),
    authorId: integer("author_id").references(() => agents.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("context_documents_audience_idx").on(t.audience)],
);

/** A simulated internal meeting: a bot convenes one or more colleagues, or higher management summons a team. */
export const meetings = sqliteTable(
  "meetings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind").notNull().default("discussion"), // discussion | summon | smallTalk
    /** Where the meeting is held: a room key from the office plan. */
    place: text("place").notNull().default("scrum"),
    topic: text("topic").notNull().default(""),
    callerId: integer("caller_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** The caller's name at the time the meeting was held; see `project_activity.actor_name`. */
    callerName: text("caller_name").notNull().default(""),
    // JSON array of agent IDs. Kept as JSON so the row does not depend on a second join table.
    participantIds: text("participant_ids", { mode: "json" }).$type<number[]>().notNull().default([]),
    agenda: text("agenda").notNull(),
    transcript: text("transcript", { mode: "json" }).$type<MeetingLine[]>().notNull().default([]),
    source: text("source").notNull().default("local"), // model | local
    sourceLabel: text("source_label").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("meetings_caller_idx").on(t.callerId), index("meetings_created_idx").on(t.createdAt)],
);

/**
 * One two-week sprint of a project. Rows are recorded by the workspace (a stand-up run
 * opens or updates the current sprint), which is what makes velocity and burndown real
 * history instead of a date-derived guess. `status` is `active` for the sprint in flight.
 */
export const projectSprints = sqliteTable(
  "project_sprints",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sprintNumber: integer("sprint_number").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    committedPoints: integer("committed_points").notNull().default(0),
    completedPoints: integer("completed_points").notNull().default(0),
    /** active | closed */
    status: text("status").notNull().default("active"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [uniqueIndex("project_sprints_project_number_idx").on(t.projectId, t.sprintNumber)],
);

/** A dated point on a sprint's burndown. Recorded once per day per sprint by a stand-up. */
export const projectSprintSnapshots = sqliteTable(
  "project_sprint_snapshots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sprintId: integer("sprint_id")
      .notNull()
      .references(() => projectSprints.id, { onDelete: "cascade" }),
    capturedAt: integer("captured_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    remainingPoints: integer("remaining_points").notNull().default(0),
    donePoints: integer("done_points").notNull().default(0),
    /** standup | manual */
    source: text("source").notNull().default("standup"),
  },
  (t) => [index("project_sprint_snapshots_sprint_idx").on(t.sprintId, t.capturedAt)],
);

/**
 * The SDLC lifecycle of a project: the seven IBM phases, one row per phase.
 * A project is expected to carry all seven rows; `src/db/seed.ts` backfills any
 * project created before the lifecycle existed, so a project never renders a partial plan.
 */
export const projectPhases = sqliteTable(
  "project_phases",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** planning | analysis | design | coding | testing | deployment | maintenance */
    phase: text("phase").notNull(),
    /** 1–7, the place of the phase in the SDLC. */
    position: integer("position").notNull().default(1),
    /** pending | in_progress | review | completed */
    status: text("status").notNull().default("pending"),
    /** The bot accountable for the phase; defaults to the project lead. */
    ownerId: integer("owner_id").references(() => agents.id, { onDelete: "set null" }),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [uniqueIndex("project_phases_project_phase_idx").on(t.projectId, t.phase)],
);

/** Reviews and reports generated for one SDLC phase. Kept as history, newest first. */
export const projectReports = sqliteTable(
  "project_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    phase: text("phase").notNull(),
    /** review | report */
    kind: text("kind").notNull(),
    summary: text("summary").notNull().default(""),
    body: text("body").notNull().default(""),
    source: text("source").notNull().default("local"), // model | local
    sourceLabel: text("source_label").notNull().default(""),
    /** Bot that asked for the review/report. */
    authorId: integer("author_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("project_reports_project_idx").on(t.projectId, t.phase)],
);

/** A CTO request that IT Management (Manager and above) refresh a project's SDLC status. */
export const projectStatusRequests = sqliteTable(
  "project_status_requests",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    requestedById: integer("requested_by_id").references(() => agents.id, { onDelete: "set null" }),
    requestedByName: text("requested_by_name").notNull().default(""),
    /** The Manager-or-above bot asked to act. */
    targetId: integer("target_id").references(() => agents.id, { onDelete: "set null" }),
    targetName: text("target_name").notNull().default(""),
    note: text("note").notNull().default(""),
    /** open | done | cancelled */
    status: text("status").notNull().default("open"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
    resolvedById: integer("resolved_by_id").references(() => agents.id, { onDelete: "set null" }),
    resolvedByName: text("resolved_by_name").notNull().default(""),
  },
  (t) => [index("project_status_requests_project_idx").on(t.projectId)],
);

/** Append-only record of everything that happens to a project, so decisions stay auditable. */
export const projectActivity = sqliteTable(
  "project_activity",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
    /**
     * The actor's name at write time. `actor_id` is nulled when a bot is deleted, so the
     * snapshot is what keeps the recorded name readable afterwards. Empty on rows written
     * before the column existed; the audit log then resolves the name from the roster.
     */
    actorName: text("actor_name").notNull().default(""),
    /** created | archived | phase_status | member_added | member_removed | report | status_request | status_request_resolved | restored */
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("project_activity_project_idx").on(t.projectId)],
);

/**
 * One budget per project, owned by the C-suite. Money is stored in integer minor units:
 * IDR is stored as whole rupiah (its minor unit is not in circulation), so every amount in
 * this table and in `finance_entries` is a `bigint`-safe integer of rupiah.
 */
export const projectBudgets = sqliteTable(
  "project_budgets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Approved budget for the project, in minor units (whole rupiah for IDR). */
    budgetMinor: integer("budget_minor").notNull().default(0),
    /** Labour cost of one delivered story point, in the same minor units. 0 disables labour cost. */
    ratePerPointMinor: integer("rate_per_point_minor").notNull().default(0),
    /** ISO 4217 code; IDR only in practice, kept so the formatter is explicit. */
    currency: text("currency").notNull().default("IDR"),
    note: text("note").notNull().default(""),
    updatedById: integer("updated_by_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [uniqueIndex("project_budgets_project_idx").on(t.projectId)],
);

/**
 * Append-only ledger of actual, non-labour cost against a project. Corrections are new
 * rows with category `adjustment`; nothing is edited or deleted, so every figure on the
 * finance page can be traced back to the row that produced it.
 */
export const financeEntries = sqliteTable(
  "finance_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** licences | infrastructure | vendor | travel | other | adjustment */
    category: text("category").notNull().default("other"),
    description: text("description").notNull().default(""),
    /** Signed minor units: positive is a cost, negative is a credit (adjustments only). */
    amountMinor: integer("amount_minor").notNull().default(0),
    /** The day the cost was incurred, stored as YYYY-MM-DD. */
    incurredOn: text("incurred_on").notNull(),
    createdById: integer("created_by_id").references(() => agents.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("finance_entries_project_idx").on(t.projectId, t.incurredOn)],
);

/**
 * Append-only ledger of actual revenue recognised against a project, one row per
 * recognition event. Corrections are new rows with stream `adjustment`; nothing is edited
 * or deleted. The finance forecast reads this table (and only this table) for its revenue
 * history — a figure that cannot be traced to a row here does not exist.
 */
export const revenueEntries = sqliteTable(
  "revenue_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** licences | subscriptions | services | support | other | adjustment */
    stream: text("stream").notNull().default("other"),
    description: text("description").notNull().default(""),
    /** Signed minor units: positive is recognised revenue, negative is a reversal (adjustments only). */
    amountMinor: integer("amount_minor").notNull().default(0),
    /** The day the revenue was recognised, stored as YYYY-MM-DD. */
    recognisedOn: text("recognised_on").notNull(),
    createdById: integer("created_by_id").references(() => agents.id, { onDelete: "set null" }),
    createdByName: text("created_by_name").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("revenue_entries_project_idx").on(t.projectId, t.recognisedOn)],
);

/**
 * A bot's inbox. Rows are written when a real workspace event happens, fanned out to the
 * recipients the hierarchy defines, and deduplicated by `dedupe_key` so re-running the
 * same event never double-notifies. Read and dismissed state is per bot.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    /** status_request | blocked_task | sprint_closed | sprint_overrun | gate_closed | meeting_summon | context_published */
    category: text("category").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    /** Where the inbox links to, e.g. /dashboard?project=4. */
    href: text("href").notNull().default("/"),
    projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
    /** The record that caused it, so the inbox can point back without a join table. */
    sourceTable: text("source_table").notNull().default(""),
    sourceId: integer("source_id"),
    /** Stable per event and recipient: one row per bot per event. */
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("notifications_agent_dedupe_idx").on(t.agentId, t.dedupeKey),
    index("notifications_agent_state_idx").on(t.agentId, t.dismissedAt, t.createdAt),
  ],
);

/**
 * AI call telemetry: one append-only row per provider attempt made through `callProvider`.
 *
 * This is intentionally *not* part of the governance audit trail (which stores the record of
 * what the company did). It is harness observability — how the model layer behaved — kept in
 * its own table so `/audit` noise, retention marks and actor keys stay about decisions.
 *
 * Privacy: API keys, authorization values, cookies and key-slot names are never written here.
 * Header values pass through `redactHeaders` first. Request/response bodies are captured only
 * when the operator opts in (`assistant_settings.ai_call_observability`), are capped by
 * `maxBodyChars`, and set `body_truncated` when cut.
 *
 * Retention never deletes: `archived_at` hides a row from the default list.
 */
export const aiCalls = sqliteTable(
  "ai_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Correlation id handed back to the caller and used in `/ai-calls?call=` links. */
    callId: text("call_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    provider: text("provider").notNull(), // openai | anthropic | google | opencode | opencode_payg
    modelId: text("model_id").notNull(), // provider-facing model string, not the catalogue row
    /** chat | scrum | meeting | sdlc_report */
    workflow: text("workflow").notNull().default("chat"),
    // Phase 3E: nullable correlation ids (delegation / task / run). Observational only —
    // no FK, written only when a caller supplies them, and they never feed back into the
    // provider-reported usage columns below.
    delegationRunId: text("delegation_run_id"),
    agentTaskId: text("agent_task_id"),
    runId: text("run_id"),
    /** Nulled when a bot is removed; `actorName` is the snapshot that survives. */
    actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull().default(""),
    /** success | error | timeout | malformed | empty */
    status: text("status").notNull().default("error"),
    /** http_4xx | http_5xx | timeout | network | malformed | empty_reply | no_key — never raw provider text. */
    errorCategory: text("error_category"),
    latencyMs: integer("latency_ms").notNull().default(0),
    providerRequestId: text("provider_request_id"),
    // Provider-reported counts only. Estimates never land in these columns.
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheCreationTokens: integer("cache_creation_tokens"),
    totalTokens: integer("total_tokens"),
    /** provider | missing */
    usageSource: text("usage_source").notNull().default("missing"),
    /** The provider's own usage object, preserved verbatim for later inspection. */
    usageRawJson: text("usage_raw_json", { mode: "json" }).$type<Record<string, unknown> | null>(),
    requestBytes: integer("request_bytes").notNull().default(0),
    responseBytes: integer("response_bytes").notNull().default(0),
    /** SHA-256 hex of the serialized request body, so identical prompts can be matched. */
    requestHash: text("request_hash").notNull().default(""),
    requestHeadersJson: text("request_headers_json", { mode: "json" }).$type<Record<string, string> | null>(),
    responseHeadersJson: text("response_headers_json", { mode: "json" }).$type<Record<string, string> | null>(),
    requestBody: text("request_body"),
    responseBody: text("response_body"),
    bodyCaptured: integer("body_captured", { mode: "boolean" }).notNull().default(false),
    bodyTruncated: integer("body_truncated", { mode: "boolean" }).notNull().default(false),
    /** Character counts per prompt layer; estimates for diagnostics, not token counts. */
    promptComponentsJson: text("prompt_components_json", { mode: "json" })
      .$type<{ systemChars?: number; contextChars?: number; skillsChars?: number; historyChars?: number; userTurnChars?: number; totalChars?: number } | null>(),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("ai_calls_call_id_idx").on(t.callId),
    index("ai_calls_created_idx").on(t.createdAt),
    index("ai_calls_provider_idx").on(t.provider),
    index("ai_calls_workflow_idx").on(t.workflow),
    index("ai_calls_actor_idx").on(t.actorId),
    index("ai_calls_status_idx").on(t.status),
  ],
);

/**
 * Phase 3E: append-only cost posting ledger (plan §3.4 D4, issue #23). One `cost` row per
 * provider call when — and only when — provider usage and an unexpired `model_pricing` row
 * both exist; `unknown` cost produces no row (gap is derivable from `ai_calls`). A
 * `promotion` row is the idempotency marker for staff promotion into `finance_entries`
 * (D-E8): revocation-style append, never an UPDATE. Totals must always filter
 * `entry_kind = 'cost'` — promotion markers carry a NULL amount on purpose.
 */
export const agentCostPostings = sqliteTable(
  "agent_cost_postings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Deterministic unique key: `<call_id>:<method>:p<pricing_id>` (cost), `promote:<key>` (marker). */
    postingKey: text("posting_key").notNull(),
    /** cost | promotion */
    entryKind: text("entry_kind").notNull().default("cost"),
    /** Promotion markers only: the source cost posting key being marked. NULL on cost rows. */
    promotesPostingKey: text("promotes_posting_key"),
    /** `ai_calls.call_id` of the provider attempt (observational reference, no FK). */
    callId: text("call_id").notNull(),
    /** Server-resolved via the task correlation when available; NULL means unbudgeted (D-E3). */
    projectId: integer("project_id"),
    /** Copied correlation for reconciliation. */
    agentTaskId: text("agent_task_id"),
    runId: text("run_id"),
    delegationRunId: text("delegation_run_id"),
    provider: text("provider").notNull(),
    modelId: text("model_id").notNull(),
    /** `model_pricing.id` the estimate used; NULL on promotion markers. */
    pricingId: integer("pricing_id"),
    /** Integer minor units; NULL on promotion markers — totals filter `entry_kind`. */
    amountMinor: integer("amount_minor"),
    currency: text("currency").notNull().default("IDR"),
    /** Estimation method label (cost rows) or `ratih-promotion.v1` (markers). */
    method: text("method").notNull(),
    /** Confidence label, e.g. `provider-usage-staff-pricing`; never a bare number. */
    confidence: text("confidence").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    uniqueIndex("agent_cost_postings_key_idx").on(t.postingKey),
    // SQLite unique indexes permit many NULLs, so cost rows are unaffected;
    // exactly one promotion marker may exist per source posting.
    uniqueIndex("agent_cost_postings_promotes_idx").on(t.promotesPostingKey),
    index("agent_cost_postings_call_idx").on(t.callId),
    index("agent_cost_postings_project_idx").on(t.projectId, t.entryKind),
  ],
);

/**
 * Retention runs. The audit log is append-only, so retention never deletes: it records a
 * run here and marks the rows it hides. `kind` separates an archival run from a change to
 * the retention window itself, so both appear in the log's own trail.
 */
export const auditRuns = sqliteTable(
  "audit_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** archive | window */
    kind: text("kind").notNull().default("archive"),
    /** The window in force when the run happened; 0 means the window was set to "never". */
    windowDays: integer("window_days").notNull().default(0),
    /** The cutoff the run applied: rows older than this were hidden. */
    cutoffAt: integer("cutoff_at", { mode: "timestamp_ms" }).notNull(),
    rowCount: integer("row_count").notNull().default(0),
    actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
    actorName: text("actor_name").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("audit_runs_created_idx").on(t.createdAt)],
);

/**
 * The rows a run hid. One row per (trail, source id) — never a copy of the record and never
 * a delete, so the trail underneath stays intact and can still be shown through the filter.
 */
export const auditArchiveMarks = sqliteTable(
  "audit_archive_marks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    runId: integer("run_id")
      .notNull()
      .references(() => auditRuns.id, { onDelete: "cascade" }),
    /** project_activity | status_request | standup | meeting | context | finance */
    source: text("source").notNull(),
    sourceId: integer("source_id").notNull(),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    uniqueIndex("audit_archive_marks_unique_idx").on(t.source, t.sourceId),
    index("audit_archive_marks_run_idx").on(t.runId),
  ],
);

/**
 * Verification links: a RADOF project's link to one RASQ-Ai test target
 * (0..n per project). No FK cascade to `projects` — removal archives, links
 * stay readable.
 */
export const verificationLinks = sqliteTable("verification_links", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "set null" }),
  targetRef: text("target_ref").notNull(), // opaque RASQ-Ai project id; never parsed
  targetName: text("target_name").notNull(), // operator-authored snapshot of the target name
  lane: text("lane").notNull().default("web"), // web | desktop | other — advisory display only
  archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [
  index("verification_links_project_idx").on(t.projectId),
  uniqueIndex("verification_links_project_target_idx").on(t.projectId, t.targetRef),
]);

/**
 * Verification snapshots: append-only, one row per pull. Never updated.
 * `latest` per link = MAX(fetched_at, id).
 */
export const verificationSnapshots = sqliteTable("verification_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  linkId: integer("link_id")
    .notNull()
    .references(() => verificationLinks.id, { onDelete: "set null" }),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
  contractVersion: text("contract_version").notNull().default("radof-verification.v1"),
  sourceVersion: text("source_version").notNull().default(""),
  targetRef: text("target_ref").notNull(),
  targetName: text("target_name").notNull(),
  targetSurface: text("target_surface").notNull().default("web"),
  coverageJson: text("coverage_json", { mode: "json" })
    .$type<{
      requirementDocs: number;
      requirements: number;
      cases: number;
      casesTraced: number;
      workflows: number;
      workflowsRun: number;
    }>()
    .notNull()
    .default({ requirementDocs: 0, requirements: 0, cases: 0, casesTraced: 0, workflows: 0, workflowsRun: 0 }),
  truncatedJson: text("truncated_json", { mode: "json" })
    .$type<{ workflows: boolean; runs: boolean; runsOmitted: number }>()
    .notNull()
    .default({ workflows: false, runs: false, runsOmitted: 0 }),
  runsOmitted: integer("runs_omitted").notNull().default(0),
  verdict: text("verdict").notNull(), // verified | failed | inconclusive | stale — stored at write time
  verdictMethod: text("verdict_method").notNull().default("radof-verification.v1"),
  evidenceDigest: text("evidence_digest").notNull().default(""), // sha-256 of the canonical snapshot payload
  actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
  actorName: text("actor_name").notNull().default(""), // snapped at write — house rule
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [index("verification_snapshots_link_idx").on(t.linkId, t.fetchedAt)]);

/** Children of a snapshot, capped at 50 runs. */
export const verificationSnapshotRuns = sqliteTable("verification_snapshot_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  snapshotId: integer("snapshot_id")
    .notNull()
    .references(() => verificationSnapshots.id, { onDelete: "cascade" }),
  runRef: text("run_ref").notNull(),
  workflowRef: text("workflow_ref").notNull(),
  executor: text("executor").notNull(), // playwright | dry_run | desktop_robotjs | desktop_mock
  runVerdict: text("run_verdict").notNull(), // RASQ precedence, kept on the run
  statusCountsJson: text("status_counts_json", { mode: "json" })
    .$type<{ passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number }>()
    .notNull()
    .default({ passed: 0, failed: 0, warning: 0, needsReview: 0, skipped: 0, error: 0 }),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
}, (t) => [index("verification_snapshot_runs_snapshot_idx").on(t.snapshotId)]);

/**
 * Remote approval requests: an operator created one through a messaging or email
 * channel, and it awaits approve/reject from an authorized actor. Tokens are
 * single-use and short-lived; the row is the source of truth.
 */
export const approvalRequests = sqliteTable("approval_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(), // single-use, short-lived
  action: text("action").notNull(), // e.g. "phase_status_change", "verification_pull"
  description: text("description").notNull(), // human-readable summary
  payloadJson: text("payload_json", { mode: "json" }).notNull().default({}), // action input
  projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
  actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }), // who created it
  actorName: text("actor_name").notNull().default(""), // snapped at write
  status: text("status").notNull().default("pending"), // pending | approved | rejected | expired
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  resolvedById: integer("resolved_by_id").references(() => agents.id, { onDelete: "set null" }),
  resolvedByName: text("resolved_by_name").notNull().default(""),
  channel: text("channel").notNull(), // telegram | discord | whatsapp | email
  channelRef: text("channel_ref").notNull(), // chat id / email / etc.
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [
  index("approval_requests_status_idx").on(t.status),
  index("approval_requests_token_idx").on(t.token),
  index("approval_requests_expires_idx").on(t.expiresAt),
]);

/**
 * Notification log: every outbound attempt to an external channel, so a failed
 * delivery is visible and can be retried or investigated. Append-only.
 */
export const notificationLog = sqliteTable("notification_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channel: text("channel").notNull(), // telegram | discord | whatsapp | email
  recipient: text("recipient").notNull(), // chat id / email / phone
  category: text("category").notNull(), // status_request | gate_closed | verification_result | ...
  title: text("title").notNull(),
  body: text("body").notNull(),
  href: text("href"),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
  sourceTable: text("source_table"), // what record this notification describes
  sourceId: integer("source_id"),
  dedupeKey: text("dedupe_key").notNull(), // channel:dedupe_key
  status: text("status").notNull().default("sent"), // sent | failed | rate_limited
  error: text("error"), // provider error message, if any
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [
  index("notification_log_channel_idx").on(t.channel),
  index("notification_log_dedupe_idx").on(t.dedupeKey),
  index("notification_log_created_idx").on(t.createdAt),
]);

/**
 * Remote execution jobs: a bounded server action triggered from a messaging or
 * email channel via a signed command token. Append-only, never updated.
 */
export const remoteExecutionJobs = sqliteTable("remote_execution_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  token: text("token").notNull().unique(), // single-use command token
  action: text("action").notNull(), // e.g. "pull_verification_evidence", "set_project_phase_status"
  payloadJson: text("payload_json", { mode: "json" }).notNull().default({}),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
  actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
  actorName: text("actor_name").notNull().default(""), // snapped at write
  status: text("status").notNull().default("queued"), // queued | running | completed | failed | rejected
  resultJson: text("result_json", { mode: "json" }),
  error: text("error"),
  channel: text("channel").notNull(),
  channelRef: text("channel_ref").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [
  index("remote_execution_jobs_status_idx").on(t.status),
  index("remote_execution_jobs_token_idx").on(t.token),
  index("remote_execution_jobs_expires_idx").on(t.expiresAt),
]);

/** Append-only record of a CEO-started clean enterprise transition. */
export const enterpriseResets = sqliteTable("enterprise_resets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mode: text("mode").notNull(),
  scope: text("scope").notNull(),
  note: text("note").notNull().default(""),
  actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
  actorName: text("actor_name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("enterprise_resets_created_idx").on(t.createdAt)]);

/** A provider/channel-neutral, bounded tool request. Payloads are validated JSON and never copied into events. */
export const toolExecutionRequests = sqliteTable("tool_execution_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestId: text("request_id").notNull().unique(),
  toolName: text("tool_name").notNull(),
  toolVersion: integer("tool_version").notNull(),
  argumentsJson: text("arguments_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  argumentsHash: text("arguments_hash").notNull(),
  principalAgentId: integer("principal_agent_id").references(() => agents.id, { onDelete: "set null" }),
  principalNameSnapshot: text("principal_name_snapshot").notNull().default("System"),
  principalSource: text("principal_source").$type<ToolSource>().notNull(),
  source: text("source").$type<ToolSource>().notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  status: text("status").$type<ToolRequestStatus>().notNull().default("received"),
  policyVersion: integer("policy_version").notNull().default(1),
  resultJson: text("result_json", { mode: "json" }).$type<unknown | null>(),
  errorCategory: text("error_category").$type<ToolErrorCategory | null>(),
  errorDetail: text("error_detail"),
  /**
   * M2 approval challenge. Only the SHA-256 of each issued bearer is stored; the bearer itself
   * exists in the outbound email and nowhere else. `approval_expires_at` is the fixed 24-hour
   * window, and a null hash means no challenge was ever issued for this request.
   */
  approvalTokenHash: text("approval_token_hash"),
  approvalRejectTokenHash: text("approval_reject_token_hash"),
  approvalExpiresAt: integer("approval_expires_at", { mode: "timestamp_ms" }),
  approvalChannel: text("approval_channel").$type<ToolSource | null>(),
  /**
   * M3 Telegram challenge. Only the SHA-256 of the opaque callback reference is stored; the
   * reference itself exists in the Telegram message that carries the buttons and nowhere else.
   * A null hash means no Telegram notice was ever issued for this request.
   */
  telegramCallbackRefHash: text("telegram_callback_ref_hash"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  completedAt: integer("completed_at", { mode: "timestamp_ms" }),
}, (t) => [
  index("tool_req_status_idx").on(t.status),
  index("tool_req_tool_idx").on(t.toolName, t.toolVersion),
  index("tool_req_principal_idx").on(t.principalAgentId),
  uniqueIndex("tool_req_telegram_ref_idx").on(t.telegramCallbackRefHash),
]);

/**
 * Durable Telegram webhook update dedupe (M3). `update_id` is Telegram's update identifier; the
 * primary key makes a concurrent replay lose the insert race, and `callback_query_id` is unique
 * so the same button press cannot be counted twice even if Telegram re-delivers it under a new
 * update id. Rows are pruned after the Telegram retry window (see `telegram-ingress.ts`).
 */
export const toolTelegramUpdates = sqliteTable("tool_telegram_updates", {
  updateId: text("update_id").notNull().primaryKey(),
  userId: integer("user_id").notNull(),
  chatId: integer("chat_id"),
  callbackQueryId: text("callback_query_id").notNull(),
  /** `received` while the decision is being applied, then `applied` or `refused`. */
  outcome: text("outcome").notNull().default("received"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  uniqueIndex("tool_telegram_updates_callback_idx").on(t.callbackQueryId),
  index("tool_telegram_updates_created_idx").on(t.createdAt),
]);

/** A single-use decision. Only the SHA-256 token hash is retained. */
export const toolApprovals = sqliteTable("tool_approvals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestId: text("request_id").notNull().references(() => toolExecutionRequests.requestId, { onDelete: "restrict" }),
  tokenHash: text("token_hash").notNull().unique(),
  decision: text("decision").$type<"approved" | "rejected" | "expired">().notNull(),
  authenticatedApproverId: integer("authenticated_approver_id").references(() => agents.id, { onDelete: "set null" }),
  approverNameSnapshot: text("approver_name_snapshot").notNull().default(""),
  channelEvidence: text("channel_evidence", { mode: "json" }).$type<{ source: ToolSource; channelRef?: string } | null>(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  argumentsHashAtDecision: text("arguments_hash_at_decision").notNull(),
}, (t) => [uniqueIndex("tool_approval_request_unique_idx").on(t.requestId)]);

/** Append-only state transition evidence. It contains hashes and bounded summaries, never arguments or bearer values. */
export const toolExecutionEvents = sqliteTable("tool_execution_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  requestId: text("request_id").notNull().references(() => toolExecutionRequests.requestId, { onDelete: "restrict" }),
  fromStatus: text("from_status").$type<ToolRequestStatus | null>(),
  toStatus: text("to_status").$type<ToolRequestStatus>().notNull(),
  actorId: integer("actor_id").references(() => agents.id, { onDelete: "set null" }),
  actorNameSnapshot: text("actor_name_snapshot").notNull().default(""),
  summary: text("summary").notNull().default(""),
  argumentsHash: text("arguments_hash").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
}, (t) => [index("tool_events_request_idx").on(t.requestId, t.createdAt)]);

/**
 * A human employee of the company, registered by the owner-CEO and linked 1:1 to the bot that
 * acts as their AI assistant. The employee is a distinct principal from the staff (owner-CEO)
 * session: separate table, separate cookie, separate guard, least privilege. The bot keeps
 * running unchanged; this row only says which human may see their workstation and talk to it.
 *
 * `employee_id` is a uuid v4 (lowercase). It is an identifier, not a secret; the password is
 * scrypt hash+salt and is never stored, logged or returned after the creation response.
 */
export const employeeAccounts = sqliteTable(
  "employee_accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    agentId: integer("agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    employeeId: text("employee_id").notNull(),
    fullName: text("full_name").notNull(),
    gender: text("gender").notNull().default("neutral"), // neutral | female | male
    department: text("department").notNull().default(""),
    title: text("title").notNull().default(""),
    shirtColor: text("shirt_color").notNull().default("#3b82f6"),
    hairColor: text("hair_color").notNull().default("#352922"),
    accent: text("accent").notNull().default("#4fcb9b"),
    passwordHash: text("password_hash").notNull(),
    passwordSalt: text("password_salt").notNull(),
    mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(true),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdById: integer("created_by_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    lastSignInAt: integer("last_sign_in_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    uniqueIndex("employee_accounts_employee_id_unique").on(t.employeeId),
    uniqueIndex("employee_accounts_agent_unique").on(t.agentId),
    index("employee_accounts_active_idx").on(t.isActive),
  ],
);

/** Opaque, revocable employee sessions; mirrors `auth_sessions` for a distinct principal. */
export const employeeSessions = sqliteTable(
  "employee_sessions",
  {
    id: text("id").primaryKey(),
    employeeAccountId: integer("employee_account_id")
      .notNull()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    userAgentHash: text("user_agent_hash").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("employee_sessions_account_idx").on(t.employeeAccountId),
    index("employee_sessions_expires_idx").on(t.expiresAt),
  ],
);

/** Persistent display preferences scoped to one authenticated employee account. */
export const employeeWorkstationPreferences = sqliteTable(
  "employee_workstation_preferences",
  {
    employeeAccountId: integer("employee_account_id")
      .primaryKey()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    showTasks: integer("show_tasks", { mode: "boolean" }).notNull().default(true),
    showManagement: integer("show_management", { mode: "boolean" }).notNull().default(true),
    showEmail: integer("show_email", { mode: "boolean" }).notNull().default(true),
    showSwarm: integer("show_swarm", { mode: "boolean" }).notNull().default(true),
    notificationThreshold: text("notification_threshold").notNull().default("all"), // all | urgent
    roomSizeMeters: integer("room_size_meters").notNull().default(5), // square room, 5–8 m
    fairyCount: integer("fairy_count").notNull().default(3), // local visual swarm, 1–6
    roomTheme: text("room_theme").notNull().default("mint"), // mint | sky | lilac | sunset
    roomItemsJson: text("room_items_json").notNull().default("null"), // Strictly parsed account-owned room item layout.
    displayContentJson: text("display_content_json").notNull().default("null"), // Bounded HTML/Mermaid shown only in sandboxed displays.
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
);

/** Server-controlled identity mapping; never stores Agent Swarm API or provider credentials. */
export const agentSwarmMappings = sqliteTable(
  "agent_swarm_mappings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    employeeAccountId: integer("employee_account_id")
      .notNull()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    ratihAgentId: integer("ratih_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    swarmAgentId: text("swarm_agent_id").notNull(),
    role: text("role").notNull().default("worker"), // lead | worker
    modelLabel: text("model_label").notNull().default(""),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    uniqueIndex("agent_swarm_mapping_external_active_unique_idx").on(t.swarmAgentId).where(sql`${t.isActive} = 1`),
    uniqueIndex("agent_swarm_mapping_employee_active_unique_idx").on(t.employeeAccountId).where(sql`${t.isActive} = 1`),
    index("agent_swarm_mapping_employee_idx").on(t.employeeAccountId, t.isActive),
    index("agent_swarm_mapping_ratih_idx").on(t.ratihAgentId, t.isActive),
  ],
);

/** Append-only evidence for advisory manager-to-employee swarm dispatches. */
export const employeeFallbackTasks = sqliteTable(
  "employee_fallback_tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    createdByAccountId: integer("created_by_account_id").notNull().references(() => employeeAccounts.id, { onDelete: "cascade" }),
    createdByRatihAgentId: integer("created_by_ratih_agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    assignedAccountId: integer("assigned_account_id").notNull().references(() => employeeAccounts.id, { onDelete: "cascade" }),
    assignedRatihAgentId: integer("assigned_ratih_agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    department: text("department").notNull(),
    title: text("title").notNull(),
    details: text("details").notNull(),
    status: text("status").notNull().default("pending"), // pending | acknowledged | completed
    employeeResponse: text("employee_response").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
    acknowledgedAt: integer("acknowledged_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("employee_fallback_assigned_idx").on(t.assignedAccountId, t.status, t.createdAt),
    index("employee_fallback_department_idx").on(t.department, t.status, t.createdAt),
  ],
);

/** Append-only evidence for advisory manager-to-employee swarm dispatches. */
export const orchestrationEvents = sqliteTable(
  "orchestration_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    actorEmployeeAccountId: integer("actor_employee_account_id")
      .notNull()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    actorRatihAgentId: integer("actor_ratih_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    targetRatihAgentId: integer("target_ratih_agent_id")
      .notNull()
      .references(() => agents.id, { onDelete: "cascade" }),
    externalTaskId: text("external_task_id"),
    action: text("action").notNull(), // mapping_created | mapping_revoked | model_configured | task_dispatched | task_observed | dispatch_refused | fallback_task_created | fallback_task_acknowledged | fallback_task_completed
    outcome: text("outcome").notNull().default(""), // bounded status/error category; no prompt/body
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    index("orchestration_events_actor_idx").on(t.actorEmployeeAccountId, t.createdAt),
    index("orchestration_events_target_idx").on(t.targetRatihAgentId, t.createdAt),
  ],
);

/** Append-only lifecycle events for employee accounts. Never updated, never deleted. */
export const employeeAccountEvents = sqliteTable(
  "employee_account_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    employeeAccountId: integer("employee_account_id")
      .notNull()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    /** ceo | employee | system — who caused the event. */
    actor: text("actor").notNull(),
    /** registered | password_reset | password_changed | signed_in | deactivated | reactivated */
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("employee_events_account_idx").on(t.employeeAccountId, t.createdAt)],
);

/**
 * Live position of a signed-in employee on the office floor, heartbeated from their workstation
 * page. One row per account; stale rows (missed heartbeats) are ignored after `PRESENCE_TTL_MS`
 * and removed by the next upsert. Additive-only: never written by staff tooling, never read
 * outside the employee/staff presence routes.
 */
export const employeePresence = sqliteTable(
  "employee_presence",
  {
    employeeAccountId: integer("employee_account_id")
      .primaryKey()
      .references(() => employeeAccounts.id, { onDelete: "cascade" }),
    x: real("x").notNull(),
    z: real("z").notNull(),
    yaw: real("yaw").notNull(),
    moving: integer("moving", { mode: "boolean" }).notNull().default(false),
    botX: real("bot_x").notNull(),
    botZ: real("bot_z").notNull(),
    botYaw: real("bot_yaw").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [index("employee_presence_updated_idx").on(t.updatedAt)],
);

// ── Phase 1A: Durable DeepAgent Core (additive runtime tables) ────────────────

export const deepagentCheckpoints = sqliteTable(
  "deepagent_checkpoints",
  {
    threadId: text("thread_id").notNull(),
    checkpointNs: text("checkpoint_ns").notNull().default(""),
    checkpointId: text("checkpoint_id").notNull(),
    parentCheckpointId: text("parent_checkpoint_id"),
    type: text("type").notNull(),
    checkpointJson: text("checkpoint_json").notNull(),
    metadataJson: text("metadata_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.checkpointNs, t.checkpointId] }),
    index("deepagent_checkpoints_thread_ns_idx").on(t.threadId, t.checkpointNs, t.createdAt),
  ],
);

export const deepagentCheckpointWrites = sqliteTable(
  "deepagent_checkpoint_writes",
  {
    threadId: text("thread_id").notNull(),
    checkpointNs: text("checkpoint_ns").notNull().default(""),
    checkpointId: text("checkpoint_id").notNull(),
    taskId: text("task_id").notNull(),
    idx: integer("idx").notNull(),
    channel: text("channel").notNull(),
    type: text("type").notNull(),
    valueJson: text("value_json").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.threadId, t.checkpointNs, t.checkpointId, t.taskId, t.idx] }),
  ],
);

export const deepagentContinuations = sqliteTable(
  "deepagent_continuations",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull(),
    runId: text("run_id").notNull(),
    sessionId: text("session_id").notNull(),
    agentId: integer("agent_id").notNull(),
    toolRequestId: text("tool_request_id").notNull(),
    principalId: text("principal_id").notNull(),
    toolName: text("tool_name").notNull(),
    argumentHash: text("argument_hash").notNull(),
    status: text("status").notNull().default("queued"), // queued | running | completed | dead_letter
    workerId: text("worker_id"),
    retryCount: integer("retry_count").notNull().default(0),
    errorDetail: text("error_detail"),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    index("deepagent_continuations_status_idx").on(t.status, t.createdAt),
    index("deepagent_continuations_req_idx").on(t.toolRequestId),
  ],
);

export const deepagentOffloads = sqliteTable(
  "deepagent_offloads",
  {
    sha256: text("sha256").primaryKey(),
    sessionId: text("session_id").notNull(),
    principalId: text("principal_id").notNull(),
    contentType: text("content_type").notNull().default("text/plain"),
    byteLength: integer("byte_length").notNull(),
    content: text("content").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(cast((julianday('now') - 2440587.5) * 86400000 as integer))`),
  },
  (t) => [
    index("deepagent_offloads_session_idx").on(t.sessionId, t.createdAt),
  ],
);

export const agentScratchFiles = sqliteTable(
  "agent_scratch_files",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    threadId: text("thread_id").notNull(),
    principalId: integer("principal_id").notNull().references(() => agents.id),
    path: text("path").notNull(),
    content: text("content").notNull(),
    contentSha256: text("content_sha256").notNull(),
    byteLength: integer("byte_length").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    uniqueIndex("agent_scratch_files_scope_path_idx").on(t.threadId, t.principalId, t.path),
    index("agent_scratch_files_expires_at_idx").on(t.expiresAt),
  ],
);

/** Append-only scoped memory. Deletion is represented by a new tombstone version. */
export const agentLongTermMemories = sqliteTable(
  "agent_long_term_memories",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scopeType: text("scope_type", { enum: ["agent", "project", "project_department"] }).notNull(),
    scopeKey: text("scope_key").notNull(),
    path: text("path").notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    contentSha256: text("content_sha256").notNull(),
    byteLength: integer("byte_length").notNull(),
    audience: text("audience").notNull(),
    authorAgentId: integer("author_agent_id").notNull().references(() => agents.id),
    sourceThreadId: text("source_thread_id").notNull(),
    deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("agent_long_term_memories_version_idx").on(t.scopeType, t.scopeKey, t.path, t.version)],
);

export const sdlcArtifacts = sqliteTable(
  "sdlc_artifacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id").notNull().references(() => projects.id),
    phase: text("phase").notNull(),
    path: text("path").notNull(),
    version: integer("version").notNull(),
    content: text("content").notNull(),
    contentSha256: text("content_sha256").notNull(),
    byteLength: integer("byte_length").notNull(),
    audience: text("audience"),
    status: text("status", { enum: ["draft", "published"] }).notNull().default("draft"),
    authorAgentId: integer("author_agent_id").notNull().references(() => agents.id),
    sourceThreadId: text("source_thread_id").notNull(),
    publishedReportId: integer("published_report_id").references(() => projectReports.id),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("sdlc_artifacts_version_idx").on(t.projectId, t.phase, t.path, t.version)],
);

/** Phase 3C: isolated, default-off async work ledger. No existing table is repurposed. */
export const agentAsyncTasks = sqliteTable("agent_async_tasks", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull().default("task"),
  parentKey: text("parent_key").notNull(),
  launchKey: text("launch_key").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  bodyHash: text("body_hash").notNull(),
  projectId: integer("project_id"),
  parentAgentId: integer("parent_agent_id"),
  childAgentId: integer("child_agent_id"),
  externalTaskId: text("external_task_id"),
  status: text("status").notNull(),
  version: integer("version").notNull().default(0),
  attempt: integer("attempt").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  deadlineAt: integer("deadline_at").notNull(),
  claimToken: text("claim_token"),
  claimExpiresAt: integer("claim_expires_at"),
  errorCode: text("error_code"),
  resumeStatus: text("resume_status").notNull().default("none"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  uniqueIndex("agent_async_tasks_launch_idx").on(t.parentKey, t.launchKey),
  uniqueIndex("agent_async_tasks_idempotency_idx").on(t.parentKey, t.idempotencyKey),
  uniqueIndex("agent_async_tasks_external_id_idx").on(t.externalTaskId),
  index("agent_async_tasks_reconcile_idx").on(t.kind, t.status, t.deadlineAt),
]);

/** The only supported event operation is append; application code must not update or delete. */
export const agentAsyncTaskEvents = sqliteTable("agent_async_task_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: text("task_id").notNull().references(() => agentAsyncTasks.id),
  sequence: integer("sequence").notNull(),
  event: text("event").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at").notNull(),
}, (t) => [uniqueIndex("agent_async_task_events_sequence_idx").on(t.taskId, t.sequence)]);

/**
 * Phase 3D: append-only human gate decisions. A revocation is a new row with
 * `supersedesId`; no application path updates or deletes a decision.
 */
export const phaseGateDecisions = sqliteTable("phase_gate_decisions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  phase: text("phase").notNull(),
  decision: text("decision", { enum: ["approved", "rejected", "revoked"] }).notNull(),
  evidenceDigest: text("evidence_digest").notNull(),
  criteriaMethod: text("criteria_method").notNull(),
  evaluationJson: text("evaluation_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  reviewerAgentId: integer("reviewer_agent_id").references(() => agents.id),
  reviewerName: text("reviewer_name"),
  reviewerModelJson: text("reviewer_model_json", { mode: "json" }).$type<Record<string, unknown>>(),
  actorUserId: integer("actor_user_id").notNull().references(() => authUsers.id),
  actorAgentId: integer("actor_agent_id").notNull().references(() => agents.id),
  actorUsername: text("actor_username").notNull(),
  actorName: text("actor_name").notNull(),
  reason: text("reason").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  /** For revoked rows: the prior decision being revoked. No row is mutated. */
  supersedesId: integer("supersedes_id"),
}, (t) => [
  index("phase_gate_decisions_project_phase_idx").on(t.projectId, t.phase),
  index("phase_gate_decisions_digest_idx").on(t.projectId, t.phase, t.evidenceDigest),
  uniqueIndex("phase_gate_decisions_supersedes_idx").on(t.supersedesId),
]);

/**
 * Phase 3D: append-only bounded risk acceptances. Revocation is a separate
 * `entryType: "revocation"` row referencing the acceptance; no UPDATE/DELETE.
 */
export const phaseRiskAcceptances = sqliteTable("phase_risk_acceptances", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  entryType: text("entry_type", { enum: ["acceptance", "revocation"] }).notNull(),
  revokesAcceptanceId: integer("revokes_acceptance_id").references((): AnySQLiteColumn => phaseRiskAcceptances.id),
  projectId: integer("project_id").notNull().references(() => projects.id),
  phase: text("phase").notNull(),
  evidenceDigest: text("evidence_digest").notNull(),
  verdict: text("verdict").notNull(),
  criterionId: text("criterion_id").notNull(),
  scopeJson: text("scope_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  reason: text("reason").notNull(),
  actorUserId: integer("actor_user_id").notNull().references(() => authUsers.id),
  actorAgentId: integer("actor_agent_id").notNull().references(() => agents.id),
  actorUsername: text("actor_username").notNull(),
  actorName: text("actor_name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
}, (t) => [
  index("phase_risk_acceptances_project_phase_idx").on(t.projectId, t.phase),
  index("phase_risk_acceptances_digest_idx").on(t.projectId, t.phase, t.evidenceDigest),
  uniqueIndex("phase_risk_acceptances_revokes_once_idx").on(t.revokesAcceptanceId),
]);

/**
 * Phase 3F: append-only CR workflow status ledger (D-F5(a)).
 * Application code must only insert and read; never UPDATE or DELETE rows.
 */
export const crWorkflowEvents = sqliteTable("cr_workflow_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  crKey: text("cr_key").notNull(),
  issueNumber: integer("issue_number").notNull(),
  projectId: integer("project_id").notNull().references(() => projects.id),
  sequence: integer("sequence").notNull(),
  stage: text("stage").notNull(),
  eventType: text("event_type").notNull(),
  actorKind: text("actor_kind", { enum: ["human", "child_agent", "system"] }).notNull(),
  actorUserId: integer("actor_user_id").references(() => authUsers.id),
  actorAgentId: integer("actor_agent_id").references(() => agents.id),
  planPath: text("plan_path"),
  planSha256: text("plan_sha256"),
  prHeadSha: text("pr_head_sha"),
  detailJson: text("detail_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  uniqueIndex("cr_workflow_events_cr_seq_idx").on(t.crKey, t.sequence),
  index("cr_workflow_events_project_stage_idx").on(t.projectId, t.stage),
]);
