// A deliberately inert claimant used by the crash and race tests. It runs no executor.
//
// It must ALWAYS print exactly one verdict line before it stops: the parent used to wait on
// stdout forever, so a claimTask that threw (SQLITE_BUSY when two processes race the same
// BEGIN IMMEDIATE claim) left the test process hanging until the CI job was cancelled. The
// failure is reported instead, and classified by the test.
const taskId = process.argv[2];
const loaded = await import("@/lib/sdlc-harness/async/tasks");

let result;
try {
  result = await loaded.claimTask(taskId);
} catch (error) {
  result = {
    ok: false,
    code: error?.code === "SQLITE_BUSY" ? "busy" : "claim_threw",
    message: String(error?.message ?? error).slice(0, 300),
  };
}

process.stdout.write(`${JSON.stringify(result)}\n`);

// The winner stays alive so the parent can SIGKILL it and prove fencing; a loser exits by itself.
if (result.ok) setInterval(() => {}, 1000);
