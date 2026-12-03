/**
 * Bounded rendezvous with a spawned test child.
 *
 * The claim-race children in tests/sdlc-async-restart.test.mjs print one JSON line and, if they
 * won the claim, keep themselves alive on purpose so the parent can SIGKILL them. The parent used
 * to wait on `once(child.stdout, "data")` with no deadline and with stderr piped but never read.
 * Two ways to wedge a CI job followed: a child that stalls during boot leaves the parent awaiting a
 * byte that never arrives, and a child that writes more than the ~64 KB pipe buffer to stderr blocks
 * in write() forever. Both keep the file process alive past any `test({ timeout })` budget, so the
 * suite neither passes nor fails — it just sits there until the job is cancelled.
 *
 * readJsonLine therefore (a) drains stderr continuously, (b) races the first line against a hard
 * deadline, and (c) kills and reaps the child on every exit path.
 */
export async function readJsonLine(child, { deadlineMs = 20_000, label = "child" } = {}) {
  const stderrChunks = [];
  child.stderr?.on("data", (chunk) => stderrChunks.push(String(chunk)));
  child.stderr?.resume?.();

  const killQuietly = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    // Reap so the pipes and the process handle are released even when the child never exits on its own.
    if (!child.killed || child.exitCode === null) {
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 2_000).unref?.() ?? undefined),
      ]).catch(() => {});
    }
  };

  let timer;
  try {
    const line = await Promise.race([
      new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => {
          reject(new Error(
            `${label} exited before printing its result (code=${code} signal=${signal}). `
            + `stderr: ${stderrChunks.join("").slice(-2_000)}`,
          ));
        });
        child.stdout.once("data", (chunk) => resolve(String(chunk)));
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `${label} printed nothing on stdout within ${deadlineMs} ms. `
          + `stderr: ${stderrChunks.join("").slice(-2_000)}`,
        )), deadlineMs);
        timer.unref?.();
      }),
    ]);
    const payload = line.split("\n")[0];
    return { result: JSON.parse(payload), stderr: stderrChunks.join("") };
  } catch (error) {
    await killQuietly();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Waits for every child to print its JSON line, then guarantees none of them survive the call.
 * Returns the parsed payloads in the order given.
 */
export async function readJsonLines(children, options = {}) {
  const { ...rest } = options;
  try {
    const read = await Promise.all(children.map((child) => readJsonLine(child, rest)));
    return read.map((entry) => entry.result);
  } finally {
    await Promise.all(children.map(async (child) => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve();
        child.once("exit", resolve);
        const fallback = setTimeout(resolve, 2_000);
        fallback.unref?.();
      });
    }));
  }
}
