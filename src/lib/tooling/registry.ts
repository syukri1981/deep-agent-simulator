import { cliRunTool } from "./adapters/cli";
import { DATABASE_TOOLS } from "./adapters/database";
import { FILE_TOOLS } from "./adapters/files";
import { HTTP_TOOLS } from "./adapters/http";
import { MEDIA_TOOLS } from "./adapters/media";
import type { RegisteredToolEntry } from "./contracts";

/** Immutable code-owned registry. M1 deliberately has no runtime registration API. */
export const TOOLS: readonly RegisteredToolEntry[] = Object.freeze([
  ...FILE_TOOLS,
  ...DATABASE_TOOLS,
  cliRunTool,
  ...HTTP_TOOLS,
  ...MEDIA_TOOLS,
]);

export function getTool(name: string, version: number): RegisteredToolEntry | undefined {
  return TOOLS.find((tool) => tool.name === name && tool.version === version);
}

export function listTools(): RegisteredToolEntry[] {
  return [...TOOLS];
}
