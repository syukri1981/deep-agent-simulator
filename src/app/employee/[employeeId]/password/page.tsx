import type { Metadata } from "next";
import { redirect } from "next/navigation";
import EmployeePasswordForm from "@/components/employee/EmployeePasswordForm";
import EmployeeDisabled from "@/components/employee/EmployeeDisabled";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { employeeWorkstationPath, parseEmployeeDestination } from "@/lib/employee/destination";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set your password" };

export default async function EmployeePasswordPage({
  params,
  searchParams,
}: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  if (!isEmployeeViewEnabled()) return <EmployeeDisabled />;
  const session = await getEmployeeSession();
  if (!session) redirect("/employee");
  const [{ employeeId }, query] = await Promise.all([params, searchParams]);
  if (employeeId !== session.employeeId) redirect("/employee");
  const returnTo = parseEmployeeDestination(query.returnTo);
  if (!session.mustChangePassword) redirect(employeeWorkstationPath(session.employeeId, returnTo));

  return (
    <main className="min-h-dvh bg-paper px-4 py-10 sm:grid sm:place-items-center sm:px-6">
      <section className="card mx-auto w-full max-w-md p-6 sm:p-8">
        <p className="eyebrow">RADOF-Ai · Employee view</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Set your permanent password</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
          Hi {session.fullName.split(" ")[0] ?? "there"} — your workspace operator set a one-time password for you.
          Choose a permanent one to continue to your workstation.
        </p>
        <EmployeePasswordForm returnTo={returnTo} />
      </section>
    </main>
  );
}
