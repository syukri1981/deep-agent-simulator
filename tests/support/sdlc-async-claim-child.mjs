// A deliberately inert claimant used only by the crash test. It runs no executor.
const loaded = await import("@/lib/sdlc-harness/async/tasks");
const result = await loaded.claimTask(process.argv[2]);
process.stdout.write(`${JSON.stringify(result)}\n`);
if (result.ok) setInterval(() => {}, 1000);
