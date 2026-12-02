import "server-only";
import { delegationEnabled } from "../delegation/flags";

/** Both gates must be exact literals; an unset or malformed value fails closed. */
export function asyncTasksEnabled(): boolean {
  return process.env.SDLC_ASYNC_TASKS_ENABLED === "true" && delegationEnabled();
}
