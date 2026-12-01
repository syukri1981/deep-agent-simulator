import type { Metadata } from "next";
import AgentsConsole from "@/components/agents/AgentsConsole";
import { getDressCodeDays, getWorkspace } from "@/lib/data";
import { getMasterPrompt } from "@/lib/chat-context";
import { getBotDirectives } from "@/lib/chat-sessions";
import { isAuthDisabled } from "@/lib/auth/session-rules";
import { getEmployeeAdminContext } from "@/lib/employee/workstation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Agent console" };

export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [workspace, sp, masterPrompt, dressCodeDays, directives, employeeAdmin] = await Promise.all([
    getWorkspace(),
    searchParams,
    getMasterPrompt(),
    getDressCodeDays(),
    getBotDirectives(),
    getEmployeeAdminContext(),
  ]);
  const agent = typeof sp.agent === "string" ? Number(sp.agent) : NaN;
  return <AgentsConsole
    workspace={workspace}
    masterPrompt={masterPrompt}
    dressCodeDays={dressCodeDays}
    directives={directives}
    demoMode={isAuthDisabled()}
    today={new Date().toISOString().slice(0, 10)}
    initialAgentId={Number.isInteger(agent) ? agent : undefined}
    employeeAccounts={employeeAdmin.accounts}
    canManageEmployees={employeeAdmin.canManage}
  />;
}
