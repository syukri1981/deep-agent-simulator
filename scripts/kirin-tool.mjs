/**
 * `kirin-tool` — the read-only operator CLI (PR D).
 *
 * It inspects the existing tool harness: which tools are registered and what policy says about
 * them, which requests are waiting for a human, one request's bounded projection, and one
 * request's event trail. It is an inspection adapter and nothing else:
 *
 *   - it never imports `submitToolRequest`, `submitApprovalDecision`, `decideToolRequest` or any
 *     adapter, notification delivery or write helper;
 *   - it never opens a socket, starts a listener or serves a protocol;
 *   - it never accepts a caller identity and never invents one;
 *   - it never writes a row, a file or an env value.
 *
 * Usage (through the app loader, because `@/` and `server-only` need it):
 *
 *   npm run kirin-tool -- health --json
 *   npm run kirin-tool -- tools list
 *   npm run kirin-tool -- requests list --limit 5
 *   npm run kirin-tool -- request show <requestId> --json
 *   npm run kirin-tool -- audit show <requestId>
 *
 * Exit codes: 0 ok, 2 usage, 3 not configured, 4 not found, 1 internal. `health` always exits 0.
 */

// Quiet dotenv before it loads, then load `.env` before any app module reads the environment.
// Nothing below ever prints an env value.
process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

const format = await import("@/lib/tooling/cli-format");

const argv = process.argv.slice(2);
const wantsJson = argv.includes("--json");

let exitCode = format.CLI_EXIT.internal;
let envelope;

let invocation = null;
try {
  invocation = format.parseCliArgs(argv);
} catch (error) {
  // Usage is decided before any app module is imported, so a bad invocation needs no database.
  envelope = format.failureEnvelope(
    null,
    "usage",
    error instanceof format.CliUsageError ? error.message : format.CLI_USAGE,
  );
  exitCode = format.CLI_EXIT.usage;
}

if (invocation) {
  try {
    const result = await run(invocation);
    envelope = result.envelope;
    exitCode = result.exitCode;
  } catch {
    // A fixed sentence only: no stack trace, no driver text, no provider body, no env value.
    envelope = format.failureEnvelope(invocation.command, "internal", format.CLI_INTERNAL_MESSAGE);
    exitCode = format.CLI_EXIT.internal;
  }
}

if (exitCode === format.CLI_EXIT.ok) {
  // Text and JSON print the same DTOs. Redaction happens once, when the DTO is built (free text is
  // redacted, a fingerprint is validated), so a second pass here would only mask the hash the
  // operator asked for.
  const lines = format.formatCliText(envelope.data);
  if (wantsJson) process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
  else process.stdout.write(`${lines.join("\n")}\n`);
} else if (wantsJson) {
  process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
} else {
  process.stdout.write(`error: ${envelope.error.code} — ${envelope.error.message}\n`);
}

process.exit(exitCode);

/* ------------------------------------------------------------------ commands */

async function run(invocation) {
  const flags = await import("@/lib/tooling/loop-contract");

  if (invocation.command === "health") {
    const telegramConfig = await import("@/lib/tooling/telegram-config");
    const telegram = telegramConfig.telegramHarnessConfig(process.env);
    const data = format.safeHealthDTO(flags.toolHarnessFlags(process.env), telegram);
    // `health` is a diagnostic: it always exits 0 so a script can read the booleans.
    return { envelope: format.successEnvelope("health", data), exitCode: format.CLI_EXIT.ok };
  }

  if (invocation.command === "tools list") {
    const harness = flags.toolHarnessFlags(process.env);
    if (!harness.harness) {
      return {
        envelope: format.failureEnvelope("tools list", "disabled", format.CLI_DISABLED_MESSAGE),
        exitCode: format.CLI_EXIT.notConfigured,
      };
    }
    const [{ listTools }, { decide }] = await Promise.all([
      import("@/lib/tooling/registry"),
      import("@/lib/tooling/policy"),
    ]);
    const data = listTools()
      .map((tool) => format.safeToolDTO(tool, decide(tool, { agentId: null, source: "system" }, {})))
      .sort((left, right) => left.name.localeCompare(right.name) || left.version - right.version);
    return { envelope: format.successEnvelope("tools list", data), exitCode: format.CLI_EXIT.ok };
  }

  if (invocation.command === "requests list") {
    const { listPendingApprovals } = await import("@/lib/tooling/approval-ingress");
    const pending = await listPendingApprovals(invocation.limit);
    const data = pending.map((row) => format.safeRequestListDTO(row));
    return { envelope: format.successEnvelope("requests list", data), exitCode: format.CLI_EXIT.ok };
  }

  if (invocation.command === "request show") {
    const { getToolRequest } = await import("@/lib/tooling/persistence");
    const row = await getToolRequest(invocation.requestId);
    if (!row) {
      return {
        envelope: format.failureEnvelope("request show", "not_found", format.CLI_NOT_FOUND_MESSAGE),
        exitCode: format.CLI_EXIT.notFound,
      };
    }
    return { envelope: format.successEnvelope("request show", format.safeRequestShowDTO(row)), exitCode: format.CLI_EXIT.ok };
  }

  if (invocation.command === "audit show") {
    const { getToolRequest, listToolExecutionEvents } = await import("@/lib/tooling/persistence");
    const row = await getToolRequest(invocation.requestId);
    if (!row) {
      return {
        envelope: format.failureEnvelope("audit show", "not_found", format.CLI_NOT_FOUND_MESSAGE),
        exitCode: format.CLI_EXIT.notFound,
      };
    }
    // `row` is used for existence only; the trail is read through the bounded projection, which
    // cannot reach an argument, a result or a token hash.
    const events = await listToolExecutionEvents(invocation.requestId, format.MAX_REQUEST_LIMIT);
    const data = events.map((event) => format.safeEventDTO(event));
    return { envelope: format.successEnvelope("audit show", data), exitCode: format.CLI_EXIT.ok };
  }

  return {
    envelope: format.failureEnvelope(null, "usage", format.CLI_USAGE),
    exitCode: format.CLI_EXIT.usage,
  };
}
