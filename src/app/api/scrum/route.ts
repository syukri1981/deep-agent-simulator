import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { scrumNotes } from "@/db/schema";
import { callProvider } from "@/lib/ai";
import { recordNoKeyAiCall } from "@/lib/ai-calls";
import { resolveKey } from "@/lib/provider-request";
import { buildScrumEntries, localScrumSummary } from "@/lib/assistant";
import { getContextPrompt, getWorkspace, toScrumNote } from "@/lib/data";
import { skillPromptLine } from "@/lib/skills";
import { recordSprintSnapshot } from "@/lib/sprint-record";
import { notifyDeliveryRisk, notifySprintClosed } from "@/lib/notify";
import type { AgentDTO, Workspace } from "@/lib/types";

import { requireStaffAccess } from "@/lib/auth/session";
/** The lead's own skills, so the stand-up summary speaks from their remit. */
function leadSkillLine(ws: Workspace, lead: AgentDTO): string {
  const skills = ws.skills.filter((skill) => lead.skillIds.includes(skill.id));
  return skills.length ? `Your skills: ${skillPromptLine(skills, 120)}.` : "";
}

export const dynamic = "force-dynamic";

/** Holds a stand-up: gathers each member's update from their tasks and has the lead's model summarise it. */
export async function POST(req: Request) {
  await requireStaffAccess();
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const projectId = Number(body.projectId);
  if (!Number.isInteger(projectId)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  try {
    const ws = await getWorkspace();
    const project = ws.projects.find((p) => p.id === projectId && !p.archivedAt);
    if (!project) return NextResponse.json({ error: "That project is no longer on the board." }, { status: 404 });

    const entries = buildScrumEntries(project, ws);
    const lead = ws.agents.find((a) => a.id === project.leadId) ?? null;
    const model = lead ? (ws.models.find((m) => m.id === lead.modelId) ?? null) : null;

    let summary = localScrumSummary(project, entries);
    let source: "model" | "local" = "local";
    let sourceLabel = "Local assistant";

    if (lead && model && resolveKey(model)) {
      const updates = entries
        .map(
          (e) =>
            `${e.name}${e.skills?.length ? ` [skills: ${e.skills.join(", ")}]` : ""}: done — ${e.done.join("; ") || "nothing new"}; working on — ${e.doing.join("; ") || "nothing"}; blockers — ${e.blockers.join("; ") || "none"}.`,
        )
        .join("\n");
      const contextBlock = await getContextPrompt(ws, lead.rank);
      const systemPrompt = [
        `You are ${lead.name}, ${lead.title} at RADOF-Ai, facilitating a 15-minute daily stand-up. ${lead.persona}`,
        leadSkillLine(ws, lead),
        contextBlock ? `SHARED AND RANK-SCOPED CONTEXT (Markdown, authoritative):\n${contextBlock.slice(0, 4000)}` : "",
        "Summarise only the updates given, note the skills each person brings to their work, and write plain text only.",
      ]
        .filter(Boolean)
        .join(" ");
      const userTurn = `Project ${project.name}: ${project.summary}\nProgress ${project.progress}% delivered, ${project.expected}% expected by today, ${project.daysLeft} days to the deadline.\n\nUpdates:\n${updates}\n\nSummarise this stand-up in two or three sentences and finish with the single most important next step. Use only the information above.`;
      try {
        summary = await callProvider(
          model,
          model.modelId,
          systemPrompt,
          [{ role: "user", content: userTurn }],
          `radof-standup-${projectId}-${new Date().toISOString().slice(0, 10)}`,
          {
            defaultUserAgent: ws.requestOptions.defaultUserAgent,
            workflow: "scrum",
            actorId: lead.id,
            actorName: lead.name,
            promptComponents: {
              systemChars: systemPrompt.length,
              contextChars: contextBlock.length,
              userTurnChars: userTurn.length,
              totalChars: systemPrompt.length + userTurn.length,
            },
          },
        );
        source = "model";
        sourceLabel = model.label;
      } catch (err) {
        console.error(`scrum provider call failed (${model.provider}/${model.modelId})`, err instanceof Error ? err.message : err);
      }
    }

    if (lead && model && !resolveKey(model)) {
      // Same rule as chat: no request was sent, but the assignment is recorded so the gap shows.
      void recordNoKeyAiCall({
        provider: model.provider,
        modelId: model.modelId,
        workflow: "scrum",
        actorId: lead.id,
        actorName: lead.name,
      });
    }

    const [row] = await db
      .insert(scrumNotes)
      .values({
        projectId,
        leadName: ws.agents.find((agent) => agent.id === project.leadId)?.name ?? "",
        summary: summary.slice(0, 2000),
        entries,
        source,
        sourceLabel,
      })
      .returning();
    // A stand-up is the daily Scrum event, so it records the sprint and today's burndown point.
    try {
      const recorded = await recordSprintSnapshot(project, "standup");
      // A sprint that closes at this stand-up is news for the team and its management chain.
      for (const closed of recorded.closed) {
        await notifySprintClosed(ws, {
          project,
          sprintId: closed.id,
          sprintNumber: closed.sprintNumber,
          committedPoints: closed.committedPoints,
          completedPoints: closed.completedPoints,
        });
      }
    } catch (sprintError) {
      console.error("stand-up sprint snapshot failed", sprintError);
    }
    // A stand-up is when the sprint records move, so it is also when a projection can cross a band.
    try {
      await notifyDeliveryRisk(ws, project);
    } catch (riskError) {
      console.error("delivery risk notification failed", riskError);
    }
    revalidatePath("/dashboard");
    revalidatePath("/notifications");
    revalidatePath("/audit");
    return NextResponse.json({ note: toScrumNote(row) });
  } catch (err) {
    console.error("scrum failed", err);
    return NextResponse.json({ error: "The stand-up notes could not be saved. Please try again." }, { status: 500 });
  }
}
