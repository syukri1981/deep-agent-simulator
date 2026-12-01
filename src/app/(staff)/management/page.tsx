import type { Metadata } from "next";
import ManagementDashboard from "@/components/management/ManagementDashboard";
import { getActingRole } from "@/lib/acting-role";
import { getWorkspace } from "@/lib/data";
import { styleRollup } from "@/lib/management";
import { isManagementStyle, MANAGEMENT_STYLES, type ManagementStyleKey } from "@/lib/management-style";
import { todayUtc } from "@/lib/projects";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Management dashboard" };

/**
 * The management view of the portfolio: one visualisation per project management style,
 * plus a worked example for every style that no project is using yet.
 *
 * `?style=agile&project=12` deep-links from the project board so a manager lands on the
 * right chart without hunting for it.
 */
export default async function ManagementPage({
  searchParams,
}: {
  searchParams: Promise<{ style?: string; project?: string }>;
}) {
  const [workspace, role, params] = await Promise.all([getWorkspace(), getActingRole(), searchParams]);

  const active = workspace.projects.filter((project) => !project.archivedAt);
  // Default to the style that carries the most work, so the page opens on real data.
  const busiest = styleRollup(active).reduce(
    (best, rollup) => (rollup.count > best.count ? rollup : best),
    { style: MANAGEMENT_STYLES[0] as ManagementStyleKey, count: -1 },
  );
  const initialStyle: ManagementStyleKey = isManagementStyle(params?.style) ? params.style : busiest.style;

  const requested = Number(params?.project);
  const focusProjectId =
    Number.isInteger(requested) && workspace.projects.some((project) => project.id === requested) ? requested : null;

  return (
    <ManagementDashboard
      workspace={workspace}
      role={role}
      initialStyle={initialStyle}
      focusProjectId={focusProjectId}
      today={new Date(todayUtc()).toISOString().slice(0, 10)}
    />
  );
}
