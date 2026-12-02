import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

/** Restore every named key even when the callback fails. Undefined means deliberately absent. */
export async function withEnv(overrides, run) {
  const keys = Object.keys(overrides);
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

export async function withTempDir(run, prefix = "radof-phase0-test-") {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  try {
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Migrate a unique local SQLite file, then import the real DB boundary. Remote aliases are
 * removed before both migration and import so ambient developer/CI credentials cannot win.
 */
export async function withScratchDatabase(run) {
  await withTempDir(async (root) => {
    const databaseUrl = `file:${path.join(root, "scratch.db")}`;
    const toolspace = path.join(root, "toolspace");
    await mkdir(toolspace);
    await withEnv({
      DATABASE_URL: databaseUrl,
      TURSO_DATABASE_URL: undefined,
      TURSO_AUTH_TOKEN: undefined,
      DATABASE_AUTH_TOKEN: undefined,
      TOOLSPACE_ROOT: toolspace,
    }, async () => {
      const migrationEnv = { ...process.env };
      delete migrationEnv.TURSO_DATABASE_URL;
      delete migrationEnv.TURSO_AUTH_TOKEN;
      delete migrationEnv.DATABASE_AUTH_TOKEN;
      const migrated = spawnSync("npm", ["run", "db:migrate"], {
        cwd: repositoryRoot,
        env: migrationEnv,
        encoding: "utf8",
        timeout: 120_000,
      });
      if (migrated.status !== 0) {
        throw new Error(`Scratch migration failed (${migrated.status}):\n${migrated.stdout}\n${migrated.stderr}`);
      }
      const database = await import("@/db");
      const schema = await import("@/db/schema");
      try {
        await run({ root, toolspace, databaseUrl, ...database, schema });
      } finally {
        await database.client.close();
      }
    });
  }, "radof-phase0-db-");
}
