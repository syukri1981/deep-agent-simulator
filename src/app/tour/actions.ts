"use server";

import { redirect } from "next/navigation";
import { GUEST_GATE_FAILURE_MESSAGE } from "@/lib/guest-gate";
import { verifyGuestAdmission } from "@/lib/auth/guest";

/** Public gateway action: it can only create a guest grant, never a staff session. */
export async function guestGatewayAction(_previousState: { error: string | null }, formData: FormData): Promise<{ error: string | null }> {
  try {
    const result = await verifyGuestAdmission({
      name: formData.get("name"),
      gender: formData.get("gender"),
      accessCode: formData.get("accessCode"),
    });
    if (!result.ok) return { error: GUEST_GATE_FAILURE_MESSAGE };
  } catch {
    return { error: GUEST_GATE_FAILURE_MESSAGE };
  }
  redirect("/tour");
}
