import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, isNull, gt } from "drizzle-orm";
import { db } from "@/db";
import {
  agents,
  assistantSettings,
  employeeAccountEvents,
  employeeAccounts,
  employeeSessions,
  projects,
  tasks,
} from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { requireStaffAccess } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { defaultOfficeLayout, normalizeOfficeLayout, type OfficeLayoutConfig } from "@/lib/office-layout";
import { isWorkstationRoom, worldSlots } from "@/lib/office-slots";
import { deriveRank, isRank } from "@/lib/hierarchy";
import type { TourAgentDTO, Tier, Venue } from "@/lib/types";
import type { EmployeeAccountAdminRow, EmployeeOpenTask, EmployeeWorkstationProjection } from "./projection";
import type { EmployeePrincipal } from "./session";

const TIERS: Tier[] = ["c_level", "management", "employee", "concierge", "security"];
const OPEN_TASK_STATUSES = ["todo", "in_progress", "review", "blocked"] as const;
const WORKSPACE_ID_KEY = "workspace_id";
const WORKSPACE_ID_PATTERN = /^RWS-[A-Z2-7]{8}$/;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The owner-CEO session, re-checked; null for anything else (including demo mode). */
async function requireOwnerCeo() {
  const access = await requireStaffAccess();
  if (access.mode !== "session") return null;
  const agent = access.session.agent;
  if (!agent.isOwner || agent.rank !== "ceo") return null;
  return access.session;
}

/** Append one lifecycle event; never updates or deletes anything. */
export async function appendEmployeeEvent(
  employeeAccountId: number,
  actor: "ceo" | "employee" | "system",
  action: "registered" | "password_reset" | "password_changed" | "signed_in" | "deactivated" | "reactivated",
  detail = "",
): Promise<void> {
  try {
    await db.insert(employeeAccountEvents).values({
      employeeAccountId,
      actor,
      action,
      detail: detail.slice(0, 300),
    });
  } catch (err) {
    console.error("employee account event could not be recorded", err);
  }
}

/** The public, non-secret workspace identifier, created once and then stable. */
export async function getWorkspaceId(): Promise<string> {
  await ensureSeed();
  const [row] = await db.select({ value: assistantSettings.value }).from(assistantSettings)
    .where(eq(assistantSettings.key, WORKSPACE_ID_KEY)).limit(1);
  const existing = row?.value?.trim();
  if (existing && WORKSPACE_ID_PATTERN.test(existing)) return existing;

  // Create-if-absent; two concurrent first hits race and the loser reads the winner's row.
  const created = `RWS-${Array.from(randomBytes(8), (b) => BASE32[b % 32]).join("")}`;
  try {
    await db.insert(assistantSettings).values({ key: WORKSPACE_ID_KEY, value: created }).onConflictDoNothing();
  } catch (err) {
    console.error("workspace_id could not be persisted", err);
  }
  const [again] = await db.select({ value: assistantSettings.value }).from(assistantSettings)
    .where(eq(assistantSettings.key, WORKSPACE_ID_KEY)).limit(1);
  const value = again?.value?.trim();
  return value && WORKSPACE_ID_PATTERN.test(value) ? value : created;
}

/** Human-typable one-time password: XXXX-XXXX-XXXX from an unambiguous 32-char alphabet. */
export function generateInitialPassword(): string {
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (b) => BASE32[b % 32]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

const nameHasControlChars = (value: string) => /[\x00-\x1f\x7f]/.test(value);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type RegisterEmployeeResult =
  | { ok: true; employeeId: string; initialPassword: string; fullName: string; botName: string }
  | { ok: false; error: string };

export interface RegisterEmployeeInput {
  agentId: number;
  fullName: string;
  gender: string;
  department?: string;
  title?: string;
  accent?: string;
}

/** Register a human employee, bind them 1:1 to a bot, mint one-time credentials. */
export async function registerEmployee(input: RegisterEmployeeInput): Promise<RegisterEmployeeResult> {
  const session = await requireOwnerCeo();
  if (!session) return { ok: false, error: "Only the owner-CEO may register an employee." };

  const agentId = Number(input.agentId);
  const fullName = (input.fullName ?? "").trim();
  const gender = (input.gender ?? "neutral").trim();
  const department = (input.department ?? "").trim().slice(0, 80);
  const title = (input.title ?? "").trim().slice(0, 120);
  const accent = HEX_COLOR.test(input.accent ?? "") ? input.accent!.toLowerCase() : "#4fcb9b";

  if (!Number.isInteger(agentId)) return { ok: false, error: "Pick a bot for this employee." };
  if (fullName.length < 2 || fullName.length > 120 || nameHasControlChars(fullName)) {
    return { ok: false, error: "Enter the employee's full name (2–120 characters)." };
  }
  if (!["neutral", "female", "male"].includes(gender)) return { ok: false, error: "Pick a valid gender." };
  if (department && nameHasControlChars(department)) return { ok: false, error: "The department looks invalid." };
  if (title && nameHasControlChars(title)) return { ok: false, error: "The title looks invalid." };

  await ensureSeed();
  const [bot] = await db.select({ id: agents.id, name: agents.name, title: agents.title, isRetired: agents.isRetired })
    .from(agents).where(eq(agents.id, agentId)).limit(1);
  if (!bot) return { ok: false, error: "That bot no longer exists." };
  if (bot.isRetired) return { ok: false, error: "That bot is retired and cannot be assigned." };

  const [bound] = await db.select({ id: employeeAccounts.id }).from(employeeAccounts)
    .where(eq(employeeAccounts.agentId, agentId)).limit(1);
  if (bound) return { ok: false, error: `${bot.name} is already bound to an employee.` };

  const employeeId = randomUUID();
  const initialPassword = generateInitialPassword();
  const { hash, salt } = hashPassword(initialPassword);
  const [created] = await db.insert(employeeAccounts).values({
    agentId: bot.id,
    employeeId,
    fullName,
    gender,
    department,
    title: title || bot.title,
    accent,
    shirtColor: accent,
    hairColor: "#352922",
    passwordHash: hash,
    passwordSalt: salt,
    mustChangePassword: true,
    isActive: true,
    createdById: session.agent.id,
  }).returning({ id: employeeAccounts.id });

  await appendEmployeeEvent(
    created!.id,
    "ceo",
    "registered",
    `Registered against ${bot.name} (bot #${bot.id}) by ${session.agent.name}.`,
  );
  return { ok: true, employeeId, initialPassword, fullName, botName: bot.name };
}

export type ResetEmployeePasswordResult =
  | { ok: true; employeeId: string; initialPassword: string; fullName: string }
  | { ok: false; error: string };

/** Reset credentials: new one-time password, must-change on next sign-in, all sessions revoked. */
export async function resetEmployeePassword(accountId: number): Promise<ResetEmployeePasswordResult> {
  const session = await requireOwnerCeo();
  if (!session) return { ok: false, error: "Only the owner-CEO may reset an employee password." };
  if (!Number.isInteger(accountId)) return { ok: false, error: "Invalid account." };

  const [account] = await db.select({ id: employeeAccounts.id, employeeId: employeeAccounts.employeeId, fullName: employeeAccounts.fullName })
    .from(employeeAccounts).where(eq(employeeAccounts.id, accountId)).limit(1);
  if (!account) return { ok: false, error: "That employee account no longer exists." };

  const initialPassword = generateInitialPassword();
  const { hash, salt } = hashPassword(initialPassword);
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(employeeAccounts)
      .set({ passwordHash: hash, passwordSalt: salt, mustChangePassword: true, updatedAt: now })
      .where(eq(employeeAccounts.id, account.id));
    await tx.update(employeeSessions).set({ revokedAt: now })
      .where(and(eq(employeeSessions.employeeAccountId, account.id), isNull(employeeSessions.revokedAt)));
  });
  await appendEmployeeEvent(account.id, "ceo", "password_reset", `Password reset by ${session.agent.name}; live sessions revoked.`);
  return { ok: true, employeeId: account.employeeId, initialPassword, fullName: account.fullName };
}

/** Deactivate or reactivate an account; deactivation revokes every live session atomically. */
export async function setEmployeeActive(accountId: number, active: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireOwnerCeo();
  if (!session) return { ok: false, error: "Only the owner-CEO may change employee access." };
  if (!Number.isInteger(accountId)) return { ok: false, error: "Invalid account." };

  const [account] = await db.select({ id: employeeAccounts.id, fullName: employeeAccounts.fullName })
    .from(employeeAccounts).where(eq(employeeAccounts.id, accountId)).limit(1);
  if (!account) return { ok: false, error: "That employee account no longer exists." };

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.update(employeeAccounts).set({ isActive: active, updatedAt: now }).where(eq(employeeAccounts.id, account.id));
    if (!active) {
      await tx.update(employeeSessions).set({ revokedAt: now })
        .where(and(eq(employeeSessions.employeeAccountId, account.id), isNull(employeeSessions.revokedAt)));
    }
  });
  await appendEmployeeEvent(
    account.id,
    "ceo",
    active ? "reactivated" : "deactivated",
    `${active ? "Reactivated" : "Deactivated"} by ${session.agent.name}.`,
  );
  return { ok: true };
}

/** Read-only admin listing for the /account and /agents consoles. */
export async function listEmployeeAccounts(): Promise<EmployeeAccountAdminRow[]> {
  await ensureSeed();
  const rows = await db.select({
    id: employeeAccounts.id,
    employeeId: employeeAccounts.employeeId,
    fullName: employeeAccounts.fullName,
    gender: employeeAccounts.gender,
    department: employeeAccounts.department,
    title: employeeAccounts.title,
    accent: employeeAccounts.accent,
    isActive: employeeAccounts.isActive,
    mustChangePassword: employeeAccounts.mustChangePassword,
    lastSignInAt: employeeAccounts.lastSignInAt,
    createdAt: employeeAccounts.createdAt,
    botId: agents.id,
    botName: agents.name,
    botTitle: agents.title,
    botRoom: agents.room,
    botIsRetired: agents.isRetired,
  })
    .from(employeeAccounts)
    .innerJoin(agents, eq(agents.id, employeeAccounts.agentId))
    .orderBy(desc(employeeAccounts.createdAt), desc(employeeAccounts.id));

  const sessionCounts = await db.select({
    employeeAccountId: employeeSessions.employeeAccountId,
  }).from(employeeSessions)
    .where(and(isNull(employeeSessions.revokedAt), gt(employeeSessions.expiresAt, new Date())));
  const countByAccount = new Map<number, number>();
  for (const row of sessionCounts) {
    countByAccount.set(row.employeeAccountId, (countByAccount.get(row.employeeAccountId) ?? 0) + 1);
  }

  return rows.map((row) => ({
    id: row.id,
    employeeId: row.employeeId,
    fullName: row.fullName,
    gender: row.gender,
    department: row.department,
    title: row.title,
    accent: row.accent,
    isActive: row.isActive,
    mustChangePassword: row.mustChangePassword,
    lastSignInAt: row.lastSignInAt ? new Date(Number(row.lastSignInAt)).toISOString() : null,
    createdAt: new Date(Number(row.createdAt)).toISOString(),
    activeSessions: countByAccount.get(row.id) ?? 0,
    bot: { id: row.botId, name: row.botName, title: row.botTitle, room: row.botRoom, isRetired: row.botIsRetired },
  }));
}

/** Unretired bots not yet bound to an employee (registration candidates). */
export async function listUnboundBots(): Promise<{ id: number; name: string; title: string; room: string }[]> {
  await ensureSeed();
  const [roster, bound] = await Promise.all([
    db.select({ id: agents.id, name: agents.name, title: agents.title, room: agents.room })
      .from(agents).where(eq(agents.isRetired, false)).orderBy(agents.sortOrder, agents.id),
    db.select({ agentId: employeeAccounts.agentId }).from(employeeAccounts),
  ]);
  const taken = new Set(bound.map((row) => row.agentId));
  return roster.filter((agent) => !taken.has(agent.id));
}

/** Everything the /account and /agents consoles need: who may manage, the workspace id, the rows. */
export async function getEmployeeAdminContext(): Promise<{
  canManage: boolean;
  workspaceId: string;
  accounts: EmployeeAccountAdminRow[];
}> {
  const [session, workspaceId, accounts] = await Promise.all([
    requireOwnerCeo(),
    getWorkspaceId(),
    listEmployeeAccounts(),
  ]);
  return { canManage: Boolean(session), workspaceId, accounts };
}

/** Exact count of open tasks assigned to the employee's linked bot. */
export async function getEmployeeOpenTaskCount(agentId: number): Promise<number> {
  await ensureSeed();
  const [row] = await db.select({ total: count() }).from(tasks)
    .where(and(eq(tasks.assigneeId, agentId), inArray(tasks.status, [...OPEN_TASK_STATUSES])));
  return row?.total ?? 0;
}

/** Read-only facts about the pair's shared, open work — exposed only to their employee chat. */
export async function getEmployeeOpenTasks(agentId: number): Promise<EmployeeOpenTask[]> {
  await ensureSeed();
  const rows = await db.select({
    title: tasks.title,
    status: tasks.status,
    points: tasks.points,
    projectCode: projects.code,
    updatedAt: tasks.updatedAt,
  })
    .from(tasks)
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.assigneeId, agentId), inArray(tasks.status, [...OPEN_TASK_STATUSES])))
    .orderBy(desc(tasks.updatedAt))
    .limit(10);
  return rows.map((row) => ({ title: row.title, status: row.status, points: row.points, projectCode: row.projectCode, updatedAt: row.updatedAt.toISOString() }));
}

function toTourAgentDTO(row: {
  id: number; name: string; title: string; tier: string; rank: string | null; department: string;
  room: string; deskIndex: number; gender: string; avatar: string; accent: string; shirtColor: string;
  hairColor: string; isOwner: boolean; shiftStartMin: number; breakStartMin: number; workMinutes: number;
  breakMinutes: number; overtimeMinutes: number; lunchVenue: string; smoker: boolean; breakfast: boolean;
}): TourAgentDTO {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    tier: (TIERS.includes(row.tier as Tier) ? row.tier : "employee") as Tier,
    rank: isRank(row.rank) ? row.rank : deriveRank((TIERS.includes(row.tier as Tier) ? row.tier : "employee") as Tier, row.isOwner),
    department: row.department,
    room: row.room,
    deskIndex: row.deskIndex,
    gender: row.gender,
    avatar: row.avatar,
    accent: row.accent,
    shirtColor: row.shirtColor,
    hairColor: row.hairColor,
    isOwner: row.isOwner,
    shiftStartMin: row.shiftStartMin,
    breakStartMin: row.breakStartMin,
    workMinutes: row.workMinutes,
    breakMinutes: row.breakMinutes,
    overtimeMinutes: row.overtimeMinutes,
    lunchVenue: (row.lunchVenue === "restaurant" ? "restaurant" : "cafeteria") as Venue,
    smoker: row.smoker,
    breakfast: row.breakfast,
  };
}

/** The reduced workstation projection served to the employee view. */
export async function getEmployeeDeskProjection(principal: EmployeePrincipal): Promise<EmployeeWorkstationProjection | null> {
  await ensureSeed();
  const [botRow, layoutRow] = await Promise.all([
    db.select().from(agents).where(eq(agents.id, principal.bot.id)).limit(1),
    db.select({ value: assistantSettings.value }).from(assistantSettings)
      .where(eq(assistantSettings.key, "office_layout")).limit(1),
  ]);
  const bot = botRow[0];
  if (!bot || bot.isRetired) return null;

  let layout: OfficeLayoutConfig = defaultOfficeLayout();
  try {
    const saved = layoutRow[0]?.value;
    if (saved) layout = normalizeOfficeLayout(JSON.parse(saved));
  } catch {
    // A malformed saved layout falls back to the built-in office.
  }

  // Pin the assigned bot to the standing spot beside the desk during work hours by cloning the
  // layout with a per-request desk override — the saved layout is never mutated.
  let pinned: OfficeLayoutConfig = layout;
  if (isWorkstationRoom(layout, bot.room)) {
    const slots = worldSlots(layout, bot.room);
    const spot = slots.length ? slots[((bot.deskIndex % slots.length) + slots.length) % slots.length] : null;
    if (spot) {
      const px = Math.cos(spot.face);
      const pz = -Math.sin(spot.face);
      const bx = Math.round((spot.x + px * 1.15) * 100) / 100;
      const bz = Math.round((spot.z + pz * 1.15) * 100) / 100;
      const face = Math.atan2(spot.x - bx, spot.z - bz);
      pinned = {
        ...layout,
        desks: { ...layout.desks, [String(bot.id)]: { x: bx, z: bz, rotation: (face * 180) / Math.PI } },
      };
    }
  }

  const [account] = await db.select({
    employeeId: employeeAccounts.employeeId,
    fullName: employeeAccounts.fullName,
    gender: employeeAccounts.gender,
    department: employeeAccounts.department,
    title: employeeAccounts.title,
    shirtColor: employeeAccounts.shirtColor,
    hairColor: employeeAccounts.hairColor,
    accent: employeeAccounts.accent,
  }).from(employeeAccounts).where(eq(employeeAccounts.id, principal.accountId)).limit(1);
  if (!account) return null;

  return {
    workspaceLabel: await getWorkspaceId(),
    employee: account,
    bot: toTourAgentDTO(bot),
    layout: pinned,
  };
}
