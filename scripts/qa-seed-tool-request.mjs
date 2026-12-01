/**
 * QA seeder for TC-TOOL-APPROVAL-001 (step 1B) and TC-TOOL-APPROVAL-002 (Telegram).
 *
 * Creates ONE pending `files.create` request and its approval challenge, so the human gate can be
 * exercised end to end without a provider key. It is a manual test helper, not part of the test
 * suite: it writes to whatever database `.env` points at.
 *
 * Run it through the app loader. Plain `node scripts/qa-seed-tool-request.mjs` cannot work:
 * `@/` is a TypeScript path alias that only the app (or this loader) resolves, and `@/db` pulls in
 * `server-only`, which needs the `react-server` condition.
 *
 *   npm run qa:seed-tool-request                      # email challenge (TC-001)
 *   $env:QA_DELIVERY = "telegram"; npm run qa:seed-tool-request   # Telegram challenge (TC-002)
 *
 * or, equivalently:
 *
 *   node --conditions=react-server --import ./tests/support/register-app-loader.mjs \
 *        ./scripts/qa-seed-tool-request.mjs
 *
 * Configuration comes from `.env` (the same file the app reads) or the shell:
 *   TOOL_HARNESS_ENABLED=1   TOOL_FILES_ENABLED=1   TOOLSPACE_ROOT=<dedicated dir>
 *   APPROVAL_TOKEN_SECRET=<32+ random characters>
 *   QA_DELIVERY=email|telegram|both   (default: email)
 *
 * email/both also need TOOL_APPROVER_EMAILS. telegram/both also need AI_TOOL_CALLS_ENABLED=1,
 * TELEGRAM_ENABLED=1, TELEGRAM_BOT_TOKEN, a 32+ character TELEGRAM_WEBHOOK_SECRET and
 * TOOL_APPROVER_TELEGRAM_IDS (numeric ids).
 *
 * Requires Node 22.15+ because the loader uses `module.registerHooks`.
 */

// Quiet dotenv before it loads, then load `.env` before any app module reads the environment.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

const deliveryMode = (process.env.QA_DELIVERY ?? "email").trim().toLowerCase();
if (!["email", "telegram", "both"].includes(deliveryMode)) {
  console.error("qa-seed-tool-request: QA_DELIVERY must be one of email, telegram or both.");
  process.exit(1);
}
const usesEmail = deliveryMode === "email" || deliveryMode === "both";
const usesTelegram = deliveryMode === "telegram" || deliveryMode === "both";

const required = ["TOOLSPACE_ROOT", "APPROVAL_TOKEN_SECRET"];
if (usesEmail) required.push("TOOL_APPROVER_EMAILS");
if (usesTelegram) required.push("TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "TOOL_APPROVER_TELEGRAM_IDS");

const flags = [
  ["TOOL_HARNESS_ENABLED", "1"],
  ["TOOL_FILES_ENABLED", "1"],
];
if (usesTelegram) flags.push(["AI_TOOL_CALLS_ENABLED", "1"], ["TELEGRAM_ENABLED", "1"]);

const missing = required.filter((name) => !process.env[name]?.trim());
const wrongFlags = flags.filter(([name, value]) => process.env[name] !== value);
const weakSecret = usesTelegram && (process.env.TELEGRAM_WEBHOOK_SECRET?.length ?? 0) < 32;

if (missing.length || wrongFlags.length || weakSecret) {
  console.error(
    [
      `qa-seed-tool-request: not configured for QA_DELIVERY=${deliveryMode}. Set these in .env ` +
        "(or the shell) and retry:",
      ...missing.map((name) => `  - ${name}`),
      ...wrongFlags.map(([name, value]) => `  - ${name}=${value}`),
      ...(weakSecret ? ["  - TELEGRAM_WEBHOOK_SECRET must be at least 32 characters"] : []),
      "",
      "TOOLSPACE_ROOT must be a dedicated directory, never the repository.",
    ].join("\n"),
  );
  process.exit(1);
}

const path = await import("node:path");
const { mkdir } = await import("node:fs/promises");
const { and, asc, eq, ne } = await import("drizzle-orm");
const { db } = await import("@/db");
const s = await import("@/db/schema");
const { submitToolRequest } = await import("@/lib/tooling/orchestrator");
const { getToolRequest } = await import("@/lib/tooling/persistence");
const { deliverToolApprovalChallenge } = await import("@/lib/tooling/approval-delivery");
const { deliverToolApprovalTelegram } = await import("@/lib/tooling/telegram-delivery");

const root = path.resolve(process.env.TOOLSPACE_ROOT);
await mkdir(path.join(root, "qa"), { recursive: true });

// The approver is the owner-CEO behind the shared account, and a requester may never approve its
// own request (403). Pick the first active bot that is NOT that operator.
const [operator] = await db
  .select({ agentId: s.authUsers.agentId })
  .from(s.authUsers)
  .where(eq(s.authUsers.isOperator, true))
  .limit(1);

const conditions = [eq(s.agents.isRetired, false)];
if (operator?.agentId) conditions.push(ne(s.agents.id, operator.agentId));

const [agent] = await db
  .select({ id: s.agents.id, name: s.agents.name, rank: s.agents.rank })
  .from(s.agents)
  .where(and(...conditions))
  .orderBy(asc(s.agents.id))
  .limit(1);

if (!agent) {
  console.error(
    operator?.agentId
      ? "qa-seed-tool-request: the only active bot is the approver, and a requester cannot approve " +
        "its own request. Create a second bot on /agents, then retry."
      : "qa-seed-tool-request: no active agent. Run `npm run db:migrate`, open the app once so the " +
        "roster seeds, then retry.",
  );
  process.exit(1);
}

const result = await submitToolRequest({
  toolName: "files.create",
  toolVersion: 1,
  arguments: { path: "qa/lifecycle.txt", content: "lifecycle test\n" },
  principal: { agentId: agent.id, source: "ai" },
  source: "ai",
  idempotencyKey: `qa-lifecycle-${Date.now()}`,
});
if (!result.ok) {
  console.error(`qa-seed-tool-request: ${result.error}`);
  process.exit(1);
}

const row = await getToolRequest(result.data.requestId);

// A pending row without a challenge cannot be decided, so issue it here.
// Delivery is best-effort: with SMTP off, email stores both hashes and reports sent=false.
const emailDelivery = usesEmail
  ? await deliverToolApprovalChallenge({
      requestId: row.requestId,
      toolName: row.toolName,
      toolVersion: row.toolVersion,
      principalNameSnapshot: row.principalNameSnapshot,
      argumentsHash: row.argumentsHash,
      createdAt: row.createdAt,
    })
  : null;

// Re-read so a Telegram-only challenge inherits the email window when both are used.
const current = await getToolRequest(row.requestId);
const telegramDelivery = usesTelegram
  ? await deliverToolApprovalTelegram({
      requestId: current.requestId,
      toolName: current.toolName,
      toolVersion: current.toolVersion,
      principalNameSnapshot: current.principalNameSnapshot,
      argumentsHash: current.argumentsHash,
      createdAt: current.createdAt,
      approvalExpiresAt: current.approvalExpiresAt,
    })
  : null;

const output = {
  requestId: current.requestId,
  status: current.status,
  agent: agent.name,
  argumentsHash: current.argumentsHash,
};
if (emailDelivery) output.delivery = emailDelivery;
if (telegramDelivery) output.telegramDelivery = telegramDelivery;
console.log(JSON.stringify(output));
process.exit(0);
