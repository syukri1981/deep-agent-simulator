import "server-only";

const MAX_LOG_CHARS = 4096;

/** Bounded control-plane correlation log. Never pass secrets, bodies, or payloads. */
export function logSidecarClient(event: string, fields: Record<string, unknown>): void {
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level: "info",
    event,
    service: "ratih-control-plane",
    ...fields,
  };
  let line = JSON.stringify(record);
  if (line.length > MAX_LOG_CHARS) {
    const minimal: Record<string, unknown> = { ts: record.ts, level: "info", event, truncated: true };
    for (const key of ["requestId", "traceId", "errorCode"]) {
      if (record[key] !== undefined) minimal[key] = record[key];
    }
    line = JSON.stringify(minimal);
    if (line.length > MAX_LOG_CHARS) line = line.slice(0, MAX_LOG_CHARS - 1) + "}";
  }
  console.log(line);
}