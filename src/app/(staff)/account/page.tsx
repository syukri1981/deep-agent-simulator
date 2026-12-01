import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import AccountForm from "@/components/auth/AccountForm";
import WorkspaceIdCard from "@/components/auth/WorkspaceIdCard";
import { requireStaffAccess } from "@/lib/auth/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { getEmployeeAdminContext } from "@/lib/employee/workstation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Workspace account" };

export default async function AccountPage() {
  const access = await requireStaffAccess();
  if (access.mode === "demo") {
    return (
      <div className="mx-auto w-full max-w-[1050px] px-4 py-8 sm:px-8 lg:py-12">
        <PageHeader eyebrow="Unauthenticated demo" title="No workspace account is active">
          Demo mode is enabled by <code className="font-mono text-[12px]">AUTH_DISABLED=1</code> outside production. No staff session or user identity is created, so account-name, password-change and sign-out controls are unavailable.
        </PageHeader>
        <p className="mt-5 rounded-xl border border-clay-300 bg-clay-100 px-4 py-3 text-sm leading-relaxed text-clay-900">
          This shared-login app does not identify individual people even in normal mode. Turn off demo mode and sign in to manage the workspace credential.
        </p>
        <Link href="/" className="btn btn-primary mt-4">Return to the demo workspace</Link>
      </div>
    );
  }
  const session = access.session;
  const employeeAdmin = isEmployeeViewEnabled() ? await getEmployeeAdminContext() : null;
  const activeEmployees = employeeAdmin?.accounts.filter((row) => row.isActive).length ?? 0;
  return (
    <div className="mx-auto w-full max-w-[1050px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Workspace access" title="Account settings">
        This workspace uses one shared login. The session authenticates access to the workspace, not a distinct human; the owner-CEO link is re-checked against current database rows.
      </PageHeader>
      <div className="mt-5 rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink-2">
        Signed in as <strong className="text-ink">{session.username}</strong> · {session.agent.name}
      </div>
      <AccountForm enterpriseName={session.enterpriseName} />
      {employeeAdmin ? (
        <WorkspaceIdCard workspaceId={employeeAdmin.workspaceId} employeeCount={employeeAdmin.accounts.length} activeCount={activeEmployees} />
      ) : null}
    </div>
  );
}
