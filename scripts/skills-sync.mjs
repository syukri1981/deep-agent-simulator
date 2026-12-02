import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseSkillBundle } from "@/lib/sdlc-harness/skill-frontmatter";
import { isSkillSlug } from "@/lib/skills";
import { TOOLS } from "@/lib/tooling/registry";

async function main() {
  const { values } = parseArgs({ options: { check: { type: "boolean" }, force: { type: "boolean" }, reason: { type: "string" } } });
  if ((values.check && (values.force || values.reason)) || (!!values.force !== !!values.reason?.trim())) throw new Error("Use --check or pair --force with --reason.");
  const registered = new Set(TOOLS.map(({ name }) => name));
  const repo = fileURLToPath(new URL("../", import.meta.url));
  const base = join(repo, ".agents", "skills");
  for (const dir of [join(repo, ".agents"), base]) {
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Expected a repository skill directory.");
  }
  const bundles = [];
  for (const entry of (await readdir(base, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !isSkillSlug(entry.name)) throw new Error("Invalid skill directory entry.");
    const path = join(base, entry.name, "SKILL.md");
    if (!(await lstat(path)).isFile()) throw new Error(`Invalid bundle file for ${entry.name}.`);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 144000) throw new Error(`Invalid bundle file for ${entry.name}.`);
      const data = Buffer.alloc(144001);
      let size = 0;
      while (size < data.length) {
        const { bytesRead } = await handle.read(data, size, data.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > 144000) throw new Error(`Oversized bundle for ${entry.name}.`);
      try { bundles.push(parseSkillBundle(entry.name, new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, size)), registered)); }
      catch { throw new Error(`Invalid bundle for ${entry.name}.`); }
    } finally { await handle.close(); }
  }
  if (values.check) { console.log(`Validated ${bundles.length} skill bundle(s).`); return; }
  const { syncSkillBundles } = await import("@/lib/sdlc-harness/skill-sync");
  const { client } = await import("@/db");
  try { console.log(JSON.stringify(await syncSkillBundles(bundles, values))); }
  finally { await client.close(); }
}

try { await main(); } catch (error) {
  console.error(`Skill sync failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = 1;
}
