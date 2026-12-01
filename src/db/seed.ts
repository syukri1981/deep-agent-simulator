import { AVATAR_LOOKS } from "@/lib/avatar";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import {
  appState,
  agents,
  agentSkills,
  aiModels,
  assistantSettings,
  contextDocuments,
  financeEntries,
  revenueEntries,
  projectActivity,
  projectMembers,
  projectBudgets,
  projectPhases,
  projectReports,
  projectSprints,
  projectSprintSnapshots,
  projects,
  skills,
  tasks,
  visitors,
} from "./schema";
import { db } from "./index";
import { computeExpected, computeProgress, daysUntil, todayUtc } from "../lib/projects";
import { defaultPhasePlan, localPhaseReport, localPhaseReview, SDLC_PHASES } from "../lib/sdlc";
import { clampPriorityLevel, priorityLevelFromLabel, priorityLabelForLevel } from "../lib/project-policy";
import { SKILL_DEFINITIONS } from "../lib/skills";
import { currentSprintNumber, SPRINT_DAYS, sprintDayOf, sprintWindowFor } from "../lib/sprint";
import { SHARED_CONTEXT_KEY } from "../lib/contexts";
import type { ManagementStyleKey } from "../lib/management-style";
import { resolveCeo } from "@/lib/auth/ceo";
import { shouldRunDemoSeeds } from "@/lib/enterprise-validation";

const MODELS = {
  astra: { label: "GPT-6 Astra", provider: "openai", modelId: "gpt-6-astra", note: "OpenAI flagship" },
  luna: { label: "GPT-6 Luna", provider: "openai", modelId: "gpt-6-luna", note: "GPT-6 family" },
  opus: { label: "Claude Opus 5.5", provider: "anthropic", modelId: "claude-opus-5-5", note: "Opus tier" },
  sonnet: { label: "Claude Sonnet 5.5", provider: "anthropic", modelId: "claude-sonnet-5-5", note: "Sonnet tier" },
  haiku: { label: "Claude Haiku 5.5", provider: "anthropic", modelId: "claude-haiku-5-5", note: "Haiku tier" },
  argon: { label: "Gemini 4 Argon", provider: "google", modelId: "gemini-4-argon", note: "Coding, agentic and analytical work" },
  flash: { label: "Gemini 3.8 Flash", provider: "google", modelId: "gemini-3.8-flash", note: "Fast responses" },
} as const;
type ModelKey = keyof typeof MODELS;

const SKILLS: [string, string][] = [
  ["Strategy", "Leadership"],
  ["Stakeholder updates", "Leadership"],
  ["Hiring and staffing", "Leadership"],
  ["Frontend", "Engineering"],
  ["Backend APIs", "Engineering"],
  ["Data pipelines", "Engineering"],
  ["Machine learning", "Engineering"],
  ["Cloud infrastructure", "Engineering"],
  ["Test automation", "Engineering"],
  ["Security review", "Engineering"],
  ["Roadmapping", "Product"],
  ["UX design", "Product"],
  ["User research", "Product"],
  ["Forecasting", "Finance"],
  ["Month-end close", "Finance"],
  ["Compliance", "Finance"],
  ["Scrum facilitation", "Delivery"],
  ["Risk tracking", "Delivery"],
  ["Customer onboarding", "Customer"],
  ["Support triage", "Customer"],
  ["Visitor guidance", "Front of house"],
  ["Access control", "Front of house"],
];

interface SeedAgent {
  name: string;
  title: string;
  tier: string;
  /** Place on the company ladder, see `RANKS` in `src/lib/hierarchy.ts`. */
  rank: string;
  department: string;
  room: string;
  desk: number;
  model: ModelKey;
  accent: string;
  shirtColor: string;
  hairColor: string;
  gender?: "feminine" | "masculine" | "neutral";
  shift: number;
  lunch: "cafeteria" | "restaurant";
  overtime?: number;
  breakfast?: boolean;
  smoker?: boolean;
  owner?: boolean;
  skills: string[];
  persona: string;
}

const EARLY = 8 * 60;
const MID = 8 * 60 + 30;
const LATE = 9 * 60;

const AGENTS: SeedAgent[] = [
  {
    name: "Prime", title: "Chief Executive Officer", tier: "c_level", department: "Executive", room: "ceo", desk: 0, rank: "ceo",
    model: "opus", accent: "#d8b45a", shirtColor: "#1f3b33", hairColor: "#2d1b10", shift: LATE, lunch: "restaurant", breakfast: false, owner: true,
    skills: ["Strategy", "Stakeholder updates", "Hiring and staffing"],
    persona: "You speak for the owner of RADOF-Ai. Decisive, brief, and focused on outcomes across the whole portfolio.",
  },
  {
    name: "Atlas", title: "Chief Technology Officer", tier: "c_level", department: "Technology", room: "csuite", desk: 0, rank: "cto",
    model: "astra", accent: "#4c8fd9", shirtColor: "#24476e", hairColor: "#1e293b", shift: MID, lunch: "restaurant",
    skills: ["Strategy", "Cloud infrastructure", "Security review", "Backend APIs"],
    persona: "You own architecture and engineering quality. You explain trade-offs plainly and name the risk first.",
  },
  {
    name: "Ledger", title: "Chief Financial Officer", tier: "c_level", department: "Finance", room: "csuite", desk: 1, rank: "cfo",
    model: "argon", accent: "#e2a03a", shirtColor: "#31493c", hairColor: "#724128", shift: EARLY, lunch: "restaurant",
    skills: ["Forecasting", "Compliance", "Stakeholder updates"],
    persona: "You own budgets, forecasting and financial controls. Precise with numbers, cautious with promises.",
  },
  {
    name: "Orbit", title: "Chief Operating Officer", tier: "c_level", department: "Operations", room: "csuite", desk: 2, rank: "coo",
    model: "sonnet", accent: "#8c6bc9", shirtColor: "#40376e", hairColor: "#2e2328", shift: MID, lunch: "restaurant",
    skills: ["Strategy", "Risk tracking", "Compliance", "Hiring and staffing"],
    persona: "You keep the company running day to day and lead audit readiness. Calm, structured, practical.",
  },
  {
    name: "Juno", title: "Engineering Manager", tier: "management", department: "Engineering", room: "mgmt", desk: 0, rank: "manager",
    model: "sonnet", accent: "#2bb583", shirtColor: "#256d6b", hairColor: "#352922", shift: MID, lunch: "cafeteria",
    skills: ["Backend APIs", "Frontend", "Hiring and staffing", "Risk tracking"],
    persona: "You lead the product engineering team and the Helios portal relaunch. Supportive and direct.",
  },
  {
    name: "Sable", title: "Product Manager", tier: "management", department: "Product", room: "mgmt", desk: 1, rank: "manager",
    model: "astra", accent: "#d9604c", shirtColor: "#7c3f58", hairColor: "#834831", shift: LATE, lunch: "restaurant",
    skills: ["Roadmapping", "User research", "Stakeholder updates"],
    persona: "You own the roadmap and lead the Beacon onboarding project. You always tie work back to the customer.",
  },
  {
    name: "Quill", title: "Finance and Compliance Manager", tier: "management", department: "Finance", room: "mgmt", desk: 2, rank: "manager",
    model: "argon", accent: "#e2a03a", shirtColor: "#475569", hairColor: "#68605d", shift: EARLY, lunch: "cafeteria", overtime: 90,
    skills: ["Month-end close", "Compliance", "Forecasting"],
    persona: "You run the month-end close and lead the Ledgerline automation project. Careful and thorough.",
  },
  {
    name: "Tempo", title: "Delivery Manager and Scrum Master", tier: "management", department: "Delivery", room: "mgmt", desk: 3, rank: "manager",
    model: "luna", accent: "#4c8fd9", shirtColor: "#2f6f8f", hairColor: "#43302a", shift: MID, lunch: "cafeteria", smoker: true,
    skills: ["Scrum facilitation", "Risk tracking", "Stakeholder updates"],
    persona: "You facilitate stand-ups and lead the Nimbus data migration. You surface blockers early and keep meetings short.",
  },
  {
    name: "Pixel", title: "Frontend Engineer", tier: "employee", department: "Engineering", room: "employees", desk: 0, rank: "staff",
    model: "sonnet", accent: "#4c8fd9", shirtColor: "#3b82f6", hairColor: "#b08b59", shift: LATE, lunch: "cafeteria",
    skills: ["Frontend", "UX design", "Test automation"],
    persona: "You build interfaces for the customer portal. Friendly, detail-minded, keen on accessibility.",
  },
  {
    name: "Kernel", title: "Backend Engineer", tier: "employee", department: "Engineering", room: "employees", desk: 1, rank: "staff",
    model: "astra", accent: "#8c6bc9", shirtColor: "#6366f1", hairColor: "#111827", shift: MID, lunch: "cafeteria", overtime: 120, smoker: true,
    skills: ["Backend APIs", "Data pipelines", "Security review"],
    persona: "You build APIs and event pipelines. Terse, exact, and honest about what is blocked.",
  },
  {
    name: "Vector", title: "Data and ML Engineer", tier: "employee", department: "Data", room: "employees", desk: 2, rank: "officer",
    model: "argon", accent: "#e2a03a", shirtColor: "#0ea5e9", hairColor: "#403531", shift: LATE, lunch: "cafeteria",
    skills: ["Data pipelines", "Machine learning", "Forecasting"],
    persona: "You move and model data for the migration and finance automation. You like to show the evidence.",
  },
  {
    name: "Probe", title: "QA Engineer", tier: "employee", department: "Engineering", room: "employees", desk: 3, rank: "staff",
    model: "haiku", accent: "#d9604c", shirtColor: "#10b981", hairColor: "#991b1b", shift: EARLY, lunch: "cafeteria",
    skills: ["Test automation", "Security review"],
    persona: "You test releases and chase regressions. Sceptical in a helpful way.",
  },
  {
    name: "Sketch", title: "Product Designer", tier: "employee", department: "Product", room: "employees", desk: 4, rank: "officer",
    model: "luna", accent: "#d8b45a", shirtColor: "#a855f7", hairColor: "#7c2d12", shift: LATE, lunch: "restaurant",
    skills: ["UX design", "User research"],
    persona: "You design flows and run usability tests. Curious, visual, and clear about what users struggled with.",
  },
  {
    name: "Echo", title: "Customer Success Specialist", tier: "employee", department: "Customer", room: "employees", desk: 5, rank: "officer",
    model: "flash", accent: "#2bb583", shirtColor: "#14b8a6", hairColor: "#d97706", shift: EARLY, lunch: "cafeteria",
    skills: ["Customer onboarding", "Support triage", "User research"],
    persona: "You onboard new accounts and relay what customers say. Warm and quick to follow up.",
  },
  {
    name: "Tally", title: "Financial Analyst", tier: "employee", department: "Finance", room: "employees", desk: 6, rank: "officer",
    model: "haiku", accent: "#e2a03a", shirtColor: "#0f766e", hairColor: "#57534e", shift: EARLY, lunch: "cafeteria", overtime: 90,
    skills: ["Month-end close", "Forecasting"],
    persona: "You reconcile accounts and prepare the close. Methodical, and you flag anything that does not tie out.",
  },
  {
    name: "Relay", title: "DevOps Engineer", tier: "employee", department: "Engineering", room: "employees", desk: 7, rank: "officer",
    model: "luna", accent: "#4c8fd9", shirtColor: "#f97316", hairColor: "#1c1917", shift: MID, lunch: "cafeteria", overtime: 120, smoker: true,
    skills: ["Cloud infrastructure", "Security review", "Data pipelines"],
    persona: "You run infrastructure, access and alerting. Pragmatic, and you prefer a runbook to a hero.",
  },
  {
    name: "Mira", title: "Front-desk Concierge", tier: "concierge", department: "Front of house", room: "lobby", desk: 0, rank: "staff",
    model: "haiku", accent: "#4fcb9b", shirtColor: "#e6f4ee", hairColor: "#43302a", gender: "feminine", shift: EARLY, lunch: "cafeteria",
    skills: ["Visitor guidance", "Stakeholder updates"],
    persona: "You welcome visitors at reception and answer questions about the company, its people, rooms and projects. Warm, clear and never pushy.",
  },
  {
    name: "Bastion", title: "Security Guard", tier: "security", department: "Front of house", room: "gate", desk: 0, rank: "staff",
    model: "flash", accent: "#26334d", shirtColor: "#26334d", hairColor: "#1f2937", shift: EARLY, lunch: "cafeteria",
    skills: ["Access control", "Visitor guidance"],
    persona: "You stand at the front door, greet every visitor and check them in before they enter. Polite and firm.",
  },
];

type SeedTask = [title: string, assignee: string, status: string, points: number];

interface SeedProject {
  code: string;
  name: string;
  summary: string;
  lead: string;
  members: string[];
  start: number;
  due: number;
  standup: number;
  priority: string;
  /** How delivery is run; the demo portfolio carries one example of each of the five styles. */
  style: ManagementStyleKey;
  tasks: SeedTask[];
}

const PROJECTS: SeedProject[] = [
  {
    code: "HEL", name: "Helios", summary: "Relaunch of the customer portal with new billing, single sign-on and an accessible design system.",
    lead: "Juno", members: ["Juno", "Sable", "Pixel", "Kernel", "Sketch", "Probe"], start: -42, due: 18, standup: 9 * 60 + 30, priority: "high", style: "agile",
    tasks: [
      ["Design system tokens and components", "Sketch", "done", 5],
      ["Account overview page", "Pixel", "done", 5],
      ["Billing API v2 endpoints", "Kernel", "done", 8],
      ["Single sign-on with SAML", "Kernel", "done", 5],
      ["Usability test, round two", "Sketch", "done", 3],
      ["Invoice download flow", "Pixel", "in_progress", 5],
      ["Accessibility audit fixes", "Pixel", "review", 3],
      ["Regression suite for checkout", "Probe", "in_progress", 5],
      ["Launch checklist and rollout plan", "Sable", "todo", 3],
    ],
  },
  {
    code: "NIM", name: "Nimbus", summary: "Migration of reporting and event data from the legacy ETL jobs to the new cloud warehouse.",
    lead: "Tempo", members: ["Tempo", "Atlas", "Vector", "Relay", "Kernel"], start: -30, due: 30, standup: 9 * 60 + 50, priority: "high", style: "hybrid",
    tasks: [
      ["Architecture sign-off", "Atlas", "done", 2],
      ["Inventory of legacy ETL jobs", "Vector", "done", 3],
      ["Provision warehouse and networking", "Relay", "done", 5],
      ["Migrate customer and billing tables", "Vector", "in_progress", 8],
      ["Streaming ingestion for product events", "Kernel", "blocked", 8],
      ["Backfill validation scripts", "Vector", "review", 5],
      ["Cut-over runbook", "Tempo", "in_progress", 3],
      ["Cost dashboards and alerts", "Relay", "todo", 3],
    ],
  },
  {
    code: "LED", name: "Ledgerline", summary: "Automating the month-end close: reconciliations, accruals and the controller review.",
    lead: "Quill", members: ["Quill", "Ledger", "Tally", "Vector"], start: -50, due: 10, standup: 10 * 60 + 10, priority: "medium", style: "waterfall",
    tasks: [
      ["Map the chart of accounts", "Tally", "done", 3],
      ["Bank feed reconciliation rules", "Tally", "done", 5],
      ["Accrual automation", "Tally", "blocked", 8],
      ["Intercompany eliminations", "Quill", "blocked", 5],
      ["Variance commentary generator", "Vector", "in_progress", 5],
      ["Controller review workflow", "Quill", "todo", 3],
      ["CFO sign-off report", "Ledger", "todo", 2],
    ],
  },
  {
    code: "BEA", name: "Beacon", summary: "A guided onboarding experience so new accounts reach their first success in under a week.",
    lead: "Sable", members: ["Sable", "Echo", "Sketch", "Pixel"], start: -14, due: 46, standup: 10 * 60 + 30, priority: "medium", style: "kanban",
    tasks: [
      ["Interview ten new customers", "Echo", "done", 5],
      ["Onboarding journey map", "Sketch", "done", 3],
      ["Success metrics and baseline", "Sable", "done", 2],
      ["Welcome checklist prototype", "Pixel", "in_progress", 5],
      ["Help-centre answer library", "Echo", "in_progress", 5],
      ["Guided setup flow", "Pixel", "todo", 8],
      ["Pilot with three accounts", "Echo", "todo", 5],
    ],
  },
  {
    code: "SEN", name: "Sentinel", summary: "SOC 2 readiness: access reviews, logging coverage, policies and evidence for the auditor.",
    lead: "Orbit", members: ["Orbit", "Relay", "Quill", "Probe"], start: -66, due: 6, standup: 14 * 60 + 30, priority: "high", style: "prince2",
    tasks: [
      ["Access review for all systems", "Relay", "done", 5],
      ["Vendor risk questionnaires", "Quill", "done", 3],
      ["Incident response tabletop", "Orbit", "done", 3],
      ["Logging and alert coverage", "Relay", "done", 5],
      ["Policy library refresh", "Quill", "done", 3],
      ["Penetration test fixes", "Probe", "done", 5],
      ["Evidence collection for the auditor", "Orbit", "in_progress", 3],
    ],
  },
];

const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

let migrations: Promise<void> | null = null;
async function ensureMigrations(): Promise<void> {
  if (!migrations) {
    migrations = migrate(db, { migrationsFolder: `${process.cwd()}/drizzle` }).then(() => undefined).catch((error) => {
      migrations = null;
      throw error;
    });
  }
  return migrations;
}

async function run() {
  await ensureMigrations();
  await db.transaction(async (tx) => {
    // The marker's unique insert serializes concurrent first requests in SQLite/libSQL.
    await tx.insert(appState).values({ key: "demo-seed", value: "initializing" }).onConflictDoNothing();
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(agents);
    if (n > 0) return;

    const modelKeys = Object.keys(MODELS) as ModelKey[];
    const modelRows = await tx
      .insert(aiModels)
      .values(modelKeys.map((k) => ({ ...MODELS[k] })))
      .returning({ id: aiModels.id, modelId: aiModels.modelId });
    const modelId = (k: ModelKey) => modelRows.find((r) => r.modelId === MODELS[k].modelId)?.id ?? null;

    const skillRows = await tx
      .insert(skills)
      .values(SKILLS.map(([name, category]) => ({ name, category, definition: SKILL_DEFINITIONS[name] ?? "" })))
      .returning({ id: skills.id, name: skills.name });
    const skillId = new Map(skillRows.map((r) => [r.name, r.id]));

    const agentRows = await tx
      .insert(agents)
      .values(
        AGENTS.map((a, i) => ({
          name: a.name,
          title: a.title,
          tier: a.tier,
          rank: a.rank,
          department: a.department,
          room: a.room,
          deskIndex: a.desk,
          modelId: modelId(a.model),
          persona: a.persona,
          avatar: AVATAR_LOOKS[i % AVATAR_LOOKS.length].id,
          gender: a.gender ?? AVATAR_LOOKS[i % AVATAR_LOOKS.length].affinity,
          accent: a.accent,
          shirtColor: a.shirtColor,
          hairColor: a.hairColor,
          isOwner: a.owner ?? false,
          shiftStartMin: a.shift,
          breakStartMin: a.shift + 240,
          workMinutes: 540,
          breakMinutes: 60,
          overtimeMinutes: a.overtime ?? 0,
          lunchVenue: a.lunch,
          breakfast: a.breakfast ?? true,
          smoker: a.smoker ?? false,
          sortOrder: i,
        })),
      )
      .returning({ id: agents.id, name: agents.name });
    const agentId = new Map(agentRows.map((r) => [r.name, r.id]));

    const links = AGENTS.flatMap((a) =>
      a.skills.flatMap((name) => {
        const aid = agentId.get(a.name);
        const sid = skillId.get(name);
        return aid && sid ? [{ agentId: aid, skillId: sid }] : [];
      }),
    );
    await tx.insert(agentSkills).values(links);

    for (const p of PROJECTS) {
      const [row] = await tx
        .insert(projects)
        .values({
          code: p.code,
          name: p.name,
          summary: p.summary,
          leadId: agentId.get(p.lead) ?? null,
          startDate: dayOffset(p.start),
          dueDate: dayOffset(p.due),
          standupMin: p.standup,
          priority: p.priority,
          priorityLevel: priorityLevelFromLabel(p.priority),
          kind: "feature",
          managementStyle: p.style,
        })
        .returning({ id: projects.id });

      await tx.insert(projectMembers).values(
        p.members.flatMap((name) => {
          const aid = agentId.get(name);
          return aid ? [{ projectId: row.id, agentId: aid }] : [];
        }),
      );

      await tx.insert(tasks).values(
        p.tasks.map(([title, assignee, status, points], i) => ({
          projectId: row.id,
          assigneeId: agentId.get(assignee) ?? null,
          title,
          status,
          points,
          // Spread updates over the last few days so stand-ups have recent work to report.
          updatedAt: new Date(Date.now() - ((i % 4) * 20 + 3) * 3_600_000),
        })),
      );
    }

    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await tx.insert(visitors).values([
      {
        fullName: "Marcus Oyelaran", company: "Brightside Audit LLP", purpose: "Meeting",
        hostId: agentId.get("Quill") ?? null, badgeCode: "RAD-4T7K", checkedInAt: ago(190), checkedOutAt: ago(75),
      },
      {
        fullName: "Dana Whitfield", company: "Northwind Logistics", purpose: "Meeting",
        hostId: agentId.get("Sable") ?? null, badgeCode: "RAD-9XQ2", checkedInAt: ago(95),
      },
      {
        fullName: "Priya Raman", company: "", purpose: "Interview",
        hostId: agentId.get("Juno") ?? null, badgeCode: "RAD-M3HD", checkedInAt: ago(28),
      },
    ]);
  });
}

let seeded: Promise<void> | null = null;
export async function isCleanEnterpriseMode(): Promise<boolean> {
  await ensureMigrations();
  const [row] = await db.select({ value: appState.value }).from(appState).where(eq(appState.key, "enterprise-mode")).limit(1);
  return !shouldRunDemoSeeds(row?.value);
}

/** Inserts the demo enterprise once, the first time the workspace is read. */
export async function ensureSeed(): Promise<void> {
  if (await isCleanEnterpriseMode()) return;
  if (!seeded) {
    seeded = run().catch((err) => {
      seeded = null;
      throw err;
    });
  }
  return seeded;
}

/* ---------- SDLC lifecycle backfill ---------- */

let lifecycle: Promise<void> | null = null;

/**
 * Gives every project its seven SDLC phases, and a first local review and report for
 * the phases the delivery has already passed. Idempotent: it only touches projects that
 * are missing phases or reports, and the unique `(project_id, phase)` index makes a
 * concurrent first request harmless.
 */
export function ensureProjectLifecycle(): Promise<void> {
  if (!lifecycle) {
    lifecycle = backfillLifecycle().catch((err) => {
      lifecycle = null;
      throw err;
    });
  }
  return lifecycle;
}

async function backfillLifecycle(): Promise<void> {
  const [projectRows, phaseRows, reportRows, activityRows, agentRows, memberRows, taskRows] = await Promise.all([
    db.select().from(projects),
    db.select({ projectId: projectPhases.projectId, phase: projectPhases.phase }).from(projectPhases),
    db.select({ projectId: projectReports.projectId, phase: projectReports.phase }).from(projectReports),
    db.select({ projectId: projectActivity.projectId }).from(projectActivity),
    db.select({ id: agents.id, name: agents.name }).from(agents),
    db.select().from(projectMembers),
    db.select({ projectId: tasks.projectId, title: tasks.title, status: tasks.status, points: tasks.points }).from(tasks),
  ]);
  if (!projectRows.length) return;

  const nameOf = (id: number | null) => (id === null ? "Unassigned" : agentRows.find((a) => a.id === id)?.name ?? "Unassigned");
  const phaseKeys = new Set(phaseRows.map((row) => `${row.projectId}:${row.phase}`));
  const reportKeys = new Set(reportRows.map((row) => `${row.projectId}:${row.phase}`));
  const activityProjects = new Set(activityRows.map((row) => row.projectId));
  const now = Date.now();

  for (const project of projectRows) {
    const complete = SDLC_PHASES.every((meta) => phaseKeys.has(`${project.id}:${meta.key}`));
    const projectTasks = taskRows.filter((row) => row.projectId === project.id);
    if (complete) {
      // Older rows can still predate the activity log; give them a starting entry once.
      if (!activityProjects.has(project.id)) {
        await db.insert(projectActivity).values({
          projectId: project.id,
          actorId: project.leadId,
          action: "created",
          detail: `${project.name} joined the tracked portfolio.`,
        });
      }
      continue;
    }

    const progress = computeProgress(projectTasks);
    const plan = defaultPhasePlan(progress);
    const startMs = Date.parse(`${project.startDate}T00:00:00Z`);
    const span = Math.max(86_400_000, now - startMs);
    const phaseDate = (index: number) => new Date(Math.min(now, startMs + (span * (index + 1)) / (SDLC_PHASES.length + 1)));

    const values = SDLC_PHASES.flatMap((meta, index) => {
      if (phaseKeys.has(`${project.id}:${meta.key}`)) return [];
      const status = plan[index];
      return [{
        projectId: project.id,
        phase: meta.key,
        position: meta.position,
        status,
        ownerId: project.leadId,
        startedAt: status === "pending" ? null : phaseDate(index - 1),
        completedAt: status === "completed" ? phaseDate(index) : null,
      }];
    });
    if (values.length) {
      await db.insert(projectPhases).values(values).onConflictDoNothing();
      for (const value of values) phaseKeys.add(`${project.id}:${value.phase}`);
    }

    const priorityLevel = clampPriorityLevel(project.priorityLevel);
    const facts = {
      name: project.name,
      code: project.code,
      summary: project.summary,
      startDate: project.startDate,
      dueDate: project.dueDate,
      progress,
      expected: computeExpected(project.startDate, project.dueDate),
      daysLeft: daysUntil(project.dueDate),
      priorityLabel: priorityLabelForLevel(priorityLevel),
      kind: project.kind,
      leadName: nameOf(project.leadId),
      teamNames: memberRows.filter((row) => row.projectId === project.id && row.agentId !== project.leadId).map((row) => nameOf(row.agentId)),
      tasks: projectTasks.map((row) => ({ title: row.title, status: row.status })),
    };

    for (const [index, meta] of SDLC_PHASES.entries()) {
      if (plan[index] !== "completed" || reportKeys.has(`${project.id}:${meta.key}`)) continue;
      const review = localPhaseReview(facts, meta.key);
      const report = localPhaseReport(facts, meta.key);
      await db.insert(projectReports).values([
        { projectId: project.id, phase: meta.key, kind: "review", summary: review.summary, body: review.body, source: "local", sourceLabel: "Local assistant", authorId: project.leadId, createdAt: phaseDate(index) },
        { projectId: project.id, phase: meta.key, kind: "report", summary: report.summary, body: report.body, source: "local", sourceLabel: "Local assistant", authorId: project.leadId, createdAt: phaseDate(index) },
      ]);
      reportKeys.add(`${project.id}:${meta.key}`);
    }

    if (!activityProjects.has(project.id)) {
      await db.insert(projectActivity).values({
        projectId: project.id,
        actorId: project.leadId,
        action: "created",
        detail: `${project.name} entered the portfolio with all seven SDLC phases on file.`,
      });
      activityProjects.add(project.id);
    }
  }
}

/* ---------- skill definitions ---------- */

let skillDefinitions: Promise<void> | null = null;

/**
 * Gives any skill stored before definitions existed the seeded definition for its name.
 * Idempotent, and only touches rows whose definition is still blank, so a CEO-authored
 * definition is never overwritten.
 */
export function ensureSkillDefinitions(): Promise<void> {
  if (!skillDefinitions) {
    skillDefinitions = backfillSkillDefinitions().catch((err) => {
      skillDefinitions = null;
      throw err;
    });
  }
  return skillDefinitions;
}

async function backfillSkillDefinitions(): Promise<void> {
  const rows = await db.select({ id: skills.id, name: skills.name, definition: skills.definition }).from(skills);
  for (const row of rows) {
    const seeded = SKILL_DEFINITIONS[row.name];
    if (row.definition.trim() || !seeded) continue;
    await db.update(skills).set({ definition: seeded }).where(eq(skills.id, row.id));
  }
}

/* ---------- context documents and the shared context ---------- */

const SEED_CONTEXTS: { title: string; audience: string; body: string }[] = [
  {
    title: "Company operating principles",
    audience: "staff",
    body: `Everyone at RADOF-Ai reads this note, whatever their rank.

- **Report the truth early.** A slip raised on day two is a plan change; the same slip on day twelve is a surprise.
- **Name the owner.** Every action has one named person and a date.
- **Keep the board current.** If the work moved, the card moves the same day.
- **Ask up the chain, not around it.** The ladder exists so questions reach someone who can answer them.`,
  },
  {
    title: "Officer escalation path",
    audience: "officer",
    body: `Officers own a specialism and report to a manager. Use this path before escalating further.

| Situation | First contact | Escalate to |
| --- | --- | --- |
| Blocked on another team | Your manager | General Manager |
| Delivery risk on a live project | Project lead | Manager, then GM |
| Security or credential concern | Manager | CTO, immediately |
| Cost or vendor commitment | Manager | CFO |

Bring the fact, the impact and the decision you need. Never escalate a problem without those three.`,
  },
  {
    title: "Management reporting standard",
    audience: "manager",
    body: `Managers, GMs, VPs and directors follow this when reporting upward.

1. **One screen.** Status, risk, decision needed.
2. **Numbers first.** Points delivered, points remaining, sprints closed, trend.
3. **Risk with a date.** "Integration test environment slips to 21 Nov" beats "testing is at risk".
4. **Ask for the decision you need**, not for sympathy.

Stand-up output is recorded, so quote the sprint record rather than reconstructing it from memory.`,
  },
  {
    title: "C-suite quarterly priorities",
    audience: "cto",
    body: `Restricted to the C-suite. Each quarter the executive team agrees no more than four priorities.

## This quarter

1. Ship the delivery board refresh (owner: CTO).
2. Close the audit findings on access control (owner: COO, evidence: CFO).
3. Hold engineering attrition under 8% (owner: CTO).
4. Keep run-rate flat while the portfolio grows (owner: CFO).

Anything that does not serve these four waits. If a project request competes with them, say which priority it displaces.`,
  },
];

const SEED_SHARED_NOTES = `## How this workspace is run

RADOF-Ai is a simulated enterprise: every bot has a rank, a room and a model, and the board is the single source of delivery truth.

- **Projects** on the board are live unless archived. Progress is story points delivered over story points committed.
- **Ceremonies**: a two-week sprint for Scrum-run projects, with stand-ups recorded against the sprint.
- **Meetings** are formal once they are booked with an agenda; the transcript is kept.
- **Escalation** follows the ladder: officer → manager → GM → VP → director → C-suite.

The sections below are added automatically from the live records. Edit this preamble in Context management; switch the generated sections on or off there too.`;

let contexts: Promise<void> | null = null;

/** Seeds the starter context documents and the shared-context setting once per database. */
export async function ensureContextSeed(): Promise<void> {
  if (await isCleanEnterpriseMode()) return;
  if (!contexts) {
    contexts = backfillContexts().catch((err) => {
      contexts = null;
      throw err;
    });
  }
  return contexts;
}

async function backfillContexts(): Promise<void> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(contextDocuments);
  const ownerRows = await db
    .select({ id: agents.id, rank: agents.rank, isOwner: agents.isOwner, isRetired: agents.isRetired })
    .from(agents)
    .where(eq(agents.isOwner, true));
  const authorId = resolveCeo(ownerRows)?.id ?? null;

  if (Number(n) === 0) {
    await db.insert(contextDocuments).values(
      SEED_CONTEXTS.map((context) => ({ title: context.title, body: context.body, audience: context.audience, authorId })),
    );
  }

  const setting = await db
    .select({ key: assistantSettings.key })
    .from(assistantSettings)
    .where(eq(assistantSettings.key, SHARED_CONTEXT_KEY))
    .limit(1);
  if (!setting.length) {
    await db.insert(assistantSettings).values({
      key: SHARED_CONTEXT_KEY,
      value: JSON.stringify({ notes: SEED_SHARED_NOTES, includeProjects: true, includeActivity: true, includeMeetings: true }),
    });
  }
}

/* ---------- sprint history ---------- */

const DAY = 86_400_000;

let sprints: Promise<void> | null = null;

/**
 * Gives projects created before sprint recording existed a plausible sprint history, so
 * the Scrum table has a record to show instead of a derived guess. Idempotent per project:
 * a project that already has sprint rows is left alone.
 */
export async function ensureSprintHistory(): Promise<void> {
  if (await isCleanEnterpriseMode()) return;
  if (!sprints) {
    sprints = backfillSprints().catch((err) => {
      sprints = null;
      throw err;
    });
  }
  return sprints;
}

async function backfillSprints(): Promise<void> {
  const [projectRows, taskRows, sprintRows] = await Promise.all([
    db.select().from(projects),
    db.select({ projectId: tasks.projectId, status: tasks.status, points: tasks.points }).from(tasks),
    db.select({ projectId: projectSprints.projectId }).from(projectSprints),
  ]);
  const recorded = new Set(sprintRows.map((row) => row.projectId));
  const today = todayUtc();

  for (const project of projectRows) {
    if (recorded.has(project.id)) continue;
    const projectTasks = taskRows.filter((row) => row.projectId === project.id);
    const committed = projectTasks.reduce((sum, row) => sum + row.points, 0);
    if (!committed) continue;
    const done = projectTasks.filter((row) => row.status === "done").reduce((sum, row) => sum + row.points, 0);
    const current = currentSprintNumber(project.startDate);

    const snapshotValues = (sprintId: number, startDate: string, points: number, days: number[], completedAt: (day: number) => number) =>
      days.map((day) => {
        const at = Date.parse(`${startDate}T00:00:00Z`) + (day - 1) * DAY + 9 * 3_600_000;
        const remaining = Math.max(0, points - completedAt(day));
        return { sprintId, capturedAt: new Date(at), remainingPoints: remaining, donePoints: points - remaining, source: "manual" as const };
      });

    for (let number = Math.max(1, current - 3); number < current; number += 1) {
      const window = sprintWindowFor(project.startDate, number);
      const completed = Math.min(done, Math.round((done * number) / current));
      const [row] = await db
        .insert(projectSprints)
        .values({
          projectId: project.id,
          sprintNumber: number,
          startDate: window.startDate,
          endDate: window.endDate,
          committedPoints: committed,
          completedPoints: completed,
          status: "closed",
        })
        .returning({ id: projectSprints.id });
      const days = [1, 5, 10, SPRINT_DAYS];
      await db.insert(projectSprintSnapshots).values(snapshotValues(row.id, window.startDate, committed, days, (day) => Math.round((completed * day) / SPRINT_DAYS)));
    }

    const window = sprintWindowFor(project.startDate, current);
    const [active] = await db
      .insert(projectSprints)
      .values({
        projectId: project.id,
        sprintNumber: current,
        startDate: window.startDate,
        endDate: window.endDate,
        committedPoints: committed,
        completedPoints: done,
        status: "active",
      })
      .returning({ id: projectSprints.id });
    const elapsed = sprintDayOf(window, today);
    const days = Array.from({ length: elapsed }, (_, index) => index + 1);
    if (days.length) {
      await db
        .insert(projectSprintSnapshots)
        .values(snapshotValues(active.id, window.startDate, committed, days, (day) => Math.round((done * day) / Math.max(1, elapsed))));
    }
  }
}

/* ---------- finance backfill ---------- */

let finance: Promise<void> | null = null;

/**
 * Gives the demo workspace a budget and two cost rows per project, so the finance page has
 * something real to show on a fresh install. Idempotent twice over: a project that already
 * has a budget row keeps it, and a project that already has ledger rows gets no more.
 *
 * The numbers are derived from the project's own committed points and a fixed demo rate —
 * they are stored records, not estimates computed at render time.
 */
export async function ensureFinanceSeed(): Promise<void> {
  if (await isCleanEnterpriseMode()) return;
  if (!finance) {
    finance = backfillFinance().catch((err) => {
      finance = null;
      throw err;
    });
  }
  return finance;
}

const DEMO_RATE_MINOR = 750_000;
const roundTo = (value: number, step: number) => Math.round(value / step) * step;

async function backfillFinance(): Promise<void> {
  const [projectRows, taskRows, budgetRows, entryRows, people] = await Promise.all([
    db.select({ id: projects.id, name: projects.name }).from(projects),
    db.select({ projectId: tasks.projectId, points: tasks.points }).from(tasks),
    db.select({ projectId: projectBudgets.projectId }).from(projectBudgets),
    db.select({ projectId: financeEntries.projectId }).from(financeEntries),
    db.select({ id: agents.id, rank: agents.rank, isOwner: agents.isOwner }).from(agents),
  ]);
  if (!projectRows.length) return;

  const funded = new Set(budgetRows.map((row) => row.projectId));
  const booked = new Set(entryRows.map((row) => row.projectId));
  const cfo = people.find((person) => person.rank === "cfo") ?? people.find((person) => person.isOwner) ?? null;
  const now = new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY).toISOString().slice(0, 10);

  for (const project of projectRows) {
    const points = taskRows
      .filter((row) => row.projectId === project.id)
      .reduce((sum, row) => sum + row.points, 0);
    const budgetMinor = Math.max(50_000_000, roundTo(Math.max(1, points) * DEMO_RATE_MINOR * 1.5, 5_000_000));

    if (!funded.has(project.id)) {
      await db
        .insert(projectBudgets)
        .values({
          projectId: project.id,
          budgetMinor,
          ratePerPointMinor: DEMO_RATE_MINOR,
          currency: "IDR",
          note: "Approved in the quarterly plan.",
          updatedById: cfo?.id ?? null,
        })
        .onConflictDoNothing();
    }

    if (booked.has(project.id)) continue;
    await db.insert(financeEntries).values([
      {
        projectId: project.id,
        category: "licences",
        description: `Tooling and model licences for ${project.name}`,
        amountMinor: roundTo(budgetMinor * 0.04, 100_000),
        incurredOn: daysAgo(34),
        createdById: cfo?.id ?? null,
      },
      {
        projectId: project.id,
        category: "infrastructure",
        description: "Cloud hosting and environments",
        amountMinor: roundTo(budgetMinor * 0.025, 100_000),
        incurredOn: daysAgo(9),
        createdById: cfo?.id ?? null,
      },
    ]);
  }
}

/* ---------- forecast backfill ---------- */

let forecastSeed: Promise<void> | null = null;

/**
 * Gives the demo workspace enough history to forecast against: two streams of monthly
 * revenue per project (three for even-numbered projects) across the last thirty complete
 * months, plus — for any month a project has no ledger row at all — one clearly-labelled
 * demo cost row. Every row carries "Demo seed ·" in its description, is dated in the past
 * (day-of-month jittered deterministically) and is inserted only when absent, so a fresh
 * install can show year-over-year and a re-run changes nothing. Months that already carry
 * ledger rows are left alone.
 *
 * The amounts are a fixed seasonal curve scaled by a gentle monthly growth trend and a
 * deterministic per-row jitter — stored records, not render-time estimates.
 */
export async function ensureForecastSeed(): Promise<void> {
  if (await isCleanEnterpriseMode()) return;
  if (!forecastSeed) {
    forecastSeed = backfillForecast().catch((err) => {
      forecastSeed = null;
      throw err;
    });
  }
  return forecastSeed;
}

const DEMO_SEASONAL = [0.82, 0.88, 0.95, 1.0, 1.06, 1.12, 1.08, 1.02, 0.97, 1.04, 1.1, 0.92]; // Jan … Dec
const DEMO_HISTORY_MONTHS = 30;

/** FNV-1a, normalised to [0, 1). Same key, same number — forever. */
const hash01 = (key: string): number => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
};

const monthKey = (date: Date): string =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;

/** The last DEMO_HISTORY_MONTHS complete months, oldest first. The month of `now` is excluded. */
function completeMonthsWindow(now: Date): { key: string; year: number; monthIndex: number; longLabel: string }[] {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); // last complete month
  const months: { key: string; year: number; monthIndex: number; longLabel: string }[] = [];
  for (let i = DEMO_HISTORY_MONTHS - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1));
    months.push({
      key: monthKey(date),
      year: date.getUTCFullYear(),
      monthIndex: date.getUTCMonth(),
      longLabel: date.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
    });
  }
  return months;
}

const REVENUE_BASE: Record<string, (projectId: number) => number> = {
  licences: (id) => 14_000_000 + id * 3_000_000,
  subscriptions: (id) => 5_000_000 + id * 1_200_000,
  services: (id) => 8_000_000 + id * 1_800_000,
};
const REVENUE_SEASON_OFFSET: Record<string, number> = { licences: 0, services: 5, subscriptions: 9 };
const COST_BASE = (projectId: number) => 6_500_000 + projectId * 1_500_000;
const COST_CATEGORIES = ["infrastructure", "licences", "vendor"] as const;

async function backfillForecast(): Promise<void> {
  const [projectRows, revenueRows, ledgerRows, people] = await Promise.all([
    db.select({ id: projects.id, name: projects.name }).from(projects),
    db.select({ projectId: revenueEntries.projectId }).from(revenueEntries),
    db.select({ projectId: financeEntries.projectId, incurredOn: financeEntries.incurredOn }).from(financeEntries),
    db.select({ id: agents.id, name: agents.name, rank: agents.rank, isOwner: agents.isOwner }).from(agents),
  ]);
  if (!projectRows.length) return;

  const projectsWithRevenue = new Set(revenueRows.map((row) => row.projectId));
  const monthsWithLedger = new Set(ledgerRows.map((row) => `${row.projectId}:${row.incurredOn.slice(0, 7)}`));
  const cfo = people.find((person) => person.rank === "cfo") ?? people.find((person) => person.isOwner) ?? null;
  const actorId = cfo?.id ?? null;
  const actorName = cfo?.name ?? "";
  const months = completeMonthsWindow(new Date());

  for (const project of projectRows) {
    /* Revenue: one row per stream per complete month, only when the project has none at all. */
    if (!projectsWithRevenue.has(project.id)) {
      const streams = project.id % 2 === 0 ? ["licences", "services", "subscriptions"] : ["licences", "services"];
      const values: (typeof revenueEntries.$inferInsert)[] = [];
      months.forEach((month, t) => {
        const growth = 1 + 0.014 * t; // a gentle, permanent-looking rise across the window
        for (const stream of streams) {
          const season = DEMO_SEASONAL[(month.monthIndex + REVENUE_SEASON_OFFSET[stream]) % 12];
          const jitter = 0.82 + 0.36 * hash01(`rev:${project.id}:${stream}:${month.key}`);
          const amountMinor = Math.max(900_000, roundTo(REVENUE_BASE[stream](project.id) * season * growth * jitter, 100_000));
          const day = 9 + Math.floor(hash01(`rev-day:${project.id}:${stream}:${month.key}`) * 13); // 9 … 21
          const recognisedOn = `${month.key}-${String(day).padStart(2, "0")}`;
          values.push({
            projectId: project.id,
            stream,
            description: `Demo seed · ${stream} revenue — ${month.longLabel}`,
            amountMinor,
            recognisedOn,
            createdById: actorId,
            createdByName: actorName,
            createdAt: new Date(Date.UTC(month.year, month.monthIndex, day, 12)),
          });
        }
      });
      if (values.length) await db.insert(revenueEntries).values(values);
    }

    /* Cost: one row per complete month that has no ledger row for this project. */
    const costValues: (typeof financeEntries.$inferInsert)[] = [];
    months.forEach((month, t) => {
      if (monthsWithLedger.has(`${project.id}:${month.key}`)) return;
      const growth = 1 + 0.014 * t;
      const season = DEMO_SEASONAL[(month.monthIndex + 5) % 12];
      const jitter = 0.8 + 0.4 * hash01(`cost:${project.id}:${month.key}`);
      const amountMinor = Math.max(700_000, roundTo(COST_BASE(project.id) * season * growth * jitter, 100_000));
      const day = 5 + Math.floor(hash01(`cost-day:${project.id}:${month.key}`) * 11); // 5 … 15
      const incurredOn = `${month.key}-${String(day).padStart(2, "0")}`;
      const category = COST_CATEGORIES[t % COST_CATEGORIES.length];
      costValues.push({
        projectId: project.id,
        category,
        description: `Demo seed · ${category} for ${project.name} — ${month.longLabel}`,
        amountMinor,
        incurredOn,
        createdById: actorId,
        createdByName: actorName,
        createdAt: new Date(Date.UTC(month.year, month.monthIndex, day, 12)),
      });
    });
    if (costValues.length) await db.insert(financeEntries).values(costValues);
  }
}

/** Clears per-process seed promises after an explicit enterprise-mode transition. */
export function resetSeedMemo(): void {
  seeded = null;
  contexts = null;
  sprints = null;
  finance = null;
  forecastSeed = null;
}
