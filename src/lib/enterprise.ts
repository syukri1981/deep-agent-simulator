import "server-only";
import { and, eq, inArray, isNull, not, sql } from "drizzle-orm";
import { db } from "@/db";
import { agents, appState, assistantSettings, auditArchiveMarks, auditRuns, chatSessions, dressCodeDays, enterpriseResets, notifications, projectActivity, projectStatusRequests, meetings, contextDocuments, financeEntries, revenueEntries, projects, scrumNotes, verificationLinks, visitors } from "@/db/schema";
import { RETENTION_RUN_CAP, RETENTION_TRAILS } from "@/lib/audit-retention";
import { resolveCeo } from "@/lib/auth/ceo";
import { cleanStartHasWork, ENTERPRISE_SCOPES, type EnterpriseScope } from "@/lib/enterprise-validation";
export { CLEAN_CONFIRM_PHRASE, ENTERPRISE_SCOPES, isOwnerCeo, validateCleanStartInput } from "@/lib/enterprise-validation";
export type { EnterpriseScope } from "@/lib/enterprise-validation";

/**
 * The tables a clean start hides. `ai_call` is absent on purpose: clean start resets company
 * records, and deleting harness telemetry is neither allowed (archive, never delete) nor
 * necessary — the rows keep the retired bots' names, which is exactly what the trail is for.
 * The accessor is tolerant so a new trail without a table does not break a clean start.
 */
const TABLE_BY_TRAIL = {
  project_activity: "project_activity",
  status_request: "project_status_requests",
  standup: "scrum_notes",
  meeting: "meetings",
  context: "context_documents",
  finance: "finance_entries",
  revenue: "revenue_entries",
} satisfies Partial<Record<(typeof RETENTION_TRAILS)[number], string>>;

/** The entire transition is one SQLite transaction. Retired staff remain stored, preserving FK-backed history. */
export async function executeCleanEnterpriseStart(scope: EnterpriseScope) {
  if (!ENTERPRISE_SCOPES.includes(scope)) throw new Error("Choose a supported clean-start scope.");
  const now = new Date();
  await db.transaction(async (tx) => {
    const ownerRows = await tx
      .select({ id: agents.id, name: agents.name, rank: agents.rank, isOwner: agents.isOwner, isRetired: agents.isRetired })
      .from(agents)
      .where(eq(agents.isOwner, true));
    const owner = resolveCeo(ownerRows);
    if (!owner) throw new Error("Only the workspace owner-CEO can start a clean enterprise; a CEO-ranked non-owner does not qualify.");
    const activeProjects = await tx.select({ id: projects.id }).from(projects).where(isNull(projects.archivedAt));
    const retiring = await tx.select({ id: agents.id }).from(agents).where(and(eq(agents.isOwner, false), eq(agents.isRetired, false), not(eq(agents.tier, "concierge")), not(eq(agents.tier, "security"))));
    if (!cleanStartHasWork(scope, activeProjects.length, retiring.length)) throw new Error("There is nothing left to clean in that scope.");
    for (const project of activeProjects) {
      await tx.update(projects).set({ archivedAt: now }).where(and(eq(projects.id, project.id), isNull(projects.archivedAt)));
      await tx.insert(projectActivity).values({ projectId: project.id, actorId: owner.id, actorName: owner.name, action: "archived", detail: "Project archived during clean enterprise start." });
    }
    await tx.update(chatSessions).set({ archivedAt: now }).where(isNull(chatSessions.archivedAt));
    await tx.update(notifications).set({ dismissedAt: now }).where(isNull(notifications.dismissedAt));
    await tx.update(verificationLinks).set({ archivedAt: now }).where(isNull(verificationLinks.archivedAt));
    await tx.update(visitors).set({ checkedOutAt: now }).where(isNull(visitors.checkedOutAt));
    await tx.delete(dressCodeDays);
    await tx.delete(assistantSettings).where(sql`${assistantSettings.key} LIKE 'risk_band:%'`);

    const [run] = await tx.insert(auditRuns).values({ kind: "archive", windowDays: 0, cutoffAt: now, actorId: owner.id, actorName: owner.name }).returning({ id: auditRuns.id });
    let marked = 0;
    for (const [source, table] of Object.entries(TABLE_BY_TRAIL) as [keyof typeof TABLE_BY_TRAIL, string][]) {
      const rows = await tx.all(sql`SELECT id FROM ${sql.raw(table)} ORDER BY id DESC LIMIT ${RETENTION_RUN_CAP}`) as { id: number }[];
      if (!rows.length) continue;
      for (let offset = 0; offset < rows.length; offset += 500) {
        const inserted = await tx.insert(auditArchiveMarks).values(rows.slice(offset, offset + 500).map(({ id }) => ({ runId: run.id, source, sourceId: id, archivedAt: now }))).onConflictDoNothing().returning({ id: auditArchiveMarks.id });
        marked += inserted.length;
      }
    }
    await tx.update(auditRuns).set({ rowCount: marked }).where(eq(auditRuns.id, run.id));

    if (scope === "clean_enterprise") {
      for (const person of retiring) {
        const [snapshot] = await tx.select({ name: agents.name }).from(agents).where(eq(agents.id, person.id)).limit(1);
        if (snapshot?.name) {
          const ledProjects = await tx.select({ id: projects.id }).from(projects).where(eq(projects.leadId, person.id));
          if (ledProjects.length) await tx.update(scrumNotes).set({ leadName: snapshot.name }).where(and(inArray(scrumNotes.projectId, ledProjects.map(({ id }) => id)), eq(scrumNotes.leadName, "")));
          await tx.update(projectActivity).set({ actorName: snapshot.name }).where(and(eq(projectActivity.actorId, person.id), eq(projectActivity.actorName, "")));
          await tx.update(projectStatusRequests).set({ requestedByName: snapshot.name }).where(and(eq(projectStatusRequests.requestedById, person.id), eq(projectStatusRequests.requestedByName, "")));
          await tx.update(projectStatusRequests).set({ targetName: snapshot.name }).where(and(eq(projectStatusRequests.targetId, person.id), eq(projectStatusRequests.targetName, "")));
          await tx.update(projectStatusRequests).set({ resolvedByName: snapshot.name }).where(and(eq(projectStatusRequests.resolvedById, person.id), eq(projectStatusRequests.resolvedByName, "")));
          await tx.update(meetings).set({ callerName: snapshot.name }).where(and(eq(meetings.callerId, person.id), eq(meetings.callerName, "")));
          await tx.update(contextDocuments).set({ authorName: snapshot.name }).where(and(eq(contextDocuments.authorId, person.id), eq(contextDocuments.authorName, "")));
          await tx.update(financeEntries).set({ createdByName: snapshot.name }).where(and(eq(financeEntries.createdById, person.id), eq(financeEntries.createdByName, "")));
          await tx.update(revenueEntries).set({ createdByName: snapshot.name }).where(and(eq(revenueEntries.createdById, person.id), eq(revenueEntries.createdByName, "")));
        }
        await tx.update(agents).set({ isRetired: true }).where(and(eq(agents.id, person.id), eq(agents.isRetired, false)));
      }
      const [layoutRow] = await tx.select({ value: assistantSettings.value }).from(assistantSettings).where(eq(assistantSettings.key, "office_layout")).limit(1);
      if (layoutRow) {
        try {
          const parsed = JSON.parse(layoutRow.value) as { desks?: Record<string, unknown> };
          if (parsed.desks && typeof parsed.desks === "object") {
            const desks = { ...parsed.desks };
            for (const person of retiring) delete desks[String(person.id)];
            const value = JSON.stringify({ ...parsed, desks });
            if (value !== layoutRow.value) await tx.update(assistantSettings).set({ value, updatedAt: now }).where(eq(assistantSettings.key, "office_layout"));
          }
        } catch {
          throw new Error("The saved office layout could not be safely updated for the retired team.");
        }
      }
    }
    await tx.insert(enterpriseResets).values({ mode: "clean", scope, note: `${activeProjects.length} projects archived; ${scope === "clean_enterprise" ? retiring.length : 0} staff retired.`, actorId: owner.id, actorName: owner.name, createdAt: now });
    await tx.insert(appState).values({ key: "enterprise-mode", value: "clean" }).onConflictDoUpdate({ target: appState.key, set: { value: "clean" } });
  });
}
