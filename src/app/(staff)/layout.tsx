import type { ReactNode } from "react";
import AppShell from "@/components/AppShell";
import { getActingRole } from "@/lib/acting-role";
import { getInboxSummary } from "@/lib/inbox";
import { requireStaffAccess } from "@/lib/auth/session";

/** Every staff page independently enforces a session or the explicit local demo mode. */
export default async function StaffLayout({ children }: { children: ReactNode }) {
  const access = await requireStaffAccess();
  const session = access.mode === "session" ? access.session : null;
  let inbox: { agentName: string; unread: number } | null = null;
  try {
    const summary = await getInboxSummary();
    inbox = summary ? { agentName: summary.agentName, unread: summary.unread } : null;
  } catch (error) {
    console.error("inbox badge unavailable", error);
  }

  let role: "cto" | "manager" | undefined;
  try {
    role = await getActingRole();
  } catch (error) {
    console.error("acting role unavailable", error);
  }

  return (
    <AppShell
      inbox={inbox}
      role={role}
      account={session ? { username: session.username, enterpriseName: session.enterpriseName, agentName: session.agent.name } : null}
      demoMode={access.mode === "demo"}
    >
      {children}
    </AppShell>
  );
}
