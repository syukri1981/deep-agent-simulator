import type { Metadata } from "next";
import { ContextsConsole } from "@/components/contexts/ContextsConsole";
import { getMeetings, getWorkspace } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Context management" };

/**
 * Context management: the shared Markdown context every bot receives (requirement 6) and
 * the rank-scoped Markdown documents (requirement 5). Meetings are passed in so the live
 * preview composes exactly what a model call would receive.
 */
export default async function ContextsPage() {
  const workspace = await getWorkspace();
  const meetings = await getMeetings(workspace, 12);
  return <ContextsConsole workspace={workspace} meetings={meetings} />;
}
