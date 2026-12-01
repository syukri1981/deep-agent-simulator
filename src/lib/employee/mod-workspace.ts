import "server-only";
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import { db } from "@/db";
import { aiCalls } from "@/db/schema";
import { getEmployeeOpenTaskCount } from "@/lib/employee/workstation";
import type { EmployeePrincipal } from "@/lib/employee/session";
import { summarizeModWorkspaceTelemetry, type ModWorkspaceTelemetrySnapshot } from "./mod-workspace-format";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_CALL_ROWS = 500;

/** One employee bot's compact AI-call telemetry; never returns prompts, replies, headers or IDs. */
export async function getModWorkspaceTelemetry(principal: EmployeePrincipal): Promise<ModWorkspaceTelemetrySnapshot> {
  const now = new Date();
  const since = new Date(now.getTime() - WINDOW_MS);
  const [rows, openTaskCount] = await Promise.all([
    db.select({
      workflow: aiCalls.workflow,
      status: aiCalls.status,
      latencyMs: aiCalls.latencyMs,
      totalTokens: aiCalls.totalTokens,
      createdAt: aiCalls.createdAt,
    }).from(aiCalls)
      .where(and(eq(aiCalls.actorId, principal.bot.id), gte(aiCalls.createdAt, since), isNull(aiCalls.archivedAt)))
      .orderBy(desc(aiCalls.createdAt), desc(aiCalls.id))
      .limit(MAX_CALL_ROWS + 1),
    getEmployeeOpenTaskCount(principal.bot.id),
  ]);
  const truncated = rows.length > MAX_CALL_ROWS;
  return summarizeModWorkspaceTelemetry(rows.slice(0, MAX_CALL_ROWS), {
    now,
    truncated,
    openTasks: openTaskCount,
  });
}
