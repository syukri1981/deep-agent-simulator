import "server-only";
import { eq } from "drizzle-orm";
import { skills } from "@/db/schema";
import { deriveSkillSlug, parseSkillBundle } from "./skill-frontmatter";

type Bundle = ReturnType<typeof parseSkillBundle>;
export async function syncSkillBundles(bundles: Bundle[], options: { force?: boolean; reason?: string } = {}) {
  if (options.force && (!options.reason?.trim() || options.reason.length > 200 || /[\r\n\x00]/.test(options.reason))) throw new Error("A bounded reason is required for --force.");
  if (new Set(bundles.map((bundle) => bundle.slug)).size !== bundles.length) throw new Error("Duplicate skill bundle slug.");
  const { db } = await import("@/db");
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(skills).orderBy(skills.id);
    const bySlug = new Map(rows.filter((row) => row.slug).map((row) => [row.slug!, row]));
    const candidates = new Map<string, typeof rows>();
    const conflicts: string[] = [];
    for (const row of rows) {
      if (row.slug) continue;
      const slug = deriveSkillSlug(row.name);
      if (slug) candidates.set(slug, [...(candidates.get(slug) ?? []), row]);
    }
    for (const [slug, group] of candidates) {
      if (group.length !== 1 || bySlug.has(slug)) { conflicts.push(`Slug collision: ${slug}`); continue; }
      const row = group[0];
      await tx.update(skills).set({ slug }).where(eq(skills.id, row.id));
      bySlug.set(slug, { ...row, slug });
    }
    let updated = 0;
    let forced = 0;
    for (const bundle of bundles) {
      const existing = bySlug.get(bundle.slug);
      const values = { slug: bundle.slug, category: bundle.category, playbookMarkdown: bundle.playbookMarkdown,
        recommendedTools: bundle.recommendedTools, sdlcPhases: bundle.sdlcPhases };
      if (!existing) {
        if (candidates.has(bundle.slug) || rows.some((row) => row.name === bundle.slug)) { conflicts.push(`Bundle blocked by existing skill: ${bundle.slug}`); continue; }
        await tx.insert(skills).values({ ...values, name: bundle.slug, definition: bundle.description.slice(0, 600), playbookAudience: "staff" });
      } else {
        if (existing.playbookMarkdown?.trim()) {
          if (existing.playbookMarkdown === values.playbookMarkdown && existing.category === values.category
            && JSON.stringify(existing.recommendedTools) === JSON.stringify(values.recommendedTools)
            && JSON.stringify(existing.sdlcPhases) === JSON.stringify(values.sdlcPhases)) continue;
          conflicts.push(`Database playbook differs: ${bundle.slug}`);
          if (!options.force) continue;
          forced++;
        }
        await tx.update(skills).set({ ...values, playbookAudience: existing.playbookAudience ?? "staff" }).where(eq(skills.id, existing.id));
      }
      updated++;
    }
    return { updated, conflicts, forced, ...(forced ? { reason: options.reason } : {}) };
  }, { behavior: "immediate" });
}
