import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { agentSkills, skills } from "@/db/schema";
import { isRank, RANK_META, RANKS, type Rank } from "../hierarchy";
import { isSkillSlug, type SkillPlaybookPointer } from "../skills";

/** Server-side prompt projection: never read or serialize the playbook body. */
export async function loadSkillPlaybookPointers(agentId: number, rank: Rank) {
  if (process.env.SDLC_SKILLS_DISCLOSURE_ENABLED !== "true" || !isRank(rank)) return undefined;
  const { db } = await import("@/db");
  const audience = RANKS.filter((candidate) => RANK_META[candidate].level >= RANK_META[rank].level);
  const rows = await db.select({ id: skills.id, slug: skills.slug, audience: skills.playbookAudience }).from(agentSkills)
    .innerJoin(skills, eq(agentSkills.skillId, skills.id)).where(and(eq(agentSkills.agentId, agentId), inArray(skills.playbookAudience, audience),
      sql`length(trim(${skills.playbookMarkdown})) > 0`, sql`length(${skills.playbookMarkdown}) <= 32000`));
  const pointers = new Map<number, SkillPlaybookPointer>();
  for (const row of rows) if (row.slug && isSkillSlug(row.slug) && isRank(row.audience)) pointers.set(row.id, { slug: row.slug, audience: row.audience });
  return pointers;
}
