import { copyFile, mkdtemp, mkdir, rm } from "node:fs/promises";
import { existsSync, rmSync } from "node:fs";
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
 * Timeout budget for tests that spawn a real child process, which must boot Node, the TypeScript
 * app loader and a database connection before the first assertion runs. A flat 30 s budget on a
 * 2-core runner is decided by machine contention rather than by the code under test, so it is
 * scaled from the environment: identical to the old constant locally, 4× under CI, and
 * overridable with RADOF_TEST_TIMEOUT_FACTOR on deliberately slow hosts.
 */
export function spawnTestTimeout(baseMs = 30_000) {
  const raw = process.env.RADOF_TEST_TIMEOUT_FACTOR;
  const factor = raw === undefined ? (process.env.CI ? 4 : 1) : Number(raw);
  return Math.round(baseMs * (Number.isFinite(factor) && factor > 0 ? factor : 1));
}

/**
 * `src/db/index.ts` pins its libSQL client on `globalThis.__radofLibsqlClient`, so the first
 * import of `@/db` in a process fixes the database for every later import. Two consequences are
 * encoded here instead of being fought:
 *
 * 1. There is exactly ONE scratch database per test **process**. `node --test` uses one process per
 *    file, so files stay isolated from each other; blocks within a file must not assume empty
 *    tables. Previously each block pointed the shared client at a fresh file that was deleted when
 *    its own temp dir went away, so a second block wrote into an unlinked inode and any query after
 *    the first block's `client.close()` failed outright.
 * 2. The shared client is never closed between blocks; it dies with the process.
 *
 * The database is materialized by copying a migrated template rather than running `db:migrate` per
 * block, which removes one `npm` + drizzle-kit spawn from every test file. That spawn competing for
 * CPU on CI is what starved the async-restart claim race past its timeout.
 *
 * `RADOF_SCRATCH_TEMPLATE` may point at an already-migrated SQLite file (CI builds one per job).
 * When it is absent the template is migrated once, lazily, per process.
 */
const TEMPLATE_ENV = "RADOF_SCRATCH_TEMPLATE";

const cleanMigrationEnv = () => {
  const env = { ...process.env };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_AUTH_TOKEN;
  delete env.DATABASE_AUTH_TOKEN;
  return env;
};

const scratchEnv = (databaseUrl, toolspace) => ({
  DATABASE_URL: databaseUrl,
  TURSO_DATABASE_URL: undefined,
  TURSO_AUTH_TOKEN: undefined,
  DATABASE_AUTH_TOKEN: undefined,
  TOOLSPACE_ROOT: toolspace,
});

/** The database file lives outside any per-block temp dir so the pinned client never sees it vanish. */
let processDatabase = null;

async function migrateFreshTemplate(targetFile) {
  const migrated = spawnSync("npm", ["run", "db:migrate"], {
    cwd: repositoryRoot,
    env: { ...cleanMigrationEnv(), DATABASE_URL: `file:${targetFile}` },
    encoding: "utf8",
    timeout: 120_000,
  });
  if (migrated.status !== 0) {
    throw new Error(`Scratch migration failed (${migrated.status}):\n${migrated.stdout}\n${migrated.stderr}`);
  }
}

async function createProcessDatabase() {
  const root = await mkdtemp(path.join(tmpdir(), "radof-phase0-procdb-"));
  const file = path.join(root, "scratch.db");
  const provided = process.env[TEMPLATE_ENV];
  if (provided) {
    if (!existsSync(provided)) throw new Error(`${TEMPLATE_ENV} points at a missing file: ${provided}`);
    // Copy any sidecars too: if the template was left in WAL mode, the main file alone is not a
    // complete database, and silently copying it would hand every test a truncated schema.
    for (const suffix of ["", "-wal", "-shm"]) {
      if (existsSync(provided + suffix)) await copyFile(provided + suffix, file + suffix);
    }
  } else {
    await migrateFreshTemplate(file);
  }
  process.on("exit", () => {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      /* best effort during teardown */
    }
  });
  return { root, file, databaseUrl: `file:${file}` };
}

function ensureProcessDatabase() {
  if (!processDatabase) {
    processDatabase = createProcessDatabase().catch((error) => {
      processDatabase = null;
      throw error;
    });
  }
  return processDatabase;
}

/**
 * Runs `run` against the process-wide scratch database with a fresh per-block toolspace, and
 * removes that toolspace afterwards. Remote aliases are removed before both migration and import so
 * ambient developer/CI credentials cannot win.
 */
export async function withScratchDatabase(run) {
  const database = await ensureProcessDatabase();
  await withTempDir(async (root) => {
    const toolspace = path.join(root, "toolspace");
    await mkdir(toolspace);
    await withEnv(scratchEnv(database.databaseUrl, toolspace), async () => {
      const dbModule = await import("@/db");
      const schema = await import("@/db/schema");
      await run({
        root,
        toolspace,
        databaseUrl: database.databaseUrl,
        scratchDatabaseFile: database.file,
        ...dbModule,
        schema,
      });
    });
  }, "radof-phase0-db-");
}
