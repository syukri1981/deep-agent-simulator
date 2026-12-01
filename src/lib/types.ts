import type { OfficeLayoutConfig } from "./office-layout";
import type { DiscussionKind, Rank } from "./hierarchy";
import type { ManagementStyleKey } from "./management-style";
import type { Coverage, StatusCounts, Truncated, VerificationExecutor, VerificationTarget } from "./verification/types";
import type { VerificationVerdict } from "./verification/verdict";
import type { PhaseStatus, SdlcPhaseKey } from "./sdlc";
export type { ToolApproval, ToolErrorCategory, ToolRequestStatus, ToolRisk, ToolSource } from "./tooling/contracts";
import type { ToolRequestStatus } from "./tooling/contracts";

// Keep this shared DTO module browser-safe; tooling/contracts also owns server-only hashing.
export const TOOL_SOURCES = ["ai", "mcp", "email", "telegram", "system"] as const;
export const TOOL_REQUEST_STATUSES = [
  "received",
  "awaiting_approval",
  "approved",
  "running",
  "succeeded",
  "failed",
  "denied",
  "rejected",
  "expired",
] as const;

export const TOOL_REQUEST_STATUS_LABEL: Record<ToolRequestStatus, string> = {
  received: "Received",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  denied: "Denied",
  rejected: "Rejected",
  expired: "Expired",
};

export type Tier = "c_level" | "management" | "employee" | "concierge" | "security";
export type Provider = "openai" | "anthropic" | "google" | "opencode" | "opencode_payg";
export type Venue = "cafeteria" | "restaurant";
export type TaskStatus = "todo" | "in_progress" | "review" | "blocked" | "done";
export type Health = "on_track" | "at_risk" | "off_track" | "done";
export type Priority = "high" | "medium" | "low";
/** A project is either delivery work or a bug fix / patch, which management may always handle. */
export type ProjectKind = "feature" | "bugfix";
/** The CTO asks IT Management for a status refresh; the request is stored so nothing is lost. */
export type StatusRequestState = "open" | "done" | "cancelled";
export type ReportKind = "review" | "report";
export type ProjectAction =
  | "created"
  | "archived"
  | "restored"
  | "phase_status"
  | "member_added"
  | "member_removed"
  | "style"
  | "report"
  | "status_request"
  | "status_request_resolved";
export type DressCodeStyle = "standard" | "casual" | "formal" | "team_color";

export interface DressCodeDTO {
  date: string;
  label: string;
  style: DressCodeStyle;
}

export const PROVIDERS: Provider[] = ["openai", "anthropic", "google", "opencode", "opencode_payg"];

export const PROVIDER_LABEL: Record<Provider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google Gemini",
  opencode: "OpenCode Go",
  opencode_payg: "OpenCode (Pay-as-you-go)",
};

export const TIER_LABEL: Record<Tier, string> = {
  c_level: "C-level",
  management: "Management",
  employee: "Employee",
  concierge: "Concierge",
  security: "Security",
};

export const TASK_STATUSES: TaskStatus[] = ["todo", "in_progress", "review", "blocked", "done"];

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "In review",
  blocked: "Blocked",
  done: "Done",
};

export const VISIT_PURPOSES = [
  "Meeting",
  "Interview",
  "Vendor or maintenance",
  "Delivery",
  "Office tour",
] as const;

/** How a custom request header gets its value on each provider call. */
export type HeaderValueMode = "static" | "prefix-random" | "prefix-session";

export const HEADER_VALUE_MODES: HeaderValueMode[] = ["static", "prefix-random", "prefix-session"];

export const HEADER_VALUE_MODE_LABEL: Record<HeaderValueMode, string> = {
  static: "Fixed value",
  "prefix-random": "Prefix + new token per request",
  "prefix-session": "Prefix + conversation session id",
};

/** One custom request header on a model. Secrets never belong here. */
export interface ModelHeader {
  /** Lowercase header name, validated against `HEADER_NAME_RE`. */
  name: string;
  mode: HeaderValueMode;
  /** Used by the two prefix modes. */
  prefix: string;
  /** Used by `static`. */
  value: string;
}

/** Request shaping shown in the CEO console. Booleans and names only — never key values. */
export interface RequestOptionsDTO {
  /** Per provider, whether each numeric slot is configured; names never leave the server. */
  keySlots: Record<Provider, boolean[]>;
  /** Workspace-wide fallback User-Agent. Empty means the built-in default. */
  defaultUserAgent: string;
}

export interface ModelDTO {
  id: number;
  label: string;
  provider: Provider;
  modelId: string;
  note: string;
  /** Numeric API-key slot selector only; environment-variable names stay server-side. */
  keySlotIndex: number | null;
  /** Custom request headers sent with every call for this model. */
  headers: ModelHeader[];
  /** Per-model User-Agent override; empty falls back to the workspace default. */
  userAgent: string;
}

export interface SkillDTO {
  id: number;
  name: string;
  category: string;
  /** How a bot should apply the skill. Included in every prompt that mentions the skill. */
  definition: string;
  /** How many bots currently carry the skill. */
  agentCount: number;
}

/** Minimum agent projection required to render the visitor-only 3D tour. */
export interface TourAgentDTO {
  id: number;
  name: string;
  title: string;
  tier: Tier;
  rank: Rank;
  department: string;
  room: string;
  deskIndex: number;
  gender: string;
  avatar: string;
  accent: string;
  shirtColor: string;
  hairColor: string;
  isOwner: boolean;
  shiftStartMin: number;
  breakStartMin: number;
  workMinutes: number;
  breakMinutes: number;
  overtimeMinutes: number;
  lunchVenue: Venue;
  breakfast: boolean;
  smoker: boolean;
}

export interface AgentDTO extends TourAgentDTO {
  /** Company ladder position is inherited from the tour-safe common projection. */
  modelId: number | null;
  persona: string;
  sortOrder: number;
  skillIds: number[];
}

export interface TaskDTO {
  id: number;
  projectId: number;
  assigneeId: number | null;
  title: string;
  status: TaskStatus;
  points: number;
  updatedAt: string;
}

/** One Markdown context document, scoped to a rung of the company ladder. */
export interface ContextDocumentDTO {
  id: number;
  title: string;
  /** Markdown body, authored by the CEO in Context management. */
  body: string;
  /**
   * The most junior rank that may read it. A context written for `manager` is visible to
   * managers and everyone above them, never to officers or staff.
   */
  audience: Rank;
  authorId: number | null;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * The workspace-wide context every bot receives, composed from live records.
 * `notes` is the CEO-authored Markdown preamble; the other flags choose which live
 * sections (projects, formal activity, meetings) are included.
 */
export interface SharedContextDTO {
  notes: string;
  includeProjects: boolean;
  includeActivity: boolean;
  includeMeetings: boolean;
  updatedAt: string | null;
}

/** One recorded point on a sprint burndown. */
export interface SprintSnapshotDTO {
  id: number;
  capturedAt: string;
  remainingPoints: number;
  donePoints: number;
  source: "standup" | "manual";
}

/** One recorded two-week sprint, with its burndown snapshots. */
export interface SprintDTO {
  id: number;
  sprintNumber: number;
  startDate: string;
  endDate: string;
  committedPoints: number;
  completedPoints: number;
  status: "active" | "closed";
  snapshots: SprintSnapshotDTO[];
}

/** One spoken turn in a simulated meeting transcript. */
export interface MeetingLine {
  agentId: number;
  name: string;
  rank: Rank;
  text: string;
}

export interface MeetingDTO {
  id: number;
  kind: DiscussionKind;
  topic: string;
  /** Room key where the meeting is held, resolved from the requested place. */
  place: string;
  placeLabel: string;
  callerId: number;
  callerName: string;
  callerRank: Rank;
  participantIds: number[];
  agenda: string;
  transcript: MeetingLine[];
  source: "model" | "local";
  sourceLabel: string;
  createdAt: string;
}

/** Nobody is meeting right now. */
export interface LiveMeeting {
  id: number;
  kind: DiscussionKind;
  room: string;
  participantIds: number[];
  label: string;
  until: number;
}

export interface ScrumEntry {
  agentId: number;
  name: string;
  done: string[];
  doing: string[];
  blockers: string[];
  /** The bot's assigned skills at stand-up time. Optional so older rows still parse. */
  skills?: string[];
}

export interface ScrumNoteDTO {
  id: number;
  projectId: number;
  heldAt: string;
  summary: string;
  entries: ScrumEntry[];
  source: "model" | "local";
  sourceLabel: string;
}

/** One generated review or report for an SDLC phase. Rows are kept as history. */
export interface PhaseReportDTO {
  id: number;
  projectId: number;
  phase: SdlcPhaseKey;
  kind: ReportKind;
  summary: string;
  body: string;
  source: "model" | "local";
  sourceLabel: string;
  authorId: number | null;
  createdAt: string;
}

/** One of the seven SDLC phases of a project, with its reviews and reports. */
export interface ProjectPhaseDTO {
  phase: SdlcPhaseKey;
  position: number;
  name: string;
  status: PhaseStatus;
  ownerId: number | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  /** Newest first. The UI shows the latest of each kind and counts the history. */
  reports: PhaseReportDTO[];
}

/** A CTO request that IT Management update a project's SDLC status. */
export interface ProjectStatusRequestDTO {
  id: number;
  projectId: number;
  note: string;
  status: StatusRequestState;
  requestedById: number | null;
  requestedByName: string;
  targetId: number | null;
  targetName: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByName: string;
}

/** One entry in the project's audit trail. */
export interface ProjectActivityDTO {
  id: number;
  projectId: number;
  action: ProjectAction;
  detail: string;
  actorId: number | null;
  actorName: string;
  createdAt: string;
}

/** CEO-configured project policy. `maxProjectsPerStaff` is what a manager may assign. */
export interface ProjectPolicyDTO {
  maxProjectsPerStaff: number;
}

export interface ProjectDTO {
  id: number;
  code: string;
  name: string;
  summary: string;
  leadId: number | null;
  startDate: string;
  dueDate: string;
  daysLeft: number;
  standupMin: number;
  /** Display label derived from `priorityLevel`. */
  priority: Priority;
  /** Numeric priority, 1 (most critical) to 5 (backlog). */
  priorityLevel: number;
  kind: ProjectKind;
  /** How delivery is run: PRINCE2, waterfall, Scrum, hybrid or Kanban. Phases stay the same. */
  managementStyle: ManagementStyleKey;
  /** Set when the project was removed from the board; the record and its history stay. */
  archivedAt: string | null;
  memberIds: number[];
  tasks: TaskDTO[];
  /** Share of story points delivered, 0–100. */
  progress: number;
  /** Where progress should be today if work were spread evenly, 0–100. */
  expected: number;
  health: Health;
  lastScrum: ScrumNoteDTO | null;
  /** All seven SDLC phases, in order. */
  phases: ProjectPhaseDTO[];
  /** Share of the seven phases that are complete, 0–100. */
  phaseProgress: number;
  /** The phase being worked on now, or null when all seven are complete. */
  currentPhase: SdlcPhaseKey | null;
  /** Status requests, newest first. */
  statusRequests: ProjectStatusRequestDTO[];
  /** Audit trail, newest first. */
  activity: ProjectActivityDTO[];
  /** Recorded sprints, oldest first, with their burndown snapshots. */
  sprints: SprintDTO[];
}

export interface VisitorDTO {
  id: number;
  fullName: string;
  company: string;
  purpose: string;
  gender: string;
  hostId: number | null;
  badgeCode: string;
  checkedInAt: string;
  checkedOutAt: string | null;
}

export interface OrganizationDTO {
  id: string;
  name: string;
  requiredBots: number;
}

export type EnterpriseMode = "demo" | "clean";
export type EnterpriseScope = "clean_projects" | "clean_enterprise";
export interface EnterpriseResetDTO {
  mode: EnterpriseMode;
  scope: EnterpriseScope;
  note: string;
  actorName: string;
  createdAt: string;
}

export interface Workspace {
  enterpriseMode: EnterpriseMode;
  latestEnterpriseReset: EnterpriseResetDTO | null;
  agents: AgentDTO[];
  organizations: OrganizationDTO[];
  dressCode: DressCodeDTO | null;
  officeLayout: OfficeLayoutConfig;
  models: ModelDTO[];
  skills: SkillDTO[];
  projects: ProjectDTO[];
  /** Which providers have an API key on the server. Booleans only — keys never leave the server. */
  connections: Record<Provider, boolean>;
  /** Key slots, custom-header and User-Agent settings for the CEO console. */
  requestOptions: RequestOptionsDTO;
  /** Projects-per-bot limit and other project policy, set in the CEO console. */
  projectPolicy: ProjectPolicyDTO;
  /** Markdown context documents, each scoped to a minimum rank. */
  contexts: ContextDocumentDTO[];
  /** The shared context configuration every bot receives. */
  sharedContext: SharedContextDTO;
  /** Approved budgets and labour rates, one row per project that has one. */
  budgets: ProjectBudgetDTO[];
  /** The append-only cost ledger, newest first. */
  financeEntries: FinanceEntryDTO[];
  /** The append-only revenue ledger, newest first. */
  revenueEntries: RevenueEntryDTO[];
}

export interface ChatMessageDTO {
  id: number;
  role: "user" | "assistant";
  content: string;
  source: "user" | "model" | "local";
  sourceLabel: string;
  createdAt: string;
  /**
   * Record-specific actions resolved from live rows by the server for this reply. Keyed by the
   * exact marker token; absent for M1 messages and never accepted from the client.
   */
  verifiedActions?: Record<string, { href: string; label: string; hint: string }>;
  /**
   * An explicit harness decision verified from a live pending request for the owner-CEO. The
   * marker key is exact; the browser cannot supply this map or perform a decision from it alone.
   */
  verifiedDecisions?: Record<string, ChatVerifiedDecision>;
}

/** The minimal, non-sensitive projection a chat decision button may show. */
export interface ChatVerifiedDecision {
  requestId: string;
  decision: "approved" | "rejected";
  toolName: string;
  principalName: string;
  expiresAt: string | null;
}

/** Bounded pending-request context injected into the owner-CEO's prompt. */
export interface ChatDecisionContextDTO {
  canDecide: boolean;
  items: { requestId: string; toolName: string }[];
  csrfToken: string;
}

/**
 * One durable conversation. `sessionId` is the opaque key `chat_messages` uses; `messageCount` and
 * `lastActivityAt` are joined from the messages so the list never needs a second query.
 */
export interface ChatSessionDTO {
  sessionId: string;
  agentId: number;
  agentName: string;
  ownerId: number | null;
  title: string;
  /** "How this conversation should go" — empty when the CEO has not set one. */
  steer: string;
  archived: boolean;
  messageCount: number;
  /** ISO timestamp of the newest message, or null for a conversation with no messages yet. */
  lastActivityAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the chat panel needs to render one conversation plus its switcher. */
export interface ChatSessionViewDTO {
  session: ChatSessionDTO | null;
  sessions: ChatSessionDTO[];
}

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: string; fields?: Record<string, string> };

/* ---------- notifications ---------- */

export const NOTIFICATION_CATEGORIES = [
  "status_request",
  "blocked_task",
  "sprint_closed",
  "sprint_overrun",
  "gate_closed",
  "meeting_summon",
  "context_published",
  "delivery_risk",
  "verification_result",
  "approval_request",
  "remote_execution",
  /** A harness tool request is waiting for the workspace operator (M2). */
  "tool_approval",
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABEL: Record<NotificationCategory, string> = {
  status_request: "Status request",
  blocked_task: "Blocked task",
  sprint_closed: "Sprint closed",
  sprint_overrun: "Sprint over-run",
  gate_closed: "Gate closed",
  meeting_summon: "Urgent meeting",
  context_published: "New context",
  delivery_risk: "Delivery risk",
  verification_result: "Verification result",
  approval_request: "Remote approval",
  remote_execution: "Remote execution",
  tool_approval: "Tool approval",
};

/** One row in a bot's inbox, written by a real workspace event. */
export interface NotificationDTO {
  id: number;
  agentId: number;
  category: NotificationCategory;
  title: string;
  body: string;
  href: string;
  projectId: number | null;
  projectCode: string | null;
  createdAt: string;
  readAt: string | null;
  dismissedAt: string | null;
}

export type InboxFilter = "all" | "unread" | "read" | "dismissed";

/* ---------- finance ---------- */

export const FINANCE_CATEGORIES = ["licences", "infrastructure", "vendor", "travel", "other", "adjustment"] as const;

export type FinanceCategory = (typeof FINANCE_CATEGORIES)[number];

export const FINANCE_CATEGORY_LABEL: Record<FinanceCategory, string> = {
  licences: "Licences",
  infrastructure: "Infrastructure",
  vendor: "Vendor",
  travel: "Travel",
  other: "Other",
  adjustment: "Adjustment",
};

/** The approved budget and labour rate of one project. Money is integer minor units. */
export interface ProjectBudgetDTO {
  projectId: number;
  currency: string;
  budgetMinor: number;
  ratePerPointMinor: number;
  note: string;
  updatedByName: string;
  updatedAt: string | null;
}

/** One append-only ledger row. `amountMinor` is signed; credits are adjustments. */
export interface FinanceEntryDTO {
  id: number;
  projectId: number;
  category: FinanceCategory;
  description: string;
  amountMinor: number;
  incurredOn: string;
  createdByName: string;
  createdAt: string;
}

export const REVENUE_STREAMS = ["licences", "subscriptions", "services", "support", "other", "adjustment"] as const;

export type RevenueStream = (typeof REVENUE_STREAMS)[number];

export const REVENUE_STREAM_LABEL: Record<RevenueStream, string> = {
  licences: "Licences",
  subscriptions: "Subscriptions",
  services: "Services",
  support: "Support",
  other: "Other",
  adjustment: "Adjustment",
};

/** One append-only revenue row. `amountMinor` is signed; reversals are adjustments. */
export interface RevenueEntryDTO {
  id: number;
  projectId: number;
  stream: RevenueStream;
  description: string;
  amountMinor: number;
  recognisedOn: string;
  createdByName: string;
  createdAt: string;
}

/** Everything the finance page derives for one project, all from stored records. */
export interface FinanceProjectLineDTO {
  projectId: number;
  code: string;
  name: string;
  archived: boolean;
  health: Health;
  progress: number;
  leadName: string;
  currency: string;
  budgetMinor: number;
  ratePerPointMinor: number;
  /** Story points delivered per the recorded sprints. */
  deliveredPoints: number;
  /** Points still open in the live sprint (or on the board when no sprint is recorded). */
  remainingPoints: number;
  labourSpentMinor: number;
  ledgerSpentMinor: number;
  actualSpentMinor: number;
  /** Labour cost of work committed but not delivered. */
  committedSpendMinor: number;
  varianceMinor: number;
  burnPct: number;
  /** Total actual spend per delivered point; null when nothing has been delivered. */
  costPerPointMinor: number | null;
  hasBudget: boolean;
  hasRate: boolean;
  /** True when the project has no recorded sprint, so delivery-based figures are partial. */
  noSprintRecord: boolean;
}

export interface FinanceTotalsDTO {
  currency: string;
  budgetMinor: number;
  labourSpentMinor: number;
  ledgerSpentMinor: number;
  actualSpentMinor: number;
  committedSpendMinor: number;
  varianceMinor: number;
  burnPct: number;
  overBudget: number;
  withoutBudget: number;
  deliveredPoints: number;
}

export interface FinanceReportDTO {
  currency: string;
  /** `all` for the C-suite rollup, `own` when a manager only sees their own projects. */
  scope: "all" | "own";
  lines: FinanceProjectLineDTO[];
  totals: FinanceTotalsDTO;
  entries: FinanceEntryDTO[];
}

export type FinanceView = "ceo" | "cfo" | "cto" | "manager";

/* ---------- verification (RASQ-Ai evidence ingestion, Option C) ---------- */

/**
 * Verification DTOs: what the dashboard reads from persisted rows.
 * No `targetUrl` (it can carry credentials), no raw run refs beyond what the
 * link needs, and no source-version strings that could fingerprint a private
 * RASQ-Ai install. The verdict is stored with its method, never recomputed.
 */

export interface VerificationRunDTO {
  ref: string;
  workflowRef: string;
  executor: VerificationExecutor;
  statusCounts: StatusCounts;
  runVerdict: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface VerificationSnapshotDTO {
  id: number;
  linkId: number;
  fetchedAt: string;
  digest: string; // sha-256 of the canonical snapshot payload; repeat pulls with the same digest change nothing
  verdict: VerificationVerdict;
  verdictMethod: string;
  partial: boolean;
  truncated: Truncated;
  runs: VerificationRunDTO[];
  coverage: Coverage;
  target: VerificationTarget;
}

export interface VerificationLinkDTO {
  id: number;
  projectId: number;
  targetRef: string;
  targetName: string;
  lane: string;
  snapshot: VerificationSnapshotDTO | null;
}

/* ---------- remote notification & approval ---------- */

export type RemoteChannel = "telegram" | "discord" | "whatsapp" | "email";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

export type ExecutionStatus = "queued" | "running" | "completed" | "failed" | "rejected";

export interface ApprovalRequestDTO {
  id: number;
  action: string;
  description: string;
  payload: Record<string, unknown>;
  projectId: number | null;
  actorId: number | null;
  actorName: string;
  status: ApprovalStatus;
  resolvedAt: string | null;
  resolvedById: number | null;
  resolvedByName: string;
  channel: RemoteChannel;
  channelRef: string;
  expiresAt: string;
  createdAt: string;
}

export interface NotificationLogDTO {
  id: number;
  channel: RemoteChannel;
  recipient: string;
  category: NotificationCategory;
  title: string;
  body: string;
  href: string | null;
  projectId: number | null;
  sourceTable: string | null;
  sourceId: number | null;
  dedupeKey: string;
  status: "sent" | "failed" | "rate_limited";
  error: string | null;
  createdAt: string;
}

export interface RemoteExecutionJobDTO {
  id: number;
  action: string;
  payload: Record<string, unknown>;
  projectId: number | null;
  actorId: number | null;
  actorName: string;
  status: ExecutionStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  channel: RemoteChannel;
  channelRef: string;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
}

/* ---------- audit ---------- */

export const AUDIT_SOURCES = [
  "project_activity",
  "status_request",
  "standup",
  "meeting",
  "context",
  "finance",
  "revenue",
  "verification",
  "audit",
  "approval_request",
  "remote_execution",
  "enterprise_reset",
  "ai_call",
  "tool_execution",
] as const;

export type AuditSource = (typeof AUDIT_SOURCES)[number];

export const AUDIT_SOURCE_LABEL: Record<AuditSource, string> = {
  project_activity: "Project activity",
  status_request: "Status request",
  standup: "Stand-up",
  meeting: "Meeting",
  context: "Context document",
  finance: "Finance",
  revenue: "Revenue",
  verification: "Verification evidence",
  /** The retention runs themselves, so the log audits its own archiving. */
  audit: "Retention",
  /** Remote approval requests created through messaging or email channels. */
  approval_request: "Remote approval",
  /** Remote execution jobs triggered from messaging or email channels. */
  remote_execution: "Remote execution",
  enterprise_reset: "Enterprise reset",
  /** Harness telemetry: one row per provider attempt. Compact summary only — detail lives on `/ai-calls`. */
  ai_call: "AI call",
  /** Terminal controlled-tool executions; argument/result bodies are never added to the audit projection. */
  tool_execution: "Tool execution",
};

/** Archived rows are hidden from the default list but never removed from the trail. */
export const AUDIT_STATES = ["active", "archived", "all"] as const;
export type AuditState = (typeof AUDIT_STATES)[number];

export const AUDIT_STATE_LABEL: Record<AuditState, string> = {
  active: "Active only",
  archived: "Archived only",
  all: "Active and archived",
};

/** Retention windows in days; 0 keeps everything. Stored in `assistant_settings.audit_retention`. */
export const RETENTION_WINDOWS = [30, 90, 180, 365, 0] as const;
export type RetentionWindow = (typeof RETENTION_WINDOWS)[number];
export const RETENTION_DEFAULT_DAYS: RetentionWindow = 365;

export function retentionLabel(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return "Keep everything";
  return `${days} days`;
}

export interface RetentionTrailDTO {
  source: AuditSource;
  label: string;
  total: number;
  /** Rows newer than the cutoff. */
  inside: number;
  /** Rows older than the cutoff — the archive candidate set. */
  outside: number;
  /** Rows a previous run already hid. */
  archived: number;
  oldestAt: string | null;
  newestAt: string | null;
}

export interface AuditRetentionRunDTO {
  id: number;
  kind: "archive" | "window";
  windowDays: number;
  cutoff: string;
  rowCount: number;
  actorName: string;
  createdAt: string;
}

export interface RetentionOverviewDTO {
  windowDays: number;
  windowLabel: string;
  /** Null when the window is "never". */
  cutoff: string | null;
  trails: RetentionTrailDTO[];
  totals: { total: number; inside: number; outside: number; archived: number };
  /** Rows the next archive run would hide, excluding rows already archived. */
  candidates: number;
  runs: AuditRetentionRunDTO[];
}

/** One immutable audit row, normalised from an append-only trail. */
export interface AuditEntryDTO {
  /** Source-prefixed id, stable across pagination and used as the CSV id column. */
  key: string;
  source: AuditSource;
  /**
   * Stable identity of the actor for this row: `id-<bot>` when the trail stores an actor
   * id, `name-<encoded name>` when it does not. Two bots that share a name therefore keep
   * separate records, and the name never stands in for an id.
   */
  actorKey: string;
  /** Primary key inside the source trail, so an archive mark can hide exactly this record. */
  sourceId: number;
  /** Hidden by a retention run. The row is still there; only the default list omits it. */
  archived: boolean;
  at: string;
  actorId: number | null;
  actorName: string;
  /**
   * `recorded` — the name was snapshotted on the trail row at write time;
   * `resolved` — the row predates the snapshot and the name is resolved from the roster now;
   * `none` — the row has no actor (system work) or the bot is gone with no snapshot.
   */
  actorNameSource: "recorded" | "resolved" | "none";
  projectId: number | null;
  projectCode: string | null;
  action: string;
  detail: string;
  href: string;
}

export interface AuditQuery {
  projectId: number | null;
  /** An actor key from `AuditEntryDTO.actorKey`, or "" for everyone. Never a bare name. */
  actor: string;
  source: AuditSource | "all";
  state: AuditState;
  from: string;
  to: string;
  page: number;
}

/** One selectable actor: a bot id when the trail has one, otherwise the recorded name. */
export interface AuditActorOptionDTO {
  key: string;
  name: string;
  count: number;
  /** True when the key is an id, so the label can show it and duplicates stay distinct. */
  hasId: boolean;
}

/** The focused view for one actor, built from the same normalised trail as the list. */
export interface AuditActorPageDTO {
  key: string;
  name: string;
  nameSource: "recorded" | "resolved" | "none";
  actorId: number | null;
  /** The bot as it stands on the roster today, when it still exists. */
  current: { name: string; title: string; rank: string; department: string } | null;
  total: number;
  archived: number;
  first: { at: string; action: string } | null;
  last: { at: string; action: string } | null;
  trails: { source: AuditSource; label: string; count: number }[];
  projects: { id: number; code: string; count: number }[];
  /** Other bots on the roster that currently share this display name. */
  sameName: { id: number; name: string; title: string }[];
  entries: AuditEntryDTO[];
  filteredTotal: number;
  page: number;
  pageSize: number;
  pages: number;
}

export interface AuditPageDTO {
  entries: AuditEntryDTO[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Every actor in the trail, keyed by id where one exists, for the filter select. */
  actors: AuditActorOptionDTO[];
  /** How many rows in the current filtered set a retention run has hidden. */
  archived: number;
}


/* ---------- AI call observability (harness telemetry, not governance) ---------- */

/**
 * The AI-call vocabulary, DTOs and bounds live in `./ai-call-format`, which is dependency-free
 * so `node --test` can import it directly. They are re-exported here so a page or component can
 * take everything from `./types`, like every other feature — one definition, two import paths.
 */
export {
  AI_CALL_WORKFLOWS,
  AI_CALL_WORKFLOW_LABEL,
  AI_CALL_STATUSES,
  AI_CALL_STATUS_LABEL,
  AI_CALL_ERROR_CATEGORIES,
  AI_CALL_ERROR_CATEGORY_LABEL,
  AI_CALL_USAGE_SOURCES,
  AI_CALL_STATES,
  AI_CALL_PAGE_SIZE,
  AI_CALL_PAGE_SIZE_MAX,
  AI_CALL_MAX_BODY_CHARS,
  AI_CALL_DEFAULT_BODY_CHARS,
  AI_CALL_MAX_RETENTION_DAYS,
  AI_CALL_DEFAULT_RETENTION_DAYS,
  AI_CALL_SETTINGS_DEFAULT,
  AI_CALL_REDACTED,
  isAiCallWorkflow,
  isAiCallStatus,
  isAiCallErrorCategory,
  isAiCallUsageSource,
  isAiCallState,
  parseAiCallFilters,
} from "./ai-call-format";

export type {
  AiCallWorkflow,
  AiCallStatus,
  AiCallErrorCategory,
  AiCallUsageSource,
  AiCallState,
  AiCallPromptComponents,
  AiCallSummaryDTO,
  AiCallDetailDTO,
  AiCallAggregateDTO,
  AiCallFilters,
  AiCallPageDTO,
  AiCallObservabilitySettingsDTO,
} from "./ai-call-format";
