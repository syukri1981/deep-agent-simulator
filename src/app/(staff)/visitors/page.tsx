import type { Metadata } from "next";
import VisitorsView from "@/components/visitors/VisitorsView";
import { getWorkspace } from "@/lib/data";
import { getVisitorLog } from "@/lib/visitor-log";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Visitor log" };

export default async function VisitorsPage() {
  const [workspace, records] = await Promise.all([getWorkspace(), getVisitorLog()]);
  return <VisitorsView records={records} agents={workspace.agents} />;
}
