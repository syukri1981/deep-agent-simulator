import type { Metadata } from "next";
import { redirect } from "next/navigation";
import TourView from "@/components/tour/TourView";
import { getGuestVisitor } from "@/lib/auth/guest";
import { guestGreeting } from "@/lib/guest-gate";
import { getGuestTourProjection } from "@/lib/tour-data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Virtual office tour" };

export default async function TourPage() {
  const visitor = await getGuestVisitor();
  if (!visitor) redirect("/tour/gate");
  const projection = await getGuestTourProjection();
  const greeting = guestGreeting(visitor.fullName, visitor.gender, new Date().getHours());
  return <TourView agents={projection.agents} layout={projection.layout} guestGreeting={greeting} />;
}
