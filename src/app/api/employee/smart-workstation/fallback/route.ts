import { and, desc, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { agents, employeeAccounts, employeeFallbackTasks, orchestrationEvents } from "@/db/schema";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { normalizeDepartment, sameDepartmentScope } from "@/lib/employee/department-scope";
import { canTransitionFallbackTask, parseEmployeeFallbackCreate, parseEmployeeFallbackUpdate } from "@/lib/employee/fallback-tasks";

export const dynamic = "force-dynamic";
const MANAGER_RANKS = new Set(["ceo", "director", "vp", "gm", "manager"]);
const MAX_BODY_BYTES = 8192;
const requestHits = new Map<number, number[]>();

function allowRequest(accountId: number): boolean {
  const now = Date.now();
  const recent = (requestHits.get(accountId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= 30) return false;
  recent.push(now);
  requestHits.set(accountId, recent);
  if (requestHits.size > 2000) requestHits.clear();
  return true;
}

async function readJson(request: Request): Promise<unknown | null> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function managerDepartment(accountId: number, agentId: number, accountDepartment: string) {
  const [manager] = await db.select({ rank: agents.rank, department: agents.department })
    .from(agents).where(eq(agents.id, agentId)).limit(1);
  const department = normalizeDepartment(accountDepartment);
  if (!manager || !MANAGER_RANKS.has(manager.rank) || !sameDepartmentScope(department, manager.department)) return null;
  return department;
}

async function departmentEmployees(department: string) {
  return db.select({
    accountId: employeeAccounts.id,
    fullName: employeeAccounts.fullName,
    agentName: agents.name,
    agentId: agents.id,
  }).from(employeeAccounts).innerJoin(agents, eq(agents.id, employeeAccounts.agentId))
    .where(and(
      eq(employeeAccounts.isActive, true),
      eq(agents.isRetired, false),
      sql`lower(trim(${employeeAccounts.department})) = ${department}`,
      sql`lower(trim(${agents.department})) = ${department}`,
    )).orderBy(employeeAccounts.fullName).limit(500);
}

export async function GET() {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const department = await managerDepartment(session.accountId, session.bot.id, session.department);
  if (!department) return NextResponse.json({ error: "Management access is required." }, { status: 403 });
  if (!allowRequest(session.accountId)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });

  const [employees, rows] = await Promise.all([
    departmentEmployees(department),
    db.select({
      id: employeeFallbackTasks.id,
      assignedAccountId: employeeFallbackTasks.assignedAccountId,
      employeeName: employeeAccounts.fullName,
      agentName: agents.name,
      title: employeeFallbackTasks.title,
      details: employeeFallbackTasks.details,
      status: employeeFallbackTasks.status,
      employeeResponse: employeeFallbackTasks.employeeResponse,
      createdAt: employeeFallbackTasks.createdAt,
      updatedAt: employeeFallbackTasks.updatedAt,
    }).from(employeeFallbackTasks)
      .innerJoin(employeeAccounts, eq(employeeAccounts.id, employeeFallbackTasks.assignedAccountId))
      .innerJoin(agents, eq(agents.id, employeeFallbackTasks.assignedRatihAgentId))
      .where(and(
        eq(employeeAccounts.isActive, true),
        eq(agents.isRetired, false),
        sql`lower(trim(${employeeFallbackTasks.department})) = ${department}`,
        sql`lower(trim(${employeeAccounts.department})) = ${department}`,
        sql`lower(trim(${agents.department})) = ${department}`,
      )).orderBy(desc(employeeFallbackTasks.createdAt), desc(employeeFallbackTasks.id)).limit(100),
  ]);
  return NextResponse.json({
    employees: employees.map(({ agentId: _agentId, ...employee }) => employee),
    tasks: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() })),
  }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const department = await managerDepartment(session.accountId, session.bot.id, session.department);
  if (!department) return NextResponse.json({ error: "Management access is required." }, { status: 403 });
  if (!allowRequest(session.accountId)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });

  const input = parseEmployeeFallbackCreate(await readJson(request));
  if (!input) return NextResponse.json({ error: "Provide an employee, a 3–120 character title and 3–1600 character details." }, { status: 400 });
  const employees = await departmentEmployees(department);
  const target = employees.find((employee) => employee.accountId === input.assignedAccountId);
  if (!target) return NextResponse.json({ error: "That employee is not active in your department." }, { status: 404 });
  const now = new Date();
  const [created] = await db.insert(employeeFallbackTasks).values({
    createdByAccountId: session.accountId,
    createdByRatihAgentId: session.bot.id,
    assignedAccountId: target.accountId,
    assignedRatihAgentId: target.agentId,
    department,
    title: input.title,
    details: input.details,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  }).returning({ id: employeeFallbackTasks.id, assignedRatihAgentId: employeeFallbackTasks.assignedRatihAgentId });
  if (!created) return NextResponse.json({ error: "Could not queue the handoff." }, { status: 500 });
  await db.insert(orchestrationEvents).values({
    actorEmployeeAccountId: session.accountId,
    actorRatihAgentId: session.bot.id,
    targetRatihAgentId: created.assignedRatihAgentId,
    action: "fallback_task_created",
    outcome: "queued_locally",
  });
  return NextResponse.json({ ok: true, id: created.id, status: "pending" }, { status: 201, headers: { "cache-control": "no-store" } });
}

export async function PATCH(request: Request) {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!allowRequest(session.accountId)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const input = parseEmployeeFallbackUpdate(await readJson(request));
  if (!input) return NextResponse.json({ error: "Invalid handoff update." }, { status: 400 });

  const [task] = await db.select().from(employeeFallbackTasks).where(and(
    eq(employeeFallbackTasks.id, input.taskId),
    eq(employeeFallbackTasks.assignedAccountId, session.accountId),
  )).limit(1);
  if (!task) return NextResponse.json({ error: "Handoff not found." }, { status: 404 });
  if (!canTransitionFallbackTask(task.status, input.status)) return NextResponse.json({ error: "Handoff status cannot move backwards or skip acknowledgement." }, { status: 409 });
  if (task.status === "completed") {
    if (input.status === "completed" && input.response === task.employeeResponse) return NextResponse.json({ ok: true, status: task.status });
    return NextResponse.json({ error: "Completed handoffs cannot be changed." }, { status: 409 });
  }
  if (task.status === input.status) return NextResponse.json({ ok: true, status: task.status });
  if (input.status === "completed" && task.status !== "acknowledged") return NextResponse.json({ error: "Acknowledge this handoff before completing it." }, { status: 409 });

  const now = new Date();
  const nextStatus = input.status;
  const result = await db.update(employeeFallbackTasks).set({
    status: nextStatus,
    employeeResponse: nextStatus === "completed" ? input.response : task.employeeResponse,
    updatedAt: now,
    ...(nextStatus === "acknowledged" ? { acknowledgedAt: now } : {}),
    ...(nextStatus === "completed" ? { completedAt: now } : {}),
  }).where(and(
    eq(employeeFallbackTasks.id, task.id),
    eq(employeeFallbackTasks.assignedAccountId, session.accountId),
    eq(employeeFallbackTasks.status, task.status),
  )).returning({ id: employeeFallbackTasks.id });
  if (!result.length) return NextResponse.json({ error: "Handoff changed; refresh and try again." }, { status: 409 });
  await db.insert(orchestrationEvents).values({
    actorEmployeeAccountId: session.accountId,
    actorRatihAgentId: session.bot.id,
    targetRatihAgentId: session.bot.id,
    action: nextStatus === "acknowledged" ? "fallback_task_acknowledged" : "fallback_task_completed",
    outcome: nextStatus,
  });
  return NextResponse.json({ ok: true, status: nextStatus }, { headers: { "cache-control": "no-store" } });
}
