import type { Metadata } from "next";
import { FinanceConsole } from "@/components/finance/FinanceConsole";
import { getWorkspace } from "@/lib/data";
import { buildFinanceForecast } from "@/lib/forecast";
import { canWriteRevenue, financeAccess, financeLine, financeTotals } from "@/lib/finance";
import { getFinanceView } from "@/lib/finance-role";
import { actingBotFor } from "@/lib/project-policy";
import type { FinanceEntryDTO, RevenueEntryDTO } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Finance" };

/**
 * The money view. Which projects are visible depends on the simulated finance viewpoint:
 * the CEO/CFO/CTO see the portfolio rollup, a manager sees only the projects they lead or
 * staff. Every figure is derived in `src/lib/finance.ts` from stored budgets, the ledger
 * and the recorded sprints; the forecast is computed here from the recorded revenue and
 * cost ledgers by `src/lib/forecast.ts` (pure, with `today` passed in) and is labelled a
 * forecast everywhere it renders.
 */
export default async function FinancePage() {
  const [workspace, view] = await Promise.all([getWorkspace(), getFinanceView()]);
  const access = financeAccess(view);
  const managerBot = view === "manager" ? actingBotFor("manager", workspace.agents) : null;
  const actingName =
    (view === "manager" ? managerBot?.name : workspace.agents.find((agent) => (view === "ceo" ? agent.isOwner || agent.rank === "ceo" : agent.rank === view))?.name) ??
    "the workspace";

  const live = workspace.projects.filter((project) => !project.archivedAt);
  const visible =
    access.kind === "full"
      ? live
      : managerBot
        ? live.filter((project) => project.leadId === managerBot.id || project.memberIds.includes(managerBot.id))
        : [];

  const budgetByProject = new Map(workspace.budgets.map((budget) => [budget.projectId, budget]));
  const entriesByProject = new Map<number, FinanceEntryDTO[]>();
  for (const entry of workspace.financeEntries) {
    entriesByProject.set(entry.projectId, [...(entriesByProject.get(entry.projectId) ?? []), entry]);
  }

  const lines = visible
    .map((project) =>
      financeLine(
        project,
        { budget: budgetByProject.get(project.id) ?? null, entries: entriesByProject.get(project.id) ?? [] },
        workspace.agents.find((agent) => agent.id === project.leadId)?.name ?? "Unassigned",
      ),
    )
    .sort((a, b) => b.actualSpentMinor - a.actualSpentMinor || a.code.localeCompare(b.code));

  const totals = financeTotals(lines);
  const visibleIds = new Set(visible.map((project) => project.id));
  const entries = workspace.financeEntries.filter((entry) => visibleIds.has(entry.projectId)).slice(0, 25);
  const revenueEntries = workspace.revenueEntries.filter((entry) => visibleIds.has(entry.projectId)).slice(0, 25);
  const today = new Date().toISOString().slice(0, 10);
  // The forecast is scoped to exactly the projects this view may see — a manager's
  // forecast contains their own projects only, never the portfolio.
  const forecast = buildFinanceForecast({
    today,
    projects: visible.map((project) => ({ id: project.id })),
    revenueEntries: workspace.revenueEntries
      .filter((entry) => visibleIds.has(entry.projectId))
      .map((entry) => ({ projectId: entry.projectId, amountMinor: entry.amountMinor, date: entry.recognisedOn, stream: entry.stream })),
    costEntries: workspace.financeEntries
      .filter((entry) => visibleIds.has(entry.projectId))
      .map((entry) => ({ projectId: entry.projectId, amountMinor: entry.amountMinor, date: entry.incurredOn })),
  });

  return (
    <FinanceConsole
      view={view}
      canWrite={access.canWrite}
      scope={access.kind}
      actingName={actingName}
      projects={visible.map((project) => ({ id: project.id, code: project.code, name: project.name }))}
      budgets={workspace.budgets.filter((budget) => visibleIds.has(budget.projectId))}
      lines={lines}
      totals={totals}
      entries={entries}
      revenueEntries={revenueEntries}
      forecast={forecast}
      canWriteRevenue={canWriteRevenue(view)}
    />
  );
}
