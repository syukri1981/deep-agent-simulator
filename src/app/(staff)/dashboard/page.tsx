import type { Metadata } from "next";
import DashboardView from "@/components/dashboard/DashboardView";
import { getWorkspace, verificationForProject } from "@/lib/data";
import { getActingRole } from "@/lib/acting-role";
import { todayUtc } from "@/lib/projects";
import { normalizeVerificationPolicy, isConfigured } from "@/lib/verification/policy";
import { phaseGatesEnabled, riskAcceptanceEnabled } from "@/lib/sdlc-harness/gates/flags";
import { requireStaffAccess } from "@/lib/auth/session";
import type { VerificationLinkDTO, VerificationSnapshotDTO } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Project dashboard" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const gatesOn = phaseGatesEnabled();
  const [workspace, role, params, policy, access] = await Promise.all([
    getWorkspace(),
    getActingRole(),
    searchParams,
    normalizeVerificationPolicy(),
    // The staff layout already establishes access. Avoid an extra auth read on
    // the legacy flag-off dashboard path.
    gatesOn ? requireStaffAccess() : Promise.resolve(null),
  ]);
  const requested = Number(params?.project);
  const initialProjectId =
    Number.isInteger(requested) && workspace.projects.some((project) => project.id === requested) ? requested : null;

  // Verification evidence is fetched only for the requested project, server-side.
  // A page render never calls RASQ-Ai; it reads persisted rows only.
  let verificationLink: VerificationLinkDTO | null = null;
  let verificationSnapshot: VerificationSnapshotDTO | null = null;
  let verificationRasqHref: string | null = null;
  if (initialProjectId !== null) {
    const { links } = await verificationForProject(initialProjectId);
    const link = links[0];
    if (link) {
      verificationLink = link;
      verificationSnapshot = link.snapshot ?? null;
      if (isConfigured(policy) && policy.baseUrl) {
        verificationRasqHref = `${policy.baseUrl}/projects/${encodeURIComponent(link.targetRef)}`;
      }
    }
  }

  return (
    <DashboardView
      workspace={workspace}
      role={role}
      initialProjectId={initialProjectId}
      today={new Date(todayUtc()).toISOString().slice(0, 10)}
      verificationLink={verificationLink}
      verificationSnapshot={verificationSnapshot}
      verificationConfigured={isConfigured(policy)}
      verificationRasqHref={verificationRasqHref}
      phaseGatesEnabled={gatesOn}
      gateAuthenticated={access?.mode === "session"}
      gateCanDecide={access?.mode === "session" && role === "manager"}
      gateRiskAcceptanceEnabled={gatesOn && riskAcceptanceEnabled()}
    />
  );
}
