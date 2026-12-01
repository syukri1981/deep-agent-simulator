/**
 * `ingest.ts` — fetch → validate → persist in one transaction → project verdict.
 *
 * One pull = one append-only snapshot row plus its child run rows. Never a
 * partial write, never an UPDATE on an existing snapshot.
 */

import { db } from "@/db";
import * as s from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { RasqTransportError } from "./rasq-client";
import { parseVerificationSnapshot } from "./source";
import { projectVerdict, VERDICT_METHOD, type VerificationVerdict } from "./verdict";
import type { VerificationSnapshot, VerificationTarget } from "./types";

export interface VerificationLink {
  id: number;
  projectId: number;
  targetRef: string;
  targetName: string;
  surface: string;
}

export interface PullActor {
  actorId: number | null;
  actorName: string;
}

export interface PullResult {
  snapshot: VerificationSnapshot;
  verdict: VerificationVerdict;
  previousVerdict: VerificationVerdict | null;
  snapshotId: number;
  truncated: boolean;
  digest: string;
}

export class PullFailure extends Error {
  readonly kind: "unreachable" | "timeout" | "bad-contract";
  constructor(kind: "unreachable" | "timeout" | "bad-contract", detail: string) {
    super(detail);
    this.kind = kind;
  }
}

/** Canonical, key-ordered JSON so the same payload always hashes the same. */
function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return (
      "{" +
      keys
        .map((key) => `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key])}`)
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function runVerdictKey(counts: { passed: number; failed: number; warning: number; needsReview: number; skipped: number; error: number }): string {
  if (counts.error > 0) return "error";
  if (counts.failed > 0) return "failed";
  if (counts.needsReview > 0) return "needsReview";
  if (counts.warning > 0) return "warning";
  if (counts.passed > 0) return "passed";
  return "skipped";
}

/**
 * Pull one target's evidence through the port, validate the whole contract,
 * and persist snapshot + child runs in one transaction.
 *
 * Throws `PullFailure` on transport or contract failure — nothing is persisted,
 * so a drifted contract can never leave a half-parsed snapshot behind.
 */
export async function ingestVerificationEvidence(input: {
  source: { fetchSnapshot(target: VerificationTarget): Promise<VerificationSnapshot> };
  link: VerificationLink;
  actor: PullActor;
  phaseUpdatedAt: string | null;
  staleAfterHours: number;
}): Promise<PullResult> {
  const { source, link, actor, phaseUpdatedAt, staleAfterHours } = input;
  const target: VerificationTarget = { ref: link.targetRef, name: link.targetName, surface: link.surface };

  let snapshot: VerificationSnapshot;
  try {
    const fetched = await source.fetchSnapshot(target);
    snapshot = parseVerificationSnapshot(fetched);
  } catch (error) {
    if (error instanceof PullFailure) throw error;
    if (error instanceof RasqTransportError) throw new PullFailure(error.kind, error.message);
    if (error instanceof Error && error.name === "ZodError") {
      const issues = (error as any).issues ?? [];
      const path = issues[0]?.path?.join(".") ?? "payload";
      const message = issues[0]?.message ?? "contract mismatch";
      throw new PullFailure("bad-contract", `The evidence contract did not match at "${path}": ${message}.`);
    }
    throw new PullFailure("unreachable", error instanceof Error ? error.message : "RASQ-Ai could not be reached.");
  }

  const digest = await sha256Hex(canonicalize(snapshot));
  const truncated = Boolean(snapshot.truncated.workflows || snapshot.truncated.runs);

  const verdict = projectVerdict(
    snapshot.runs.map((run) => ({
      executor: run.executor,
      statusCounts: run.statusCounts,
    })),
    truncated,
    { phaseUpdatedAt, fetchedAt: snapshot.fetchedAt, staleAfterHours },
  );

  const { previousVerdict, snapshotId } = await db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ verdict: s.verificationSnapshots.verdict })
      .from(s.verificationSnapshots)
      .where(eq(s.verificationSnapshots.linkId, link.id))
      .orderBy(desc(s.verificationSnapshots.fetchedAt), desc(s.verificationSnapshots.id))
      .limit(1);
    const [row] = await tx
      .insert(s.verificationSnapshots)
      .values({
        linkId: link.id,
        fetchedAt: new Date(snapshot.fetchedAt),
        contractVersion: snapshot.contractVersion,
        sourceVersion: snapshot.source.version,
        targetRef: snapshot.target.ref,
        targetName: snapshot.target.name,
        targetSurface: snapshot.target.surface,
        coverageJson: snapshot.coverage,
        truncatedJson: snapshot.truncated,
        runsOmitted: snapshot.truncated.runsOmitted,
        verdict,
        verdictMethod: VERDICT_METHOD,
        evidenceDigest: digest,
        actorId: actor.actorId,
        actorName: actor.actorName,
      })
      .returning({ id: s.verificationSnapshots.id });
    await tx.insert(s.verificationSnapshotRuns).values(
      snapshot.runs.map((run) => ({
        snapshotId: row.id,
        runRef: run.ref,
        workflowRef: run.workflowRef,
        executor: run.executor,
        runVerdict: runVerdictKey(run.statusCounts),
        statusCountsJson: run.statusCounts,
        startedAt: run.startedAt.length > 0 ? new Date(run.startedAt) : null,
        finishedAt: run.finishedAt.length > 0 ? new Date(run.finishedAt) : null,
      })),
    );
    return { previousVerdict: (previous?.verdict ?? null) as VerificationVerdict | null, snapshotId: row.id };
  });

  return { snapshot, verdict, previousVerdict, snapshotId: Number(snapshotId), truncated, digest };
}
