/**
 * QA probe for the Phase 1B constrained DeepAgents sidecar.
 *
 * It makes one authenticated no-op call and prints a bounded JSON result. It never
 * prints keys, authorization headers, signatures, or payload text.
 *
 * Requires:
 *   DEEPAGENT_SIDECAR_ENABLED=true
 *   DEEPAGENT_SIDECAR_URL=http://127.0.0.1:<port>   (or the compose service origin)
 *   DEEPAGENT_SIDECAR_AUTH_KEYRING=k1:<base64url 32+ bytes>
 *   DEEPAGENT_SIDECAR_AUTH_ACTIVE_KEY_ID=k1
 *
 * Run through the app loader:
 *   npm run qa:sidecar-probe
 */

process.env.DOTENV_CONFIG_QUIET ??= "true";
await import("dotenv/config");

const { loadSidecarClientConfig } = await import("@/lib/tooling/sidecar/flags");
const { checkSidecarHealth, checkSidecarReady, runSidecarNoop, SidecarError } = await import(
  "@/lib/tooling/sidecar/client"
);

const config = loadSidecarClientConfig();
if (!config.ok) {
  console.error(`qa-sidecar-probe: ${config.message} Set the required sidecar environment.`);
  process.exit(1);
}

const started = Date.now();
try {
  const health = await checkSidecarHealth({ agentId: 0 });
  const ready = await checkSidecarReady({ agentId: 0 });
  const result = await runSidecarNoop({
    agentId: 0,
    payload: { message: "phase1b-qa-probe", attributes: [{ key: "probe", value: "noop" }] },
  });
  console.log(
    JSON.stringify(
      {
        ok: true,
        contractVersion: health.contractVersion,
        serviceVersion: health.serviceVersion,
        health: health.status,
        ready: ready.status,
        operation: result.operation,
        status: result.status,
        requestId: result.requestId,
        traceId: result.traceId,
        principal: result.principal,
        payloadSha256: result.result.payloadSha256,
        idempotencyKeyHash: result.idempotency.keyHash,
        latencyMs: Date.now() - started,
      },
      null,
      2,
    ),
  );
} catch (error) {
  const code = error instanceof SidecarError ? error.code : "unexpected_error";
  const status = error instanceof SidecarError ? error.httpStatus : null;
  console.error(JSON.stringify({ ok: false, errorCode: code, httpStatus: status }));
  process.exit(1);
}