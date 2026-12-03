import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { modelPricing } from "@/db/schema";
import type { db as database } from "@/db";
import { isExpired } from "../gates/ledger";

/**
 * Staff-pricing lookup for cost estimation (plan §6 WP-E2, D-E5).
 *
 * Expiry reuses `isExpired` from the gate ledger rather than re-deriving the rule:
 * `effectiveTo === null` means "never expires" (returns false), and an expiry equal
 * to `nowMs` is already expired — the same inclusive boundary the gate ledgers use.
 */

type DbLike = Pick<typeof database, "select">;

export type PricingLookup =
  | {
      status: "active";
      pricing: {
        id: number;
        inputPerMillionMinor: number;
        outputPerMillionMinor: number;
        currency: string;
      };
    }
  | { status: "absent" }
  | { status: "expired" }
  | { status: "not_yet_active" };

/**
 * Latest-started pricing row that is applicable at `nowMs`. "absent" = the model has
 * no pricing rows at all; "expired" = rows exist but all have ended; "not_yet_active"
 * = every row starts in the future. All three non-active statuses mean `unknown`.
 */
export async function findApplicablePricing(
  db: DbLike,
  provider: string,
  modelId: string,
  nowMs: number,
): Promise<PricingLookup> {
  const rows = await db
    .select({
      id: modelPricing.id,
      inputPerMillionMinor: modelPricing.inputPerMillionMinor,
      outputPerMillionMinor: modelPricing.outputPerMillionMinor,
      currency: modelPricing.currency,
      effectiveFrom: modelPricing.effectiveFrom,
      effectiveTo: modelPricing.effectiveTo,
    })
    .from(modelPricing)
    .where(and(eq(modelPricing.provider, provider), eq(modelPricing.modelId, modelId)))
    .orderBy(desc(modelPricing.effectiveFrom), desc(modelPricing.id));
  if (rows.length === 0) return { status: "absent" };
  const active = rows.find(
    (row) => row.effectiveFrom.getTime() <= nowMs && !isExpired(row.effectiveTo, nowMs),
  );
  if (active) {
    return {
      status: "active",
      pricing: {
        id: active.id,
        inputPerMillionMinor: active.inputPerMillionMinor,
        outputPerMillionMinor: active.outputPerMillionMinor,
        currency: active.currency,
      },
    };
  }
  const anyStarted = rows.some((row) => row.effectiveFrom.getTime() <= nowMs);
  return { status: anyStarted ? "expired" : "not_yet_active" };
}
