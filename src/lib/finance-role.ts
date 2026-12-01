/**
 * The simulated finance viewpoint, persisted in a cookie exactly like the project board's
 * `radof-project-role`. It decides what `/finance` shows and whether the budget and ledger
 * forms are available; the server re-reads it for every write.
 *
 * This is a *simulation* control, not authentication. Staff pages and writes separately
 * require a revocable session; do not treat this cookie as an identity check for anything real.
 */
import { cookies } from "next/headers";
import { FINANCE_VIEW_COOKIE, isFinanceView } from "./finance";
import type { FinanceView } from "./types";

const ONE_YEAR = 60 * 60 * 24 * 365;

/** CEO by default, because the workspace owner is the operator in a fresh workspace. */
export const DEFAULT_FINANCE_VIEW: FinanceView = "ceo";

export async function getFinanceView(): Promise<FinanceView> {
  const jar = await cookies();
  const value = jar.get(FINANCE_VIEW_COOKIE)?.value;
  return isFinanceView(value) ? value : DEFAULT_FINANCE_VIEW;
}

/** Only callable from a server action or route handler. */
export async function saveFinanceView(view: FinanceView): Promise<void> {
  const jar = await cookies();
  jar.set(FINANCE_VIEW_COOKIE, view, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: ONE_YEAR,
    secure: process.env.NODE_ENV === "production",
  });
}
