export type EmployeeFallbackStatus = "pending" | "acknowledged" | "completed";

export interface EmployeeFallbackCreateInput {
  assignedAccountId: number;
  title: string;
  details: string;
}

export function parseEmployeeFallbackCreate(value: unknown): EmployeeFallbackCreateInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !["assignedAccountId", "title", "details"].includes(key))) return null;
  const assignedAccountId = row.assignedAccountId;
  const title = typeof row.title === "string" ? row.title.trim() : "";
  const details = typeof row.details === "string" ? row.details.trim() : "";
  if (!Number.isSafeInteger(assignedAccountId) || Number(assignedAccountId) < 1) return null;
  if (title.length < 3 || title.length > 120 || details.length < 3 || details.length > 1600) return null;
  return { assignedAccountId: Number(assignedAccountId), title, details };
}

export interface EmployeeFallbackUpdateInput {
  taskId: number;
  status: "acknowledged" | "completed";
  response: string;
}

export function parseEmployeeFallbackUpdate(value: unknown): EmployeeFallbackUpdateInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !["taskId", "status", "response"].includes(key))) return null;
  if (!Number.isSafeInteger(row.taskId) || Number(row.taskId) < 1) return null;
  if (row.status !== "acknowledged" && row.status !== "completed") return null;
  const response = row.response === undefined ? "" : typeof row.response === "string" ? row.response.trim() : null;
  if (response === null || response.length > 1000) return null;
  if (row.status === "acknowledged" && response) return null;
  if (row.status === "completed" && response.length < 3) return null;
  return { taskId: Number(row.taskId), status: row.status, response };
}

/** Idempotent, monotonic state transitions. A same-state retry is safe. */
export function canTransitionFallbackTask(current: string, next: EmployeeFallbackUpdateInput["status"]): boolean {
  return current === next || (current === "pending" && next === "acknowledged") || (current === "acknowledged" && next === "completed");
}
