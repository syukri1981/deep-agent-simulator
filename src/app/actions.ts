"use server";

import { requireStaffAccess } from "@/lib/auth/session";
import {
  DEMO_MODE_CAPTURE_REFUSAL,
  DEMO_MODE_DESTRUCTIVE_REFUSAL,
  DEMO_MODE_RETENTION_REFUSAL,
} from "@/lib/auth/session-rules";
import {
  AVATAR_LOOKS,
  defaultShirtColorForTier,
  intToHex,
  normalizeHexColor,
  validateAgentColors,
  validateAvatarInput,
} from "@/lib/avatar";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { executeCleanEnterpriseStart, validateCleanStartInput } from "@/lib/enterprise";
import { OPERATOR_ALLOWED_RANKS, resolveCeo } from "@/lib/auth/ceo";
import { getStoredOperator, operatorResolutionError } from "@/lib/auth/operator";
import { createVisitorAccessCredential, issueVisitorAccessCode } from "@/lib/auth/guest";
import { isGuestGender, normalizeAccessWindowHours, normalizeGuestName } from "@/lib/guest-gate";
import { resetSeedMemo } from "@/db/seed";
import { db } from "@/db";
import {
  agentSkills,
  agents,
  aiModels,
  assistantSettings,
  contextDocuments,
  dressCodeDays,
  projectActivity,
  projectMembers,
  projectPhases,
  projectReports,
  auditArchiveMarks,
  auditRuns,
  notifications,
  projectBudgets,
  verificationLinks,
  verificationSnapshots,
  financeEntries,
  revenueEntries,
  projectStatusRequests,
  projects,
  meetings,
  skills,
  tasks,
  visitors,
  approvalRequests,
  notificationLog,
  remoteExecutionJobs,
  employeeAccounts,
  phaseGateDecisions,
  phaseRiskAcceptances,
} from "@/db/schema";
import { getWorkspace, toPhaseReport, toVisitor } from "@/lib/data";
import { writeProjectPhaseStatus } from "@/lib/project-phase-service";
import { collectGateEvidence } from "@/lib/sdlc-harness/gates/evidence";
import { evaluateGate } from "@/lib/sdlc-harness/gates/evaluate";
import { composeGateDossier, type GateDossier } from "@/lib/sdlc-harness/gates/dossier";
import { isGatePhase } from "@/lib/sdlc-harness/gates/criteria";
import { phaseGatesEnabled, riskAcceptanceEnabled } from "@/lib/sdlc-harness/gates/flags";
import {
  GATE_DECISION_MAX_TTL_MS,
  GATE_RISK_MAX_TTL_MS,
  appendGateDecision,
  appendRiskAcceptance,
  assertAcceptanceMatchesFinding,
  boundedGateReason,
  decisionEvaluationJson,
  isValidGateDigest,
  parseGateScope,
  revokeGateDecision,
  revokeRiskAcceptance,
  type GateActor,
} from "@/lib/sdlc-harness/gates/ledger";
import {
  ADVISORY_MAX_BYTES,
  ADVISORY_MAX_HISTORY,
  MAX_ADVISORY_REPAIRS,
  parseAdvisoryGrade,
  resolveReviewerSeparation,
} from "@/lib/sdlc-harness/gates/review";
import { ADVISORY_METHOD } from "@/lib/sdlc-harness/gates/constants";
import { saveMasterPrompt } from "@/lib/chat-context";
import {
  renameChatSession,
  saveBotDirective as persistBotDirective,
  setChatSessionArchived,
  setChatSessionSteer,
} from "@/lib/chat-sessions";
import { saveRequestOptions as persistRequestOptions } from "@/lib/request-options";
import {
  normalizeHeaders,
  normalizeUserAgent,
  validateHeaders,
  validateUserAgent,
} from "@/lib/provider-request";
import { isValidKeySlotIndex, keySlotIndexFor, keySlotNameAt } from "@/lib/provider-slots";
import { ensureSeed } from "@/db/seed";
import type { DressCodeStyle } from "@/lib/types";
import { defaultOfficeLayout, normalizeOfficeLayout, validateOfficeLayout, type OfficeLayoutConfig } from "@/lib/office-layout";
import {
  MAX_SLOTS_PER_ROOM,
  SLOT_ROOM_LABELS,
  isSlotRoom,
  nextSlotPosition,
  slotCount,
  slotSeat,
  slotsFor,
  workstationRoomKeys,
  roomWorkstationLabel,
  type SlotRoomKey,
} from "@/lib/office-slots";
import { normalizeOrganizations, validateOrganizations } from "@/lib/organizations";
import { isRank, type Rank } from "@/lib/hierarchy";
import { CONTEXT_TITLE_MAX, NOTES_MAX, SHARED_CONTEXT_KEY, validateContext } from "@/lib/contexts";
import { validateSkillInput } from "@/lib/skills";
import { recordSprintSnapshot, type RecordedSprint } from "@/lib/sprint-record";
import { notifyBlockedTask, notifyContextPublished, notifyGateClosed, notifySprintClosed, notifyStatusRequest } from "@/lib/notify";
import { getInboxAgentId, saveInboxAgent as persistInboxAgent, unreadIdsFor } from "@/lib/inbox";
import { getFinanceView, saveFinanceView } from "@/lib/finance-role";
import { collectRetentionCandidates, getRetentionDays, isMarkFreeTrail, isRetentionWindow, retentionCutoff, saveRetentionDays } from "@/lib/audit-retention";
import {
  aiCallArchiveCutoff,
  archiveAiCallsBefore,
  getAiCallSettings,
  saveAiCallSettings,
  validateAiCallSettings,
} from "@/lib/ai-calls";
import {
  getChatToolGateConfig,
  saveChatToolGateConfig,
  validateChatToolGateConfig,
  type ChatToolGateConfig,
} from "@/lib/tooling/chat-tool-gates";
import { FINANCE_CURRENCY, FINANCE_VIEWS, canWriteRevenue, financeAccess, validateBudgetInput, validateEntryInput, validateRevenueInput } from "@/lib/finance";
import { conveneMeeting, type ConveneInput } from "@/lib/meetings";
import type {
  ActionResult,
  AgentDTO,
  AiCallObservabilitySettingsDTO,
  FinanceView,
  MeetingDTO,
  ModelDTO,
  OrganizationDTO,
  PhaseReportDTO,
  ProjectDTO,
  ProjectKind,
  ProjectStatusRequestDTO,
  Provider,
  SkillDTO,
  TaskStatus,
  Tier,
  Venue,
  VisitorDTO,
  Workspace,
} from "@/lib/types";
import { PROVIDERS, TASK_STATUSES, VISIT_PURPOSES } from "@/lib/types";
import { isPhaseStatus, isSdlcPhaseKey, nextPhaseKey, phaseMeta, SDLC_PHASES, PHASE_STATUS_LABEL } from "@/lib/sdlc";
import type { SdlcPhaseKey } from "@/lib/sdlc";
import {
  actingBotFor,
  canAssignStaff,
  canManageProject,
  canPullVerification,
  canRequestStatusUpdate,
  canUpdateProjectStatus,
  isActingRole,
  isPriorityLevel,
  isProjectKind,
  priorityLabelForLevel,
  priorityLevelLabel,
  projectLoadByAgent,
  PROJECT_KIND_LABEL,
  staffableAgents,
  statusRequestTargets,
  validateMaxProjectsPerStaff,
  type ActingRole,
} from "@/lib/project-policy";
import { getActingRole, saveActingRole } from "@/lib/acting-role";
import { isManagementStyle, MANAGEMENT_STYLE_LABEL, MANAGEMENT_STYLE_META, normalizeManagementStyle, type ManagementStyleKey } from "@/lib/management-style";
import { normalizeVerificationPolicy, isConfigured, type VerificationPolicy } from "@/lib/verification/policy";
import { ingestVerificationEvidence, PullFailure } from "@/lib/verification/ingest";
import { rasqSource } from "@/lib/verification/rasq-client";
import type { VerificationSnapshot } from "@/lib/verification/types";
import type { VerificationVerdict } from "@/lib/verification/verdict";
import { VERDICT_METHOD, verdictRank, sumExecutedCounts } from "@/lib/verification/verdict";
import { incidentRecipients } from "@/lib/notifications";
import { generatePhaseArtifacts } from "@/lib/sdlc-reports";
import { activeModelAssignmentUsers } from "@/lib/model-usage";

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isInt = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);

async function getOrganizationPlan(): Promise<OrganizationDTO[]> {
  const [departmentRows, settingRows] = await Promise.all([
    db.select({ department: agents.department }).from(agents).where(eq(agents.isRetired, false)),
    db.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "organizations")).limit(1),
  ]);
  let saved: unknown = null;
  try { if (settingRows[0]?.value) saved = JSON.parse(settingRows[0].value); } catch { /* fall back to the roster */ }
  return normalizeOrganizations(saved, departmentRows.map((row) => row.department));
}

function badgeCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 4; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `RAD-${out}`;
}

export async function checkInVisitor(input: {
  fullName: string;
  company: string;
  purpose: string;
  gender?: string;
  accessHours?: number | string;
  hostId: number | null;
}): Promise<ActionResult<VisitorDTO>> {
  await requireStaffAccess();
  const fullName = normalizeGuestName(input.fullName) ?? "";
  const company = clean(input.company, 80);
  const purpose = clean(input.purpose, 40);
  const gender = input.gender === undefined ? "neutral" : input.gender;
  const accessHours = normalizeAccessWindowHours(input.accessHours);
  const fields: Record<string, string> = {};

  if (fullName.length < 2) fields.fullName = "Tell the guard your full name.";
  if (!(VISIT_PURPOSES as readonly string[]).includes(purpose)) fields.purpose = "Choose the reason for your visit.";
  if (!isGuestGender(gender)) fields.gender = "Choose feminine, masculine or neutral.";
  if (accessHours === null) fields.accessHours = "Choose an access window from 1 to 168 hours.";
  if (!isInt(input.hostId)) fields.hostId = "Choose who you are here to see.";
  if (Object.keys(fields).length) return { ok: false, error: "A few details are missing.", fields };

  try {
    const [host] = await db.select({ id: agents.id }).from(agents).where(and(eq(agents.id, input.hostId as number), eq(agents.isRetired, false)));
    if (!host) return { ok: false, error: "That host no longer works here.", fields: { hostId: "Choose another host." } };

    let row: typeof visitors.$inferSelect | undefined;
    for (let attempt = 0; attempt < 5 && !row; attempt++) {
      const credential = createVisitorAccessCredential(accessHours);
      if (!credential) break;
      try {
        const [created] = await db.insert(visitors).values({
          fullName,
          company,
          purpose,
          gender,
          hostId: host.id,
          badgeCode: badgeCode(),
          accessCode: credential.accessCode,
          accessExpiresAt: credential.accessExpiresAt,
        }).returning();
        row = created;
      } catch {
        // Retry only with a fresh cryptographic code; never log the failed insert payload.
      }
    }
    if (!row) return { ok: false, error: "The check-in could not be saved. Please try again." };
    revalidatePath("/", "layout");
    revalidatePath("/visitors");
    return { ok: true, data: toVisitor(row) };
  } catch {
    // Do not log database errors here: a failed write may include the generated guest code.
    return { ok: false, error: "The check-in could not be saved. Please try again." };
  }
}

export async function checkOutVisitor(id: number): Promise<ActionResult<VisitorDTO>> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown visitor." };
  try {
    const now = new Date();
    const [row] = await db.update(visitors).set({
      checkedOutAt: now,
      accessCode: null,
      accessExpiresAt: now,
      lastTourAt: null,
    }).where(and(eq(visitors.id, id), isNull(visitors.checkedOutAt))).returning();
    if (!row) return { ok: false, error: "That visitor is no longer in the log." };
    revalidatePath("/", "layout");
    revalidatePath("/visitors");
    return { ok: true, data: toVisitor(row) };
  } catch {
    return { ok: false, error: "The check-out could not be saved. Please try again." };
  }
}

/** Reissue an unexpired or expired pass only while its visitor remains checked in. */
export async function reissueVisitorAccessCode(visitorId: number, accessHours?: number): Promise<ActionResult<{ accessExpiresAt: string }>> {
  await requireStaffAccess();
  if (!isInt(visitorId)) return { ok: false, error: "That visitor is no longer in the log." };
  const result = await issueVisitorAccessCode(visitorId, accessHours);
  if (!result.ok) return { ok: false, error: "A pass could not be issued for that visitor." };
  revalidatePath("/visitors");
  return { ok: true, data: { accessExpiresAt: result.accessExpiresAt.toISOString() } };
}

export async function updateMasterPrompt(value: string): Promise<ActionResult> {
  await requireStaffAccess();
  const prompt = clean(value, 1600);
  if (prompt.length < 20) return { ok: false, error: "Write at least 20 characters so the shared instructions are useful." };
  try {
    await saveMasterPrompt(prompt);
    revalidatePath("/agents");
    return { ok: true, data: null };
  } catch (err) {
    console.error("updateMasterPrompt failed", err);
    return { ok: false, error: "The master prompt could not be saved. Please try again." };
  }
}

/* ---------- conversations: steer, rename, archive, standing directive ---------- */

const SESSION_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** "How this conversation should go". An empty string clears it, which applies to the next reply. */
export async function saveConversationSteer(sessionId: string, steer: string): Promise<ActionResult<{ steer: string }>> {
  await requireStaffAccess();
  if (!SESSION_KEY_RE.test(sessionId)) return { ok: false, error: "That conversation is no longer in the office." };
  try {
    const result = await setChatSessionSteer(sessionId, steer);
    if (!result.ok) return { ok: false, error: result.error, fields: result.field ? { [result.field]: result.error } : undefined };
    revalidatePath("/");
    revalidatePath("/chats");
    return { ok: true, data: { steer: result.session.steer } };
  } catch (err) {
    console.error("saveConversationSteer failed", err);
    return { ok: false, error: "The steer could not be saved. Please try again." };
  }
}

export async function renameConversation(sessionId: string, title: string): Promise<ActionResult<{ title: string }>> {
  await requireStaffAccess();
  if (!SESSION_KEY_RE.test(sessionId)) return { ok: false, error: "That conversation is no longer in the office." };
  try {
    const result = await renameChatSession(sessionId, title);
    if (!result.ok) return { ok: false, error: result.error };
    revalidatePath("/");
    revalidatePath("/chats");
    return { ok: true, data: { title: result.session.title } };
  } catch (err) {
    console.error("renameConversation failed", err);
    return { ok: false, error: "The name could not be saved. Please try again." };
  }
}

/** Archive (or restore) a conversation. Messages are never deleted by this path. */
export async function archiveConversation(sessionId: string, archived: boolean): Promise<ActionResult<{ archived: boolean }>> {
  await requireStaffAccess();
  if (!SESSION_KEY_RE.test(sessionId)) return { ok: false, error: "That conversation is no longer in the office." };
  try {
    const result = await setChatSessionArchived(sessionId, archived);
    if (!result.ok) return { ok: false, error: result.error };
    revalidatePath("/");
    revalidatePath("/chats");
    return { ok: true, data: { archived: result.session.archived } };
  } catch (err) {
    console.error("archiveConversation failed", err);
    return { ok: false, error: "The conversation could not be archived. Please try again." };
  }
}

/** The CEO's standing directive for a bot. An empty string removes it. */
export async function saveBotDirective(agentId: number, directive: string): Promise<ActionResult<{ directive: string }>> {
  await requireStaffAccess();
  if (!isInt(agentId)) return { ok: false, error: "Unknown bot." };
  try {
    const result = await persistBotDirective(agentId, directive);
    if (!result.ok) return { ok: false, error: result.error, fields: result.field ? { [result.field]: result.error } : undefined };
    revalidatePath("/agents");
    return { ok: true, data: { directive: result.value } };
  } catch (err) {
    console.error("saveBotDirective failed", err);
    return { ok: false, error: "The directive could not be saved. Please try again." };
  }
}

/** A validated rule the operator can act on, carried out of a transaction as a readable error. */
class ReadableError extends Error {}

/** The saved floor plan, normalized so a plan with no saved slots reads the built-in seats. */
async function loadOfficeLayout(): Promise<OfficeLayoutConfig> {
  const [row] = await db.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "office_layout")).limit(1);
  if (!row?.value) return defaultOfficeLayout();
  try {
    return normalizeOfficeLayout(JSON.parse(row.value));
  } catch (err) {
    console.error("office layout setting could not be parsed", err);
    return defaultOfficeLayout();
  }
}

/** Writes the floor plan (rooms, furniture, per-bot desks and the workstation slots) in one setting. */
async function saveLayoutSetting(layout: OfficeLayoutConfig): Promise<void> {
  const value = JSON.stringify(layout);
  if (value.length > 40_000) throw new ReadableError("The office layout is too large to save.");
  const updatedAt = new Date();
  await db.insert(assistantSettings).values({ key: "office_layout", value, updatedAt })
    .onConflictDoUpdate({ target: assistantSettings.key, set: { value, updatedAt } });
}

/** The readable refusal when a plan seats more bots in a room than that room has workstations. */
function roomCapacityError(label: string, seated: number, capacity: number): string {
  if (capacity === 0) return `There are no workstations in the ${label}, so no bot can be seated there. Add a workstation on /floorplan first.`;
  return `There ${capacity === 1 ? "is 1 workstation" : `are ${capacity} workstations`} in the ${label}, but this plan seats ${seated} bots there. Add workstations on /floorplan or move a bot to another room.`;
}

export async function updateOfficeLayout(assignments: { agentId: number; room: string }[]): Promise<ActionResult> {
  await requireStaffAccess();
  if (!Array.isArray(assignments) || assignments.length > 50 || assignments.some((a) => !a || !isInt(a.agentId) || typeof a.room !== "string")) {
    return { ok: false, error: "Choose an office room with workstations for each staff member." };
  }
  try {
    await ensureSeed();
    const layout = await loadOfficeLayout();
    const roomKeys = workstationRoomKeys(layout).filter((room) => slotCount(layout, room) > 0);
    if (assignments.some((a) => !roomKeys.includes(a.room))) {
      return { ok: false, error: "Choose an office room with workstations for each staff member." };
    }
    const capacity = Object.fromEntries(roomKeys.map((room) => [room, slotCount(layout, room)]));
    await db.transaction(async (tx) => {
      const staff = await tx.select({ id: agents.id, room: agents.room, deskIndex: agents.deskIndex, tier: agents.tier, sortOrder: agents.sortOrder })
        .from(agents).where(and(inArray(agents.tier, ["c_level", "management", "employee"]), eq(agents.isRetired, false)))
        .orderBy(asc(agents.sortOrder), asc(agents.id));
      if (new Set(assignments.map((a) => a.agentId)).size !== assignments.length ||
          staff.length !== assignments.length || staff.some((a) => !assignments.some((x) => x.agentId === a.id))) {
        throw new Error("STAFF_ROSTER_MISMATCH");
      }
      const chosen = new Map(assignments.map((a) => [a.agentId, a.room]));
      const counts = Object.fromEntries(roomKeys.map((room) => [room, 0])) as Record<string, number>;
      for (const a of staff) counts[chosen.get(a.id)!]++;
      for (const room of roomKeys) {
        if (counts[room] > capacity[room]) throw new ReadableError(roomCapacityError(roomWorkstationLabel(layout, room), counts[room], capacity[room]));
      }
      // Roster order sets the desk index, so each bot takes one of that room's saved workstations.
      const deskAt = Object.fromEntries(roomKeys.map((room) => [room, 0])) as Record<string, number>;
      const desks = { ...layout.desks };
      let desksChanged = false;
      for (const a of staff) {
        const room = chosen.get(a.id)!;
        const deskIndex = deskAt[room]++;
        if (a.room !== room || a.deskIndex !== deskIndex) {
          if (desks[String(a.id)]) {
            delete desks[String(a.id)];
            desksChanged = true;
          }
        }
        await tx.update(agents).set({ room, deskIndex }).where(eq(agents.id, a.id));
      }
      if (desksChanged) {
        const value = JSON.stringify({ ...layout, desks });
        if (value.length > 40_000) throw new ReadableError("The office layout is too large to save.");
        await tx.insert(assistantSettings).values({ key: "office_layout", value, updatedAt: new Date() })
          .onConflictDoUpdate({ target: assistantSettings.key, set: { value, updatedAt: new Date() } });
      }
    });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    if (err instanceof ReadableError) return { ok: false, error: err.message };
    console.error("updateOfficeLayout failed", err);
    return { ok: false, error: "The office layout could not be saved. Refresh and try again." };
  }
}

const SLOT_ROOM_ERROR = "Workstations can only be added to existing office rooms.";

/**
 * Adds one workstation to a room. The room's capacity is its slot list, so adding a slot lets one
 * more bot be seated there. The new desk is auto-laid-out on the room's lattice and walks in
 * through the doorway; nothing else about the plan changes.
 */
export async function addWorkstation(room: string): Promise<ActionResult<{ layout: OfficeLayoutConfig; count: number }>> {
  await requireStaffAccess();
  if (typeof room !== "string" || room.length > 48) return { ok: false, error: SLOT_ROOM_ERROR };
  try {
    await ensureSeed();
    const layout = await loadOfficeLayout();
    if (!isSlotRoom(room) && !layout.customRooms.some((item) => item.id === room)) return { ok: false, error: SLOT_ROOM_ERROR };
    const label = roomWorkstationLabel(layout, room);
    const list = slotsFor(layout, room);
    if (list.length >= MAX_SLOTS_PER_ROOM) {
      return { ok: false, error: `The ${label} cannot hold more than ${MAX_SLOTS_PER_ROOM} workstations. Remove one before adding another.` };
    }
    const slot = nextSlotPosition(layout, room);
    if (!slot) {
      return { ok: false, error: `There is no free floor space left in the ${label} for another workstation. Enlarge the room on the floor plan, or move a desk or screen out of the way.` };
    }
    const next: OfficeLayoutConfig = isSlotRoom(room)
      ? { ...layout, slots: { ...layout.slots, [room]: [...list, slot] } }
      : { ...layout, customSlots: { ...layout.customSlots, [room]: [...list, slot] } };
    const validation = validateOfficeLayout(next);
    if (validation) return { ok: false, error: validation };
    await saveLayoutSetting(next);
    revalidatePath("/", "layout");
    revalidatePath("/floorplan");
    revalidatePath("/agents");
    return { ok: true, data: { layout: next, count: list.length + 1 } };
  } catch (err) {
    if (err instanceof ReadableError) return { ok: false, error: err.message };
    console.error("addWorkstation failed", err);
    return { ok: false, error: "The workstation could not be added. Please try again." };
  }
}

/**
 * Removes the last workstation in a room. A bot keeps its records: if the seat being removed is
 * occupied the removal is refused and the bot is named, so the operator moves it deliberately.
 */
export async function removeWorkstation(room: string): Promise<ActionResult<{ layout: OfficeLayoutConfig; count: number }>> {
  await requireStaffAccess();
  if (typeof room !== "string" || room.length > 48) return { ok: false, error: SLOT_ROOM_ERROR };
  try {
    await ensureSeed();
    const layout = await loadOfficeLayout();
    if (!isSlotRoom(room) && !layout.customRooms.some((item) => item.id === room)) return { ok: false, error: SLOT_ROOM_ERROR };
    const label = roomWorkstationLabel(layout, room);
    const list = slotsFor(layout, room);
    if (!list.length) return { ok: false, error: `There are no workstations in the ${label} to remove.` };
    const index = list.length - 1;
    const seated = await db.select({ id: agents.id, name: agents.name, deskIndex: agents.deskIndex }).from(agents).where(and(eq(agents.room, room), eq(agents.isRetired, false)));
    const occupant = seated.find((agent) => agent.deskIndex === index);
    if (occupant) {
      return {
        ok: false,
        error: `${occupant.name} is seated at workstation ${index + 1} in the ${label}. Move that bot to another room in the seating plan before removing this workstation.`,
      };
    }
    // Defensive: a bot whose desk index no longer exists must be moved deliberately, never silently.
    const stranded = seated.find((agent) => agent.deskIndex > index);
    if (stranded) {
      return {
        ok: false,
        error: `${stranded.name} holds workstation ${stranded.deskIndex + 1} in the ${label}, which would no longer exist. Move that bot to another room in the seating plan first.`,
      };
    }
    const next: OfficeLayoutConfig = isSlotRoom(room)
      ? { ...layout, slots: { ...layout.slots, [room]: list.slice(0, index) } }
      : { ...layout, customSlots: { ...layout.customSlots, [room]: list.slice(0, index) } };
    await saveLayoutSetting(next);
    revalidatePath("/", "layout");
    revalidatePath("/floorplan");
    revalidatePath("/agents");
    return { ok: true, data: { layout: next, count: index } };
  } catch (err) {
    if (err instanceof ReadableError) return { ok: false, error: err.message };
    console.error("removeWorkstation failed", err);
    return { ok: false, error: "The workstation could not be removed. Please try again." };
  }
}

export async function saveOrganizations(input: OrganizationDTO[]): Promise<ActionResult> {
  await requireStaffAccess();
  const result = validateOrganizations(input);
  if (!result.organizations) return { ok: false, error: result.error ?? "The organization plan is invalid." };
  try {
    await ensureSeed();
    const [departmentRows, settingRows] = await Promise.all([
      db.select({ department: agents.department }).from(agents).where(eq(agents.isRetired, false)),
      db.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "organizations")).limit(1),
    ]);
    let previousValue: unknown = null;
    try { if (settingRows[0]?.value) previousValue = JSON.parse(settingRows[0].value); } catch { /* use departments as the baseline */ }
    const previous = normalizeOrganizations(previousValue, departmentRows.map((row) => row.department));
    const next = result.organizations;
    const nextIds = new Set(next.map((org) => org.id));
    for (const removed of previous.filter((org) => !nextIds.has(org.id))) {
      if (departmentRows.some((row) => row.department === removed.name)) {
        return { ok: false, error: `Move ${removed.name} bots to another organization before removing it.` };
      }
    }
    const value = JSON.stringify(next);
    await db.transaction(async (tx) => {
      for (const oldOrg of previous) {
        const renamed = next.find((org) => org.id === oldOrg.id);
        if (renamed && renamed.name !== oldOrg.name) {
          await tx.update(agents).set({ department: renamed.name }).where(eq(agents.department, oldOrg.name));
        }
      }
      await tx.insert(assistantSettings).values({ key: "organizations", value, updatedAt: new Date() })
        .onConflictDoUpdate({ target: assistantSettings.key, set: { value, updatedAt: new Date() } });
    });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveOrganizations failed", err);
    return { ok: false, error: "The organization plan could not be saved." };
  }
}

export async function saveOfficeFloorplan(input: OfficeLayoutConfig): Promise<ActionResult> {
  await requireStaffAccess();
  if (!input || !input.rooms || !Array.isArray(input.objects) || input.objects.length > 100) {
    return { ok: false, error: "The office layout is invalid." };
  }
  const validation = validateOfficeLayout(input);
  if (validation) return { ok: false, error: validation };
  try {
    await ensureSeed();
    const savedLayout = await loadOfficeLayout();
    const removedRooms = savedLayout.customRooms.filter((room) => !input.customRooms.some((next) => next.id === room.id));
    if (removedRooms.length) {
      const seated = await db.select({ name: agents.name, room: agents.room })
        .from(agents)
        .where(and(inArray(agents.room, removedRooms.map((room) => room.id)), eq(agents.isRetired, false)));
      if (seated.length) {
        const [agent] = seated;
        const room = removedRooms.find((entry) => entry.id === agent.room);
        return { ok: false, error: `Move ${agent.name} to another room before removing ${room?.name ?? "this room"}.` };
      }
    }
    // Normalizing fills `slots` for a payload saved before workstations were editable, so the
    // stored plan always states every room's capacity explicitly.
    await saveLayoutSetting(normalizeOfficeLayout(input));
    revalidatePath("/", "layout");
    revalidatePath("/floorplan");
    revalidatePath("/agents");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveOfficeFloorplan failed", err);
    return { ok: false, error: "The office floor plan could not be saved." };
  }
}

const DRESS_STYLES: DressCodeStyle[] = ["standard", "casual", "formal", "team_color"];
const validISODate = (value: string) => {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export async function saveDressCodeDay(input: { date: string; label: string; style: string }): Promise<ActionResult> {
  await requireStaffAccess();
  const dateValue = clean(input.date, 10);
  const label = clean(input.label, 80);
  if (!validISODate(dateValue)) return { ok: false, error: "Choose a valid calendar date." };
  if (label.length < 2) return { ok: false, error: "Give the dress-code day a short label." };
  if (!DRESS_STYLES.includes(input.style as DressCodeStyle)) return { ok: false, error: "Choose a supported dress style." };
  try {
    await ensureSeed();
    await db.insert(dressCodeDays).values({ date: dateValue, label, style: input.style, updatedAt: new Date() })
      .onConflictDoUpdate({ target: dressCodeDays.date, set: { label, style: input.style, updatedAt: new Date() } });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveDressCodeDay failed", err);
    return { ok: false, error: "The dress-code day could not be saved." };
  }
}

export async function removeDressCodeDay(dateValue: string): Promise<ActionResult> {
  await requireStaffAccess();
  if (!validISODate(dateValue)) return { ok: false, error: "Choose a valid calendar date." };
  try {
    await ensureSeed();
    await db.delete(dressCodeDays).where(eq(dressCodeDays.date, dateValue));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("removeDressCodeDay failed", err);
    return { ok: false, error: "The dress-code day could not be removed." };
  }
}

export interface AgentPatch {
  gender: string;
  avatar: string;
  shirtColor?: string;
  hairColor?: string;
  accent?: string;
  name: string;
  department: string;
  title: string;
  modelId: number | null;
  skillIds: number[];
  persona: string;
  shiftStartMin: number;
  breakStartMin: number;
  overtimeMinutes: number;
  lunchVenue: Venue;
  breakfast: boolean;
  smoker: boolean;
}

export async function updateAgent(id: number, input: AgentPatch): Promise<ActionResult> {
  await requireStaffAccess();
  const appearanceError = validateAvatarInput(input?.gender, input?.avatar);
  if (appearanceError) return { ok: false, error: appearanceError };
  const colorError = validateAgentColors({
    shirtColor: input?.shirtColor,
    hairColor: input?.hairColor,
    accent: input?.accent,
  });
  if (colorError) return { ok: false, error: colorError };
  if (!isInt(id)) return { ok: false, error: "Unknown agent." };
  const name = clean(input.name, 60);
  const department = clean(input.department, 60);
  const title = clean(input.title, 80);
  const persona = clean(input.persona, 1200);
  const fields: Record<string, string> = {};

  if (name.length < 2) fields.name = "Use at least 2 characters for a bot name.";
  if (title.length < 2) fields.title = "Give this bot a role title.";
  const organizations = await getOrganizationPlan();
  if (!organizations.some((organization) => organization.name === department)) fields.department = "Choose an organization.";
  const otherNames = await db.select({ id: agents.id, name: agents.name, isRetired: agents.isRetired }).from(agents);
  const targetAgent = otherNames.find((other) => other.id === id);
  if (!targetAgent || targetAgent.isRetired) return { ok: false, error: "This bot is no longer on the active roster." };
  if (otherNames.some((other) => other.id !== id && other.name.trim().toLowerCase() === name.toLowerCase())) fields.name = "That bot name is already in use.";
  if (!isInt(input.shiftStartMin) || input.shiftStartMin < 360 || input.shiftStartMin > 660) {
    fields.shiftStartMin = "Shifts start between 06:00 and 11:00.";
  } else if (
    !isInt(input.breakStartMin) ||
    input.breakStartMin < input.shiftStartMin + 180 ||
    input.breakStartMin > input.shiftStartMin + 360
  ) {
    fields.breakStartMin = "Start the break 3 to 6 hours into the shift, so it falls mid-day.";
  }
  if (!isInt(input.overtimeMinutes) || input.overtimeMinutes < 0 || input.overtimeMinutes > 240) {
    fields.overtimeMinutes = "Overtime can be up to 4 hours.";
  }
  if (Object.keys(fields).length) return { ok: false, error: "Check the highlighted fields.", fields };

  try {
    const skillIds = Array.isArray(input.skillIds) ? [...new Set(input.skillIds.filter(isInt))] : [];
    await db.transaction(async (tx) => {
      let modelId: number | null = null;
      if (isInt(input.modelId)) {
        const [m] = await tx.select({ id: aiModels.id }).from(aiModels).where(eq(aiModels.id, input.modelId));
        modelId = m?.id ?? null;
      }
      const valid = skillIds.length
        ? await tx.select({ id: skills.id }).from(skills).where(inArray(skills.id, skillIds))
        : [];
      await tx
        .update(agents)
        .set({
          name,
          department,
          title,
          persona,
          gender: input.gender,
          avatar: input.avatar,
          ...(input.shirtColor !== undefined
            ? { shirtColor: normalizeHexColor(input.shirtColor, "#3b82f6") }
            : {}),
          ...(input.hairColor !== undefined
            ? { hairColor: normalizeHexColor(input.hairColor, "#352922") }
            : {}),
          ...(input.accent !== undefined
            ? { accent: normalizeHexColor(input.accent, "#4fcb9b") }
            : {}),
          modelId,
          shiftStartMin: input.shiftStartMin,
          breakStartMin: input.breakStartMin,
          overtimeMinutes: input.overtimeMinutes,
          lunchVenue: input.lunchVenue === "restaurant" ? "restaurant" : "cafeteria",
          breakfast: Boolean(input.breakfast),
          smoker: Boolean(input.smoker),
        })
        .where(eq(agents.id, id));
      const assigned = await tx.select({ id: agentSkills.skillId }).from(agentSkills).where(eq(agentSkills.agentId, id));
      if (assigned.length === valid.length && assigned.every(s => valid.some(v => v.id === s.id))) return;
      await tx.delete(agentSkills).where(eq(agentSkills.agentId, id));
      if (valid.length) await tx.insert(agentSkills).values(valid.map((s) => ({ agentId: id, skillId: s.id })));
    });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("updateAgent failed", err);
    return { ok: false, error: "The changes could not be saved. Please try again." };
  }
}

export async function createAgent(input: { name: string; title: string; department: string; tier: string; gender?: string }): Promise<ActionResult<{ id: number }>> {
  await requireStaffAccess();
  const name = clean(input?.name, 60);
  const title = clean(input?.title, 80);
  const department = clean(input?.department, 60);
  const tier = input?.tier as Tier;
  if (name.length < 2 || title.length < 2 || !["employee", "management", "c_level"].includes(tier)) {
    return { ok: false, error: "Enter a bot name and role, and choose a staff tier." };
  }
  if (input?.gender !== undefined) {
    const genderErr = validateAvatarInput(input.gender, "");
    if (genderErr) return { ok: false, error: genderErr };
  }
  try {
    await ensureSeed();
    const organizations = await getOrganizationPlan();
    if (!organizations.some((organization) => organization.name === department)) return { ok: false, error: "Choose an existing organization." };
    const [allAgents, nameRows, layoutRows] = await Promise.all([
      db.select({ id: agents.id, room: agents.room, deskIndex: agents.deskIndex }).from(agents).where(eq(agents.isRetired, false)),
      db.select({ name: agents.name }).from(agents),
      db.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "office_layout")).limit(1),
    ]);
    if (nameRows.some((row) => row.name.trim().toLowerCase() === name.toLowerCase())) return { ok: false, error: "That bot name is already in use." };

    const preferredRoom: SlotRoomKey = tier === "c_level" ? "csuite" : tier === "management" ? "mgmt" : "employees";
    let officeLayout = defaultOfficeLayout();
    try { if (layoutRows[0]?.value) officeLayout = normalizeOfficeLayout(JSON.parse(layoutRows[0].value)); } catch { /* use default office plan */ }
    const roomKey = [preferredRoom, ...workstationRoomKeys(officeLayout).filter((room) => room !== preferredRoom)]
      .find((room) => {
        const capacity = slotCount(officeLayout, room);
        const taken = new Set(allAgents.filter((agent) => agent.room === room)
          .map((agent) => agent.deskIndex).filter((index) => index >= 0 && index < capacity));
        return taken.size < capacity;
      });
    if (!roomKey) return { ok: false, error: "There are no available workstations for a new bot. Add a workstation on /floorplan or move a bot to another room." };
    const label = roomWorkstationLabel(officeLayout, roomKey);
    const capacity = slotCount(officeLayout, roomKey);
    const roomAgents = allAgents.filter((agent) => agent.room === roomKey);
    const takenIndices = new Set(roomAgents.map((agent) => agent.deskIndex).filter((index) => index >= 0 && index < capacity));
    let deskIndex = 0;
    while (takenIndices.has(deskIndex)) deskIndex += 1;
    const seat = slotSeat(officeLayout, roomKey, deskIndex);
    if (!seat || deskIndex >= capacity) return { ok: false, error: `There is no free workstation in ${label}. Add one on /floorplan or move a bot to another room.` };

    const rank: Rank = tier === "c_level" ? "director" : tier === "management" ? "manager" : "staff";
    const chosenGender = input?.gender;
    const look = chosenGender
      ? AVATAR_LOOKS.find((l) => l.affinity === chosenGender) ?? AVATAR_LOOKS[allAgents.length % AVATAR_LOOKS.length]
      : AVATAR_LOOKS[allAgents.length % AVATAR_LOOKS.length];
    const [created] = await db.transaction(async (tx) => {
      const [row] = await tx.insert(agents).values({
        name,
        title,
        tier,
        rank,
        department,
        room: roomKey,
        deskIndex,
        modelId: null,
        persona: "",
        avatar: look.id,
        gender: chosenGender ?? look.affinity,
        accent: "#4fcb9b",
        shirtColor: defaultShirtColorForTier(tier),
        hairColor: intToHex(look.hair),
        isOwner: false,
        shiftStartMin: 540,
        breakStartMin: 780,
        workMinutes: 540,
        breakMinutes: 60,
        overtimeMinutes: 0,
        lunchVenue: "cafeteria",
        breakfast: true,
        smoker: false,
        sortOrder: allAgents.length,
      }).returning({ id: agents.id });
      return [row];
    });
    revalidatePath("/", "layout");
    return { ok: true, data: { id: created.id } };
  } catch (err) {
    console.error("createAgent failed", err);
    return { ok: false, error: "The new bot could not be created." };
  }
}

export async function removeAgent(id: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown bot." };
  try {
    await ensureSeed();
    const [agent] = await db.select({ id: agents.id, isOwner: agents.isOwner, isRetired: agents.isRetired }).from(agents).where(eq(agents.id, id)).limit(1);
    if (!agent) return { ok: false, error: "That bot no longer exists." };
    if (agent.isRetired) return { ok: false, error: "That bot is already retired; its historical records are being preserved." };
    if (agent.isOwner) return { ok: false, error: "The CEO bot is protected and cannot be removed." };
    // Fail closed: a bot bound to an active employee may not be removed from the roster.
    const [boundEmployee] = await db.select({ id: employeeAccounts.id, fullName: employeeAccounts.fullName })
      .from(employeeAccounts).where(and(eq(employeeAccounts.agentId, id), eq(employeeAccounts.isActive, true))).limit(1);
    if (boundEmployee) {
      return { ok: false, error: `${boundEmployee.fullName} is registered as this bot's employee. Deactivate the employee account from the agent console before removing the bot.` };
    }
    await db.transaction(async (tx) => {
      // Freeze the name onto rows that predate the snapshot column, so the audit log can
      // still name this bot after `actor_id` is nulled by the delete.
      const [named] = await tx.select({ name: agents.name }).from(agents).where(eq(agents.id, id)).limit(1);
      if (named?.name) {
        const name = named.name;
        await tx.update(projectActivity).set({ actorName: name }).where(and(eq(projectActivity.actorId, id), eq(projectActivity.actorName, "")));
        await tx.update(projectStatusRequests).set({ requestedByName: name }).where(and(eq(projectStatusRequests.requestedById, id), eq(projectStatusRequests.requestedByName, "")));
        await tx.update(projectStatusRequests).set({ targetName: name }).where(and(eq(projectStatusRequests.targetId, id), eq(projectStatusRequests.targetName, "")));
        await tx.update(projectStatusRequests).set({ resolvedByName: name }).where(and(eq(projectStatusRequests.resolvedById, id), eq(projectStatusRequests.resolvedByName, "")));
        await tx.update(meetings).set({ callerName: name }).where(and(eq(meetings.callerId, id), eq(meetings.callerName, "")));
        await tx.update(contextDocuments).set({ authorName: name }).where(and(eq(contextDocuments.authorId, id), eq(contextDocuments.authorName, "")));
        await tx.update(financeEntries).set({ createdByName: name }).where(and(eq(financeEntries.createdById, id), eq(financeEntries.createdByName, "")));
        await tx.update(revenueEntries).set({ createdByName: name }).where(and(eq(revenueEntries.createdById, id), eq(revenueEntries.createdByName, "")));
      }
      await tx.delete(agents).where(eq(agents.id, id));
      const [setting] = await tx.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "office_layout")).limit(1);
      if (!setting?.value) return;
      let layout = defaultOfficeLayout();
      try { layout = normalizeOfficeLayout(JSON.parse(setting.value)); } catch { /* reset malformed saved layout */ }
      const desks = { ...layout.desks };
      delete desks[String(id)];
      const value = JSON.stringify({ ...layout, desks });
      await tx.update(assistantSettings).set({ value, updatedAt: new Date() }).where(eq(assistantSettings.key, "office_layout"));
    });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("removeAgent failed", err);
    return { ok: false, error: "The bot could not be removed." };
  }
}

/**
 * Moves one bot up or down the company ladder. Changing a rank only affects who may
 * convene whom; the bot's desk, room and tier are untouched.
 */
export async function saveAgentRank(id: number, rank: string): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown bot." };
  if (!isRank(rank)) return { ok: false, error: "Choose a level from the company hierarchy." };
  try {
    await ensureSeed();
    const [agent] = await db.select({ id: agents.id, name: agents.name, isOwner: agents.isOwner, isRetired: agents.isRetired }).from(agents).where(eq(agents.id, id)).limit(1);
    if (!agent) return { ok: false, error: "That bot no longer exists." };
    if (agent.isRetired) return { ok: false, error: "That bot is retired and cannot be reassigned." };
    if (agent.isOwner && rank !== "ceo") return { ok: false, error: `${agent.name} is the owner bot and stays at CEO level.` };
    if (!agent.isOwner && rank === "ceo") return { ok: false, error: "Only the owner bot can sit at CEO level." };
    await db.update(agents).set({ rank }).where(eq(agents.id, id));
    revalidatePath("/agents");
    revalidatePath("/organization");
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveAgentRank failed", err);
    return { ok: false, error: "The hierarchy level could not be saved. Please try again." };
  }
}

/**
 * Server-action wrapper around the meeting engine. The browser uses `/api/meetings`;
 * this action exists so the office view can trigger the 3D walk-in from a client component.
 */
export async function holdMeeting(input: ConveneInput): Promise<ActionResult<MeetingDTO>> {
  await requireStaffAccess();
  return conveneMeeting(input);
}

/** Validates everything request-shaping related on a model, so the catalogue and editor agree. */
function checkModelShaping(input: {
  provider: Provider;
  keySlotIndex?: number | null;
  userAgent?: string;
  headers?: unknown;
}): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!isValidKeySlotIndex(input.provider, input.keySlotIndex)) {
    fields.keySlotIndex = "Choose an available API key slot.";
  }
  const headerError = validateHeaders(input.headers);
  if (headerError) fields.headers = headerError;
  const userAgentError = validateUserAgent(input.userAgent);
  if (userAgentError) fields.userAgent = userAgentError;
  return fields;
}

export async function addModel(input: {
  label: string;
  provider: string;
  modelId: string;
  keySlotIndex?: number | null;
  userAgent?: string;
  headers?: unknown;
}): Promise<ActionResult<ModelDTO>> {
  await requireStaffAccess();
  const label = clean(input.label, 60);
  const modelId = clean(input.modelId, 100);
  const provider = input.provider as Provider;
  const fields: Record<string, string> = {};
  if (label.length < 2) fields.label = "Give the model a display name.";
  if (!/^[A-Za-z0-9._:\-/]{2,100}$/.test(modelId)) fields.modelId = "Use the exact model ID from the provider's docs.";
  if (!PROVIDERS.includes(provider)) fields.provider = "Choose a provider.";
  if (!Object.keys(fields).length) Object.assign(fields, checkModelShaping({ ...input, provider }));
  if (Object.keys(fields).length) return { ok: false, error: "Check the highlighted fields.", fields };

  const keySlot = keySlotNameAt(provider, input.keySlotIndex ?? null);
  const headers = normalizeHeaders(input.headers);
  const userAgent = normalizeUserAgent(input.userAgent);

  try {
    const existing = await db.select().from(aiModels);
    if (existing.some((m) => m.provider === provider && m.modelId.toLowerCase() === modelId.toLowerCase())) {
      return { ok: false, error: "That model is already in the catalogue.", fields: { modelId: "Already added." } };
    }
    const [row] = await db.insert(aiModels).values({ label, provider, modelId, note: "Added by the CEO", keySlot, headers, userAgent }).returning();
    revalidatePath("/", "layout");
    return {
      ok: true,
      data: { id: row.id, label: row.label, provider, modelId: row.modelId, note: row.note, keySlotIndex: keySlotIndexFor(provider, keySlot), headers, userAgent },
    };
  } catch (err) {
    console.error("addModel failed", err);
    return { ok: false, error: "The model could not be added. Please try again." };
  }
}

/**
 * Removes a model from the catalogue. Refused while any active bot still uses it: a silent
 * `ON DELETE SET NULL` would leave an active bot without a model and change how it answers.
 * Soft-retired bots are excluded from the live catalogue and do not block removal.
 * The caller must type the model's display name (or its exact ID) to confirm.
 */
export async function deleteModel(input: { id: number; confirm: string }): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(input?.id)) return { ok: false, error: "Unknown model." };
  const confirm = typeof input?.confirm === "string" ? input.confirm.trim() : "";

  try {
    const [model] = await db.select().from(aiModels).where(eq(aiModels.id, input.id)).limit(1);
    if (!model) return { ok: false, error: "That model is no longer in the catalogue." };

    // In use is checked before the confirmation, so the operator sees the blocker first.
    const assignments = await db
      .select({ id: agents.id, name: agents.name, modelId: agents.modelId, isRetired: agents.isRetired })
      .from(agents)
      .where(eq(agents.modelId, model.id));
    const users = activeModelAssignmentUsers(assignments, model.id);
    if (users.length) {
      const names = users.slice(0, 6).map((agent) => agent.name).join(", ");
      const more = users.length > 6 ? ` and ${users.length - 6} more` : "";
      return {
        ok: false,
        error: `${model.label} is still assigned to ${users.length} ${users.length === 1 ? "bot" : "bots"} (${names}${more}). Reassign them before deleting it.`,
      };
    }

    if (![model.label, model.modelId].some((value) => value.toLowerCase() === confirm.toLowerCase())) {
      return {
        ok: false,
        error: `Type “${model.label}” to confirm the deletion.`,
        fields: { confirm: "The name does not match." },
      };
    }

    await db.delete(aiModels).where(eq(aiModels.id, model.id));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("deleteModel failed", err);
    return { ok: false, error: "The model could not be deleted. Please try again." };
  }
}

/**
 * Updates how a catalogue model is called: its numeric key-slot selector, custom request headers,
 * and optional User-Agent override. Environment-slot names remain server-side.
 */
export async function saveModelRequest(input: {
  id: number;
  keySlotIndex?: number | null;
  userAgent?: string;
  headers?: unknown;
}): Promise<ActionResult<ModelDTO>> {
  await requireStaffAccess();
  if (!isInt(input.id)) return { ok: false, error: "Unknown model." };
  try {
    const [existing] = await db.select().from(aiModels).where(eq(aiModels.id, input.id)).limit(1);
    if (!existing) return { ok: false, error: "That model is no longer in the catalogue." };
    const provider = (PROVIDERS.includes(existing.provider as Provider) ? existing.provider : "openai") as Provider;
    const fields = checkModelShaping({ ...input, provider });
    if (Object.keys(fields).length) return { ok: false, error: "Check the highlighted fields.", fields };

    const keySlot = keySlotNameAt(provider, input.keySlotIndex ?? null);
    const headers = normalizeHeaders(input.headers);
    const userAgent = normalizeUserAgent(input.userAgent);
    await db.update(aiModels).set({ keySlot, headers, userAgent }).where(eq(aiModels.id, input.id));
    revalidatePath("/", "layout");
    return {
      ok: true,
      data: { id: existing.id, label: existing.label, provider, modelId: existing.modelId, note: existing.note, keySlotIndex: keySlotIndexFor(provider, keySlot), headers, userAgent },
    };
  } catch (err) {
    console.error("saveModelRequest failed", err);
    return { ok: false, error: "The request settings could not be saved. Please try again." };
  }
}

/** Saves the workspace-wide User-Agent used when a model has no override of its own. */
export async function saveRequestOptions(input: { defaultUserAgent: string }): Promise<ActionResult> {
  await requireStaffAccess();
  const error = validateUserAgent(input?.defaultUserAgent);
  if (error) return { ok: false, error, fields: { defaultUserAgent: error } };
  try {
    await persistRequestOptions({ defaultUserAgent: input?.defaultUserAgent ?? "" });
    revalidatePath("/", "layout");
    revalidatePath("/agents");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveRequestOptions action failed", err);
    return { ok: false, error: "The request settings could not be saved. Please try again." };
  }
}

export async function addSkill(input: { name: string; category: string }): Promise<ActionResult<SkillDTO>> {
  await requireStaffAccess();
  return saveSkill({ name: input.name, category: input.category, definition: "" });
}

/**
 * Creates a skill, or updates it in place when `id` is given. The definition is what the
 * bot is told to do with the skill, so it is validated here rather than in each page.
 */
export async function saveSkill(input: {
  id?: number | null;
  name: string;
  category: string;
  definition: string;
}): Promise<ActionResult<SkillDTO>> {
  await requireStaffAccess();
  const { value, fields, error } = validateSkillInput(input);
  if (error) return { ok: false, error, fields };
  const id = input.id == null || !isInt(input.id) ? null : input.id;

  try {
    const existing = await db.select().from(skills);
    const clash = existing.find((row) => row.name.toLowerCase() === value.name.toLowerCase() && row.id !== id);
    if (clash) return { ok: false, error: "That skill already exists.", fields: { name: "Another skill already uses this name." } };

    if (id === null) {
      const [row] = await db.insert(skills).values(value).returning();
      revalidatePath("/", "layout");
      return { ok: true, data: { ...row, agentCount: 0 } };
    }

    if (!existing.some((row) => row.id === id)) return { ok: false, error: "That skill no longer exists." };
    const [row] = await db.update(skills).set(value).where(eq(skills.id, id)).returning();
    const assignments = await db.select({ agentId: agentSkills.agentId }).from(agentSkills).where(eq(agentSkills.skillId, id));
    revalidatePath("/", "layout");
    return { ok: true, data: { ...row, agentCount: assignments.length } };
  } catch (err) {
    console.error("saveSkill failed", err);
    return { ok: false, error: "The skill could not be saved. Please try again." };
  }
}

/** Removes a skill and every assignment of it; the bots and their other skills stay. */
export async function deleteSkill(id: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown skill." };
  try {
    await db.delete(agentSkills).where(eq(agentSkills.skillId, id));
    await db.delete(skills).where(eq(skills.id, id));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("deleteSkill failed", err);
    return { ok: false, error: "The skill could not be removed. Please try again." };
  }
}

/* ---------- context management ---------- */

/** Creates or updates one Markdown context document, scoped to a minimum rank. */
export async function saveContext(input: {
  id?: number | null;
  title: string;
  body: string;
  audience: string;
}): Promise<ActionResult<{ id: number }>> {
  await requireStaffAccess();
  const title = clean(input.title, CONTEXT_TITLE_MAX);
  const body = typeof input.body === "string" ? input.body.replace(/\r\n/g, "\n") : "";
  const audience = typeof input.audience === "string" ? input.audience.trim() : "";
  const fields = validateContext({ title, body, audience });
  if (Object.keys(fields).length) return { ok: false, error: "Check the highlighted fields.", fields };
  const id = input.id == null || !isInt(input.id) ? null : input.id;

  try {
    const workspace = await getWorkspace();
    const author = resolveCeo(workspace.agents);
    const now = new Date();
    if (id === null) {
      const [row] = await db
        .insert(contextDocuments)
        .values({ title, body, audience: audience as Rank, authorId: author?.id ?? null, authorName: author?.name ?? "", updatedAt: now })
        .returning({ id: contextDocuments.id });
      // Everyone who can read the new document hears about it once, in their own inbox.
      await notifyContextPublished(workspace, { contextId: row.id, title, audience: audience as Rank });
      revalidatePath("/", "layout");
      return { ok: true, data: { id: row.id } };
    }
    if (!workspace.contexts.some((context) => context.id === id)) return { ok: false, error: "That context no longer exists." };
    await db.update(contextDocuments).set({ title, body, audience: audience as Rank, updatedAt: now }).where(eq(contextDocuments.id, id));
    revalidatePath("/", "layout");
    return { ok: true, data: { id } };
  } catch (err) {
    console.error("saveContext failed", err);
    return { ok: false, error: "The context could not be saved. Please try again." };
  }
}

export async function deleteContext(id: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown context." };
  try {
    await db.delete(contextDocuments).where(eq(contextDocuments.id, id));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("deleteContext failed", err);
    return { ok: false, error: "The context could not be removed. Please try again." };
  }
}

/**
 * Saves the one shared context every bot receives: the CEO's Markdown preamble and which
 * live sections to append. Stored as a single `assistant_settings` row.
 */
export async function saveSharedContext(input: {
  notes: string;
  includeProjects: boolean;
  includeActivity: boolean;
  includeMeetings: boolean;
}): Promise<ActionResult> {
  await requireStaffAccess();
  const notes = typeof input.notes === "string" ? input.notes.replace(/\r\n/g, "\n").slice(0, NOTES_MAX) : "";
  const value = JSON.stringify({
    notes,
    includeProjects: input.includeProjects !== false,
    includeActivity: input.includeActivity !== false,
    includeMeetings: input.includeMeetings !== false,
    updatedAt: new Date().toISOString(),
  });
  try {
    await db
      .insert(assistantSettings)
      .values({ key: SHARED_CONTEXT_KEY, value })
      .onConflictDoUpdate({ target: assistantSettings.key, set: { value } });
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveSharedContext failed", err);
    return { ok: false, error: "The shared context could not be saved. Please try again." };
  }
}

/** Records the current sprint and today's burndown point by hand. */
export async function recordSprint(projectId: number): Promise<ActionResult<RecordedSprint>> {
  await requireStaffAccess();
  if (!isInt(projectId)) return { ok: false, error: "Unknown project." };
  try {
    const workspace = await getWorkspace();
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project no longer exists." };
    const recorded = await recordSprintSnapshot(project, "manual");
    for (const closed of recorded.closed) {
      await notifySprintClosed(workspace, {
        project,
        sprintId: closed.id,
        sprintNumber: closed.sprintNumber,
        committedPoints: closed.committedPoints,
        completedPoints: closed.completedPoints,
      });
    }
    revalidatePath("/", "layout");
    return { ok: true, data: recorded };
  } catch (err) {
    console.error("recordSprint failed", err);
    return { ok: false, error: "The sprint could not be recorded. Please try again." };
  }
}

export async function updateTaskStatus(id: number, status: TaskStatus): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id) || !TASK_STATUSES.includes(status)) return { ok: false, error: "Unknown task or status." };
  try {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) return { ok: false, error: "That task no longer exists." };
    const changedAt = new Date();
    await db.update(tasks).set({ status, updatedAt: changedAt }).where(eq(tasks.id, id));

    // A blocker is an event the team and its management chain hear about, not just a chip.
    if (status === "blocked" && task.status !== "blocked") {
      try {
        const workspace = await getWorkspace();
        const project = workspace.projects.find((entry) => entry.id === task.projectId);
        if (project) {
          const actor = resolveCeo(workspace.agents);
          await notifyBlockedTask(workspace, {
            taskId: id,
            taskTitle: task.title,
            project,
            actorName: actor?.name ?? "The board",
            changedAt: changedAt.toISOString(),
          });
        }
      } catch (notifyError) {
        console.error("blocked-task notification failed", notifyError);
      }
    }

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("updateTaskStatus failed", err);
    return { ok: false, error: "The task could not be updated. Please try again." };
  }
}

/* ==========================================================================
 * Projects, their SDLC lifecycle and the two operator views
 *
 * Every rule below is enforced here, on the server. The dashboard only renders what
 * `src/lib/project-policy.ts` allows, so a crafted request cannot sidestep the CTO /
 * IT Management split, the priority restriction or the projects-per-bot limit.
 * ========================================================================== */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PROJECT_CODE_RE = /^[A-Z][A-Z0-9]{1,7}$/;

interface ActingContext {
  role: ActingRole;
  bot: AgentDTO | null;
  workspace: Awaited<ReturnType<typeof getWorkspace>>;
}

async function actingContext(): Promise<ActingContext> {
  const [role, workspace] = await Promise.all([getActingRole(), getWorkspace()]);
  return { role, workspace, bot: actingBotFor(role, workspace.agents) };
}

const nameOfAgent = (workspace: ActingContext["workspace"], id: number | null) =>
  (id === null ? null : workspace.agents.find((agent) => agent.id === id)?.name) ?? "Unassigned";

/**
 * Appends to `project_activity`. The actor's name is snapshotted next to the id, because
 * `actor_id` is nulled when a bot is deleted and the audit log must still be able to say
 * who acted.
 */
async function logProjectActivity(projectId: number, actorId: number | null, action: string, detail: string): Promise<void> {
  const actorName = await actorNameFor(actorId);
  await db.insert(projectActivity).values({ projectId, actorId, actorName, action, detail: detail.slice(0, 400) });
}

/** The recorded name for an acting bot; empty when nobody specific acted. */
async function actorNameFor(actorId: number | null): Promise<string> {
  if (actorId === null) return "";
  const [row] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, actorId)).limit(1);
  return row?.name ?? "";
}

/** Switches the dashboard between the CTO and IT Management views. Persisted in a cookie. */
export async function setProjectRole(role: string): Promise<ActionResult<ActingRole>> {
  await requireStaffAccess();
  if (!isActingRole(role)) return { ok: false, error: "Choose the CTO view or the IT Management view." };
  try {
    await saveActingRole(role);
    revalidatePath("/dashboard");
    return { ok: true, data: role };
  } catch (err) {
    console.error("setProjectRole failed", err);
    return { ok: false, error: "The view could not be saved. Please try again." };
  }
}

export interface CreateProjectInput {
  code: string;
  name: string;
  summary: string;
  priorityLevel: number;
  kind: string;
  startDate: string;
  dueDate: string;
  standupMin: number;
  leadId: number | null;
  /** How delivery is run: prince2 | waterfall | agile | hybrid | kanban. */
  managementStyle: string;
}

/**
 * Opens a project with its full seven-phase SDLC lifecycle. The CTO may open any
 * project; IT Management only priority level 3–5 or a bug fix / patch.
 */
export async function createProject(input: CreateProjectInput): Promise<ActionResult<{ id: number }>> {
  await requireStaffAccess();
  const code = clean(input?.code, 8).toUpperCase();
  const name = clean(input?.name, 80);
  const summary = clean(input?.summary, 400);
  const priorityLevel = Number(input?.priorityLevel);
  const kind = input?.kind;
  const startDate = clean(input?.startDate, 10);
  const dueDate = clean(input?.dueDate, 10);
  const standupMin = Number(input?.standupMin);
  const leadId = input?.leadId ?? null;
  // Reads normalise to waterfall, but a new project must name one of the five styles.
  const managementStyle: ManagementStyleKey = normalizeManagementStyle(input?.managementStyle);
  const fields: Record<string, string> = {};

  if (!PROJECT_CODE_RE.test(code)) fields.code = "Use 2–8 letters or digits, starting with a letter (for example HEL).";
  if (name.length < 2) fields.name = "Give the project a name.";
  if (summary.length < 10) fields.summary = "Describe the project in at least 10 characters.";
  if (!isPriorityLevel(priorityLevel)) fields.priorityLevel = "Choose a priority level from 1 to 5.";
  if (!isProjectKind(kind)) fields.kind = "Choose a project or a bug fix / patch.";
  if (!DATE_RE.test(startDate) || Number.isNaN(Date.parse(`${startDate}T00:00:00Z`))) fields.startDate = "Choose a start date.";
  if (!DATE_RE.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))) fields.dueDate = "Choose a due date.";
  if (!Object.keys(fields).length && dueDate < startDate) fields.dueDate = "The deadline cannot be before the start date.";
  if (!Number.isInteger(standupMin) || standupMin < 0 || standupMin > 1439) fields.standupMin = "Choose a stand-up time.";
  if (leadId !== null && !isInt(leadId)) fields.leadId = "Choose a lead from the roster.";
  if (!isManagementStyle(input?.managementStyle)) fields.managementStyle = "Choose one of the five management styles.";
  if (Object.keys(fields).length) return { ok: false, error: "Check the highlighted fields.", fields };

  try {
    const { role, bot, workspace } = await actingContext();
    const projectKind = kind as ProjectKind;
    const rule = canManageProject(role, { priorityLevel, kind: projectKind });
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot open this project." };

    const lead = leadId === null ? null : staffableAgents(workspace.agents).find((agent) => agent.id === leadId) ?? null;
    if (leadId !== null && !lead) return { ok: false, error: "That lead cannot be staffed on a project.", fields: { leadId: "Choose another lead." } };

    if (workspace.projects.some((project) => !project.archivedAt && project.code.toUpperCase() === code)) {
      return { ok: false, error: "That project code is already in use.", fields: { code: "Pick another code." } };
    }

    const placed = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(projects)
        .values({
          code,
          name,
          summary,
          leadId: lead?.id ?? null,
          startDate,
          dueDate,
          standupMin,
          priority: priorityLabelForLevel(priorityLevel),
          priorityLevel,
          kind: projectKind,
          managementStyle,
        })
        .returning({ id: projects.id });
      const started = new Date();
      await tx.insert(projectPhases).values(
        SDLC_PHASES.map((meta) => ({
          projectId: row.id,
          phase: meta.key,
          position: meta.position,
          // Planning opens as soon as the project exists; the rest wait their turn.
          status: meta.position === 1 ? "in_progress" : "pending",
          ownerId: lead?.id ?? null,
          startedAt: meta.position === 1 ? started : null,
        })),
      );
      await tx.insert(projectActivity).values({
        projectId: row.id,
        actorId: bot?.id ?? null,
        actorName: bot?.name ?? "",
        action: "created",
        detail: `${name} opened as a ${PROJECT_KIND_LABEL[projectKind].toLowerCase()} at ${priorityLevelLabel(priorityLevel)} under ${MANAGEMENT_STYLE_LABEL[managementStyle]}, with all seven SDLC phases.`,
      });
      return row.id;
    });

    revalidatePath("/dashboard");
    revalidatePath("/management");
    revalidatePath("/", "layout");
    return { ok: true, data: { id: placed } };
  } catch (err) {
    console.error("createProject failed", err);
    return { ok: false, error: "The project could not be created. Please try again." };
  }
}

/**
 * Removes a project from the board and from every count. The record is archived rather
 * than deleted, so its phases, reviews, reports, requests and audit trail stay on file.
 */
export async function archiveProject(id: number, restore = false): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown project." };
  try {
    const { role, bot, workspace } = await actingContext();
    const project = workspace.projects.find((entry) => entry.id === id);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    const rule = canManageProject(role, project);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot change this project." };
    if (restore && !project.archivedAt) return { ok: false, error: "That project is already on the board." };
    if (!restore && project.archivedAt) return { ok: false, error: "That project is already archived." };

    if (restore) {
      const load = projectLoadByAgent(workspace.projects);
      const max = workspace.projectPolicy.maxProjectsPerStaff;
      const people = [...new Set([project.leadId, ...project.memberIds].filter((person): person is number => person !== null))];
      const over = people.find((personId) => (load.get(personId) ?? 0) >= max);
      if (over !== undefined) {
        return {
          ok: false,
          error: `${nameOfAgent(workspace, over)} already carries ${max} projects. Raise the limit in the CEO console or unstaff them from another project first.`,
        };
      }
    }

    await db.update(projects).set({ archivedAt: restore ? null : new Date() }).where(eq(projects.id, id));
    await logProjectActivity(
      id,
      bot?.id ?? null,
      restore ? "restored" : "archived",
      restore ? `${project.name} returned to the active portfolio.` : `${project.name} was removed from the board and archived with its full history.`,
    );
    revalidatePath("/dashboard");
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("archiveProject failed", err);
    return { ok: false, error: "The project could not be updated. Please try again." };
  }
}

/**
 * Switches how a project is run. The seven SDLC phases stay untouched — only the stage
 * grouping, gates and management visualisation change. Both operator views may do this
 * (it is a delivery decision, not a priority decision), and the change is audited.
 */
export async function setProjectManagementStyle(projectId: number, style: string): Promise<ActionResult<{ managementStyle: ManagementStyleKey }>> {
  await requireStaffAccess();
  if (!isInt(projectId) || !isManagementStyle(style)) {
    return { ok: false, error: "Choose one of the five management styles." };
  }
  try {
    const { bot, workspace } = await actingContext();
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before changing its delivery style." };
    if (project.managementStyle === style) return { ok: true, data: { managementStyle: style } };

    await db.update(projects).set({ managementStyle: style }).where(eq(projects.id, projectId));
    await logProjectActivity(
      projectId,
      bot?.id ?? null,
      "style",
      `${project.name} now runs under ${MANAGEMENT_STYLE_LABEL[style]} — ${MANAGEMENT_STYLE_META[style].stages.length} stages over the same seven SDLC phases.`,
    );
    revalidatePath("/dashboard");
    revalidatePath("/management");
    revalidatePath("/", "layout");
    return { ok: true, data: { managementStyle: style } };
  } catch (err) {
    console.error("setProjectManagementStyle failed", err);
    return { ok: false, error: "The delivery style could not be changed. Please try again." };
  }
}

/** Staffs a bot on a project. IT Management only, and never above the configured limit. */
export async function assignProjectMember(projectId: number, agentId: number): Promise<ActionResult<{ load: number }>> {
  await requireStaffAccess();
  if (!isInt(projectId) || !isInt(agentId)) return { ok: false, error: "Unknown project or bot." };
  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canAssignStaff(role);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot staff projects." };
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before staffing it." };
    const agent = staffableAgents(workspace.agents).find((entry) => entry.id === agentId);
    if (!agent) return { ok: false, error: "That bot cannot be staffed on a project." };

    const load = projectLoadByAgent(workspace.projects);
    const current = load.get(agentId) ?? 0;
    if (project.memberIds.includes(agentId) || project.leadId === agentId) {
      return { ok: true, data: { load: current } };
    }
    const max = workspace.projectPolicy.maxProjectsPerStaff;
    if (current >= max) {
      return {
        ok: false,
        error: `${agent.name} already carries ${current} projects, the limit set in the CEO console. Raise the limit there, or move them off another project first.`,
      };
    }

    await db.insert(projectMembers).values({ projectId, agentId }).onConflictDoNothing();
    await logProjectActivity(projectId, bot?.id ?? null, "member_added", `${agent.name} joined ${project.name} as staff.`);
    revalidatePath("/dashboard");
    return { ok: true, data: { load: current + 1 } };
  } catch (err) {
    console.error("assignProjectMember failed", err);
    return { ok: false, error: "The staffing change could not be saved. Please try again." };
  }
}

export async function removeProjectMember(projectId: number, agentId: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(projectId) || !isInt(agentId)) return { ok: false, error: "Unknown project or bot." };
  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canAssignStaff(role);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot staff projects." };
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before changing its staff." };
    if (project.leadId === agentId) return { ok: false, error: "Change the project lead before removing them from the team." };
    if (!project.memberIds.includes(agentId)) return { ok: true, data: null };

    await db
      .delete(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.agentId, agentId)));
    await logProjectActivity(projectId, bot?.id ?? null, "member_removed", `${nameOfAgent(workspace, agentId)} left ${project.name}.`);
    revalidatePath("/dashboard");
    return { ok: true, data: null };
  } catch (err) {
    console.error("removeProjectMember failed", err);
    return { ok: false, error: "The staffing change could not be saved. Please try again." };
  }
}

/**
 * Moves an SDLC phase on. Only IT Management may do this; the CTO files a status
 * request instead. Any open status requests for the project are closed by the update.
 */
export async function setProjectPhaseStatus(projectId: number, phase: string, status: string): Promise<ActionResult> {
  const access = await requireStaffAccess();
  if (!isInt(projectId) || !isSdlcPhaseKey(phase) || !isPhaseStatus(status)) {
    return { ok: false, error: "Unknown project, phase or status." };
  }
  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canUpdateProjectStatus(role);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot update the project status." };
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before updating its status." };
    if (phaseGatesEnabled() && status === "completed" && access.mode !== "session") {
      return { ok: false, error: "An authenticated staff session is required to complete a gated phase." };
    }

    const meta = phaseMeta(phase);
    const writtenPhase = await writeProjectPhaseStatus({
      projectId,
      phase,
      status,
      actorId: bot?.id ?? null,
      actorName: bot?.name ?? "System",
      gate: access.mode === "session"
        ? {
            kind: "staff-session",
            userId: access.session.userId,
            agentId: access.session.agent.id,
            username: access.session.username,
            actingRole: role,
          }
        : undefined,
    });

    if (status === "completed") {
      try {
        const nextKey = nextPhaseKey(phase);
        await notifyGateClosed(workspace, {
          project,
          phaseId: writtenPhase.id,
          phaseName: meta.name,
          nextPhaseName: nextKey ? phaseMeta(nextKey).name : null,
        });
      } catch (notifyError) {
        console.error("gate-closed notification failed", notifyError);
      }
    }

    revalidatePath("/dashboard");
    revalidatePath("/notifications");
    return { ok: true, data: null };
  } catch (err) {
    console.error("setProjectPhaseStatus failed", err);
    return { ok: false, error: "The project status could not be saved. Please try again." };
  }
}

/** The CTO asks a Manager-or-above bot to refresh the project's SDLC status. */
export async function requestProjectStatusUpdate(input: {
  projectId: number;
  targetId: number;
  note: string;
}): Promise<ActionResult<ProjectStatusRequestDTO>> {
  await requireStaffAccess();
  const projectId = Number(input?.projectId);
  const targetId = Number(input?.targetId);
  const note = clean(input?.note, 500);
  if (!isInt(projectId) || !isInt(targetId)) return { ok: false, error: "Choose who should update the status." };
  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canRequestStatusUpdate(role);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot file a status request." };
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before asking for a status update." };

    const target = statusRequestTargets(workspace.agents, bot?.id ?? null).find((agent) => agent.id === targetId);
    if (!target) return { ok: false, error: "Choose a Manager, GM, VP or director to own the update." };

    const [row] = await db
      .insert(projectStatusRequests)
      .values({
        projectId,
        requestedById: bot?.id ?? null,
        requestedByName: bot?.name ?? "",
        targetId: target.id,
        targetName: target.name,
        note,
        status: "open",
      })
      .returning();
    await logProjectActivity(
      projectId,
      bot?.id ?? null,
      "status_request",
      `Asked ${target.name} to refresh the SDLC status${note ? `: ${note}` : "."}`,
    );
    await notifyStatusRequest(workspace, {
      requestId: row.id,
      targetId: target.id,
      project,
      actorName: bot?.name ?? "The CTO",
      note,
    });
    revalidatePath("/dashboard");
    revalidatePath("/notifications");
    return {
      ok: true,
      data: {
        id: row.id,
        projectId: row.projectId,
        note: row.note,
        status: "open",
        requestedById: row.requestedById,
        requestedByName: nameOfAgent(workspace, row.requestedById),
        targetId: row.targetId,
        targetName: target.name,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: null,
        resolvedByName: "",
      },
    };
  } catch (err) {
    console.error("requestProjectStatusUpdate failed", err);
    return { ok: false, error: "The status request could not be saved. Please try again." };
  }
}

/** IT Management closes a status request once the status is refreshed, or cancels it. */
export async function resolveProjectStatusRequest(id: number, outcome: "done" | "cancelled" = "done"): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown request." };
  if (outcome !== "done" && outcome !== "cancelled") return { ok: false, error: "Unknown outcome." };
  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canUpdateProjectStatus(role);
    if (!rule.ok) return { ok: false, error: rule.error ?? "Your role cannot close a status request." };
    const [row] = await db.select().from(projectStatusRequests).where(eq(projectStatusRequests.id, id)).limit(1);
    if (!row) return { ok: false, error: "That status request no longer exists." };
    if (row.status !== "open") return { ok: false, error: "That status request is already closed." };

    await db
      .update(projectStatusRequests)
      .set({ status: outcome, resolvedAt: new Date(), resolvedById: bot?.id ?? null, resolvedByName: bot?.name ?? "" })
      .where(eq(projectStatusRequests.id, id));
    await logProjectActivity(
      row.projectId,
      bot?.id ?? null,
      "status_request_resolved",
      outcome === "done" ? "Status request completed by IT Management." : "Status request cancelled by IT Management.",
    );
    revalidatePath("/dashboard");
    return { ok: true, data: null };
  } catch (err) {
    console.error("resolveProjectStatusRequest failed", err);
    return { ok: false, error: "The request could not be closed. Please try again." };
  }
}

/* ==========================================================================
 * Verification evidence: pull-based ingestion of RASQ-Ai execution evidence
 * ========================================================================== */

/**
 * Pull evidence for one linked target.
 *
 * Re-reads the acting role, asserts the connection is configured, fetches
 * through the verification port, validates the whole contract, persists
 * snapshot + child runs in one transaction, notifies on a worsening transition,
 * audits with the actor's snapped name, then revalidates. A failed notification
 * never rolls back the snapshot.
 */
export async function pullVerificationEvidence(input: {
  projectId: number;
  linkId: number;
}): Promise<ActionResult<{ verdict: string; snapshotId: number; truncated: boolean; digest: string }>> {
  await requireStaffAccess();
  const projectId = Number(input?.projectId);
  const linkId = Number(input?.linkId);
  if (!isInt(projectId) || !isInt(linkId)) {
    return { ok: false, error: "Choose a project and a target to pull evidence for.", fields: { code: "unauthorised" } };
  }

  let policy: VerificationPolicy | null = null;
  let previousFetchedAt: Date | null = null;

  try {
    const { role, bot, workspace } = await actingContext();
    const rule = canPullVerification(role);
    if (!rule.ok) {
      return { ok: false, error: rule.error ?? "Your role cannot pull verification evidence.", fields: { code: "unauthorised" } };
    }
    policy = normalizeVerificationPolicy();
    if (!isConfigured(policy)) {
      return {
        ok: false,
        error: "Verification evidence is not configured on this workspace, so nothing was pulled.",
        fields: { code: "unauthorised" },
      };
    }
    const [link] = await db
      .select().from(verificationLinks).where(and(eq(verificationLinks.id, linkId), eq(verificationLinks.projectId, projectId))).limit(1);
    if (!link) {
      return { ok: false, error: "That target is no longer linked to this project.", fields: { code: "unauthorised" } };
    }
    if (link.archivedAt) {
      return { ok: false, error: "That target is archived; restore the project before pulling evidence.", fields: { code: "unauthorised" } };
    }
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) {
      return { ok: false, error: "That project is no longer on the board.", fields: { code: "unauthorised" } };
    }

    // The age of the last snapshot, so a transport failure can name what is unchanged.
    const [previousSnap] = await db
      .select({ fetchedAt: verificationSnapshots.fetchedAt })
      .from(verificationSnapshots)
      .where(eq(verificationSnapshots.linkId, link.id))
      .orderBy(desc(verificationSnapshots.fetchedAt), desc(verificationSnapshots.id))
      .limit(1);
    previousFetchedAt = previousSnap?.fetchedAt ?? null;

    const currentPhase = project.phases.find((phase) => phase.phase === project.currentPhase);

    const result = await ingestVerificationEvidence({
      source: rasqSource(policy.baseUrl ?? "", policy.timeoutMs),
      link: {
        id: link.id,
        projectId: link.projectId,
        targetRef: link.targetRef,
        targetName: link.targetName,
        surface: link.lane,
      },
      actor: { actorId: bot?.id ?? null, actorName: bot?.name ?? "" },
      phaseUpdatedAt: currentPhase?.updatedAt ?? null,
      staleAfterHours: policy.staleAfterHours,
    });

    // Notify on a worsening transition — first evidence included. A failed
    // notification never rolls back the snapshot.
    try {
      const shouldNotify = result.previousVerdict === null || verdictRank(result.verdict) > verdictRank(result.previousVerdict);
      if (shouldNotify) {
        await notifyVerificationEvidence({
          workspace,
          projectId: project.id,
          linkId: link.id,
          targetName: link.targetName,
          verdict: result.verdict,
          truncated: result.truncated,
          snapshot: result.snapshot,
          snapshotId: result.snapshotId,
        });
      }
    } catch (notifyError) {
      console.error("verification notification failed", notifyError);
    }

    revalidatePath("/dashboard");
    revalidatePath("/management");
    revalidatePath("/audit");
    revalidatePath("/notifications");

    const data: {
      verdict: VerificationVerdict;
      snapshotId: number;
      truncated: boolean;
      digest: string;
      warning?: string;
    } = {
      verdict: result.verdict,
      snapshotId: result.snapshotId,
      truncated: result.truncated,
      digest: result.digest,
      warning: result.truncated ? "This pull was capped at 25 workflows and 50 runs, so the counts below are a partial view." : undefined,
    };
    return { ok: true, data };
  } catch (err) {
    if (err instanceof PullFailure) {
      const seconds = Math.round((policy?.timeoutMs ?? 8000) / 1000);
      const ageText = previousFetchedAt ? daysAgo(previousFetchedAt) : "no previous snapshot on record";
      let text: string;
      if (err.kind === "unreachable") {
        text = `RASQ-Ai did not answer within ${seconds} seconds. The last snapshot from ${ageText} is unchanged.`;
      } else if (err.kind === "timeout") {
        text = `RASQ-Ai did not answer within ${seconds} seconds. The pull timed out; the last snapshot from ${ageText} is unchanged.`;
      } else {
        text = err.message;
      }
      return { ok: false, error: text, fields: { code: err.kind } };
    }
    console.error("pullVerificationEvidence failed", err);
    return { ok: false, error: "The evidence could not be pulled. Please try again." };
  }
}

function daysAgo(when: Date): string {
  const days = Math.ceil((Date.now() - when.getTime()) / 86400000);
  if (days <= 0) return "today";
  return `${days} days ago`;
}

async function notifyVerificationEvidence(input: {
  workspace: { agents: AgentDTO[]; projects: ProjectDTO[] };
  projectId: number;
  linkId: number;
  targetName: string;
  verdict: string;
  truncated: boolean;
  snapshot: VerificationSnapshot;
  snapshotId: number;
}): Promise<void> {
  const { workspace, projectId, linkId, targetName, verdict, truncated, snapshot, snapshotId } = input;
  const project = workspace.projects.find((entry) => entry.id === projectId);
  if (!project) return;
  const recipients = incidentRecipients(project.leadId, project.memberIds, workspace.agents);
  if (!recipients.length) return;
  const totals = sumExecutedCounts(snapshot.runs);
  const line = truncated
    ? "This pull was capped at 25 workflows and 50 runs, so the counts below are a partial view."
    : `${totals.passed} passed${totals.failed > 0 ? ` · ${totals.failed} failed` : ""}${totals.needsReview > 0 ? ` · ${totals.needsReview} needs review` : ""}`.trim();
  const body = `${project.code}: ${targetName} is ${verdict} under ${VERDICT_METHOD}. ${line}.`;
  await db.insert(notifications).values(
    recipients.map((agentId) => ({
      agentId,
      category: "verification_result",
      title: `Verification evidence: ${targetName} — ${verdict}`,
      body,
      href: `/dashboard?project=${projectId}`,
      projectId,
      sourceTable: "verification_snapshots",
      sourceId: snapshotId,
      dedupeKey: `verification_result:${projectId}:${linkId}:${verdict}`,
    })),
  );
}

/**
 * Produces a review and a report for one SDLC phase and stores both. The phase owner's
 * model writes them when its key is configured; otherwise a deterministic record is
 * built from workspace data and labelled local.
 */
export async function generateProjectPhaseReports(
  projectId: number,
  phase: string,
): Promise<ActionResult<{ review: PhaseReportDTO; report: PhaseReportDTO }>> {
  await requireStaffAccess();
  if (!isInt(projectId) || !isSdlcPhaseKey(phase)) return { ok: false, error: "Unknown project or phase." };
  try {
    const { bot, workspace } = await actingContext();
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    if (project.archivedAt) return { ok: false, error: "Restore the project before writing a phase report." };

    const artifacts = await generatePhaseArtifacts({ project, workspace, phase, authorId: bot?.id ?? null });
    const inserted = await db.transaction(async (tx) => {
      const [review] = await tx
        .insert(projectReports)
        .values({
          projectId,
          phase,
          kind: "review",
          summary: artifacts.review.summary,
          body: artifacts.review.body,
          source: artifacts.review.source,
          sourceLabel: artifacts.review.sourceLabel,
          authorId: bot?.id ?? null,
        })
        .returning();
      const [report] = await tx
        .insert(projectReports)
        .values({
          projectId,
          phase,
          kind: "report",
          summary: artifacts.report.summary,
          body: artifacts.report.body,
          source: artifacts.report.source,
          sourceLabel: artifacts.report.sourceLabel,
          authorId: bot?.id ?? null,
        })
        .returning();
      await tx.insert(projectActivity).values({
        projectId,
        actorId: bot?.id ?? null,
        actorName: bot?.name ?? "",
        action: "report",
        detail: `${phaseMeta(phase).name} review and report written by ${artifacts.review.source === "model" ? artifacts.review.sourceLabel : "the local assistant"}.`,
      });
      return { review, report };
    });

    revalidatePath("/dashboard");
    return { ok: true, data: { review: toPhaseReport(inserted.review), report: toPhaseReport(inserted.report) } };
  } catch (err) {
    console.error("generateProjectPhaseReports failed", err);
    return { ok: false, error: "The phase review and report could not be generated. Please try again." };
  }
}

/** CEO console: how many projects one bot may carry. */
export async function saveProjectPolicy(input: { maxProjectsPerStaff: number }): Promise<ActionResult> {
  await requireStaffAccess();
  const result = validateMaxProjectsPerStaff(input?.maxProjectsPerStaff);
  if (result.error) return { ok: false, error: result.error, fields: { maxProjectsPerStaff: result.error } };
  try {
    await ensureSeed();
    const value = JSON.stringify({ maxProjectsPerStaff: result.value });
    await db
      .insert(assistantSettings)
      .values({ key: "project_policy", value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: assistantSettings.key, set: { value, updatedAt: new Date() } });
    revalidatePath("/agents");
    revalidatePath("/dashboard");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveProjectPolicy failed", err);
    return { ok: false, error: "The project policy could not be saved. Please try again." };
  }
}

/* ==========================================================================
 * Inbox
 * ========================================================================== */

/** Switches whose inbox the page and the nav badge show. Bounded to a real bot. */
export async function setInboxAgent(agentId: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(agentId)) return { ok: false, error: "Unknown bot." };
  try {
    const saved = await persistInboxAgent(agentId);
    if (!saved) return { ok: false, error: "That bot is no longer on the roster." };
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("setInboxAgent failed", err);
    return { ok: false, error: "The inbox could not be switched. Please try again." };
  }
}

/** Marks one notification read, scoped to the selected bot. */
export async function markNotificationRead(id: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown notification." };
  try {
    const agentId = await getInboxAgentId();
    if (agentId === null) return { ok: false, error: "No inbox is selected." };
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.agentId, agentId), isNull(notifications.readAt)));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("markNotificationRead failed", err);
    return { ok: false, error: "The notification could not be marked read. Please try again." };
  }
}

/** Marks this bot's unread rows read, capped at one bounded batch per call. */
export async function markAllNotificationsRead(): Promise<ActionResult<{ updated: number }>> {
  await requireStaffAccess();
  try {
    const agentId = await getInboxAgentId();
    if (agentId === null) return { ok: false, error: "No inbox is selected." };
    const ids = await unreadIdsFor(agentId);
    if (!ids.length) return { ok: true, data: { updated: 0 } };
    await db.update(notifications).set({ readAt: new Date() }).where(inArray(notifications.id, ids));
    revalidatePath("/", "layout");
    return { ok: true, data: { updated: ids.length } };
  } catch (err) {
    console.error("markAllNotificationsRead failed", err);
    return { ok: false, error: "The inbox could not be updated. Please try again." };
  }
}

/** Dismisses one notification: it leaves the inbox but the row is kept for the trail. */
export async function dismissNotification(id: number): Promise<ActionResult> {
  await requireStaffAccess();
  if (!isInt(id)) return { ok: false, error: "Unknown notification." };
  try {
    const agentId = await getInboxAgentId();
    if (agentId === null) return { ok: false, error: "No inbox is selected." };
    await db
      .update(notifications)
      .set({ dismissedAt: new Date(), readAt: new Date() })
      .where(and(eq(notifications.id, id), eq(notifications.agentId, agentId), isNull(notifications.dismissedAt)));
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (err) {
    console.error("dismissNotification failed", err);
    return { ok: false, error: "The notification could not be dismissed. Please try again." };
  }
}

/* ==========================================================================
 * Finance: the simulated viewpoint, budgets and the ledger
 * ========================================================================== */

/** Switches which finance viewpoint is open. A simulation control, not authentication. */
export async function setFinanceView(view: string): Promise<ActionResult<{ view: FinanceView }>> {
  await requireStaffAccess();
  if (typeof view !== "string" || !FINANCE_VIEWS.includes(view as FinanceView)) {
    return { ok: false, error: "Unknown finance view." };
  }
  try {
    await saveFinanceView(view as FinanceView);
    revalidatePath("/finance");
    revalidatePath("/", "layout");
    return { ok: true, data: { view: view as FinanceView } };
  } catch (err) {
    console.error("setFinanceView failed", err);
    return { ok: false, error: "The finance view could not be switched. Please try again." };
  }
}

/**
 * Creates or updates a project's approved budget and labour rate. Only the CEO, CFO and
 * CTO may write money, and the check is the same function the page uses.
 */
export async function saveProjectBudget(input: {
  projectId: number;
  budgetMinor: number | string;
  ratePerPointMinor: number | string;
  note: string;
}): Promise<ActionResult> {
  await requireStaffAccess();
  const { value, fields, error } = validateBudgetInput(input);
  if (error) return { ok: false, error, fields };
  const projectId = Number(input?.projectId);
  if (!isInt(projectId)) return { ok: false, error: "Choose a project.", fields: { projectId: "Choose a project." } };

  try {
    const view = await getFinanceView();
    if (!financeAccess(view).canWrite) {
      return { ok: false, error: "Only the CEO, CFO or CTO can set a budget." };
    }
    const workspace = await getWorkspace();
    const project = workspace.projects.find((entry) => entry.id === projectId);
    if (!project) return { ok: false, error: "That project is no longer on the board." };
    const bot = botForView(workspace, view);
    const now = new Date();
    await db
      .insert(projectBudgets)
      .values({
        projectId,
        budgetMinor: value.budgetMinor,
        ratePerPointMinor: value.ratePerPointMinor,
        currency: FINANCE_CURRENCY,
        note: value.note,
        updatedById: bot?.id ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: projectBudgets.projectId,
        set: {
          budgetMinor: value.budgetMinor,
          ratePerPointMinor: value.ratePerPointMinor,
          currency: FINANCE_CURRENCY,
          note: value.note,
          updatedById: bot?.id ?? null,
          updatedAt: now,
        },
      });
    revalidatePath("/finance");
    revalidatePath("/audit");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveProjectBudget failed", err);
    return { ok: false, error: "The budget could not be saved. Please try again." };
  }
}

/** Appends one cost row. The ledger is append-only; corrections are `adjustment` rows. */
export async function addFinanceEntry(input: {
  projectId: number;
  category: string;
  description: string;
  amountMinor: number | string;
  incurredOn: string;
}): Promise<ActionResult<{ id: number }>> {
  await requireStaffAccess();
  const { value, fields, error } = validateEntryInput(input);
  if (error) return { ok: false, error, fields };

  try {
    const view = await getFinanceView();
    if (!financeAccess(view).canWrite) {
      return { ok: false, error: "Only the CEO, CFO or CTO can add a cost entry." };
    }
    const workspace = await getWorkspace();
    if (!workspace.projects.some((entry) => entry.id === value.projectId)) {
      return { ok: false, error: "That project is no longer on the board.", fields: { projectId: "Choose a project." } };
    }
    const bot = botForView(workspace, view);
    const [row] = await db
      .insert(financeEntries)
      .values({
        projectId: value.projectId,
        category: value.category,
        description: value.description,
        amountMinor: value.amountMinor,
        incurredOn: value.incurredOn,
        createdById: bot?.id ?? null,
        createdByName: bot?.name ?? "",
      })
      .returning({ id: financeEntries.id });
    revalidatePath("/finance");
    revalidatePath("/audit");
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    console.error("addFinanceEntry failed", err);
    return { ok: false, error: "The cost could not be recorded. Please try again." };
  }
}

/**
 * Appends one revenue row. The revenue ledger is append-only like the cost ledger —
 * corrections are `adjustment` rows, never edits. Recording revenue is CEO/CFO only: the
 * CTO may see the forecast but may not write the revenue actuals it rests on.
 */
export async function addRevenueEntry(input: {
  projectId: number;
  stream: string;
  description: string;
  amountMinor: number | string;
  recognisedOn: string;
}): Promise<ActionResult<{ id: number }>> {
  await requireStaffAccess();
  const { value, fields, error } = validateRevenueInput(input);
  if (error) return { ok: false, error, fields };

  try {
    const view = await getFinanceView();
    if (!canWriteRevenue(view)) {
      return { ok: false, error: "Only the CEO or the CFO can record revenue actuals." };
    }
    const workspace = await getWorkspace();
    if (!workspace.projects.some((entry) => entry.id === value.projectId)) {
      return { ok: false, error: "That project is no longer on the board.", fields: { projectId: "Choose a project." } };
    }
    const bot = botForView(workspace, view);
    const [row] = await db
      .insert(revenueEntries)
      .values({
        projectId: value.projectId,
        stream: value.stream,
        description: value.description,
        amountMinor: value.amountMinor,
        recognisedOn: value.recognisedOn,
        createdById: bot?.id ?? null,
        createdByName: bot?.name ?? "",
      })
      .returning({ id: revenueEntries.id });
    revalidatePath("/finance");
    revalidatePath("/audit");
    return { ok: true, data: { id: row.id } };
  } catch (err) {
    console.error("addRevenueEntry failed", err);
    return { ok: false, error: "The revenue could not be recorded. Please try again." };
  }
}

/** The bot the finance view speaks as: the owner for CEO, the sitting C-suite for the rest. */
function botForView(workspace: Workspace, view: FinanceView): AgentDTO | null {
  if (view === "ceo") return resolveCeo(workspace.agents);
  if (view === "cfo") return workspace.agents.find((agent) => agent.rank === "cfo") ?? null;
  if (view === "cto") return workspace.agents.find((agent) => agent.rank === "cto") ?? null;
  return actingBotFor("manager", workspace.agents);
}

/* ==========================================================================
 * Audit retention
 *
 * The only mutation anywhere near the audit log, and it deletes nothing: a run records
 * itself and marks the rows it hides. Its actor is resolved from the authenticated account's
 * `auth_users.is_operator` link; neither action accepts an acting identity from the caller.
 * ========================================================================== */

/** Changes the window in force. Validated server-side; `0` keeps everything. */
export async function saveAuditRetention(input: { days: number }): Promise<ActionResult> {
  const access = await requireStaffAccess();
  if (access.mode === "demo") return { ok: false, error: DEMO_MODE_DESTRUCTIVE_REFUSAL };
  const days = Number(input?.days);
  if (!isRetentionWindow(days)) return { ok: false, error: "Choose one of the offered retention windows." };

  try {
    const workspace = await getWorkspace();
    const resolved = await getStoredOperator(workspace, OPERATOR_ALLOWED_RANKS);
    const actor = resolved.operator;
    if (!actor) return { ok: false, error: operatorResolutionError(resolved.state, "change the retention window") };

    await saveRetentionDays(days);
    const cutoff = retentionCutoff(days) ?? new Date();
    await db.insert(auditRuns).values({
      kind: "window",
      windowDays: days,
      cutoffAt: cutoff,
      rowCount: 0,
      actorId: actor.id,
      actorName: actor.name,
    });
    revalidatePath("/audit");
    return { ok: true, data: null };
  } catch (err) {
    console.error("saveAuditRetention failed", err);
    return { ok: false, error: "The retention window could not be saved. Please try again." };
  }
}

/**
 * Hides every row older than the window. Append-only: the run is recorded first, then one
 * mark per record — no trail row is updated or removed.
 *
 * AI-call telemetry is the exception: it carries its own `archived_at`, so those rows are
 * archived by `archiveAiCallsBefore` inside the same transaction and no mark is written for
 * them (a mark would name a source the audit loader never reads). Their count is included in
 * `rowCount`, so the run's total still matches what moved.
 */
export async function archiveAuditRows(): Promise<ActionResult<{ runId: number; hidden: number }>> {
  const access = await requireStaffAccess();
  if (access.mode === "demo") return { ok: false, error: DEMO_MODE_DESTRUCTIVE_REFUSAL };
  try {
    const workspace = await getWorkspace();
    const resolved = await getStoredOperator(workspace, OPERATOR_ALLOWED_RANKS);
    const actor = resolved.operator;
    if (!actor) return { ok: false, error: operatorResolutionError(resolved.state, "archive audit rows") };

    const days = await getRetentionDays();
    const cutoff = retentionCutoff(days);
    if (!cutoff) {
      return { ok: false, error: "Retention is set to keep everything. Choose a window before archiving." };
    }

    const candidates = await collectRetentionCandidates(cutoff);
    const marked = candidates.filter((entry) => !isMarkFreeTrail(entry.source));
    const hidden = candidates.reduce((sum, entry) => sum + entry.ids.length, 0);

    // Telemetry is archived by its own column before the run is recorded, so the run's
    // `rowCount` states everything that actually moved, marks and telemetry alike.
    const archivedCalls = await archiveAiCallsBefore(cutoff);

    const runId = await db.transaction(async (tx) => {
      const [run] = await tx
        .insert(auditRuns)
        .values({ kind: "archive", windowDays: days, cutoffAt: cutoff, rowCount: hidden, actorId: actor.id, actorName: actor.name })
        .returning({ id: auditRuns.id });

      const marks = marked.flatMap(({ source, ids }) => ids.map((sourceId) => ({ runId: run.id, source, sourceId })));
      for (let index = 0; index < marks.length; index += 100) {
        await tx.insert(auditArchiveMarks).values(marks.slice(index, index + 100)).onConflictDoNothing();
      }
      return run.id;
    });

    revalidatePath("/audit");
    revalidatePath("/ai-calls");
    return { ok: true, data: { runId, hidden: hidden + archivedCalls } };
  } catch (err) {
    console.error("archiveAuditRows failed", err);
    return { ok: false, error: "The archive run failed. Nothing was hidden. Please try again." };
  }
}

/* ==========================================================================
 * AI call observability
 *
 * Two writes, both requiring a revocable staff session and the owner-CEO linked to the
 * authenticated shared account. They never use a request-supplied identity or simulation-role
 * cookie. The shared login does not distinguish individual people. Neither action deletes anything, and neither emits a notification.
 * ========================================================================== */

/** Resolve the sole valid CEO from the live workspace; a non-owner at CEO rank never qualifies. */
async function workspaceCeo(): Promise<{ bot: AgentDTO; workspace: Workspace } | null> {
  const workspace = await getWorkspace();
  const bot = resolveCeo(workspace.agents);
  return bot ? { bot, workspace } : null;
}

/**
 * Saves the observability policy. Turning body capture on requires the explicit confirmation
 * the UI shows, and that confirmation is checked here too: a request that skips it is refused.
 */
export async function saveAiCallObservabilitySettings(input: {
  captureBodies: boolean;
  maxBodyChars: number;
  retentionDays: number;
  /** True only when the operator ticked "I understand this stores sensitive prompt content." */
  captureConfirmed?: boolean;
}): Promise<ActionResult<AiCallObservabilitySettingsDTO>> {
  const access = await requireStaffAccess();
  const problem = validateAiCallSettings(input);
  if (problem) return { ok: false, error: problem };
  if (access.mode === "demo" && input.captureBodies) {
    return { ok: false, error: DEMO_MODE_CAPTURE_REFUSAL };
  }
  if (input.captureBodies && input.captureConfirmed !== true) {
    return {
      ok: false,
      error: "Confirm that you understand prompt content will be stored before turning body capture on.",
    };
  }

  try {
    if (access.mode === "demo") {
      const current = await getAiCallSettings();
      if (input.retentionDays !== current.retentionDays) {
        return { ok: false, error: DEMO_MODE_RETENTION_REFUSAL };
      }
    } else {
      const ceo = await workspaceCeo();
      if (!ceo) {
        return { ok: false, error: "Only the owner-CEO can change AI call observability settings; a CEO-ranked non-owner does not qualify." };
      }
    }

    const saved = await saveAiCallSettings({
      captureBodies: input.captureBodies,
      maxBodyChars: input.maxBodyChars,
      retentionDays: input.retentionDays,
    });
    if (saved) return { ok: false, error: saved };

    revalidatePath("/ai-calls");
    return {
      ok: true,
      data: {
        captureBodies: input.captureBodies,
        maxBodyChars: input.maxBodyChars,
        retentionDays: input.retentionDays,
      },
    };
  } catch (err) {
    console.error("saveAiCallObservabilitySettings failed", err);
    return { ok: false, error: "The observability settings could not be saved. Please try again." };
  }
}

/**
 * Hides calls older than the stored window. Archive, never delete: the rows keep their
 * `archived_at` stamp and stay readable through the archived filter. `0` keeps everything and
 * is refused here with a readable reason rather than silently doing nothing.
 */
export async function archiveAiCalls(input?: { retentionDays?: number }): Promise<ActionResult<{ hidden: number; windowDays: number }>> {
  const access = await requireStaffAccess();
  if (access.mode === "demo") return { ok: false, error: DEMO_MODE_DESTRUCTIVE_REFUSAL };
  try {
    const ceo = await workspaceCeo();
    if (!ceo) return { ok: false, error: "Only the owner-CEO can archive AI call records; a CEO-ranked non-owner does not qualify." };

    const settings = await getAiCallSettings();
    // The caller may narrow the window, but never beyond the stored policy's guard rails.
    const requested = input?.retentionDays === undefined ? settings.retentionDays : Number(input.retentionDays);
    const windowDays = Number.isInteger(requested) ? requested : settings.retentionDays;
    const problem = validateAiCallSettings({
      captureBodies: settings.captureBodies,
      maxBodyChars: settings.maxBodyChars,
      retentionDays: windowDays,
    });
    if (problem) return { ok: false, error: problem };

    const cutoff = aiCallArchiveCutoff(windowDays);
    if (!cutoff) {
      return { ok: false, error: "Retention is set to keep everything. Choose a window before archiving." };
    }

    const hidden = await archiveAiCallsBefore(cutoff);
    revalidatePath("/ai-calls");
    revalidatePath("/audit");
    return { ok: true, data: { hidden, windowDays } };
  } catch (err) {
    console.error("archiveAiCalls failed", err);
    return { ok: false, error: "The archive run failed. Nothing was hidden. Please try again." };
  }
}

/* ==========================================================================
 * Chat tool gates
 *
 * Configures which ranks may use which registered tools in chat with the same
 * challenge-token guardrails as operator-direct chat. The owner-CEO always
 * retains direct access; this config is additive.
 * ========================================================================== */

export async function saveChatToolGates(input: ChatToolGateConfig): Promise<ActionResult<ChatToolGateConfig>> {
  const access = await requireStaffAccess();
  if (access.mode !== "demo") {
    const ceo = await workspaceCeo();
    if (!ceo) {
      return { ok: false, error: "Only the owner-CEO can change chat tool gate settings; a CEO-ranked non-owner does not qualify." };
    }
  }

  const problem = validateChatToolGateConfig(input);
  if (problem) return { ok: false, error: problem };

  try {
    const saved = await saveChatToolGateConfig(input);
    if (saved) return { ok: false, error: saved };
    const normalized = await getChatToolGateConfig();
    revalidatePath("/chat-tool-gates");
    revalidatePath("/chats");
    return { ok: true, data: normalized };
  } catch (err) {
    console.error("saveChatToolGates failed", err);
    return { ok: false, error: "The chat tool gate settings could not be saved. Please try again." };
  }
}

/* ==========================================================================
 * Remote approval & execution: messaging + email
 * ========================================================================== */

/**
 * Create a remote approval request. Its signed bearer remains server-side and
 * is never included in the client response. Tokens are single-use and expire
 * after the fixed 24-hour policy window.
 */
export async function createApprovalRequest(input: {
  action: string;
  description: string;
  payload: Record<string, unknown>;
  projectId?: number | null;
  channel: "telegram" | "discord" | "whatsapp" | "email";
  channelRef: string;
}): Promise<ActionResult<{ id: number; expiresAt: string }>> {
  await requireStaffAccess();
  const { role, bot, workspace } = await actingContext();
  if (role !== "cto" && role !== "manager") {
    return { ok: false, error: "Only CTO or IT Management can create approval requests." };
  }

  const { createApprovalRequest } = await import("@/lib/notifications/approval");
  try {
    const created = await createApprovalRequest({
      action: input.action,
      description: input.description,
      payload: input.payload,
      projectId: input.projectId ?? null,
      actorId: bot?.id ?? null,
      actorName: bot?.name ?? "",
      channel: input.channel,
      channelRef: input.channelRef,
    });
    if (!created) {
      return { ok: false, error: "Approval requests are unavailable until a valid APPROVAL_TOKEN_SECRET is configured." };
    }

    revalidatePath("/dashboard");
    revalidatePath("/audit");

    return {
      ok: true,
      data: {
        id: created.request.id,
        expiresAt: created.request.expiresAt,
      },
    };
  } catch (err) {
    console.error("createApprovalRequest failed", err);
    return { ok: false, error: "The approval request could not be created. Please try again." };
  }
}

/**
 * List pending (non-expired) approval requests, optionally scoped to a project
 * or actor. Used by the UI to show what awaits remote action.
 */
export async function getPendingApprovals(input?: {
  projectId?: number | null;
  actorId?: number | null;
}): Promise<ActionResult<{ requests: { id: number; action: string; description: string; status: string; channel: string; expiresAt: string }[] }>> {
  await requireStaffAccess();
  const { listPendingApprovals } = await import("@/lib/notifications/approval");
  try {
    const requests = await listPendingApprovals({
      projectId: input?.projectId ?? null,
      actorId: input?.actorId ?? null,
    });
    return {
      ok: true,
      data: {
        requests: requests.map((r) => ({
          id: r.id,
          action: r.action,
          description: r.description,
          status: r.status,
          channel: r.channel,
          expiresAt: r.expiresAt,
        })),
      },
    };
  } catch (err) {
    console.error("getPendingApprovals failed", err);
    return { ok: false, error: "The approval requests could not be loaded. Please try again." };
  }
}

/** Explicit owner-CEO-only transition from the seeded demo into a clean enterprise. */
export async function startCleanEnterprise(input: { scope: string; confirm: string }): Promise<ActionResult> {
  const access = await requireStaffAccess();
  if (access.mode === "demo") return { ok: false, error: DEMO_MODE_DESTRUCTIVE_REFUSAL };
  const validated = validateCleanStartInput(input);
  if (!validated) return { ok: false, error: 'Enter "CLEAN START" and choose a supported clean-start scope.' };
  const workspace = await getWorkspace();
  const owner = resolveCeo(workspace.agents);
  if (!owner) {
    return {
      ok: false,
      error: "Only the workspace owner-CEO can start a clean enterprise; a CEO-ranked non-owner does not qualify.",
    };
  }
  try {
    await executeCleanEnterpriseStart(validated.scope);
    resetSeedMemo();
    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Clean start could not be completed." };
  }
}

/* ==========================================================================
 * Chat feedback retention
 *
 * Validation events are neither audit rows nor AI-call telemetry. The window is fixed at
 * 180 days; archiving only sets `archivedAt`, never edits a vote or deletes a row, and
 * requires the authenticated owner-CEO operator outside demo mode.
 * ========================================================================== */

/** Hide chat feedback older than the fixed window. Nothing is deleted or written to any other trail. */
export async function archiveChatFeedback(): Promise<ActionResult<{ hidden: number }>> {
  const access = await requireStaffAccess();
  if (access.mode === "demo") return { ok: false, error: DEMO_MODE_DESTRUCTIVE_REFUSAL };
  try {
    const workspace = await getWorkspace();
    const resolved = await getStoredOperator(workspace, OPERATOR_ALLOWED_RANKS);
    if (!resolved.operator) {
      return { ok: false, error: operatorResolutionError(resolved.state, "archive chat feedback") };
    }
    const { archiveChatFeedbackBefore } = await import("@/lib/chat-feedback");
    const { chatFeedbackCutoff } = await import("@/lib/chat-feedback-format");
    const hidden = await archiveChatFeedbackBefore(chatFeedbackCutoff());
    revalidatePath("/chats");
    return { ok: true, data: { hidden } };
  } catch (err) {
    console.error("archiveChatFeedback failed", err);
    return { ok: false, error: "The chat feedback archive failed. Nothing was hidden. Please try again." };
  }
}

/** Publish a reviewed artifact version. This is not a model or registry operation. */
export async function publishSdlcArtifact(projectId: number, artifactId: number, expectedHash: string) {
  const access = await requireStaffAccess();
  if (access.mode !== "session") return { ok: false as const, message: "An authenticated staff session is required." };
  const { publishArtifactForStaff } = await import("@/lib/sdlc-harness/publish-artifact");
  return publishArtifactForStaff(access.session.agent.id, projectId, artifactId, expectedHash);
}

/* ==========================================================================
 * Phase 3D — staff-only phase-gate decisions, risk acceptance, and dossier
 *
 * Every mutation requires an authenticated staff session (demo has no human
 * principal), the server-read acting role, fresh deterministic evidence, and
 * the exact evidence digest. Model/advisory output never grants authority.
 * ========================================================================== */

type GateSession = Extract<Awaited<ReturnType<typeof requireStaffAccess>>, { mode: "session" }>;

function gateActor(session: GateSession["session"]): GateActor {
  return {
    userId: session.userId,
    agentId: session.agent.id,
    username: session.username,
    name: session.agent.name,
  };
}

function parseGateExpiry(
  value: string | null | undefined,
  now: Date,
  maxTtlMs: number,
): { ok: true; value: Date | null } | { ok: false; error: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return { ok: false, error: "The expiry is invalid." };
  if (parsed.getTime() <= now.getTime()) return { ok: false, error: "The expiry must be in the future." };
  if (parsed.getTime() - now.getTime() > maxTtlMs) return { ok: false, error: "The expiry exceeds the approved maximum." };
  return { ok: true, value: parsed };
}

async function gateMutationContext(): Promise<
  | { ok: true; session: GateSession["session"]; actor: GateActor }
  | { ok: false; error: string }
> {
  const access = await requireStaffAccess();
  if (access.mode !== "session") return { ok: false, error: "An authenticated staff session is required." };
  const { role } = await actingContext();
  if (!canUpdateProjectStatus(role).ok) {
    return { ok: false, error: "Only IT Management may record gate decisions or risk acceptance." };
  }
  return { ok: true, session: access.session, actor: gateActor(access.session) };
}

/** Record an append-only human gate decision against fresh evidence. */
export async function recordPhaseGateDecisionAction(input: {
  projectId: number;
  phase: SdlcPhaseKey;
  decision: "approved" | "rejected";
  evidenceDigest: string;
  reviewerAgentId?: number | null;
  reason: string;
  expiresAt?: string | null;
}): Promise<ActionResult<{ id: number }>> {
  const context = await gateMutationContext();
  if (!context.ok) return { ok: false, error: context.error };
  if (!phaseGatesEnabled()) return { ok: false, error: "Phase gates are disabled." };
  if (!isInt(input.projectId) || input.projectId < 1 || !isSdlcPhaseKey(input.phase) || !isGatePhase(input.phase)) {
    return { ok: false, error: "Unknown project or phase." };
  }
  if (input.decision !== "approved" && input.decision !== "rejected") {
    return { ok: false, error: "Unknown gate decision." };
  }
  if (!isValidGateDigest(input.evidenceDigest)) return { ok: false, error: "The evidence digest is invalid." };
  const reason = boundedGateReason(input.reason);
  if (!reason) return { ok: false, error: "A bounded reason is required." };
  const reviewerAgentId = input.reviewerAgentId ?? null;
  if (reviewerAgentId !== null && (!isInt(reviewerAgentId) || reviewerAgentId < 1)) {
    return { ok: false, error: "The reviewer is invalid." };
  }
  if (input.decision === "approved" && reviewerAgentId === null) {
    return { ok: false, error: "An independent reviewer is required for gate approval." };
  }
  const now = new Date();
  const expiry = parseGateExpiry(input.expiresAt, now, GATE_DECISION_MAX_TTL_MS);
  if (!expiry.ok) return { ok: false, error: expiry.error };

  try {
    const result = await db.transaction(async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, archivedAt: projects.archivedAt })
        .from(projects)
        .where(eq(projects.id, input.projectId))
        .limit(1);
      if (!project) return { ok: false as const, error: "That project no longer exists." };
      if (project.archivedAt) return { ok: false as const, error: "Restore the project before recording a decision." };

      const snapshot = await collectGateEvidence(input.projectId, input.phase, { db: tx, now });
      const evaluation = evaluateGate(snapshot);
      if (evaluation.evidenceDigest !== input.evidenceDigest) {
        return { ok: false as const, error: "The evidence changed. Reload the dossier before deciding." };
      }

      let separation: Awaited<ReturnType<typeof resolveReviewerSeparation>> | null = null;
      if (reviewerAgentId !== null) {
        separation = await resolveReviewerSeparation(
          { projectId: input.projectId, phase: input.phase, reviewerAgentId },
          { db: tx, now },
        );
        if (!separation.ok) return { ok: false as const, error: "Reviewer separation could not be proven." };
      }

      const reviewer = separation?.ok ? separation.reviewer : null;
      const evaluationJson = decisionEvaluationJson(evaluation, separation?.ok
        ? {
            authorIds: separation.authorIds,
            implementerIds: separation.implementerIds,
            reviewerAgentId: reviewer?.agentId ?? null,
            reviewerName: reviewer?.name ?? null,
            slotCompared: separation.slotCompared,
          }
        : undefined);
      const row = await appendGateDecision(tx, {
        projectId: input.projectId,
        phase: input.phase,
        decision: input.decision,
        evidenceDigest: evaluation.evidenceDigest,
        criteriaMethod: evaluation.method,
        evaluationJson,
        reviewerAgentId: reviewer?.agentId ?? null,
        reviewerName: reviewer?.name ?? null,
        reviewerModelJson: reviewer?.model ? { ...reviewer.model } : null,
        actor: context.actor,
        reason,
        createdAt: now,
        expiresAt: expiry.value,
      });
      await tx.insert(projectActivity).values({
        projectId: input.projectId,
        actorId: context.actor.agentId,
        actorName: context.actor.name,
        action: "phase_gate_decision",
        detail: `${phaseMeta(input.phase).name} gate ${input.decision} (${evaluation.evidenceDigest.slice(0, 12)}).`,
      });
      return { ok: true as const, data: { id: row.id } };
    }, { behavior: "immediate" });
    if (!result.ok) return result;
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    console.error("recordPhaseGateDecisionAction failed", error);
    return { ok: false, error: "The gate decision could not be recorded." };
  }
}

/** Revoke a prior decision by appending a revocation row; the original is untouched. */
export async function revokePhaseGateDecisionAction(input: {
  decisionId: number;
  reason: string;
}): Promise<ActionResult<{ id: number }>> {
  const context = await gateMutationContext();
  if (!context.ok) return { ok: false, error: context.error };
  if (!phaseGatesEnabled()) return { ok: false, error: "Phase gates are disabled." };
  if (!isInt(input.decisionId) || input.decisionId < 1) return { ok: false, error: "Unknown decision." };
  const reason = boundedGateReason(input.reason);
  if (!reason) return { ok: false, error: "A bounded reason is required." };
  const now = new Date();
  try {
    const result = await db.transaction(async (tx) => {
      const [target] = await tx.select().from(phaseGateDecisions).where(eq(phaseGateDecisions.id, input.decisionId)).limit(1);
      if (!target) return { ok: false as const, error: "That gate decision no longer exists." };
      const [project] = await tx
        .select({ id: projects.id, archivedAt: projects.archivedAt })
        .from(projects)
        .where(eq(projects.id, target.projectId))
        .limit(1);
      if (!project || project.archivedAt) return { ok: false as const, error: "That project is not available." };
      const row = await revokeGateDecision(tx, { target, actor: context.actor, reason, createdAt: now });
      await tx.insert(projectActivity).values({
        projectId: target.projectId,
        actorId: context.actor.agentId,
        actorName: context.actor.name,
        action: "phase_gate_decision_revoked",
        detail: `${phaseMeta(target.phase as SdlcPhaseKey).name} gate decision revoked.`,
      });
      return { ok: true as const, data: { id: row.id } };
    }, { behavior: "immediate" });
    if (!result.ok) return result;
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    console.error("revokePhaseGateDecisionAction failed", error);
    return { ok: false, error: "The gate decision could not be revoked." };
  }
}

/** Record bounded risk acceptance for one currently emitted blocking finding. */
export async function acceptPhaseRiskAction(input: {
  projectId: number;
  phase: SdlcPhaseKey;
  evidenceDigest: string;
  criterionId: string;
  verdict: VerificationVerdict;
  scope: unknown;
  reason: string;
  expiresAt?: string | null;
}): Promise<ActionResult<{ id: number }>> {
  const context = await gateMutationContext();
  if (!context.ok) return { ok: false, error: context.error };
  if (!phaseGatesEnabled() || !riskAcceptanceEnabled()) return { ok: false, error: "Risk acceptance is disabled." };
  if (!isInt(input.projectId) || input.projectId < 1 || !isSdlcPhaseKey(input.phase) || !isGatePhase(input.phase)) {
    return { ok: false, error: "Unknown project or phase." };
  }
  if (!isValidGateDigest(input.evidenceDigest)) return { ok: false, error: "The evidence digest is invalid." };
  const scope = parseGateScope(input.scope);
  if (!scope) return { ok: false, error: "The risk-acceptance scope is invalid." };
  const reason = boundedGateReason(input.reason);
  if (!reason) return { ok: false, error: "A bounded reason is required." };
  const now = new Date();
  const expiry = parseGateExpiry(input.expiresAt, now, GATE_RISK_MAX_TTL_MS);
  if (!expiry.ok) return { ok: false, error: expiry.error };
  if (!expiry.value) return { ok: false, error: "Risk acceptance requires an expiry." };

  try {
    const result = await db.transaction(async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, archivedAt: projects.archivedAt })
        .from(projects)
        .where(eq(projects.id, input.projectId))
        .limit(1);
      if (!project) return { ok: false as const, error: "That project no longer exists." };
      if (project.archivedAt) return { ok: false as const, error: "Restore the project before accepting risk." };
      const snapshot = await collectGateEvidence(input.projectId, input.phase, { db: tx, now });
      const evaluation = evaluateGate(snapshot);
      if (evaluation.evidenceDigest !== input.evidenceDigest) {
        return { ok: false as const, error: "The evidence changed. Reload the dossier before accepting risk." };
      }
      try {
        assertAcceptanceMatchesFinding({
          evaluation,
          criterionId: input.criterionId,
          verdict: input.verdict,
          scope,
        });
      } catch (error) {
        return { ok: false as const, error: error instanceof Error ? error.message : "The risk acceptance does not match current evidence." };
      }
      const row = await appendRiskAcceptance(tx, {
        projectId: input.projectId,
        phase: input.phase,
        evidenceDigest: evaluation.evidenceDigest,
        verdict: input.verdict,
        criterionId: input.criterionId,
        scope,
        actor: context.actor,
        reason,
        createdAt: now,
        expiresAt: expiry.value as Date,
      });
      await tx.insert(projectActivity).values({
        projectId: input.projectId,
        actorId: context.actor.agentId,
        actorName: context.actor.name,
        action: "phase_risk_accepted",
        detail: `${phaseMeta(input.phase).name} risk accepted for ${input.criterionId} (${input.verdict}).`,
      });
      return { ok: true as const, data: { id: row.id } };
    }, { behavior: "immediate" });
    if (!result.ok) return result;
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    console.error("acceptPhaseRiskAction failed", error);
    return { ok: false, error: "The risk acceptance could not be recorded." };
  }
}

/** Revoke a risk acceptance by appending a revocation row. */
export async function revokePhaseRiskAcceptanceAction(input: {
  acceptanceId: number;
  reason: string;
}): Promise<ActionResult<{ id: number }>> {
  const context = await gateMutationContext();
  if (!context.ok) return { ok: false, error: context.error };
  if (!phaseGatesEnabled() || !riskAcceptanceEnabled()) return { ok: false, error: "Risk acceptance is disabled." };
  if (!isInt(input.acceptanceId) || input.acceptanceId < 1) return { ok: false, error: "Unknown risk acceptance." };
  const reason = boundedGateReason(input.reason);
  if (!reason) return { ok: false, error: "A bounded reason is required." };
  const now = new Date();
  try {
    const result = await db.transaction(async (tx) => {
      const [target] = await tx.select().from(phaseRiskAcceptances).where(eq(phaseRiskAcceptances.id, input.acceptanceId)).limit(1);
      if (!target) return { ok: false as const, error: "That risk acceptance no longer exists." };
      if (target.entryType !== "acceptance") return { ok: false as const, error: "Only an acceptance can be revoked." };
      const [project] = await tx
        .select({ id: projects.id, archivedAt: projects.archivedAt })
        .from(projects)
        .where(eq(projects.id, target.projectId))
        .limit(1);
      if (!project || project.archivedAt) return { ok: false as const, error: "That project is not available." };
      const row = await revokeRiskAcceptance(tx, { target, actor: context.actor, reason, createdAt: now });
      await tx.insert(projectActivity).values({
        projectId: target.projectId,
        actorId: context.actor.agentId,
        actorName: context.actor.name,
        action: "phase_risk_acceptance_revoked",
        detail: `${phaseMeta(target.phase as SdlcPhaseKey).name} risk acceptance revoked.`,
      });
      return { ok: true as const, data: { id: row.id } };
    }, { behavior: "immediate" });
    if (!result.ok) return result;
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    console.error("revokePhaseRiskAcceptanceAction failed", error);
    return { ok: false, error: "The risk acceptance could not be revoked." };
  }
}

/** Staff-only dossier read model. Deterministic, advisory, and human sections stay separate. */
export async function getPhaseGateDossierAction(
  projectId: number,
  phase: SdlcPhaseKey,
): Promise<ActionResult<GateDossier>> {
  const access = await requireStaffAccess();
  if (access.mode !== "session") return { ok: false, error: "An authenticated staff session is required." };
  if (!phaseGatesEnabled()) return { ok: false, error: "Phase gates are disabled." };
  if (!isInt(projectId) || projectId < 1 || !isSdlcPhaseKey(phase) || !isGatePhase(phase)) {
    return { ok: false, error: "Unknown project or phase." };
  }
  try {
    const now = new Date();
    const [project] = await db
      .select({ id: projects.id, archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (!project || project.archivedAt) return { ok: false, error: "That project is not available." };
    const dossier = await composeGateDossier(projectId, phase, { now });
    return { ok: true, data: dossier };
  } catch (error) {
    console.error("getPhaseGateDossierAction failed", error);
    return { ok: false, error: "The gate dossier could not be assembled." };
  }
}

/**
 * Staff-owned advisory grade persistence. Not a registered tool. The reviewer
 * is re-resolved server-side and the repair count is derived from stored rows.
 */
export type PhaseAdvisoryActionResult =
  | { ok: true; data: { id: number; repairsUsed: number; escalated: boolean } }
  | { ok: false; error: string; code?: "escalated_human" };

export async function recordPhaseAdvisoryGradeAction(input: {
  projectId: number;
  phase: SdlcPhaseKey;
  evidenceDigest: string;
  reviewerAgentId: number;
  grade: unknown;
}): Promise<PhaseAdvisoryActionResult> {
  const context = await gateMutationContext();
  if (!context.ok) return { ok: false, error: context.error };
  if (!phaseGatesEnabled()) return { ok: false, error: "Phase gates are disabled." };
  if (!isInt(input.projectId) || input.projectId < 1 || !isSdlcPhaseKey(input.phase) || !isGatePhase(input.phase)) {
    return { ok: false, error: "Unknown project or phase." };
  }
  if (!isInt(input.reviewerAgentId) || input.reviewerAgentId < 1) return { ok: false, error: "The reviewer is invalid." };
  if (!isValidGateDigest(input.evidenceDigest)) return { ok: false, error: "The evidence digest is invalid." };
  let parsed: ReturnType<typeof parseAdvisoryGrade>;
  try {
    parsed = parseAdvisoryGrade(input.grade);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The advisory grade is invalid." };
  }
  if (parsed.reviewerAgentId !== input.reviewerAgentId) {
    return { ok: false, error: "The advisory reviewer does not match the selected reviewer." };
  }
  const now = new Date();
  try {
    const result = await db.transaction(async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, archivedAt: projects.archivedAt })
        .from(projects)
        .where(eq(projects.id, input.projectId))
        .limit(1);
      if (!project || project.archivedAt) return { ok: false as const, error: "That project is not available." };
      const snapshot = await collectGateEvidence(input.projectId, input.phase, { db: tx, now });
      const evaluation = evaluateGate(snapshot);
      if (evaluation.evidenceDigest !== input.evidenceDigest) {
        return { ok: false as const, error: "The evidence changed. Reload the dossier before grading." };
      }
      const separation = await resolveReviewerSeparation(
        { projectId: input.projectId, phase: input.phase, reviewerAgentId: input.reviewerAgentId },
        { db: tx, now },
      );
      if (!separation.ok) return { ok: false as const, error: "Reviewer separation could not be proven." };

      const priorRows = await tx
        .select({ body: projectReports.body })
        .from(projectReports)
        .where(and(
          eq(projectReports.projectId, input.projectId),
          eq(projectReports.phase, input.phase),
          eq(projectReports.sourceLabel, ADVISORY_METHOD),
        ))
        .orderBy(desc(projectReports.id))
        .limit(ADVISORY_MAX_HISTORY + 1);
      // A bounded history fails closed: if it overflows, no further automatic
      // repair is admitted without human escalation.
      let priorRepairs = priorRows.length > ADVISORY_MAX_HISTORY ? MAX_ADVISORY_REPAIRS : 0;
      for (const row of priorRows.slice(0, ADVISORY_MAX_HISTORY)) {
        try {
          const envelope = JSON.parse(row.body) as {
            method?: string;
            evidenceDigest?: string;
            reviewerAgentId?: number;
            verdict?: string;
            grade?: unknown;
          };
          if (envelope.method !== ADVISORY_METHOD
            || envelope.evidenceDigest !== input.evidenceDigest
            || envelope.reviewerAgentId !== input.reviewerAgentId
            || !envelope.grade) {
            continue;
          }
          // Re-parse the canonical grade so malformed historical rows cannot
          // inflate the server-derived repair count.
          const grade = parseAdvisoryGrade(envelope.grade);
          if (grade.reviewerAgentId !== input.reviewerAgentId || grade.verdict !== envelope.verdict) continue;
          if (grade.verdict === "needs_revision" || grade.verdict === "failed") priorRepairs += 1;
        } catch {
          // A malformed historical row is not a repair credit.
        }
      }
      const isRepair = parsed.verdict === "needs_revision" || parsed.verdict === "failed";
      if (isRepair && priorRepairs >= MAX_ADVISORY_REPAIRS) {
        return { ok: false as const, error: "Automatic repair is exhausted; human escalation is required.", code: "escalated_human" as const };
      }
      // The stored value is the number of prior repair outcomes (0, 1, 2);
      // the fourth automatic repair is refused above. Never trust the client.
      const repairsUsed = Math.min(MAX_ADVISORY_REPAIRS, priorRepairs);
      // Provenance is server-resolved; a client-supplied model is ignored.
      const resolvedModel = separation.reviewer.model;
      const grade = {
        ...parsed,
        model: resolvedModel
          ? {
              id: resolvedModel.id,
              provider: resolvedModel.provider,
              modelId: resolvedModel.modelId,
              keySlot: resolvedModel.keySlot,
            }
          : null,
        repairsUsed,
      };
      const envelope = {
        method: ADVISORY_METHOD,
        evidenceDigest: input.evidenceDigest,
        reviewerAgentId: input.reviewerAgentId,
        verdict: grade.verdict,
        repairsUsed,
        grade,
      };
      const body = JSON.stringify(envelope);
      if (Buffer.byteLength(body, "utf8") > ADVISORY_MAX_BYTES + 1_024) {
        return { ok: false as const, error: "The advisory record exceeds its bound." };
      }
      const [row] = await tx.insert(projectReports).values({
        projectId: input.projectId,
        phase: input.phase,
        kind: "review",
        summary: `Advisory grade: ${grade.verdict} — not approval`.slice(0, 240),
        body,
        source: grade.provenance.source,
        sourceLabel: ADVISORY_METHOD,
        authorId: input.reviewerAgentId,
      }).returning({ id: projectReports.id });
      await tx.insert(projectActivity).values({
        projectId: input.projectId,
        actorId: context.actor.agentId,
        actorName: context.actor.name,
        action: "gate_advisory",
        detail: `${phaseMeta(input.phase).name} advisory grade ${grade.verdict} (repair ${repairsUsed}/${MAX_ADVISORY_REPAIRS}).`,
      });
      return { ok: true as const, data: { id: row.id, repairsUsed, escalated: false } };
    }, { behavior: "immediate" });
    if (!result.ok) return result;
    revalidatePath("/dashboard");
    return result;
  } catch (error) {
    console.error("recordPhaseAdvisoryGradeAction failed", error);
    return { ok: false, error: "The advisory grade could not be recorded." };
  }
}

/* ==========================================================================
 * Phase 3E — cost circuit-breaker resume (staff server action; no UI surface, D-E7a).
 *
 * Resume only by a recorded human decision: the reason and session actor are
 * appended to the audit trail before the 3C control is flipped (§8.5 row 5).
 * Foreground human work is never gated by the cost path.
 * ========================================================================== */
export async function resumeCostBreakerAction(input: { reason: string }): Promise<ActionResult<{ resumed: boolean }>> {
  const access = await requireStaffAccess();
  if (access.mode !== "session") {
    return { ok: false, error: "An authenticated staff session is required to resume background work." };
  }
  try {
    const { recordBreakerResume } = await import("@/lib/sdlc-harness/cost/budget");
    const result = await recordBreakerResume({
      actor: access.session.username ?? "staff",
      reason: input?.reason ?? "",
    });
    if (!result.ok) {
      return { ok: false, error: "A reason is required to resume background work." };
    }
    revalidatePath("/audit");
    return { ok: true, data: { resumed: result.resumed } };
  } catch (error) {
    console.error("resumeCostBreakerAction failed", error);
    return { ok: false, error: "Background work could not be resumed." };
  }
}

/* ==========================================================================
 * Phase 3E — promote an agent cost posting into finance_entries (staff server
 * action; no UI surface, D-E7a). The finance gate is the existing session +
 * financeAccess(view).canWrite composition (D-E9), verified before the core runs
 * and re-checked there as defence in depth. Idempotent via the promotion marker
 * (D-E8): a repeat call refuses with "already promoted".
 * ========================================================================== */
export async function promoteCostPostingAction(input: { postingKey: string }): Promise<ActionResult<{ financeEntryId: number }>> {
  const access = await requireStaffAccess();
  if (access.mode !== "session") {
    return { ok: false, error: "An authenticated staff session is required to promote a cost posting." };
  }
  const view = await getFinanceView();
  if (!financeAccess(view).canWrite) {
    return { ok: false, error: "This account cannot write the finance ledger." };
  }
  try {
    const workspace = await getWorkspace();
    const bot = botForView(workspace, view);
    const { promoteCostPosting } = await import("@/lib/sdlc-harness/cost/promote");
    const result = await promoteCostPosting(db, {
      postingKey: input?.postingKey ?? "",
      actorName: bot?.name ?? "staff",
      actorId: bot?.id ?? null,
      financeWriteAllowed: true,
    });
    if (!result.ok) {
      const messages: Record<string, string> = {
        disabled: "Model cost governance is not enabled.",
        forbidden: "This account cannot write the finance ledger.",
        not_found: "That cost posting does not exist.",
        no_project: "This posting has no project scope, so it cannot enter the project ledger.",
        already_promoted: "This cost posting has already been promoted.",
      };
      return { ok: false, error: messages[result.code] };
    }
    revalidatePath("/finance");
    revalidatePath("/audit");
    return { ok: true, data: { financeEntryId: result.financeEntryId } };
  } catch (error) {
    console.error("promoteCostPostingAction failed", error);
    return { ok: false, error: "The cost posting could not be promoted." };
  }
}
