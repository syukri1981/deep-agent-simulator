import "server-only";

export type WorkingTodoStatus = "pending" | "in_progress" | "completed";

export interface WorkingTodo {
  id: string;
  content: string;
  status: WorkingTodoStatus;
}

export const MAX_WORKING_TODOS = 25;

/**
 * Graph-local working plan reducer.
 * Never mutates official `tasks` or `project_sprints`, and is never registered
 * in `src/lib/tooling/registry.ts` (preserving the frozen 17-tool manifest).
 */
export function reduceWorkingTodos(
  current: WorkingTodo[] | undefined,
  update: WorkingTodo[] | undefined,
): WorkingTodo[] {
  if (!update || update.length === 0) return current ?? [];
  return update.slice(0, MAX_WORKING_TODOS).map((item, idx) => ({
    id: String(item.id || `todo-${idx + 1}`).slice(0, 64),
    content: String(item.content || "").slice(0, 280),
    status: item.status === "in_progress" || item.status === "completed" ? item.status : "pending",
  }));
}
