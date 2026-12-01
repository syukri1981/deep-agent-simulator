import Link from "next/link";

/** Shown on every employee route while EMPLOYEE_VIEW_ENABLED is off. Fails closed; no data. */
export default function EmployeeDisabled() {
  return (
    <main className="min-h-dvh bg-paper px-4 py-10 sm:grid sm:place-items-center sm:px-6">
      <section className="card mx-auto w-full max-w-md p-6 sm:p-8">
        <p className="eyebrow">RADOF-Ai · Employee view</p>
        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight">Employee view is not enabled</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
          Your workspace has not turned on the employee view. Ask the workspace operator to set{" "}
          <code className="font-mono text-[12px]">EMPLOYEE_VIEW_ENABLED=1</code> and restart, then try again.
        </p>
        <Link href="/login" className="btn btn-outline mt-5 w-full justify-center">Workspace sign-in</Link>
      </section>
    </main>
  );
}
