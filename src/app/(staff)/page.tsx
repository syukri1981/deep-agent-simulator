import OfficeView from "@/components/office/OfficeView";
import { getMeetings, getWorkspace, meetingPlaceOptions } from "@/lib/data";
import { getStoredOperator } from "@/lib/auth/operator";

export const dynamic = "force-dynamic";

export default async function OfficePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [workspace, sp] = await Promise.all([getWorkspace(), searchParams]);
  const [[latestMeeting], meetingOperator] = await Promise.all([
    getMeetings(workspace, 1),
    getStoredOperator(workspace),
  ]);
  const panel = typeof sp.panel === "string" ? sp.panel : undefined;
  const agent = typeof sp.agent === "string" ? Number(sp.agent) : NaN;
  const chat = typeof sp.chat === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(sp.chat) ? sp.chat : undefined;

  return (
    <OfficeView
      workspace={workspace}
      initialPanel={panel}
      initialAgentId={Number.isInteger(agent) ? agent : undefined}
      initialChatSession={chat}
      latestMeeting={latestMeeting ?? null}
      meetingOperatorId={meetingOperator.operator?.id ?? null}
      meetingOperatorState={meetingOperator.state}
      places={meetingPlaceOptions(workspace)}
    />
  );
}
