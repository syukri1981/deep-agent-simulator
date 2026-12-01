/**
 * Read-only evidence printer for TC-TOOL-APPROVAL-001 (console/email) and TC-TOOL-APPROVAL-002
 * (Telegram).
 *
 * Prints, as JSON, everything the test cases ask you to assert about one tool request: the request
 * row, its single decision row, the ordered event trail, the recent Telegram update claims, the
 * notification records that carry the request id, and the artifact the tool wrote (length and
 * SHA-256) when `TOOLSPACE_ROOT` is set. It exists so the cases can be executed on Windows without
 * the `sqlite3` CLI; the SQL in the documents stays the reference. It never writes anything.
 *
 * Run it through the app loader (same reason as the seeder: `@/` and `server-only`).
 *
 *   $env:QA_REQUEST_ID = "<uuid>"; npm run qa:show-tool-request   # one request
 *   npm run qa:show-tool-request                                   # the most recent request
 *
 * `checks` holds the boolean oracles the test cases ask for. `artifactMatchesFingerprint` is only
 * computed for the cases' own `files.create qa/lifecycle.txt` request, otherwise it is null.
 */

// Quiet dotenv before it loads, then load `.env` before any app module reads the environment.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

const path = await import("node:path");
const { readFile } = await import("node:fs/promises");
const { createHash } = await import("node:crypto");
const { asc, desc, eq, like } = await import("drizzle-orm");
const { db } = await import("@/db");
const s = await import("@/db/schema");

const EXPECTED_ARGUMENTS_HASH = "a9af8d751673c8ad08a221cfef75ba39d5920ce1d7d01988bbfd49048575e17a";
const EXPECTED_FILE_BYTES = 15;
const EXPECTED_FILE_SHA256 = "b688d97e7cdf85c0d9d1aaacc5b6e27dfff1e598cf1be8523aed7ccea175f7fd";
const EXPECTED_ARTIFACT_PATH = "qa/lifecycle.txt";

const requested = (process.env.QA_REQUEST_ID ?? "").trim();
let row;
if (requested) {
  [row] = await db
    .select()
    .from(s.toolExecutionRequests)
    .where(eq(s.toolExecutionRequests.requestId, requested))
    .limit(1);
  if (!row) {
    console.error(`qa-show-tool-request: no tool request with request_id=${requested}`);
    process.exit(1);
  }
} else {
  [row] = await db
    .select()
    .from(s.toolExecutionRequests)
    .orderBy(desc(s.toolExecutionRequests.id))
    .limit(1);
  if (!row) {
    console.error("qa-show-tool-request: no tool request yet. Run `npm run qa:seed-tool-request` first.");
    process.exit(1);
  }
}

const approvals = await db
  .select({
    decision: s.toolApprovals.decision,
    approver: s.toolApprovals.approverNameSnapshot,
    channelEvidence: s.toolApprovals.channelEvidence,
    argumentsHashAtDecision: s.toolApprovals.argumentsHashAtDecision,
    decidedAt: s.toolApprovals.decidedAt,
    expiresAt: s.toolApprovals.expiresAt,
  })
  .from(s.toolApprovals)
  .where(eq(s.toolApprovals.requestId, row.requestId));

const events = await db
  .select({
    seq: s.toolExecutionEvents.id,
    from: s.toolExecutionEvents.fromStatus,
    to: s.toolExecutionEvents.toStatus,
    summary: s.toolExecutionEvents.summary,
  })
  .from(s.toolExecutionEvents)
  .where(eq(s.toolExecutionEvents.requestId, row.requestId))
  .orderBy(asc(s.toolExecutionEvents.id));

// The claims table has no request id on purpose (the reference is only ever stored hashed), so the
// most recent claims are listed and the reader matches them to the press by time and outcome.
const telegramUpdates = await db
  .select({
    updateId: s.toolTelegramUpdates.updateId,
    userId: s.toolTelegramUpdates.userId,
    chatId: s.toolTelegramUpdates.chatId,
    callbackQueryId: s.toolTelegramUpdates.callbackQueryId,
    outcome: s.toolTelegramUpdates.outcome,
    createdAt: s.toolTelegramUpdates.createdAt,
  })
  .from(s.toolTelegramUpdates)
  .orderBy(desc(s.toolTelegramUpdates.createdAt), desc(s.toolTelegramUpdates.updateId))
  .limit(5);

const notifications = await db
  .select({
    channel: s.notificationLog.channel,
    recipient: s.notificationLog.recipient,
    category: s.notificationLog.category,
    status: s.notificationLog.status,
    dedupeKey: s.notificationLog.dedupeKey,
    error: s.notificationLog.error,
  })
  .from(s.notificationLog)
  .where(like(s.notificationLog.dedupeKey, `%${row.requestId}%`))
  .orderBy(asc(s.notificationLog.id));

// "The case's request" is identified by tool and path; the hash is then one of the oracles.
const isCaseRequest =
  row.toolName === "files.create" && row.argumentsJson?.path === EXPECTED_ARTIFACT_PATH;
const approval = approvals[0] ?? null;

// The artifact: read-only, and only ever inside TOOLSPACE_ROOT, through the same containment rule
// the files tool applies (no traversal, no absolute path). While the case's request is still
// pending there is no result path yet, so the expected path is probed to prove nothing ran.
let artifact = { path: null, checked: false, reason: "The request has no result path yet." };
const resultPath = typeof row.resultJson?.path === "string" ? row.resultJson.path : null;
const probePath = resultPath ?? (isCaseRequest ? EXPECTED_ARTIFACT_PATH : null);
if (probePath) {
  const root = (process.env.TOOLSPACE_ROOT ?? "").trim();
  if (!root) {
    artifact = { path: probePath, checked: false, reason: "TOOLSPACE_ROOT is not set." };
  } else {
    const rootAbs = path.resolve(root);
    const fileAbs = path.resolve(rootAbs, probePath);
    if (fileAbs !== rootAbs && !fileAbs.startsWith(rootAbs + path.sep)) {
      artifact = { path: probePath, checked: false, reason: "The result path escapes TOOLSPACE_ROOT." };
    } else {
      try {
        const bytes = await readFile(fileAbs);
        artifact = {
          path: probePath,
          checked: true,
          exists: true,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      } catch {
        artifact = { path: probePath, checked: true, exists: false };
      }
    }
  }
}

const output = {
  request: {
    requestId: row.requestId,
    tool: `${row.toolName} v${row.toolVersion}`,
    status: row.status,
    requester: row.principalNameSnapshot,
    argumentsHash: row.argumentsHash,
    result: row.resultJson,
    errorCategory: row.errorCategory,
    approvalChannel: row.approvalChannel,
    telegramChallengeIssued: row.telegramCallbackRefHash !== null,
    approvalExpiresAt: row.approvalExpiresAt,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  },
  approval,
  events,
  telegramUpdates,
  notifications,
  artifact,
  checks: {
    pending: row.status === "awaiting_approval",
    terminal: ["succeeded", "failed", "rejected", "expired"].includes(row.status),
    eventCount: events.length,
    approvalRowCount: approvals.length,
    argumentsHashMatchesCase: isCaseRequest ? row.argumentsHash === EXPECTED_ARGUMENTS_HASH : null,
    argumentsHashUnchangedAtDecision:
      approval ? approval.argumentsHashAtDecision === row.argumentsHash : null,
    decisionCameThroughTelegram:
      approval?.channelEvidence?.source === "telegram" ? true : approval ? false : null,
    recentAppliedTelegramPresses: telegramUpdates.filter((u) => u.outcome === "applied").length,
    artifactExists: artifact.checked ? artifact.exists : null,
    artifactMatchesFingerprint:
      isCaseRequest && artifact.checked && artifact.exists
        ? artifact.bytes === EXPECTED_FILE_BYTES && artifact.sha256 === EXPECTED_FILE_SHA256
        : null,
  },
};
console.log(JSON.stringify(output, null, 2));
process.exit(0);
