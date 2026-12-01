import type { Metadata } from "next";
import { redirect } from "next/navigation";
import EmployeeDisabled from "@/components/employee/EmployeeDisabled";
import SmartWorkstationFloorplanEditor from "@/components/employee/SmartWorkstationFloorplanEditor";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { getEmployeeSession } from "@/lib/employee/session";
import { getEmployeeDeskProjection } from "@/lib/employee/workstation";
import { getSmartWorkstationData } from "@/lib/employee/smart-workstation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Smart workstation floorplan" };

export default async function SmartWorkstationFloorplanPage() {
  if (!isEmployeeViewEnabled()) return <EmployeeDisabled />;
  const session = await getEmployeeSession();
  if (!session) redirect("/smart-workstation");
  if (session.mustChangePassword) redirect(`/employee/${session.employeeId}/password?returnTo=smart-workstation`);

  const [projection, data] = await Promise.all([
    getEmployeeDeskProjection(session),
    getSmartWorkstationData(session),
  ]);
  if (!projection) redirect("/smart-workstation");
  return <SmartWorkstationFloorplanEditor projection={projection} data={data} />;
}
