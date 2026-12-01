import type { ToolErrorCategory } from "./contracts";

/** An error message safe to return to a caller and persist in the bounded request row. */
export class ToolExecutionError extends Error {
  readonly category: ToolErrorCategory;

  constructor(category: ToolErrorCategory, message: string) {
    super(message.slice(0, 500));
    this.name = "ToolExecutionError";
    this.category = category;
  }
}

export function safeExecutionFailure(error: unknown): { category: ToolErrorCategory; detail: string } {
  if (error instanceof ToolExecutionError) return { category: error.category, detail: error.message.slice(0, 500) };
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return { category: "timeout", detail: "The tool exceeded its execution time limit." };
  }
  // Never persist a provider, filesystem, database, or raw exception message.
  return { category: "internal", detail: "The tool could not complete safely." };
}
