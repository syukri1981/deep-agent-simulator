import type { Metadata } from "next";
import { SkillsConsole } from "@/components/skills/SkillsConsole";
import { getWorkspace } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Skills" };

/**
 * Skills management, moved out of the CEO console so the library has room: every skill,
 * its definition and the bots that carry it. Definitions are what the bots are told to do
 * with a skill, so this page is the single place the CEO edits them.
 */
export default async function SkillsPage() {
  const workspace = await getWorkspace();
  return <SkillsConsole workspace={workspace} />;
}
