import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { employeeFallbackTasks, employeeWorkstationPreferences, notifications } from "@/db/schema";
import { getEmployeeOpenTasks } from "@/lib/employee/workstation";
import { AgentSwarmError, listSwarmAgents } from "@/lib/agent-swarm";
import type { EmployeeOpenTask } from "@/lib/employee/projection";
import type { EmployeePrincipal } from "@/lib/employee/session";
import type { NotificationCategory } from "@/lib/types";
import {
  DEFAULT_SMART_WORKSTATION_PREFERENCES,
  parseSmartWorkstationPreferences,
  type SmartWorkstationPreferences,
} from "@/lib/employee/workstation-preferences";


export interface SmartWorkstationNotice {
  category: string;
  title: string;
  body: string;
  createdAt: string;
  isUrgent: boolean;
}

export interface SmartWorkstationData {
  tasks: EmployeeOpenTask[];
  fallbackTasks: { id: number; title: string; details: string; status: string; employeeResponse: string; createdAt: string }[];
  notices: SmartWorkstationNotice[];
  preferences: SmartWorkstationPreferences;
  integrations: {
    gmail: "setup_required";
    jira: "setup_required";
    swarm: "setup_required" | "connected" | "unavailable";
  };
}

export async function getSmartWorkstationPreferences(accountId: number): Promise<SmartWorkstationPreferences> {
  const [row] = await db.select().from(employeeWorkstationPreferences)
    .where(eq(employeeWorkstationPreferences.employeeAccountId, accountId)).limit(1);
  if (!row) return DEFAULT_SMART_WORKSTATION_PREFERENCES;
  let roomItems = DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems;
  let legacyDisplayContent: unknown;
  try {
    const parsed = JSON.parse(row.roomItemsJson) as unknown;
    if (Array.isArray(parsed)) roomItems = parsed as SmartWorkstationPreferences["roomItems"];
  } catch {
    // Corrupt legacy data fails closed to the furnished default room.
  }
  try {
    const parsed = JSON.parse(row.displayContentJson) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) legacyDisplayContent = parsed;
  } catch {
    // Corrupt legacy data is ignored; the parser assigns safe per-display defaults.
  }
  const parsed = parseSmartWorkstationPreferences({
    showTasks: row.showTasks,
    showManagement: row.showManagement,
    showEmail: row.showEmail,
    showSwarm: row.showSwarm,
    notificationThreshold: row.notificationThreshold === "urgent" ? "urgent" : "all",
    roomSizeMeters: row.roomSizeMeters >= 5 && row.roomSizeMeters <= 8 ? row.roomSizeMeters : 5,
    fairyCount: row.fairyCount >= 1 && row.fairyCount <= 6 ? row.fairyCount : 3,
    roomTheme: (["mint", "sky", "lilac", "sunset"] as const).includes(row.roomTheme as SmartWorkstationPreferences["roomTheme"])
      ? row.roomTheme as SmartWorkstationPreferences["roomTheme"]
      : "mint",
    roomItems,
    ...(legacyDisplayContent ? { displayContent: legacyDisplayContent } : {}),
  });
  return parsed ?? DEFAULT_SMART_WORKSTATION_PREFERENCES;
}

export async function saveSmartWorkstationPreferences(
  accountId: number,
  value: unknown,
): Promise<SmartWorkstationPreferences | null> {
  const preferences = parseSmartWorkstationPreferences(value);
  if (!preferences) return null;
  const now = new Date();
  const { roomItems, ...columns } = preferences;
  const stored = {
    ...columns,
    roomItemsJson: JSON.stringify(roomItems),
    displayContentJson: "null",
  };
  await db.insert(employeeWorkstationPreferences).values({
    employeeAccountId: accountId,
    ...stored,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: employeeWorkstationPreferences.employeeAccountId,
    set: { ...stored, updatedAt: now },
  });
  return preferences;
}

const URGENT_CATEGORIES = new Set(["blocked_task", "meeting_summon"]);

async function getSwarmConnectionState(): Promise<SmartWorkstationData["integrations"]["swarm"]> {
  if (!process.env.AGENT_SWARM_API_URL?.trim() || !process.env.AGENT_SWARM_API_KEY?.trim()) return "setup_required";
  try {
    await listSwarmAgents();
    return "connected";
  } catch (error) {
    if (error instanceof AgentSwarmError && error.category === "not_configured") return "setup_required";
    return "unavailable";
  }
}

export async function getSmartWorkstationData(principal: EmployeePrincipal): Promise<SmartWorkstationData> {
  const [tasks, fallbackRows, preference, rows, swarmState] = await Promise.all([
    getEmployeeOpenTasks(principal.bot.id),
    db.select({
      id: employeeFallbackTasks.id,
      title: employeeFallbackTasks.title,
      details: employeeFallbackTasks.details,
      status: employeeFallbackTasks.status,
      employeeResponse: employeeFallbackTasks.employeeResponse,
      createdAt: employeeFallbackTasks.createdAt,
    }).from(employeeFallbackTasks)
      .where(eq(employeeFallbackTasks.assignedAccountId, principal.accountId))
      .orderBy(desc(employeeFallbackTasks.createdAt), desc(employeeFallbackTasks.id))
      .limit(20),
    getSmartWorkstationPreferences(principal.accountId),
    db.select({
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      createdAt: notifications.createdAt,
    }).from(notifications)
      .where(and(eq(notifications.agentId, principal.bot.id), isNull(notifications.dismissedAt)))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(20),
    getSwarmConnectionState(),
  ]);

  const notices = rows
    .filter((row) => preference.notificationThreshold === "all" || URGENT_CATEGORIES.has(row.category))
    .slice(0, 10)
    .map((row) => ({
      category: row.category as NotificationCategory,
      title: row.title,
      body: row.body.slice(0, 280),
      createdAt: row.createdAt.toISOString(),
      isUrgent: URGENT_CATEGORIES.has(row.category),
    }));

  return {
    tasks,
    fallbackTasks: fallbackRows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    notices,
    preferences: preference,
    integrations: { gmail: "setup_required", jira: "setup_required", swarm: swarmState },
  };
}
