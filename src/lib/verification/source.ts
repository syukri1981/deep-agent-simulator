/**
 * `source.ts` — the `VerificationSource` port, in RADOF's vocabulary.
 *
 * It knows the word "snapshot", not the word "rasq". The zod schema below is
 * the contract shape v1: whatever the adapter returns is validated against it
 * before anything is persisted, so a contract drift rejects the whole snapshot.
 */

import { z } from "zod";
import type {
  Coverage,
  StatusCounts,
  Truncated,
  VerificationExecutor,
  VerificationRun,
  VerificationSnapshot,
  VerificationSourceRef,
  VerificationTarget,
} from "./types";

/** The port: one operation, pull one target's latest evidence snapshot. */
export interface VerificationSource {
  fetchSnapshot(target: VerificationTarget): Promise<VerificationSnapshot>;
}

/** The contract shape v1 (verbatim from the plan, §6.1). */
export const StatusCountsSchema = z.object({
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  warning: z.number().int().nonnegative(),
  needsReview: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  error: z.number().int().nonnegative(),
});

export const VerificationRunSchema = z.object({
  ref: z.string().min(1),
  workflowRef: z.string().min(1),
  executor: z.enum(["playwright", "dry_run", "desktop_robotjs", "desktop_mock"]),
  statusCounts: StatusCountsSchema,
  startedAt: z.string().min(1),
  finishedAt: z.string().min(1),
});

export const CoverageSchema = z.object({
  requirementDocs: z.number().int().nonnegative(),
  requirements: z.number().int().nonnegative(),
  cases: z.number().int().nonnegative(),
  casesTraced: z.number().int().nonnegative(),
  workflows: z.number().int().nonnegative(),
  workflowsRun: z.number().int().nonnegative(),
});

export const VerificationTargetSchema = z.object({
  ref: z.string().min(1),
  name: z.string().min(1),
  surface: z.string().min(1),
});

export const VerificationSourceRefSchema = z.object({
  system: z.literal("rasq-ai"),
  version: z.string().min(1),
  baseRef: z.string().min(1),
});

export const TruncatedSchema = z.object({
  workflows: z.boolean(),
  runs: z.boolean(),
  runsOmitted: z.number().int().nonnegative(),
});

export const VerificationSnapshotSchema = z.object({
  contractVersion: z.literal("radof-verification.v1"),
  fetchedAt: z.string().datetime({ offset: true }),
  source: VerificationSourceRefSchema,
  target: VerificationTargetSchema,
  coverage: CoverageSchema,
  runs: z.array(VerificationRunSchema),
  truncated: TruncatedSchema,
});

export type VerificationSnapshotInput = z.infer<typeof VerificationSnapshotSchema>;

/** Validates a whole snapshot against the contract. Throws on mismatch — the
 *  caller decides what a rejected contract means (see `ingest.ts`). */
export function parseVerificationSnapshot(input: unknown): VerificationSnapshot {
  return VerificationSnapshotSchema.parse(input) as VerificationSnapshot;
}
