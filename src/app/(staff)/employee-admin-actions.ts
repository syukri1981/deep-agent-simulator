"use server";

import { revalidatePath } from "next/cache";
import {
  registerEmployee,
  resetEmployeePassword,
  setEmployeeActive,
  type RegisterEmployeeInput,
} from "@/lib/employee/workstation";

export interface RegisterEmployeeActionResult {
  ok: boolean;
  error?: string;
  /** One-time credentials; shown exactly once in the browser, never persisted client-side. */
  credentials?: { employeeId: string; initialPassword: string; fullName: string; botName: string };
}

export interface ResetEmployeePasswordActionResult {
  ok: boolean;
  error?: string;
  credentials?: { employeeId: string; initialPassword: string; fullName: string };
}

/** Staff console: bind a human employee to a bot and mint one-time credentials (owner-CEO only). */
export async function registerEmployeeAction(input: RegisterEmployeeInput): Promise<RegisterEmployeeActionResult> {
  const result = await registerEmployee(input);
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/agents");
  revalidatePath("/account");
  return {
    ok: true,
    credentials: {
      employeeId: result.employeeId,
      initialPassword: result.initialPassword,
      fullName: result.fullName,
      botName: result.botName,
    },
  };
}

/** Staff console: rotate the one-time password and revoke every live employee session. */
export async function resetEmployeePasswordAction(accountId: number): Promise<ResetEmployeePasswordActionResult> {
  const result = await resetEmployeePassword(accountId);
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/agents");
  revalidatePath("/account");
  return {
    ok: true,
    credentials: {
      employeeId: result.employeeId,
      initialPassword: result.initialPassword,
      fullName: result.fullName,
    },
  };
}

/** Staff console: deactivate (revokes sessions atomically) or reactivate an employee account. */
export async function setEmployeeActiveAction(accountId: number, active: boolean): Promise<{ ok: boolean; error?: string }> {
  const result = await setEmployeeActive(accountId, Boolean(active));
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/agents");
  revalidatePath("/account");
  return { ok: true };
}
