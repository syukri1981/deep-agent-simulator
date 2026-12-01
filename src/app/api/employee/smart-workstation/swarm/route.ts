import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { agentSwarmMappings, agents, employeeAccounts, orchestrationEvents } from "@/db/schema";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { AgentSwarmError, dispatchSwarmTask, isSwarmAdvisoryDispatchEnabled, listSwarmAgents, updateSwarmAgentModel } from "@/lib/agent-swarm";
import { normalizeDepartment, sameDepartmentScope } from "@/lib/employee/department-scope";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 4096;
const MANAGER_RANKS = new Set(["ceo", "director", "vp", "gm", "manager"]);
const operationHits = new Map<number, number[]>();

async function managerContext(accountId: number, managerAgentId: number, department: string) {
  const normalizedDepartment = normalizeDepartment(department);
  if (!normalizedDepartment) return null;
  const [manager] = await db.select({ id: agents.id, rank: agents.rank, department: agents.department })
    .from(agents).where(eq(agents.id, managerAgentId)).limit(1);
  if (!manager || !MANAGER_RANKS.has(manager.rank) || !sameDepartmentScope(department, manager.department)) return null;
  return { accountId, managerAgentId, department: normalizedDepartment };
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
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
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function errorResponse(error: unknown) {
  if (error instanceof AgentSwarmError) {
    if (error.category === "not_configured") return NextResponse.json({ error: "Agent Swarm is not configured." }, { status: 503 });
    if (error.category === "rejected") return NextResponse.json({ error: "Agent Swarm refused the request." }, { status: 502 });
    return NextResponse.json({ error: "Agent Swarm is unavailable." }, { status: 503 });
  }
  return NextResponse.json({ error: "Agent Swarm request failed." }, { status: 503 });
}

function allowOperation(accountId: number): boolean {
  const now = Date.now();
  const recent = (operationHits.get(accountId) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= 12) {
    operationHits.set(accountId, recent);
    return false;
  }
  recent.push(now);
  operationHits.set(accountId, recent);
  if (operationHits.size > 2_000) operationHits.clear();
  return true;
}

async function departmentEmployees(department: string) {
  const rows = await db.select({
    accountId: employeeAccounts.id,
    fullName: employeeAccounts.fullName,
    ratihAgentId: agents.id,
    ratihAgentName: agents.name,
    accountDepartment: employeeAccounts.department,
    agentDepartment: agents.department,
    isActive: employeeAccounts.isActive,
    isRetired: agents.isRetired,
  }).from(employeeAccounts).innerJoin(agents, eq(agents.id, employeeAccounts.agentId))
    .where(and(
      eq(employeeAccounts.isActive, true),
      eq(agents.isRetired, false),
      sql`lower(trim(${employeeAccounts.department})) = ${normalizeDepartment(department)}`,
      sql`lower(trim(${agents.department})) = ${normalizeDepartment(department)}`,
    )).limit(500);
  return rows;
}

async function reservedSwarmAgentIds(): Promise<Set<string>> {
  const rows = await db.select({ swarmAgentId: agentSwarmMappings.swarmAgentId }).from(agentSwarmMappings)
    .where(eq(agentSwarmMappings.isActive, true)).limit(1_000);
  return new Set(rows.map((row) => row.swarmAgentId));
}

async function currentMappings(department: string) {
  const normalized = normalizeDepartment(department);
  const rows = await db.select({
    id: agentSwarmMappings.id,
    accountId: employeeAccounts.id,
    employeeName: employeeAccounts.fullName,
    employeeDepartment: employeeAccounts.department,
    ratihAgentId: agents.id,
    ratihAgentName: agents.name,
    agentDepartment: agents.department,
    swarmAgentId: agentSwarmMappings.swarmAgentId,
    role: agentSwarmMappings.role,
    modelLabel: agentSwarmMappings.modelLabel,
    isActive: agentSwarmMappings.isActive,
    employeeActive: employeeAccounts.isActive,
    agentRetired: agents.isRetired,
  }).from(agentSwarmMappings)
    .innerJoin(employeeAccounts, eq(employeeAccounts.id, agentSwarmMappings.employeeAccountId))
    .innerJoin(agents, eq(agents.id, agentSwarmMappings.ratihAgentId))
    .where(and(
      eq(agentSwarmMappings.isActive, true),
      eq(employeeAccounts.isActive, true),
      eq(agents.isRetired, false),
      sql`lower(trim(${employeeAccounts.department})) = ${normalized}`,
      sql`lower(trim(${agents.department})) = ${normalized}`,
    )).limit(500);
  return rows;
}

export async function GET() {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const manager = await managerContext(session.accountId, session.bot.id, session.department);
  if (!manager) return NextResponse.json({ error: "Management access is required." }, { status: 403 });
  if (!allowOperation(session.accountId)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  let allAgents: Awaited<ReturnType<typeof listSwarmAgents>> = [];
  let runtimeStatus: "connected" | "unavailable" | "setup_required" = "connected";
  try {
    allAgents = await listSwarmAgents();
  } catch (error) {
    runtimeStatus = error instanceof AgentSwarmError && error.category === "not_configured" ? "setup_required" : "unavailable";
  }
  try {
    const [employees, mappings, reservedIds] = await Promise.all([
      departmentEmployees(manager.department),
      currentMappings(manager.department),
      reservedSwarmAgentIds(),
    ]);
    const availableAgents = allAgents.filter((agent) => !reservedIds.has(agent.id));
    const externalById = new Map(allAgents.map((agent) => [agent.id, agent]));
    return NextResponse.json({
      department: manager.department,
      runtimeStatus,
      dispatchEnabled: isSwarmAdvisoryDispatchEnabled(),
      availableAgents: availableAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        role: agent.role,
        status: agent.status,
        harnessProvider: agent.harnessProvider,
        model: agent.model,
      })),
      employees: employees.map(({ accountId, fullName, ratihAgentId, ratihAgentName }) => ({ accountId, fullName, ratihAgentId, ratihAgentName, isCurrent: accountId === session.accountId })),
      mappings: mappings.map((mapping) => ({
        id: mapping.id,
        accountId: mapping.accountId,
        employeeName: mapping.employeeName,
        ratihAgentId: mapping.ratihAgentId,
        ratihAgentName: mapping.ratihAgentName,
        swarmAgentId: mapping.swarmAgentId,
        swarmAgentName: externalById.get(mapping.swarmAgentId)?.name ?? "External agent",
        role: mapping.role,
        modelLabel: mapping.modelLabel,
        status: externalById.get(mapping.swarmAgentId)?.status ?? "unavailable",
        harnessProvider: externalById.get(mapping.swarmAgentId)?.harnessProvider ?? "",
        model: externalById.get(mapping.swarmAgentId)?.model ?? "",
      })),
      minimumWorkers: 3,
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const manager = await managerContext(session.accountId, session.bot.id, session.department);
  if (!manager) return NextResponse.json({ error: "Management access is required." }, { status: 403 });
  if (!allowOperation(session.accountId)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const body = await readJson(request);
  if (!body || typeof body.action !== "string") return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  if (body.action === "map") {
    const swarmAgentId = typeof body.swarmAgentId === "string" ? body.swarmAgentId.trim() : "";
    const employeeAccountId = Number(body.employeeAccountId);
    const role = body.role === "lead" ? "lead" : "worker";
    if (!swarmAgentId || swarmAgentId.length > 120 || !Number.isInteger(employeeAccountId)) {
      return NextResponse.json({ error: "Choose an Agent Swarm agent and an employee in your department." }, { status: 400 });
    }
    try {
      const [externalAgents, employees, mappings, reservedIds] = await Promise.all([
        listSwarmAgents(),
        departmentEmployees(manager.department),
        currentMappings(manager.department),
        reservedSwarmAgentIds(),
      ]);
      const target = employees.find((employee) => employee.accountId === employeeAccountId);
      const external = externalAgents.find((agent) => agent.id === swarmAgentId);
      if (!target || !external) return NextResponse.json({ error: "That agent or employee is not available in your department." }, { status: 404 });
      if ((role === "lead" && external.role !== "lead") || (role === "worker" && external.role === "lead")) {
        return NextResponse.json({ error: "Agent role does not match this mapping." }, { status: 400 });
      }
      if (role === "lead" && employeeAccountId !== session.accountId) return NextResponse.json({ error: "Only your own management bot can be the department lead." }, { status: 400 });
      if (role === "worker" && employeeAccountId === session.accountId) return NextResponse.json({ error: "Choose another employee for a worker mapping." }, { status: 400 });
      if (reservedIds.has(swarmAgentId) || mappings.some((row) => row.accountId === employeeAccountId)) {
        return NextResponse.json({ error: "That swarm agent or employee is already mapped." }, { status: 409 });
      }
      const [created] = await db.insert(agentSwarmMappings).values({
        employeeAccountId: target.accountId,
        ratihAgentId: target.ratihAgentId,
        swarmAgentId,
        role,
        modelLabel: external.model ? `${external.harnessProvider || external.provider} · ${external.model}` : "",
      }).returning({ id: agentSwarmMappings.id });
      await db.insert(orchestrationEvents).values({
        actorEmployeeAccountId: session.accountId,
        actorRatihAgentId: session.bot.id,
        targetRatihAgentId: target.ratihAgentId,
        action: "mapping_created",
        outcome: role,
      });
      return NextResponse.json({ id: created?.id, ok: true }, { status: 201, headers: { "cache-control": "no-store" } });
    } catch (error) {
      return errorResponse(error);
    }
  }

  if (body.action === "unmap") {
    const mappingId = Number(body.mappingId);
    if (!Number.isInteger(mappingId)) return NextResponse.json({ error: "Invalid mapping." }, { status: 400 });
    const mapping = (await currentMappings(manager.department)).find((row) => row.id === mappingId && row.isActive);
    if (!mapping) return NextResponse.json({ error: "That department mapping was not found." }, { status: 404 });
    await db.update(agentSwarmMappings).set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(agentSwarmMappings.id, mapping.id), eq(agentSwarmMappings.isActive, true)));
    await db.insert(orchestrationEvents).values({
      actorEmployeeAccountId: session.accountId,
      actorRatihAgentId: session.bot.id,
      targetRatihAgentId: mapping.ratihAgentId,
      action: "mapping_revoked",
      outcome: "revoked",
    });
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  }

  if (body.action === "configure") {
    const swarmAgentId = typeof body.swarmAgentId === "string" ? body.swarmAgentId.trim() : "";
    const harnessProvider = typeof body.harnessProvider === "string" ? body.harnessProvider : "";
    const model = typeof body.model === "string" ? body.model.trim() : "";
    if (!swarmAgentId || !model || model.length > 120 || !harnessProvider) return NextResponse.json({ error: "Choose a supported model and harness." }, { status: 400 });
    try {
      const mapping = (await currentMappings(manager.department)).find((row) => row.swarmAgentId === swarmAgentId && row.isActive);
      if (!mapping) return NextResponse.json({ error: "That agent is not mapped to your department." }, { status: 404 });
      await updateSwarmAgentModel(swarmAgentId, harnessProvider, model);
      await db.update(agentSwarmMappings).set({ modelLabel: `${harnessProvider} · ${model}`, updatedAt: new Date() })
        .where(and(eq(agentSwarmMappings.id, mapping.id), eq(agentSwarmMappings.isActive, true)));
      await db.insert(orchestrationEvents).values({
        actorEmployeeAccountId: session.accountId,
        actorRatihAgentId: session.bot.id,
        targetRatihAgentId: mapping.ratihAgentId,
        action: "model_configured",
        outcome: "updated",
      });
      return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return errorResponse(error);
    }
  }

  if (body.action === "dispatch") {
    if (!isSwarmAdvisoryDispatchEnabled()) return NextResponse.json({ error: "Advisory dispatch is disabled until the isolated runtime has a verified read-only policy." }, { status: 503 });
    const swarmAgentId = typeof body.swarmAgentId === "string" ? body.swarmAgentId.trim() : "";
    const task = typeof body.task === "string" ? body.task.trim() : "";
    if (!swarmAgentId || task.length < 3 || task.length > 1000) return NextResponse.json({ error: "Task must be 3–1000 characters." }, { status: 400 });
    try {
      const departmentMappings = await currentMappings(manager.department);
      const mapping = departmentMappings.find((row) => row.swarmAgentId === swarmAgentId && row.role === "worker" && row.isActive);
      if (!mapping) return NextResponse.json({ error: "That worker is not mapped to your department." }, { status: 404 });
      const hasLead = departmentMappings.some((row) => row.accountId === session.accountId && row.role === "lead");
      const workers = departmentMappings.filter((row) => row.role === "worker");
      const modelIds = new Set(workers.map((row) => row.modelLabel.split(" · ").at(-1)?.trim().toLocaleLowerCase("en-US")).filter((model): model is string => Boolean(model)));
      if (!hasLead || workers.length < 3 || modelIds.size < 3) {
        return NextResponse.json({ error: "Map your department lead and at least three workers, each configured with a distinct model, before dispatch." }, { status: 409 });
      }
      const taskId = await dispatchSwarmTask(swarmAgentId, task);
      await db.insert(orchestrationEvents).values({
        actorEmployeeAccountId: session.accountId,
        actorRatihAgentId: session.bot.id,
        targetRatihAgentId: mapping.ratihAgentId,
        externalTaskId: taskId,
        action: "task_dispatched",
        outcome: "accepted",
      });
      return NextResponse.json({ ok: true, taskId }, { status: 202, headers: { "cache-control": "no-store" } });
    } catch (error) {
      return errorResponse(error);
    }
  }

  return NextResponse.json({ error: "Unknown operation." }, { status: 400 });
}
