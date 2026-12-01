import type { Metadata } from "next";
import { redirect } from "next/navigation";
import EmployeeDisabled from "@/components/employee/EmployeeDisabled";
import EmployeeWorkstationView from "@/components/employee/EmployeeWorkstationView";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { getEmployeeDeskProjection } from "@/lib/employee/workstation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your workstation" };

export default async function EmployeeWorkstationPage({
  params,
}: {
  params: Promise<{ employeeId: string }>;
}) {
  if (!isEmployeeViewEnabled()) return <EmployeeDisabled />;
  // The URL must name the signed-in employee; anything else bounces to the gate.
  const session = await getEmployeeSession();
  if (!session) redirect("/employee");
  const { employeeId } = await params;
  if (employeeId !== session.employeeId) redirect("/employee");
  if (session.mustChangePassword) redirect(`/employee/${session.employeeId}/password`);

  const projection = await getEmployeeDeskProjection(session);
  if (!projection) redirect("/employee");

  return <EmployeeWorkstationView projection={projection} />;
}
