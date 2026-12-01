import type { Metadata } from "next";
import { redirect } from "next/navigation";
import EmployeeGateForm from "@/components/employee/EmployeeGateForm";
import EmployeeDisabled from "@/components/employee/EmployeeDisabled";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Employee sign-in" };

export default async function EmployeePage() {
  if (!isEmployeeViewEnabled()) return <EmployeeDisabled />;
  const session = await getEmployeeSession();
  if (session) {
    redirect(session.mustChangePassword ? `/employee/${session.employeeId}/password` : `/employee/${session.employeeId}/workstation`);
  }

  return (
    <main className="min-h-dvh bg-paper px-4 py-10 sm:grid sm:place-items-center sm:px-6">
      <section className="card mx-auto w-full max-w-md p-6 sm:p-8">
        <p className="eyebrow">RADOF-Ai · Employee view</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Sign in to your workstation</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
          Use the workspace ID your operator gave you, the employee ID from your onboarding note, and your password.
          Your AI assistant is waiting beside your desk.
        </p>
        <EmployeeGateForm />
      </section>
    </main>
  );
}
