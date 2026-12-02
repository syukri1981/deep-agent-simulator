import assert from "node:assert/strict";
import { test } from "node:test";
import { withScratchDatabase } from "./support/tooling-test-utils.mjs";
import { parseSkillBundle, deriveSkillSlug } from "@/lib/sdlc-harness/skill-frontmatter";
import { syncSkillBundles } from "@/lib/sdlc-harness/skill-sync";

const tools = new Set(["files.read"]);
const source = (extra = "", body = "Checklist.") => `---\nname: review\ndescription: Review a change.\n${extra}---\n${body}`;

test("strict frontmatter accepts advisory metadata and rejects authority fields", () => {
  const bundle = parseSkillBundle("review", source("metadata:\n  recommended_tools: [files.read]\n  sdlc_phases: [testing]\n"), tools);
  assert.deepEqual(bundle.recommendedTools, ["files.read"]);
  assert.equal(bundle.playbookMarkdown, "Checklist.");
  for (const extra of ["allowed-tools: anything\n", "module: unsafe\n", "bogus: true\n", "metadata:\n  include_tools: [files.read]\n", "metadata:\n  recommended_tools: [files.remove]\n", "metadata:\n  sdlc_phases: [bogus]\n", "name: review\n", "license: &a text\ncompatibility: *a\n"]) {
    assert.throws(() => parseSkillBundle("review", source(extra), tools));
  }
  assert.throws(() => parseSkillBundle("bad_slug", source(), tools));
  assert.throws(() => parseSkillBundle("different", source(), tools));
  assert.throws(() => parseSkillBundle("review", source("", "x".repeat(32001)), tools));
  assert.throws(() => parseSkillBundle("review", source().replace("Review a change.", "x".repeat(1025)), tools));
  assert.equal(deriveSkillSlug(" Crème brûlée "), "creme-brulee");
});

test("sync preserves DB precedence and never assigns colliding legacy slugs", () => withScratchDatabase(async ({ db, schema }) => {
  await db.insert(schema.skills).values([{ name: "Café" }, { name: "Cafe" }, { name: "Review", definition: "Keep my definition", playbookMarkdown: "DB wins", playbookAudience: "manager" }]);
  const bundle = parseSkillBundle("review", source(), tools);
  const first = await syncSkillBundles([bundle]);
  assert.deepEqual(first.conflicts, ["Slug collision: cafe", "Database playbook differs: review"]);
  assert.equal(first.updated, 0);
  assert.deepEqual(await syncSkillBundles([bundle]), first);
  await assert.rejects(syncSkillBundles([bundle], { force: true }));
  const forced = await syncSkillBundles([bundle], { force: true, reason: "Reviewed update" });
  assert.equal(forced.forced, 1);
  assert.equal(forced.reason, "Reviewed update");
  const rows = await db.select().from(schema.skills).orderBy(schema.skills.id);
  assert.deepEqual(rows.map(({ slug }) => slug), [null, null, "review"]);
  assert.equal(rows[2].playbookMarkdown, "Checklist.");
  assert.equal(rows[2].definition, "Keep my definition");
  assert.equal(rows[2].playbookAudience, "manager");
  assert.equal((await syncSkillBundles([bundle])).updated, 0);
}));
