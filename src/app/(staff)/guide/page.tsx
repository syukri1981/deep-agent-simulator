import type { Metadata } from "next";
import GuideView from "@/components/guide/GuideView";
import { getMeetings, getVisitors, getWorkspace } from "@/lib/data";
import { getInbox, getInboxSummary } from "@/lib/inbox";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Guide" };

/**
 * The guide explains every feature *and* shows the live workspace: the portfolio as it
 * stands, the skills and their definitions, what each rank may read, the recorded sprint
 * history and who has been in the building. The copy is repository content; the numbers
 * are read from the same records the app uses.
 */
export default async function GuidePage() {
  const workspace = await getWorkspace();
  const [meetings, visitors, summary] = await Promise.all([getMeetings(workspace, 12), getVisitors(12), getInboxSummary()]);
  // The live tile reports the same inbox the navigation badge shows, so the guide cannot
  // drift from the app.
  const rows = summary ? await getInbox(summary.agentId, "all") : null;
  const inbox = summary
    ? { agentName: summary.agentName, unread: summary.unread, total: rows?.counts.total ?? 0 }
    : null;
  return <GuideView workspace={workspace} meetings={meetings} visitors={visitors} inbox={inbox} />;
}
