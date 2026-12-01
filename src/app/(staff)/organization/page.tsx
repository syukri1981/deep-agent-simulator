import type { Metadata } from "next";
import OrganizationView from "@/components/org/OrganizationView";
import { getMeetings, getWorkspace, meetingPlaceOptions } from "@/lib/data";
import { getStoredOperator } from "@/lib/auth/operator";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Organization hierarchy" };

export default async function OrganizationPage() {
  const workspace = await getWorkspace();
  const [meetings, operator] = await Promise.all([getMeetings(workspace, 20), getStoredOperator(workspace)]);
  return (
    <OrganizationView
      agents={workspace.agents}
      meetings={meetings}
      places={meetingPlaceOptions(workspace)}
      operatorId={operator.operator?.id ?? null}
      operatorState={operator.state}
    />
  );
}
