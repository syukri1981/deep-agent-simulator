import type { Metadata } from "next";
import { redirect } from "next/navigation";
import GuestGateForm from "@/components/tour/GuestGateForm";
import { getGuestVisitor } from "@/lib/auth/guest";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Guest tour access" };

export default async function TourGatePage() {
  if (await getGuestVisitor()) redirect("/tour");
  return (
    <main className="min-h-dvh bg-paper px-4 py-10 sm:grid sm:place-items-center sm:px-6">
      <section className="card mx-auto w-full max-w-md p-6 sm:p-8">
        <div className="grid size-12 place-items-center rounded-2xl bg-mint-400 font-display text-lg font-extrabold text-on-accent" aria-hidden="true">R</div>
        <p className="eyebrow mt-6">RADOF-Ai · Guest experience</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Welcome to the office tour</h1>
        <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
          The front desk registers every tour guest. Enter the same name and gender given at check-in, plus the six-character pass from the guard.
        </p>
        <GuestGateForm />
        <p className="mt-5 border-t border-line pt-4 text-[12px] leading-relaxed text-ink-3">
          If your visit has ended or the pass has expired, ask the front desk to check you in or issue a new pass.
        </p>
      </section>
    </main>
  );
}
