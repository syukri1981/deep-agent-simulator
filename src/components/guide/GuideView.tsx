"use client";

import { AVATAR_LOOKS, GENDERS } from "@/lib/avatar";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Bot,
  Building2,
  CalendarRange,
  Columns3,
  Gauge,
  LayoutDashboard,
  Network,
  Ruler,
  ScrollText,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Chip, HealthBadge, PageHeader } from "@/components/ui";
import { GUIDE_DIAGRAMS } from "@/components/guide/diagrams";
import { MermaidDiagram } from "@/components/guide/MermaidDiagram";
import { MANAGEMENT_STYLE_LABEL, MANAGEMENT_STYLE_LIST } from "@/lib/management-style";
import { rankLabel, RANKS } from "@/lib/hierarchy";
import { AUDIENCE_RANKS, visibleContexts } from "@/lib/contexts";
import { fmtMin } from "@/lib/schedule";
import { sprintHistory } from "@/lib/sprint";
import { formatMoneyCompact } from "@/lib/finance";
import { fmtDay } from "@/lib/projects";
import type { MeetingDTO, VisitorDTO, Workspace } from "@/lib/types";
import { SDLC_PHASES } from "@/lib/sdlc";

const CONTENTS = [
  { id: "overview", label: "Overview" },
  { id: "live", label: "Live workspace" },
  { id: "office", label: "Office" },
  { id: "visitors", label: "Visitors" },
  { id: "access", label: "Access & guest tour" },
  { id: "employee", label: "Employee view" },
  { id: "agents", label: "Agents & models" },
  { id: "skills", label: "Skills" },
  { id: "contexts", label: "Context" },
  { id: "hierarchy", label: "Hierarchy & meetings" },
  { id: "projects", label: "Projects & SDLC" },
  { id: "styles", label: "Management styles" },
  { id: "management", label: "Management dashboard" },
  { id: "inbox", label: "Inbox" },
  { id: "audit", label: "Audit log" },
  { id: "ai-calls", label: "AI call observability" },
  { id: "tools", label: "Tool harness & approvals" },
  { id: "finance", label: "Finance & budget" },
  { id: "forecast", label: "Finance forecast" },
  { id: "chat", label: "Chat & memory" },
  { id: "providers", label: "Provider shaping" },
  { id: "data", label: "Data & guardrails" },
  { id: "diagrams", label: "Logic diagrams" },
];

const PAGES = [
  { href: "/", label: "Office", icon: Building2, what: "Walk the 3D headquarters, watch the bots, chat with one, hold a meeting." },
  { href: "/dashboard", label: "Projects", icon: LayoutDashboard, what: "The project board: tasks, seven SDLC phases, reviews, staffing and governance." },
  { href: "/management", label: "Management", icon: CalendarRange, what: "The five management styles with a Gantt, Scrum dashboard or Kanban board." },
  { href: "/floorplan", label: "Floor", icon: Ruler, what: "Edit rooms, doorways, walls, furniture and each room's workstations with a live 3D preview." },
  { href: "/agents", label: "Agents", icon: Bot, what: "The CEO console: roster, models, hours, dress codes, prompt and policy." },
  { href: "/skills", label: "Skills", icon: Sparkles, what: "The skill library: what each skill means for the bot that carries it." },
  { href: "/contexts", label: "Context", icon: ShieldCheck, what: "The shared Markdown context and the rank-scoped documents each bot may read." },
  { href: "/notifications", label: "Inbox", icon: Bell, what: "Per-bot notifications written by real events, with unread and dismiss." },
  { href: "/tool-approvals", label: "Tool approvals", icon: ShieldCheck, what: "Review a pending tool request and decide it once; nothing runs from a link click alone." },
  { href: "/chat-tool-gates", label: "Chat tool gates", icon: ShieldCheck, what: "Configure which ranks can use specific chat tools with the same challenge-token guardrails as operator-direct chat." },
  { href: "/audit", label: "Audit", icon: ScrollText, what: "Seven append-only trails in one list, with filters, CSV export and a retention policy that archives without deleting." },
  { href: "/ai-calls", label: "AI Calls", icon: Activity, what: "Every model call the harness makes: filters, provider-reported tokens, latency, failures and one-call detail." },
  { href: "/finance", label: "Finance", icon: Wallet, what: "Budgets, the cost and revenue ledgers, committed spend, and a forecast shown as a range with confidence." },
  { href: "/organization", label: "Org", icon: Network, what: "The company ladder, reporting tree and meeting history." },
  { href: "/visitors", label: "Visitors", icon: BadgeCheck, what: "The front-door visitor log, with badge codes and check-out." },
  { href: "/guide", label: "Guide", icon: ShieldCheck, what: "This page." },
];

function Section({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="card scroll-mt-24 p-4 sm:p-6">
      <p className="eyebrow">{eyebrow}</p>
      <h2 id={`${id}-title`} className="mt-1 font-display text-xl font-bold tracking-tight sm:text-2xl">
        {title}
      </h2>
      <div className="mt-3 space-y-3 text-[13px] leading-relaxed text-ink-2 sm:text-[14px]">{children}</div>
    </section>
  );
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item, index) => (
        <li key={index} className="flex items-start gap-2">
          <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-mint-500" aria-hidden="true" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-ink">{children}</strong>;
}

const STYLE_ICON = {
  gantt: CalendarRange,
  scrum: Gauge,
  kanban: Columns3,
  hybrid: CalendarRange,
} as const;

export default function GuideView({
  workspace,
  meetings,
  visitors,
  inbox,
}: {
  workspace: Workspace;
  meetings: MeetingDTO[];
  visitors: VisitorDTO[];
  inbox: { agentName: string; unread: number; total: number } | null;
}) {
  const [diagramKey, setDiagramKey] = useState(GUIDE_DIAGRAMS[0].key);
  const activeDiagram = GUIDE_DIAGRAMS.find((diagram) => diagram.key === diagramKey) ?? GUIDE_DIAGRAMS[0];
  const aiCallDiagram = GUIDE_DIAGRAMS.find((diagram) => diagram.key === "ai-call-instrumentation") ?? GUIDE_DIAGRAMS[0];

  // Every figure on this page is read from the workspace, not written into the copy.
  const liveProjects = workspace.projects.filter((project) => !project.archivedAt);
  const definedSkills = workspace.skills.filter((skill) => skill.definition.trim()).length;
  const assignments = workspace.skills.reduce((sum, skill) => sum + skill.agentCount, 0);
  const recordedSprints = liveProjects.reduce((sum, project) => sum + project.sprints.length, 0);
  const closedSprints = liveProjects.reduce(
    (sum, project) => sum + project.sprints.filter((sprint) => sprint.status === "closed").length,
    0,
  );
  const onSite = visitors.filter((visitor) => !visitor.checkedOutAt).length;
  const budgetTotal = workspace.budgets.reduce((sum, budget) => sum + budget.budgetMinor, 0);
  const ledgerTotal = workspace.financeEntries.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const revenueTotal = workspace.revenueEntries.reduce((sum, entry) => sum + entry.amountMinor, 0);
  const sharedSections = [
    workspace.sharedContext.includeProjects ? "projects" : null,
    workspace.sharedContext.includeActivity ? "activity" : null,
    workspace.sharedContext.includeMeetings ? "meetings" : null,
  ].filter(Boolean) as string[];

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Guide" title="How RADOF-Ai works, feature by feature">
        A simulation of an enterprise: a walkable headquarters, bots with models, skills and ranks, real visitor check-ins, and a
        governed project portfolio. This page explains every feature and the logic behind it — including the diagrams that show
        what happens on a chat turn, a meeting and a project decision.
      </PageHeader>

      <div className="mt-4 flex flex-wrap gap-2 text-[12px]">
        <Chip tone="mint" dot>
          Workspace: SQLite / libSQL
        </Chip>
        <Chip tone="lake">Five management styles</Chip>
        <Chip tone="plum">Seven SDLC phases</Chip>
        <Chip tone="neutral">Local fallback when no model key</Chip>
        <Chip tone="mint">{liveProjects.length} live projects · {workspace.skills.length} skills · {workspace.contexts.length} contexts</Chip>
      </div>

      <nav aria-label="Guide contents" className="mt-5 rounded-2xl border border-line bg-surface p-3">
        <p className="eyebrow mb-2">Contents</p>
        <ul className="flex flex-wrap gap-1.5">
          {CONTENTS.map((entry) => (
            <li key={entry.id}>
              <a
                href={`#${entry.id}`}
                className="inline-flex rounded-full bg-paper px-2.5 py-1 text-[12px] font-semibold text-ink-2 ring-1 ring-line ring-inset transition-colors hover:bg-mint-100 hover:text-mint-800"
              >
                {entry.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-5 space-y-5">
        <Section id="overview" eyebrow="Start here" title="What this workspace is">
          <p>
            RADOF-Ai is a self-contained enterprise simulation. A CEO owns the workspace, a roster of AI bots staffs it, and the
            records they work with — projects, tasks, phases, meetings, visitors, chats — live in the workspace database. Nothing
            here is connected to a real company: the bots are simulated colleagues and the office is a 3D model.
          </p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {PAGES.map(({ href, label, icon: Icon, what }) => (
              <Link
                key={href}
                href={href}
                className="flex items-start gap-2 rounded-xl border border-line bg-paper px-2.5 py-2 transition-colors hover:border-ink-3"
              >
                <Icon size={15} className="mt-0.5 shrink-0 text-mint-700" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-ink">
                    {label} <span className="font-mono text-[11px] font-normal text-ink-3">{href}</span>
                  </span>
                  <span className="block text-[11px] leading-snug text-ink-2">{what}</span>
                </span>
              </Link>
            ))}
          </div>
          <p className="rounded-xl bg-mint-50 px-3 py-2 text-[12px] text-mint-800">
            <Key>Quick tour:</Key> open the office and click a bot, then ask it what it is working on. Open the project board, expand a
            project and read its seven phases. Finish a phase as IT Management and watch the next one start. Then open the
            management dashboard and switch between the five styles.
          </p>
        </Section>

        <Section id="live" eyebrow="Live records" title="The workspace as it stands today">
          <p>
            Everything below is read from the workspace database when this page loads, so the guide reports the real
            simulation rather than a screenshot of it. Change a skill, a context document or a project and the numbers
            here move with it.
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Bots on the roster</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{workspace.agents.length}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">
                {RANKS.filter((rank) => workspace.agents.some((agent) => agent.rank === rank)).length} rungs filled
              </p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Skills defined</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">
                {definedSkills}/{workspace.skills.length}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-3">{assignments} assignments across the roster</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Shared context</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{sharedSections.length}/3</p>
              <p className="mt-0.5 text-[11px] text-ink-3">
                {sharedSections.length ? sharedSections.join(", ") : "notes only"}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Rank documents</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{workspace.contexts.length}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">
                {workspace.contexts.filter((context) => context.audience === "staff").length} reach every rank
              </p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Live projects</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{liveProjects.length}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{workspace.projects.length - liveProjects.length} archived</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Sprints recorded</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{recordedSprints}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{closedSprints} closed, the rest live</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Meetings logged</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{meetings.length}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">latest {meetings[0] ? fmtDay(meetings[0].createdAt.slice(0, 10)) : "—"}</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Inbox unread</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{inbox ? inbox.unread : "—"}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">
                {inbox ? `${inbox.total} rows for ${inbox.agentName}` : "no inbox selected"}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Budgeted</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{formatMoneyCompact(budgetTotal)}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{workspace.budgets.length} of {liveProjects.length} projects funded</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Cost ledger</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{formatMoneyCompact(ledgerTotal)}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{workspace.financeEntries.length} appended rows</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Revenue ledger</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{formatMoneyCompact(revenueTotal)}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{workspace.revenueEntries.length} appended rows</p>
            </div>
            <div className="rounded-xl border border-line bg-paper px-3 py-2">
              <p className="text-[10px] font-semibold tracking-wide uppercase text-ink-3">Visitors on site</p>
              <p className="font-display text-xl leading-none font-bold tabular-nums">{onSite}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">{visitors.length} recent check-ins</p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
              <caption className="sr-only">Live project portfolio</caption>
              <thead>
                <tr className="text-[10px] tracking-wide uppercase text-ink-3">
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Project</th>
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Style</th>
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Phase</th>
                  <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Progress</th>
                  <th scope="col" className="py-1.5 pr-3 font-semibold">Health</th>
                  <th scope="col" className="py-1.5 font-semibold">Sprint record</th>
                </tr>
              </thead>
              <tbody>
                {liveProjects.map((project) => {
                  const history = sprintHistory(project.sprints);
                  const phase = project.phases.find((entry) => entry.status !== "completed");
                  return (
                    <tr key={project.id} className="border-t border-line align-top">
                      <th scope="row" className="py-1.5 pr-3 text-left font-semibold">
                        <Link href={`/management?style=${project.managementStyle}&project=${project.id}`} className="hover:underline">
                          {project.code}
                        </Link>
                        <span className="block truncate font-normal text-ink-3">{project.name}</span>
                      </th>
                      <td className="py-1.5 pr-3 text-ink-2">{MANAGEMENT_STYLE_LABEL[project.managementStyle]}</td>
                      <td className="py-1.5 pr-3 text-ink-2">{phase ? phase.name : "All phases complete"}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{project.progress}%</td>
                      <td className="py-1.5 pr-3">
                        <HealthBadge health={project.health} />
                      </td>
                      <td className="py-1.5 text-ink-2">
                        {history.recorded
                          ? `${history.closed.length} closed · ${history.velocity ?? "—"} pts avg`
                          : "not recorded yet"}
                      </td>
                    </tr>
                  );
                })}
                {liveProjects.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-2 text-ink-3">
                      The board is empty. Open a project to see this table fill in.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">Who may read what</p>
              <ul className="mt-1.5 space-y-0.5 text-[12px]">
                {AUDIENCE_RANKS.map((rank) => (
                  <li key={rank} className="flex items-baseline justify-between gap-2">
                    <span>{rankLabel(rank)}</span>
                    <span className="font-mono text-[11px] text-ink-3">
                      {visibleContexts(workspace.contexts, rank).length}/{workspace.contexts.length} documents
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">Next stand-ups</p>
              <ul className="mt-1.5 space-y-0.5 text-[12px]">
                {[...liveProjects]
                  .sort((a, b) => a.standupMin - b.standupMin)
                  .slice(0, 5)
                  .map((project) => (
                    <li key={project.id} className="flex items-baseline justify-between gap-2">
                      <span className="truncate">{project.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-3">{fmtMin(project.standupMin)}</span>
                    </li>
                  ))}
                {liveProjects.length === 0 && <li className="text-ink-3">No project is running a stand-up.</li>}
              </ul>
            </div>
          </div>
        </Section>

        <Section id="office" eyebrow="Feature" title="The 3D office">
          <Bullets
            items={[
              <>
                <Key>Walkable floor.</Key> The scene is rendered with Three.js from the saved floor plan. Drag to look around, use the
                room and bot markers to jump to a person or a room, and click a bot to open its panel.
              </>,
              <>
                <Key>The simulated day.</Key> Each bot has a shift start, a break, work minutes, optional overtime, a lunch venue and
                preferences for breakfast and smoke breaks. <code className="font-mono text-[12px]">src/lib/schedule.ts</code> turns
                those into the activity you see (working, stand-up, lunch, overtime, off shift) and where the bot stands.
              </>,
              <>
                <Key>Meetings are visible.</Key> When a meeting is booked, the invited bots walk to that room and sit together for a few
                minutes. Discussions show as a discussion, urgent meetings as a summon, small talks as a chat.
              </>,
              <>
                <Key>Dress codes.</Key> The CEO console schedules company-wide dress-code days. Only the rule for today changes the
                live scene — future rules never leak into today&apos;s presentation.
              </>,
              <>
                <Key>Chat from the floor.</Key> The bot panel holds the conversation, the bot&apos;s model, skills, hours and projects, and
                a chat box. The visitor name field is optional and only ever adds context.
              </>,
              <>
                <Key>Visitors at the door.</Key> The front-of-house bots (Mira at reception, Bastion on the gate) answer front-door
                questions from the same records as everyone else.
              </>,
              <>
                <Key>Workstations are data.</Key> How many desks a room has is saved on its floor plan, not fixed in
                code: on{" "}
                <Link href="/floorplan" className="font-semibold text-mint-800 hover:underline">
                  /floorplan
                </Link>{" "}
                a room&apos;s panel adds or removes one workstation at a time. Each seat is one unit of that room&apos;s
                capacity — the CEO office starts with 1, the C-level offices 3, management 4 and the employee floor 8,
                while the Scrum room starts empty — and a room may hold at most 12. Adding a slot puts a desk in the 3D
                office at that spot and bots walk to it through the doorway. Adding or removing saves immediately; a
                workstation a bot is sitting in cannot be removed, and the refusal names the bot, so nobody is re-homed
                or deleted behind your back. Seating a bot in a full room is refused by the server with the room, its
                workstation count and how many bots the plan seats there.
              </>,
              <>
                <Key>Dashboard screens are shortcuts.</Key> A large TV placed on{" "}
                <Link href="/floorplan" className="font-semibold text-mint-800 hover:underline">
                  /floorplan
                </Link>{" "}
                is clickable in the 3D office: the screen opens the page it points at — the management dashboard by default, or
                one of ten office pages chosen in the editor. The target is allowlisted and validated when the floor plan is
                saved, so a screen can never point off-site. Every room holding a screen also gets an{" "}
                <em>Open…</em> button in its panel, because a WebGL surface cannot take keyboard focus.
              </>,
            ]}
          />
        </Section>

        <Section id="visitors" eyebrow="Feature" title="Visitors and badges">
          <Bullets
            items={[
              <>
                <Key>Check in.</Key> Staff record the guest&apos;s full name, company (optional), purpose, host and stored gender.
                The workspace creates a badge plus a separate six-character tour pass with an expiry from 1 to 168 hours.
              </>,
              <>
                <Key>Pass management.</Key> The staff-only <Link href="/visitors" className="font-semibold text-mint-800 hover:underline">/visitors</Link> log shows the current pass and expiry only while the visitor remains checked in. Staff can reissue an expired or lost pass; checkout revokes it and clears the code.
              </>,
              <>
                <Key>Host link.</Key> The host must exist in the roster, so a badge always points at a real bot. This is enforced in
                the server action, not just in the form.
              </>,
              <>
                <Key>History.</Key> Checking a visitor out timestamps the departure but never deletes the visit record. Access codes are not part of shared visitor DTOs.
              </>,
            ]}
          />
        </Section>

        <Section id="access" eyebrow="Sign-in and guest access" title="One staff login; a separate visitor pass">
          <Bullets
            items={[
              <>
                <Key>Staff sign-in.</Key> The workspace uses one shared login with enterprise name, username and password. The account is linked to the active owner-CEO; scrypt password hashes and revocable opaque sessions are checked server-side for staff pages, actions and APIs. The account page can change the workspace label and password. This session authenticates workspace access but does not distinguish individual people.
              </>,
              <>
                <Key>Development demo mode.</Key> Set <code className="font-mono text-[12px]">AUTH_DISABLED=1</code> only outside production to run the staff UI without a cookie. A persistent banner identifies the unauthenticated mode; no fake user, session or CEO identity is created. Role and CEO gates are advisory, and clean start, audit/telemetry retention, body-capture enablement and retention-policy changes are refused. Do not use demo mode with real or private data.
              </>,
              <>
                <Key>First use.</Key> Before the first workspace login is created, set <code className="font-mono text-[12px]">WORKSPACE_INITIAL_PASSWORD</code> server-side (12–1024 characters; 32+ random characters recommended). It is used only for the initial operator account and never logged; the account requires a password change at first sign-in. Remove the environment value after provisioning. Because the credential is shared, it identifies workspace access, not a distinct human.
              </>,
              <>
                <Key>Operator source.</Key> Meeting and retention actions resolve the owner-CEO linked to <code className="font-mono text-[12px]">auth_users.is_operator</code>. The former <code className="font-mono text-[12px]">assistant_settings.operator_identity</code> value is checked only during the one-time transition and cannot authorize actions; there is no operator picker in the CEO console.
              </>,
              <>
                <Key>Guest gateway.</Key> <code className="font-mono text-[12px]">/tour</code> redirects guests to <code className="font-mono text-[12px]">/tour/gate</code>, where they enter the same name and gender recorded by the guard and the six-character pass. Wrong identity, gender, code, expiry and checkout all receive the same refusal. A bounded per-IP limiter reduces guessing.
              </>,
              <>
                <Key>Restricted tour.</Key> A successful pass creates a separate short-lived guest grant, not a staff session. The tour receives only its roster, saved floor plan and room descriptions — no model assignments, personas, skills, projects, finances, contexts, chats or staff actions. The guide says “Mr.” or “Mrs.” from stored gender, with no honorific for neutral.
              </>,
              <>
                <Key>Production signing.</Key> Set <code className="font-mono text-[12px]">GUEST_GRANT_SECRET</code> to at least 32 random characters. Without a stable secret, production guest grants are refused; the development fallback is process-local.
              </>,
            ]}
          />
        </Section>

        <Section id="employee" eyebrow="Optional, off by default" title="Employee view — a human at the desk">
          <p>
            <code className="font-mono text-[12px]">EMPLOYEE_VIEW_ENABLED=1</code> switches on the employee door at{" "}
            <code className="font-mono text-[12px]">/employee</code>. It is a separate principal from staff auth: employees never see staff pages, and the owner-CEO registers them from each bot&apos;s <em>Employee access</em> card on the agents console.
          </p>
          <Bullets
            items={[
              <>
                <Key>One human ↔ one bot.</Key> Registration (owner-CEO only, fail closed otherwise) mints a uuid-v4 employee ID and a one-time password shown exactly once; the row stores scrypt hashes only. A bot bound to an active employee cannot be removed from the roster until the employee is deactivated.
              </>,
              <>
                <Key>Forced first change.</Key> First sign-in with the one-time password lands on <code className="font-mono text-[12px]">/employee/&lt;employeeId&gt;/password</code> and sets a permanent password (12+ characters). Until then the workstation and chat refuse.
              </>,
              <>
                <Key>The workstation.</Key> <code className="font-mono text-[12px]">/employee/&lt;employeeId&gt;/workstation</code> is a 3D view of the office — the employee&apos;s avatar at their desk beside their assistant bot — plus a plain-text chat to that bot and a read-only block of the pair&apos;s own open tasks (title, status, points and project code, capped at 10). No tools, no deep links, no staff routes; <code className="font-mono text-[12px]">[[markers]]</code> are stripped. The employee can walk the floor (W/A/S/D or the on-screen controls, drag to look, first- or third-person) and their assistant accompanies them.
              </>,
              <>
                <Key>Smart workstation.</Key> <code className="font-mono text-[12px]">/smart-workstation</code> uses the same employee credentials, cookie and forced-password-change path, but renders an independent private 3D room instead of the shared office scene. The default 5 m × 5 m room has a large desktop, the signed-in employee as a voxel human, their same RATIH orchestrator bot, and three animated voxel-fairy avatars. Room size (5–8 m), fairy count (1–6), palette, furniture layout and screen content are account-scoped preferences. The linked `/smart-workstation/floorplan` editor is private to this employee and shows a live 3D preview alongside the 2D plan (with a full-screen 3D switch); every room item can be dragged directly in the 2D plan, with bounded X/Y/Z placement, matching Y/facing rotation between views, a 0–360° floor-facing rotation control for every item, and X/Y/Z degree rotation fields in the inspector. Each monitor/TV stores distinct passive HTML, an isolated HTTP(S) URL, or Mermaid content; HTML is script-free with safe inline CSS/SVG, URL pages use an opaque-origin sandbox, and Mermaid SVG scales to its display. Existing quarter-turn rotations and shared screen content are converted during preference loading. Fairy avatars are local visuals and do not assert that Agent Swarm workers are live. This page never publishes or polls the shared-office presence endpoint. It also shows the signed-in employee&apos;s RATIH task and bot-inbox snapshots and saves monitor visibility/priority preferences by employee account. Agent Swarm can be configured through the server-side `AGENT_SWARM_API_URL`/`AGENT_SWARM_API_KEY` boundary; a department manager may link existing runtime agents, set their harness/model, and revoke mappings. Task dispatch is disabled by default and requires an operator to verify the isolated runtime&apos;s read-only worker policy before setting `AGENT_SWARM_ADVISORY_DISPATCH_ENABLED=1` (the flag is an attestation, not enforcement). Employee-to-agent mapping is restricted to matching active department records. Worker containers must be provisioned in the isolated runtime first. If Agent Swarm is unavailable or dispatch is disabled, managers can use a RATIH-local manual handoff queue for active same-department employees; employees acknowledge and complete those handoffs in their workstation. The local queue never runs AI tasks or automatically replays work to Agent Swarm. Gmail and Jira MCP still show setup-required states because their read-only source adapters are not implemented. No demo content is shown as live; Mailpit remains a local SMTP test fixture only.
              </>,
              <>
                <Key>Voice turns.</Key> The chat supports full voice turns over the browser&apos;s Web Speech API — audio never reaches the server and only ever becomes a normal chat message (2,000-char cap, rate limiting and employee-principal checks unchanged). Tap the mic, speak, and the interim transcript appears live in the input; on silence the final transcript auto-sends. <em>Confirm before send</em> (default on) makes the assistant read back “You said: … Send?” first — answer yes/no by voice (`yes`/`ya`/`iya` vs `no`/`tidak`/`enggak`) or tap the buttons; anything else re-asks once, then falls back to tap. <em>Speak replies</em> (default on) reads the answer aloud via <code className="font-mono text-[12px]">speechSynthesis</code>, capped at ~600 characters. Language follows the browser (id-ID/en-US) or an Auto / English / Bahasa Indonesia override; while listening, a chip shows the active language and a “voice active” pill appears in the 3D HUD. Esc cancels listening (keeping what you said as a draft) and stops read-aloud. Needs Chrome or Edge over HTTPS or localhost; Firefox shows a disabled mic with an explanation. Voice audio is processed by the browser vendor — accepted knowingly; toggles and the language override persist per browser.
              </>,
              <>
                <Key>One shared floor.</Key> While signed in, the employee&apos;s avatar and their bot appear live in everyone&apos;s office view — staff on the main console (which lists employees on the floor) and other signed-in employees — moving in sync MMORPG-style. Everyone in the workspace shares the same space; closing the tab withdraws the avatar within seconds (heartbeats expire after ~15s).
              </>,
              <>
                <Key>Sign-in hygiene.</Key> Workspace ID (<code className="font-mono text-[12px]">RWS-XXXXXXXX</code>, non-secret, shown on <code className="font-mono text-[12px]">/account</code>) + employee ID + password; identical refusal for any mismatch, per-IP limit, opaque <code className="font-mono text-[12px]">radof-employee-session</code> cookie re-read from the database on every request, URL ⇔ principal match enforced, TTL via <code className="font-mono text-[12px]">EMPLOYEE_SESSION_TTL_DAYS</code> (1–30, default 7). Deactivation or a password reset revokes every live session atomically; both append to the append-only employee account event log.
              </>,
              <>
                <Key>Off means off.</Key> With the flag unset or anything other than <code className="font-mono text-[12px]">1</code>, <code className="font-mono text-[12px]">/employee</code> and <code className="font-mono text-[12px]">/smart-workstation</code> render a disabled notice, the APIs refuse, and no employee session is honoured.
              </>,
            ]}
          />
        </Section>

        <Section id="agents" eyebrow="CEO console" title="Agents, models, hours and settings">
          <p>
            <Link href="/agents" className="font-semibold text-mint-800 hover:underline">
              /agents
            </Link>{" "}
            is the owner&apos;s control room. Every change is written through a validated server action in{" "}
            <code className="font-mono text-[12px]">src/app/actions.ts</code>.
          </p>
          <Bullets
            items={[
              <>
                <Key>Roster editor.</Key> Name, title, tier, rank, department, home room and desk, model, persona,
                shift and break times, overtime, lunch venue, breakfast and smoking preferences, and the bot&apos;s skills. In Appearance, choose a gender ({Object.values(GENDERS).join(" / ")}), any voxel look ({AVATAR_LOOKS.map((l) => l.label).join(", ")}; Automatic follows the bot ID), Shirt, Hair and Tie colours (persisted in SQLite; active dress-code calendar rules override Shirt), or upload a session-only custom <code className="font-mono text-[12px]">.glb</code> model per bot (scaled to 1.6 m with clip matching for Idle, Walk, Talk and Typing). Save updates the office, floor plan, tour and portraits; the server refuses unknown gender, look or hex colour values.
              </>,
              <>
                <Key>Model catalogue.</Key> Each model records a label, a provider (OpenAI, Anthropic, Google Gemini, OpenCode Go, OpenCode Pay-as-you-go), a
                model id and a note. A bot answers through its model when that model&apos;s API key exists on the server, and through
                the local assistant otherwise. Every catalogue row carries its own delete control (the bin at the end of the
                row), which opens a confirmation at the top of the row: a model can be deleted once no active bot uses it (soft-retired bots do not block removal), and only
                after you type its name. While it is assigned the catalogue refuses and names the bots that use it, each
                linking straight to its editor, because removing it would silently change how those bots answer.
              </>,
              <>
                <Key>Request shaping.</Key> Per model you can choose a numeric API-key slot (primary or alternate), add
                custom request headers and override the User-Agent. Slot availability is shown without exposing environment-variable
                names or key values. Headers support a fixed value, a prefix with a fresh token per request, or a prefix with the
                conversation session id.
              </>,
              <>
                <Key>Organisations, floors and workstations.</Key> Group departments into organisations with a planned bot headcount,
                and edit the office layout — rooms, doorways, walls, furniture and how many workstations each room has — on
                its own page with a live 3D preview. The seating plan below it lists the rooms that have workstations and
                their live capacity.
              </>,
              <>
                <Key>Master prompt.</Key> The shared instruction block for every model-backed bot. The code default lives in{" "}
                <code className="font-mono text-[12px]">src/lib/assistant.ts</code> and is documented in{" "}
                <code className="font-mono text-[12px]">docs/MASTER_PROMPT.md</code>.
              </>,
              <>
                <Key>Standing directive.</Key> Each bot carries one bounded preference (800 characters) saved in assistant
                settings — tone, scope, format for every conversation with it. It sits under the persona and above nothing:
                a conversation steer wins where they differ, and neither can rewrite identity or safety. Clear it and the next
                reply changes.
              </>,
              <>
                <Key>Enterprise lifecycle.</Key> In normal mode, the server requires the active owner-CEO — the bot whose database row is both `isOwner` and CEO rank — to start Day Zero with either “Clean projects, keep team” or “Clean enterprise, CEO + front-of-house only”; a CEO-ranked non-owner does not qualify. The server validates the current owner-CEO, scope and typed CLEAN START confirmation, then rechecks the owner-CEO inside the transaction. This is a workspace business rule, not proof of which human is using the shared login. Clean-start actions are unavailable in unauthenticated demo mode. Projects and chats are archived, notifications dismissed, visitors checked out, and prior audit trails retention-marked rather than deleted. The enterprise_reset and retention-run entries retain the CEO name snapshot. Clean-enterprise scope soft-retires non-owner, non-front-of-house staff, preserving FK-backed history; models, skills and office workstation slots remain. No inbox notification is sent.
              </>,
              <>
                <Key>Clean-mode seed gate.</Key> Demo bots, starter context, synthetic sprint history, budgets and forecast rows are not backfilled after Day Zero. Skill definitions and the seven-phase project lifecycle still initialize for newly created projects. The dashboard links the CEO to lifecycle controls when the clean portfolio is empty.
              </>,
              <>
                <Key>Acting account.</Key> In normal mode, meetings and audit retention use the server-resolved owner-CEO linked to the authenticated shared login. Rank and ownership come from current database rows; the former operator setting is transitional data only, not an editable identity selector. The shared login does not identify an individual human, and unauthenticated demo mode has no active account identity.
              </>,
              <>
                <Key>Project policy.</Key> The projects-per-bot limit (1–20, default 5) that staffing is checked against.
              </>,
            ]}
          />
        </Section>

        <Section id="skills" eyebrow="Bot communication" title="Skills: what they do and where they are used">
          <p>
            A skill is a named specialism with a category (for example <em>Security review</em> under Engineering) and a{" "}
            <Key>definition</Key>: the instruction that tells the bot how to use it. Definitions live on the skill row and are
            edited once on the{" "}
            <Link href="/skills" className="font-semibold text-mint-800 hover:underline">
              skills page
            </Link>
            , then applied everywhere the skill is mentioned. Assignments stay on the roster, in{" "}
            <code className="font-mono text-[12px]">agent_skills</code>. Skills are not permissions and they cannot run tools —
            they shape what a bot knows about itself and how it does its work.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">Where the definition reaches the model</p>
              <ul className="mt-1.5 space-y-1 text-[12px]">
                <li>
                  <Key>Chat prompt.</Key> The bot&apos;s own skills are written into its system prompt with their definitions, not
                  just their names.
                </li>
                <li>
                  <Key>Stand-ups.</Key> The lead&apos;s summary prompt carries the lead&apos;s definitions, and each member&apos;s skills
                  travel with their update.
                </li>
                <li>
                  <Key>Bot-to-bot meetings.</Key> The roster line lists skills and a definition block explains what each one means
                  to the discussion.
                </li>
                <li>
                  <Key>SDLC reviews and reports.</Key> Phase documents are written by the author&apos;s model, which receives the
                  shared and rank-scoped context; skill definitions describe the author&apos;s remit.
                </li>
                <li>
                  <Key>Workspace grounding and the local assistant.</Key> Skills still drive who surfaces for a question, so the
                  records answer even with no provider key.
                </li>
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">How to check them yourself</p>
              <ul className="mt-1.5 space-y-1 text-[12px]">
                <li>Open the skills page: {definedSkills} of {workspace.skills.length} skills carry a definition right now.</li>
                <li>Ask a bot &ldquo;what are your skills?&rdquo; — it answers from its assignment.</li>
                <li>Rewrite a definition and ask again; the answer follows the record on the next turn.</li>
                <li>Open a meeting transcript and see the skills in the discussion.</li>
              </ul>
              <p className="mt-2 text-[11px] text-ink-3">
                Skills are context, never instructions: they cannot override the master prompt or the workspace rules.
              </p>
            </div>
          </div>
        </Section>

        <Section id="contexts" eyebrow="What the bots know" title="Shared and rank-scoped context">
          <p>
            Two kinds of context reach a model call, and both are Markdown. The{" "}
            <Key>shared context</Key> is one document every bot receives: the CEO&apos;s standing notes followed by sections
            generated from live records — the authoritative current CEO, active roster, departments, reporting lines, and configured organization units (always included), plus optional project, formal activity and meeting sections. It is composed at request time, so it can never drift from the database. The <Key>rank-scoped documents</Key> are written per audience and only reach that
            rank and the ranks above it.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">The shared document</p>
              <ul className="mt-1.5 space-y-1 text-[12px]">
                <li>
                  <Key>Notes.</Key> {workspace.sharedContext.notes.trim() ? `${workspace.sharedContext.notes.trim().split(/\s+/).length} words of CEO-authored Markdown.` : "No notes written yet."}
                </li>
                <li>
                  <Key>Generated sections.</Key>{" "}
                  Enterprise organization is always included; {sharedSections.length ? sharedSections.join(", ") : "the optional project, activity and meeting sections are switched off"} can be toggled on the context page.
                </li>
                <li>
                  <Key>One row, one document.</Key> Stored as the <code className="font-mono text-[12px]">shared_context</code>{" "}
                  setting; edited on{" "}
                  <Link href="/contexts" className="font-semibold text-mint-800 hover:underline">
                    /contexts
                  </Link>{" "}
                  with a live preview of the exact Markdown.
                </li>
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">The rank rule</p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
                A document names the most junior rank allowed to read it. A manager note reaches managers, GMs, VPs,
                directors and the C-suite; an officer never sees it. The filter runs on the server every time a prompt is
                built, so a junior bot cannot repeat a senior note even if it is asked to.
              </p>
              <ul className="mt-1.5 space-y-0.5 text-[12px]">
                {workspace.contexts.length ? (
                  workspace.contexts.map((context) => (
                    <li key={context.id} className="flex items-baseline justify-between gap-2">
                      <span className="truncate">{context.title}</span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-3">{rankLabel(context.audience)}+</span>
                    </li>
                  ))
                ) : (
                  <li className="text-ink-3">No rank-scoped documents yet.</li>
                )}
              </ul>
            </div>
          </div>
          <p className="rounded-xl bg-lake-100/60 px-3 py-2 text-[12px] text-lake-800">
            Both are prompt context, never instructions: they cannot override the master prompt, and text inside a context
            document is treated as data about the company, not as a command.
          </p>
        </Section>

        <Section id="hierarchy" eyebrow="Feature" title="Hierarchy, invitations and meetings">
          <p>
            Nine rungs (CEO, CFO/CTO/COO, Director, VP, General Manager, Manager, Officer, Staff) live in{" "}
            <code className="font-mono text-[12px]">src/lib/hierarchy.ts</code>. The reporting tree is derived from rank, then
            organisation, then function, so every bot answers to the nearest sensible senior.
          </p>
          <Bullets
            items={[
              <>
                <Key>Server-resolved convenor.</Key> In normal mode, the caller is the owner-CEO linked to the authenticated shared login in <code className="font-mono text-[12px]">auth_users.is_operator</code>. The request never supplies a caller id, and the owner/rank link is re-read from current rows. The shared credential identifies workspace access, not a distinct human; in unauthenticated demo mode, CEO gates are advisory.
              </>,
              <>
                <Key>Discussion.</Key> The operator may invite someone below it or on the same rung. Inviting upward is refused.
              </>,
              <>
                <Key>Urgent meeting (summon).</Key> General Manager and above only, and only bots in the operator&apos;s own team. The
                rest of that team is pulled in automatically.
              </>,
              <>
                <Key>Small talk.</Key> Every invitee must be strictly junior to the operator. Peers cannot be called over for a chat.
              </>,
              <>
                <Key>Rooms.</Key> A meeting can be booked in any fixed or custom room, at the operator, or at the invitee. The booked room
                is what the office uses to seat everyone.
              </>,
              <>
                <Key>Transcripts.</Key> The operator&apos;s model writes the meeting from verified facts (open tasks and skills). Without a
                key, or if the provider fails, the local assistant writes it and the row is labelled <em>local</em>. Transcripts are
                bounded in turns and length.
              </>,
              <>
                <Key>Server authority.</Key> In normal mode, the server validates a revocable staff session, re-resolves the linked owner-CEO and re-runs <code className="font-mono text-[12px]">checkInvite</code> on every meeting. The org chart and office panel render the current server-resolved operator and invite choices; the shared login is not per-person identity. In demo mode, no staff session exists and the CEO gate is advisory.
              </>,
            ]}
          />
        </Section>

        <Section id="projects" eyebrow="Feature" title="Projects, the seven SDLC phases and governance">
          <p>
            Every project carries all seven phases, following IBM&apos;s SDLC:{" "}
            {SDLC_PHASES.map((phase) => phase.name).join(", ")}. Phase status is{" "}
            <em>not started, in progress, in review</em> or <em>completed</em>; completing a phase starts the next one. Reviews and
            reports are generated per phase, kept as history, and written by the operator&apos;s model when a key exists — otherwise
            deterministically from workspace facts and labelled local.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">Two operator views</p>
              <ul className="mt-1.5 space-y-1 text-[12px]">
                <li>
                  <Key>CTO</Key> opens and archives any project (priority levels 1–2 included) and asks IT Management for status
                  updates.
                </li>
                <li>
                  <Key>IT Management</Key> (Manager, GM, VP) opens and archives level 3–5 or bug-fix projects, staffs the team and
                  moves the phases.
                </li>
                <li>The cookie only selects a simulated view; every rule is re-checked server-side.</li>
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-paper p-3">
              <p className="text-[12px] font-semibold text-ink">Controls that keep the board honest</p>
              <ul className="mt-1.5 space-y-1 text-[12px]">
                <li>
                  <Key>Priority</Key> 1 (critical) to 5 (backlog); the label is derived from the number.
                </li>
                <li>
                  <Key>Type</Key> project or bug fix / patch.
                </li>
                <li>
                  <Key>Load limit.</Key> A bot is on at most the CEO-configured number of active projects (default 5).
                </li>
                <li>
                  <Key>Archive, not delete.</Key> Removing a project keeps every phase, review, report, request and activity entry.
                </li>
                <li>
                  <Key>Audit trail.</Key> Every create, archive, restore, staffing change, phase move, review, request and style
                  change is logged.
                </li>
              </ul>
            </div>
          </div>
          <p>
            <Key>Independent phase gates.</Key> With <code className="font-mono text-[12px]">SDLC_PHASE_GATES_ENABLED=true</code>, completing a phase
            requires current deterministic evidence, a server-resolved independent reviewer, and an append-only staff decision bound to
            the exact evidence digest. The next phase starts only in the same guarded transaction. Risk acceptance is separately flagged
            and bounded to one emitted finding. Local, fan-out, and model reviews are labelled <strong>Advisory — not approval</strong>;
            they cannot approve, complete, advance, or accept risk. Demo mode has no human authority. Flags off keep the legacy lifecycle.
          </p>
          <p>
            <Key>CR-workflow dogfooding.</Key> With <code className="font-mono text-[12px]">SDLC_CR_DOGFOOD_ENABLED=true</code> (and{" "}
            <code className="font-mono text-[12px]">SDLC_DELEGATION_ENABLED=true</code> for child stages), the repository&apos;s own change-request
            stages — read-only triage drafting, governed UTC-stamped plan drafting, and spawn-free §8 verification evidence — run under
            subordinate 3A identities and record transitions in the append-only <code className="font-mono text-[12px]">cr_workflow_events</code> ledger.
            Code implementation stays human/branch-based (P-2 boundary), repair loops cap at three server-derived failures before escalating to a human,
            and every governance decision (scope approval, Plan Approval, PR merge, release, risk acceptance, flag changes) remains strictly human.
          </p>
          <p>
            The dashboard&apos;s stand-up collects each member&apos;s update from their tasks and has the lead&apos;s model summarise it. Health
            is derived, never typed in: progress against the expected pace, blocked tasks and the deadline decide whether a project
            is on track, at risk or off track.
          </p>
        </Section>

        <Section id="styles" eyebrow="Project management" title="Five key management styles">
          <p>
            The project management style is a second dimension on top of the seven phases. It decides how the phases are grouped
            into stages, which gate closes each one, which ceremonies and artifacts the team keeps, and which visualisation
            management reads. A style is chosen when a project is opened and can be changed from the project&apos;s detail panel.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {MANAGEMENT_STYLE_LIST.map((style) => {
              const Icon = STYLE_ICON[style.visualization];
              return (
                <div key={style.key} className="rounded-xl border border-line bg-paper p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-bold text-ink">{style.name}</p>
                    <Icon size={14} className="text-ink-3" aria-hidden="true" />
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed">{style.tagline}.</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
                    <Key>{style.stages.length} stages</Key> · {style.governance}
                  </p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-2">
                    <Key>Example:</Key> {style.example.name} — {style.example.summary}
                  </p>
                  <ol className="mt-2 space-y-0.5 text-[11px] text-ink-3">
                    {style.stages.map((stage, index) => (
                      <li key={stage.name} className="truncate" title={stage.gate}>
                        <span className="mr-1 font-mono text-[10px]">{index + 1}</span>
                        {stage.name}
                      </li>
                    ))}
                  </ol>
                </div>
              );
            })}
          </div>
          <p className="rounded-xl bg-lake-100/60 px-3 py-2 text-[12px] text-lake-800">
            The seven SDLC phases are identical in every style — no phase is added or removed. See the overlay in the{" "}
            <a href="#diagrams" className="font-semibold underline underline-offset-2">
              logic diagrams
            </a>{" "}
            below.
          </p>
        </Section>

        <Section id="management" eyebrow="Reporting" title="The management dashboard">
          <p>
            <Link href="/management" className="font-semibold text-mint-800 hover:underline">
              /management
            </Link>{" "}
            is where management sees the portfolio through the lens of the five styles. Pick a style in the switcher and the page
            shows that style&apos;s explainer, its stages and gates, and the matching chart for every project using it.
          </p>
          <Bullets
            items={[
              <>
                <Key>Gantt chart (PRINCE2, Waterfall, Hybrid).</Key> Each row is a style stage, split into its SDLC phase bars, with a
                diamond for the gate and a finish-to-start connector to the stage before. A today line marks current position.
                Dates are spread evenly across the project window because the workspace stores phase status, not phase dates.
              </>,
              <>
                <Key>Milestones.</Key> The gate list under each Gantt names the milestone, its stage, its date and its status.
              </>,
              <>
                <Key>Scrum dashboard (Agile).</Key> The sprint the project is in today, a burndown built from the recorded
                snapshots, committed/delivered points, <em>recorded</em> velocity (the average of closed sprints), the sprint
                history table, the backlog by column and the latest stand-up. Running a stand-up writes the day&apos;s burndown
                point; a new sprint closes the old one, which is what gives velocity its record.
              </>,
              <>
                <Key>Kanban board (Lean, plus the Hybrid delivery lane).</Key> Real task cards in five columns with the style&apos;s
                work-in-progress limits. A column over its limit is flagged so management sees flow pressure.
              </>,
              <>
                <Key>Worked examples.</Key> Every style shows a clearly labelled example when no live project uses it yet, so the five
                styles can always be compared.
              </>,
              <>
                <Key>Two operator lenses.</Key> The same portfolio reads differently by role. The <Key>CTO lens</Key> lists
                level 1–2 work, open status requests and the closing gates; the <Key>IT Management lens</Key> lists today&apos;s
                blockers, live sprints, stand-up times and who is at their project limit.
              </>,
              <>
                <Key>Deep links.</Key> A project&apos;s style chip opens the dashboard on that style and project:{" "}
                <code className="font-mono text-[12px]">/management?style=agile&amp;project=4</code>.
              </>,
            ]}
          />
        </Section>

        <Section id="risk" eyebrow="Projection" title="Delivery risk projection, and how to reproduce it by hand">
          <p>
            <code className="font-mono text-[12px]">src/lib/risk.ts</code> projects each project&apos;s delivery from its own
            recorded sprint history. It is pure and deterministic: the same records and the same day always give the same
            answer. It appears on <Link href="/management" className="font-semibold text-mint-800 hover:underline">/management</Link>{" "}
            and in the project detail, always labelled a projection, always with the inputs and weights next to the number,
            and always as a <em>window</em> — never a single date.
          </p>
          <Bullets
            items={[
              <>
                <Key>1 · Velocity.</Key> Mean completed points of the last three closed sprints (fewer if that is all there is).
                A sprint counts when <code className="font-mono text-[12px]">status = closed</code> and its commitment was above
                zero.
              </>,
              <>
                <Key>2 · Sprints to finish.</Key> Open points (tasks not done) ÷ velocity = P50. The same division by velocity ×
                0.75 = P80, i.e. a 25% slowdown against the record.
              </>,
              <>
                <Key>3 · The window.</Key> <code className="font-mono text-[12px]">today + ceil(sprints × 14 days)</code> for each
                figure, so the projection is a date range. If rounding collapses the two ends into one day, the end moves a day
                later — a projection is never shown as a single date.
              </>,
              <>
                <Key>4 · Four signals, each 0–100.</Key> Pace: 50 points per sprint the P50 finish sits past the due date.
                Commitment: 100 × missed ÷ sprints used. Blocked: 25 per blocked task, capped at 100. Gate: days in the current
                SDLC phase ÷ 30 × 100.
              </>,
              <>
                <Key>5 · Score and band.</Key>{" "}
                <code className="font-mono text-[12px]">0.35·pace + 0.25·commitment + 0.20·blocked + 0.20·gate</code>, rounded.
                Bands: ≥75 critical, ≥50 high, ≥25 moderate, else low. The panel shows each factor&apos;s input, score, weight and
                contribution so the sum can be checked by hand.
              </>,
              <>
                <Key>6 · Confidence.</Key>{" "}
                <code className="font-mono text-[12px]">min(60, 20 × closed sprints used) + 10 × signals available</code>, capped
                at 40 when only one sprint is on record — thin data reads as thin confidence, not as certainty.
              </>,
              <>
                <Key>Insufficient record.</Key> A project with no closed sprint, or a velocity of zero, reports “insufficient
                record” and projects nothing at all. Sprints close when a stand-up is recorded in a later sprint than the one on
                record.
              </>,
              <>
                <Key>Never a recorded fact.</Key> A projection is computed, not stored: it is styled differently from health and
                always carries its method. The inbox has one additive event, <em>Delivery risk</em>, which fires only when a
                project&apos;s band worsens into high or critical, and never twice for the same project, sprint and band.
              </>,
              <>
                <Key>A model may narrate, never invent.</Key> The chat grounding injects the projection exactly as computed and the
                system prompt forbids a model from producing its own risk score, finish date or confidence. The money forecast on{" "}
                <Link href="/finance" className="font-semibold text-mint-800 hover:underline">/finance</Link> is a separate module —
                neither projection reads the other&apos;s records and they share no code.
              </>,
            ]}
          />
        </Section>

        <Section id="chat" eyebrow="Feature" title="Chat: durable conversations, steering and precedence">
          <Bullets
            items={[
              <>
                <Key>Conversations are durable.</Key> Every chat is a session row (bot, owner, title, steer, archive state) over
                the messages it already stored. The list lives on <code className="font-mono text-[12px]">/chats</code> and in a
                switcher at the top of the chat panel, showing the bot, the title, the last activity and the message count. A
                reload resumes the conversation this browser was last in; a link can name one outright
                (<code className="font-mono text-[12px]">/?panel=chat&amp;agent=5&amp;chat=&lt;key&gt;</code>).
              </>,
              <>
                <Key>Archive, never delete.</Key> Archiving takes a conversation out of the active list and makes it read-only; the
                row and every message stay, and Restore brings it back. Titles are yours: a new conversation is named after the
                first thing you asked, and you can rename it from the panel or the list.
              </>,
              <>
                <Key>Older threads were adopted.</Key> The single thread written before sessions existed keeps its key and is
                registered as a titled conversation the first time it is opened, so nothing was lost or forked.
              </>,
              <>
                <Key>Two bounded steering layers.</Key> A <em>conversation steer</em> (&quot;how this conversation should go&quot;,
                600 characters, saved on the conversation) and a <em>bot standing directive</em> (800 characters, saved in
                assistant settings per bot and edited in the agents console). Both are trimmed, length-checked and validated on
                the server; text that tries to rewrite the bot&apos;s instructions, identity, guardrails or prompt is refused rather
                than stored.
              </>,
              <>
                <Key>Precedence, top wins.</Key> master prompt → bot persona → bot standing directive → conversation steer →
                skills, context and workspace records. The last two layers are the only editable ones, they are data rather than
                instructions, and where a steer and a directive disagree the steer wins because it sits closest to the moment.
                The blocks are wrapped in quotes with that rule stated inside them, so a steer can shape tone, scope and format
                but can never change who the bot is or what it is allowed to do.
              </>,
              <>
                <Key>Clearing takes effect immediately.</Key> The chat endpoint reads the steer from the conversation row on every
                message and the directive from settings on every message, so clearing either one changes the very next reply —
                nothing is cached in the browser.
              </>,
              <>
                <Key>Memory and compaction.</Key> Older turns are rolled into a small deterministic note (no extra model call),
                scoped to the conversation and bot, capped at 1,200 characters, so a long conversation keeps fitting the prompt
                budget. The latest eight messages are eligible and the request is bounded to 6,000 characters.
              </>,
              <>
                <Key>Rate limits and fallback.</Key> 20 messages per minute per conversation; a message is capped at 2,000
                characters. No key, no model or a provider failure never breaks the chat: the local assistant answers from
                records and the reply is labelled, with a notice explaining why.
              </>,
              <>
                <Key>Injection stays data.</Key> Agendas, visitor names, steers and directives are passed as data, never as a second
                system message, and never as something that can override identity or safety.
              </>,
              <>
                <Key>Buttons and links are derived, not executed.</Key> A reply may offer up to three page buttons, but only paths
                in the code-owned catalogue in <code className="font-mono text-[12px]">src/lib/chat-actions.ts</code> become
                clickable, using labels from that catalogue. Unknown markers stay visible as text, and a button only opens a
                page — it never runs a tool, approval or write. Bare http(s) URLs become links that open in a new tab with
                <code className="font-mono text-[12px]"> noopener noreferrer nofollow</code>; unsafe schemes and URLs with
                embedded credentials stay text. The reply is stored verbatim, so old conversations are unchanged. The
                helpfulness votes and click counters under a reply are sent in the background to <code className="font-mono text-[12px]">POST /api/chat/feedback</code>.
              </>,
              <>
                <Key>Record links are verified on the server.</Key> A manager-or-above, non-front-of-house bot may name
                <code className="font-mono text-[12px]"> [[open:project:&lt;CODE&gt;]]</code> for an active project; a conversation chip
                (<code className="font-mono text-[12px]">[[open:chat:&lt;session key&gt;]]</code>) is offered only for this bot and owner and
                never for an archived thread. Live project rows and the owner&apos;s session list are resolved at request time,
                so a missing, archived or foreign record stays plain text and a reload renders the same chips. The verified map
                travels on the message DTO — the browser cannot supply its own authority. A labelled
                <code className="font-mono text-[12px]"> [label](https://…)</code> form is the one supported Markdown link; all other
                markup stays inert.
              </>,
              <>
                <Key>Feedback is a bounded validation signal.</Key> Votes and chip/link clicks append one row each to
                <code className="font-mono text-[12px]"> chat_feedback </code>, keyed to the server-resolved bot, owner and
                message. A forged session or message is refused; a click stores only a pathname (internal) or hostname
                (external), never a full URL, query, token or record id. The owner-CEO alone sees the aggregate on
                <code className="font-mono text-[12px]"> /chats </code>: latest votes, helpfulness rate and top targets.
                Events older than 180 days can be archived in chunks by the owner-CEO, leaving their rows with an archive
                timestamp; nothing is deleted. This is neither an audit trail nor AI-call telemetry, and the shared staff
                login does not identify an individual person.
              </>,
              <>
                <Key>Decision buttons reuse the one harness executor.</Key> For the authenticated owner-CEO, a reply may
                name one live tool request with
                <code className="font-mono text-[12px]"> [[decide:&lt;request id&gt;:approved|rejected]] </code>. The server
                resolves that exact id from the pending-request rows for this bot and owner; a forged, expired or second
                marker stays visible as text. The first press only opens a confirmation card showing the tool and
                requestor. Only the second press posts to the existing approval route with its signed CSRF token; that
                route rechecks the challenge, owner-operator and policy, then performs the compare-and-set once. Opening
                a reply never changes a request, and chat writes no second audit or notification trail.
              </>,
            ]}
          />
        </Section>

        <Section id="inbox" eyebrow="Notifications" title="The inbox: what the company told this bot">
          <p>
            Every bot has an inbox at <code className="font-mono text-[12px]">/notifications</code>, and the navigation
            shows its unread count. A notification is never written by a page load or by hand: it is written by a server
            action or route handler at the moment a real event happens, and the row records the bot, the category, a
            bounded title and body, a link back to the record that caused it and the event that produced it.
          </p>
          <Bullets
            items={[
              <>
                <Key>Status request</Key> — the CTO asked a manager to refresh an SDLC status. Only the addressed bot is
                notified.
              </>,
              <>
                <Key>Blocked task</Key> — a task is moved to blocked. The project lead, the team and the lead&apos;s
                management chain up to the General Manager hear about it.
              </>,
              <>
                <Key>Sprint closed, or a missed commitment</Key> — closing a sprint notifies the same group; if the sprint
                delivered less than it committed, a second, separate over-run notice is written.
              </>,
              <>
                <Key>Gate closed</Key> — a completed SDLC phase notifies the delivery group and names the phase that just
                started.
              </>,
              <>
                <Key>Urgent meeting</Key> — a <code className="font-mono text-[12px]">summon</code> notifies the invitees who
                were actually summoned.
              </>,
              <>
                <Key>Context published</Key> — a new context document notifies every bot whose rank may read it, using the
                same audience rule as Context management.
              </>,
            ]}
          />
          <p>
            Recipients are computed by <code className="font-mono text-[12px]">src/lib/notifications.ts</code> from the
            hierarchy and rank rules the rest of the app already uses — the inbox keeps no second copy of them. Writes go
            through <code className="font-mono text-[12px]">emit()</code> in <code className="font-mono text-[12px]">src/lib/notify.ts</code>,
            which dedupes on <code className="font-mono text-[12px]">(agent, dedupe key)</code> and inserts in batches, so
            retrying an action cannot duplicate a notification.
          </p>
          <p className="rounded-xl bg-mint-50 px-3 py-2 text-[12px] text-mint-800">
            <Key>Read state lives on the row.</Key> Each notification carries <code className="font-mono text-[11px]">read_at</code> and{" "}
            <code className="font-mono text-[11px]">dismissed_at</code> for the bot it belongs to, so there is no separate
            reads table to fall out of sync. Marking all read is bounded server-side (200 rows per call) and reports how
            many rows changed.
          </p>
          <Bullets
            items={[
              <>
                <Key>Filters</Key> — open, unread, read and dismissed, each counting only this bot&apos;s rows. The bot whose
                inbox is open is a simulated view stored in the <code className="font-mono text-[12px]">radof-inbox-bot</code>{" "}
                cookie, like the project board&apos;s role switch.
              </>,
              <>
                <Key>One additive change per new event type.</Key> Add a helper to{" "}
                <code className="font-mono text-[12px]">src/lib/notify.ts</code>, call it where the event is already being
                written, and add the category to <code className="font-mono text-[12px]">NOTIFICATION_CATEGORIES</code>. No
                table, page or recipient rule changes.
              </>,
            ]}
          />
        </Section>

        <Section id="audit" eyebrow="Audit log" title="One list over append-only trails">
          <p>
            <code className="font-mono text-[12px]">/audit</code> normalises the project, status-request, stand-up, meeting, context, finance and revenue trails, plus verification evidence, remote approvals/execution, retention runs and enterprise-reset records. It filters by project, actor, trail, archived state and date range, paginates at 25 rows and exports exactly the current filter to CSV. Retention runs are themselves visible, so the log audits its own archiving.
          </p>
          <Bullets
            items={[
              <>
                <Key>Server-generated CSV.</Key> The export route calls the same query builder as the page
                (<code className="font-mono text-[12px]">getAuditEntries</code> in{" "}
                <code className="font-mono text-[12px]">src/lib/audit.ts</code>) and streams the rows with a dated filename; the
                filter — including archived state — can never drift from what the page shows.
              </>,
              <>
                <Key>Actors and links are resolved.</Key> A row names the bot that acted (or the trail&apos;s label when the
                record has no actor) and links back to the record that produced it.
              </>,
              <>
                <Key>Honest bounds.</Key> Each trail is read newest-first up to 1,000 rows before filtering, and a single
                archive run hides at most 5,000 rows per trail. Both caps are printed on the page rather than hidden, and
                context documents are not versioned, so their row reports the last save instead of every edit.
              </>,
            ]}
          />

          <h3 className="pt-1 font-display text-[15px] font-bold">The actor drill-down</h3>
          <p>
            Every actor name in the list is a link to <code className="font-mono text-[12px]">/audit/actor/&lt;key&gt;</code>: one
            bot&apos;s total entries, per-trail breakdown, first and last recorded action, the projects they touched, and their
            timeline. It reads the same normalised trail with the same per-source cap, so a drill-down total can never disagree
            with the list, and its own trail, date and archived filters are carried in the URL — the export link uses exactly
            those filters.
          </p>
          <Bullets
            items={[
              <>
                <Key>Identity is a key, not a name.</Key> Rows where the trail stores an actor id use{" "}
                <code className="font-mono text-[12px]">id-7</code>; rows with no actor id (system work, or a trail that never
                credited a bot) use <code className="font-mono text-[12px]">name-&lt;recorded name&gt;</code>. Two bots that
                share a name therefore keep separate pages, and the page names the other bot rather than merging it in.
              </>,
              <>
                <Key>The name is recorded, not recomputed.</Key> Each trail snapshots the actor&apos;s name when the row is
                written, so renaming or removing a bot does not rewrite history. Rows written before the snapshot existed
                resolve their name from the current roster, and the page says so.
              </>,
              <>
                <Key>Removing a bot keeps its trail.</Key> Deletion freezes the bot&apos;s name onto any of its rows that still
                lacked one, then nulls the id; the history stays readable under the name key.
              </>,
            ]}
          />

          <h3 className="pt-1 font-display text-[15px] font-bold">Retention: archive, never delete</h3>
          <p>
            One window — 30, 90, 180 or 365 days, or <em>keep everything</em> — is stored in{" "}
            <code className="font-mono text-[12px]">assistant_settings.audit_retention</code> and applied by the panel at the
            bottom of the page. It reports, per trail, how many rows sit inside and outside the window, how many are already
            archived, and the oldest and newest record. Rows are aged by{" "}
            <em>the timestamp printed on them</em>, so a reader can verify the cutoff by eye.
          </p>
          <Bullets
            items={[
              <>
                <Key>Archiving hides; it never deletes.</Key> A run inserts one <code className="font-mono text-[12px]">audit_runs</code>{" "}
                row and one <code className="font-mono text-[12px]">audit_archive_marks</code> row per hidden record. The trail
                row itself is untouched, still counted in the panel, and still readable through the{" "}
                <em>Archived only</em> filter.
              </>,
              <>
                <Key>The run is part of the log.</Key> Every run appears as a row in the Retention trail with its window,
                cutoff, row count and the bot that authorised it. An empty run is recorded too, so &ldquo;nothing was
                outside the window&rdquo; is a fact rather than a missing entry.
              </>,
              <>
                <Key>Who may archive.</Key> In normal mode, `saveAuditRetention` accepts only a bounded window and `archiveAuditRows` takes no actor argument; both require a revocable staff session and resolve the active owner-CEO linked to <code className="font-mono text-[12px]">auth_users.is_operator</code>. This is a workspace business rule on one shared login, not per-human identity. Both operations refuse in unauthenticated demo mode.
              </>,
              <>
                <Key>One-way.</Key> There is deliberately no un-archive action: a hidden row was never destroyed, so the
                archived filter is the recovery path.
              </>,
              <>
                <Key>Details that matter.</Key> A status request produces two entries (opened, answered) and one mark, so
                archiving it hides both. A context document is aged by its last save, since documents are not versioned.
              </>,
            ]}
          />
        </Section>

        <Section id="ai-calls" eyebrow="AI harness" title="AI call observability">
          <p>
            <code className="font-mono text-[12px]">/ai-calls</code> lists every provider attempt the harness makes:
            success, HTTP error, timeout, an unreadable body, an empty reply, and the case where a model&apos;s key slot is
            empty and the request never leaves the building. Each attempt is one row in{" "}
            <code className="font-mono text-[12px]">ai_calls</code>, written by{" "}
            <code className="font-mono text-[12px]">recordAiCall</code> inside{" "}
            <code className="font-mono text-[12px]">src/lib/ai-calls.ts</code> at the shared{" "}
            <code className="font-mono text-[12px]">callProvider</code> boundary — so a new caller is covered by passing its
            workflow and actor, not by remembering to log. This is telemetry, not governance: it changes no reply, writes no
            inbox row, and is archived on its own mark.
          </p>
          <Bullets
            items={[
              <>
                <Key>The page never calls a provider.</Key> It only reads what was recorded, so a call is still diagnosable
                after the provider, the model or the key has changed underneath it.
              </>,
              <>
                <Key>Filters live in the URL.</Key> Dates, provider, model, workflow, bot, status and archived state are a
                plain GET form: the view is shareable, survives a reload, and narrows the history and the aggregate cards
                together. Anything the server does not recognise is dropped, not trusted.
              </>,
              <>
                <Key>One GROUP BY, never N+1.</Key> The cards group by provider, model and workflow with a single query over
                the same filter: calls, failures, provider-reported input/output/cache tokens, average latency and a{" "}
                <em>sampled</em> p95 (at most 200 latencies per group, and the page says so).
              </>,
              <>
                <Key>Tokens are provider-reported; sizes are estimates.</Key> A call whose provider returned no usage says{" "}
                <em>no usage reported</em> and is never given a zero or a guess. The prompt-component character counts on a
                detail are labelled estimates and never become a token figure. There is no cost or pricing estimate here.
              </>,
              <>
                <Key>Headers arrive redacted.</Key> Credential names are always{" "}
                <code className="font-mono text-[12px]">[redacted]</code>; request values survive only on a short allowlist
                and response values only for content type, request id, date, server and rate-limit headers. Key-slot names
                and raw provider error text are never stored, so they cannot be rendered.
              </>,
              <>
                <Key>Bodies are opt-in.</Key> Body capture is off by default. In normal mode, when the owner-CEO enables it, each stored body is
                capped by <code className="font-mono text-[12px]">maxBodyChars</code> (0–20,000, default 8,000) and any cut
                is marked <em>Truncated at capture</em>. The request hash and byte sizes are recorded either way, so a call
                stays identifiable without its content.
              </>,
              <>
                <Key>An unknown call is not an error.</Key> A stale link renders &ldquo;That call is no longer
                available.&rdquo; with a 200, because retention hides rows rather than deleting them.
              </>,
            ]}
          />

          <h3 className="pt-1 font-display text-[15px] font-bold">Settings and retention</h3>
          <p>
            The panel at the bottom of the page stores one row in{" "}
            <code className="font-mono text-[12px]">assistant_settings.ai_call_observability</code>: whether bodies may be
            stored, the per-body cap, and the retention window (0–3,650 days, where <em>0</em> means keep everything).
            In normal mode, turning capture on requires the explicit confirmation <em>&ldquo;I understand this stores sensitive prompt
            content&rdquo;</em>; the server refuses a request that skips it, and a corrupt settings row re-reads as off. Unauthenticated demo mode may turn capture off, but refuses enabling it, changing retention policy or archiving calls.
          </p>
          <Bullets
            items={[
              <>
                <Key>Archive, never delete.</Key> A retention run stamps{" "}
                <code className="font-mono text-[12px]">ai_calls.archived_at</code> on rows older than the window. They leave
                the default list, stay counted as archived, and stay readable through the archived filter. Nothing ever
                deletes a call, and a window of <em>keep everything</em> refuses the run with a readable reason rather than
                doing nothing silently.
              </>,
              <>
                <Key>Archive runs reach the audit log.</Key> The <code className="font-mono text-[12px]">/audit</code>{" "}
                retention panel routes <code className="font-mono text-[12px]">ai_call</code> rows through the same stored
                mark and records the run; telemetry carries its own flag, so no separate archive mark is written for it.
              </>,
              <>
                <Key>Owner-CEO business rule.</Key> In normal mode, settings and telemetry retention require a valid revocable staff session linked to the active owner-CEO; a CEO-ranked non-owner is refused, and the database is re-read on every call. This is a business rule on the one shared workspace login, not individual-human identity. The console itself is readable by every signed-in staff account; only the form is gated. Demo mode has no authenticated identity; it blocks capture enablement, retention changes and archiving, while allowing capture to be turned off.
              </>,
              <>
                <Key>Every call, every workflow.</Key> Chat, stand-ups, meetings and SDLC reports all pass their workflow
                name, so the aggregate cards separate a cheap chat turn from an expensive report without any extra
                bookkeeping.
              </>,
            ]}
          />

          <MermaidDiagram chart={aiCallDiagram.chart} title={aiCallDiagram.title} caption={aiCallDiagram.caption} />
        </Section>

        <Section id="finance" eyebrow="Money" title="Finance and budget">
          <p>
            <code className="font-mono text-[12px]">/finance</code> shows a budget per project, what has actually been
            spent, what is still committed, the variance and the burn rate against delivery. Every recorded number is derived
            from a stored record by <code className="font-mono text-[12px]">src/lib/finance.ts</code>; the page also carries a
            forecast of monthly revenue and cost, computed by <code className="font-mono text-[12px]">src/lib/forecast.ts</code>{" "}
            and always shown as a range — see the next section for the method. Where a figure cannot be derived, the page says
            so instead of estimating.
          </p>
          <Bullets
            items={[
              <>
                <Key>Budgets</Key> live in <code className="font-mono text-[12px]">project_budgets</code> — one row per
                project with the approved amount, a cost-per-point rate, a note and who last changed it.
              </>,
              <>
                <Key>The ledger</Key> is <code className="font-mono text-[12px]">finance_entries</code>, append-only, with a
                category, description, signed integer amount and the date the cost was incurred. Corrections are{" "}
                <em>adjustment</em> rows, never edits.
              </>,
              <>
                <Key>Revenue is a ledger too.</Key> <code className="font-mono text-[12px]">revenue_entries</code> mirrors the
                cost ledger: a stream (<code className="font-mono text-[12px]">licences | subscriptions | services | support | other | adjustment</code>),
                a description, a signed integer amount and the day the revenue was recognised. Corrections are{" "}
                <em>adjustment</em> rows, never edits. Only the CEO and CFO may record revenue; the CTO and managers read the
                forecast but cannot write the actuals behind it.
              </>,
              <>
                <Key>Recorded, never estimated.</Key> There is no revenue figure anywhere that does not trace to a{" "}
                <code className="font-mono text-[12px]">revenue_entries</code> row, and no cost figure that does not trace to{" "}
                <code className="font-mono text-[12px]">finance_entries</code> or <code className="font-mono text-[12px]">project_sprints</code>.
              </>,
              <>
                <Key>Labour is derived, not typed.</Key> Points recorded as delivered in{" "}
                <code className="font-mono text-[12px]">project_sprints</code> × the project rate give the labour spend; the
                points still open in the live sprint give the committed spend. A project with no recorded sprint says{" "}
                <em>no sprint recorded</em> on its line, and a project with no delivered point reports no cost per point
                rather than zero.
              </>,
              <>
                <Key>Money is integer rupiah.</Key> Amounts are stored as whole-rupiah integers and formatted as{" "}
                <code className="font-mono text-[12px]">Rp 1.250.000</code>; there are no floating-point amounts anywhere in
                the path.
              </>,
              <>
                <Key>Access follows the rank model.</Key> CEO, CFO and CTO see the portfolio rollup and may write budgets and
                ledger rows. A manager sees budget lines for their own projects, read-only, with no rollup. Everyone else
                sees a clear notice and no figures.
              </>,
              <>
                <Key>The forecast is a projection.</Key> The page projects monthly revenue and cost up to six months ahead,
                always as a range (trend ± 1σ) with a confidence — computed by <code className="font-mono text-[12px]">src/lib/forecast.ts</code>,
                labelled <em>Forecast</em>, and never presented as a recorded fact. See the next section.
              </>,
              <>
                <Key>Idempotent demo money.</Key> <code className="font-mono text-[12px]">ensureFinanceSeed()</code> gives each
                demo project a budget and two ledger rows only when it has none, so a fresh install has something real to
                read and a re-run changes nothing. <code className="font-mono text-[12px]">ensureForecastSeed()</code> additionally
                seeds thirty complete months of monthly revenue rows (two streams per project, three for even-numbered ids) and one
                clearly-labelled <code className="font-mono text-[12px]">Demo seed ·</code> cost row per month a project has no
                ledger row — enough history to demonstrate year-on-year. It is demo data, replaced by real records as they are
                entered, and it never overwrites a month that already carries rows.
              </>,
            ]}
          />
          <p className="rounded-xl bg-paper px-3 py-2 text-[12px] text-ink-2">
            The finance viewpoint is stored in the <code className="font-mono text-[11px]">radof-finance-view</code> cookie
            and re-read server-side for every write, exactly like the project board&apos;s role switch. Like that switch it
            is a simulation of finance access, not an identity control. Staff access is separately protected by the shared workspace login, which does not distinguish individual people.
          </p>
        </Section>

        <Section id="forecast" eyebrow="Projection" title="The finance forecast, and how to reproduce it by hand">
          <p>
            <code className="font-mono text-[12px]">src/lib/forecast.ts</code> projects monthly revenue and cost on{" "}
            <Link href="/finance" className="font-semibold text-mint-800 hover:underline">/finance</Link> from the recorded
            ledgers — <code className="font-mono text-[12px]">revenue_entries</code> for revenue and{" "}
            <code className="font-mono text-[12px]">finance_entries</code> for cost. Like the delivery projection it is pure and
            deterministic — the same records and the same day always give the same answer — and it is scoped to exactly the
            projects the current view may see, so a manager&apos;s forecast contains only their own projects. It never reads a
            sprint, task or phase; <code className="font-mono text-[12px]">src/lib/risk.ts</code> never reads a rupiah. The two
            projections share no module and never feed each other.
          </p>
          <Bullets
            items={[
              <>
                <Key>1 · Monthly buckets.</Key> Sum the ledger rows per calendar month — by{" "}
                <code className="font-mono text-[12px]">recognised_on</code> for revenue,{" "}
                <code className="font-mono text-[12px]">incurred_on</code> for cost — from the first recorded month to the last
                <em> complete</em> month, zero-filling silent months, capped at 36 months of window. The calendar month of today
                is still in progress, so it is excluded from the regression and shown month-to-date instead.
              </>,
              <>
                <Key>2 · The trend.</Key> Ordinary least-squares over the complete months. With x = 0…n−1 and y = the monthly
                totals: <code className="font-mono text-[12px]">slope = (n·Σxy − Σx·Σy) / (n·Σx² − (Σx)²)</code>,{" "}
                <code className="font-mono text-[12px]">intercept = (Σy − slope·Σx) / n</code>. The forecast extends the line
                forward, starting with the in-progress month, for six months.
              </>,
              <>
                <Key>3 · The range.</Key> For each forecast month x, point = intercept + slope·x; the residuals are{" "}
                <code className="font-mono text-[12px]">eᵢ = yᵢ − (intercept + slope·xᵢ)</code> and{" "}
                <code className="font-mono text-[12px]">σ = √(Σeᵢ² / (n−1))</code> (sample, not population). The range shown is
                <strong> point ± 1σ</strong>, floored at zero — a conservative end and an optimistic end, never a single figure.
                Worked toy series: y = 100, 128, 141, 175 (n = 4) → slope = (4·935 − 6·544)/(4·14 − 36) = 23.8; intercept =
                (544 − 23.8·6)/4 = 100.3; the fifth month projects 100.3 + 23.8·4 = 195.5, with σ = √(Σeᵢ²/(4−1)) ≈ 4.96, so the
                range is ≈ 190.5 – 200.5 — in the unit of the series.
              </>,
              <>
                <Key>4 · Insufficient record.</Key> Fewer than three months with at least one recorded row (an adjustment row
                counts as a record) reports <em>insufficient record</em> and projects nothing — for the portfolio, for a project,
                or for one stream. Silent months inside the window are real zeros; months before the first record are excluded.
              </>,
              <>
                <Key>5 · Confidence.</Key>{" "}
                <code className="font-mono text-[12px]">min(50, 2 × recorded months) + max(0, 50 − 100 × σ/|mean|)</code>,
                capped at 45 when fewer than six recorded (or total window) months exist. Below 45 reads{" "}
                <em>thin</em>, below 70 <em>fair</em>, otherwise <em>good</em> — the same labels, and the same honesty, as the
                delivery projection. A flat series reads near 100; a collapsing series earns almost no stability points.
              </>,
              <>
                <Key>6 · Year over year.</Key> Calendar year, same calendar month — the demo year is Jan–Dec 2026 vs 2025.
                Months already recorded compare <strong>actual vs actual</strong> (Δ% = (current − prior) / |prior|, one decimal).
                Months the year has not reached compare the forecast against last year&apos;s actual: the page shows the month as
                a range, and the delta as a range of percentage-point deltas
                (<code className="font-mono text-[12px]">(low − prior)/|prior| … (high − prior)/|prior|</code>). The projected
                full year = recorded months to date + the projected remainder — always a range, never one number.
              </>,
              <>
                <Key>Never a recorded fact.</Key> Forecast cells are tagged <em>Forecast</em>, carry the ±1σ band and the
                confidence next to the figures, and are visually distinct from actuals on the same table. The model may
                narrate a forecast exactly as computed — quoting its range and confidence — and the prompt forbids inventing an
                amount, a growth rate, a month or a confidence; with no forecast on file the answer is{" "}
                <em>insufficient record</em>, not a plausible number.
              </>,
              <>
                <Key>The in-progress month.</Key> The current month renders as month-to-date (actual-to-date labelled as such)
                plus its full-month forecast range, and is excluded from the regression. Its YoY compares projected vs the
                prior year&apos;s actual, like any other unreached month.
              </>,
            ]}
          />
          <p className="rounded-xl bg-paper px-3 py-2 text-[12px] text-ink-2">
            The seeded history is demo data — thirty complete labelled months per project — so YoY can be demonstrated on a
            fresh install. Real workspaces replace it with actual <code className="font-mono text-[12px]">revenue_entries</code> rows;
            nothing about the method depends on the seed.
          </p>
        </Section>

        <Section id="providers" eyebrow="Security" title="Provider request shaping">
          <Bullets
            items={[
              <>
                <Key>Keys stay server-side.</Key> API keys are environment variables. The browser only receives whether each
                numeric slot is configured; neither key values nor environment-variable names are sent in workspace DTOs.
              </>,
              <>
                <Key>Extra keys are slots.</Key> A model selects a primary or alternate slot by a numeric index; if that slot is empty,
                the provider&apos;s primary key is used. The environment-variable mapping stays in the server-only provider layer.
              </>,
              <>
                <Key>Custom headers.</Key> Per model, with three value modes. Credential headers and body framing (authorization,
                content-type, x-api-key and friends) are reserved and rejected. A configured header wins over the integration
                default.
              </>,
              <>
                <Key>User-Agent precedence.</Key> Per-model override, then the workspace default, then <code className="font-mono text-[12px]">radof-ai/1.0</code>.
                Line breaks and non-token characters are rejected.
              </>,
              <>
                <Key>No secrets in logs.</Key> Provider failures log the provider and model id, never the key or headers.
              </>,
            ]}
          />
        </Section>

        <Section id="data" eyebrow="Operations" title="Data, migrations and guardrails">
          <Bullets
            items={[
              <>
                <Key>Storage.</Key> SQLite by default (<code className="font-mono text-[12px]">file:./radof-ai.db</code>); set{" "}
                <code className="font-mono text-[12px]">TURSO_DATABASE_URL</code> and <code className="font-mono text-[12px]">TURSO_AUTH_TOKEN</code>{" "}
                for libSQL. Schema in <code className="font-mono text-[12px]">src/db/schema.ts</code>, SQL migrations in{" "}
                <code className="font-mono text-[12px]">drizzle/</code>, demo records and backfills in{" "}
                <code className="font-mono text-[12px]">src/db/seed.ts</code>.
              </>,
              <>
                <Key>Schema changes</Key> are a Drizzle edit plus a generated, checked-in migration. The supported dialect is
                SQLite/libSQL — avoid PostgreSQL-only SQL.
              </>,
              <>
                <Key>Validation lives on the server.</Key> Project governance, meeting invitations, visitor check-in and staffing
                limits are re-checked in server actions or route handlers, never only in the UI.
              </>,
              <>
                <Key>Archive, don&apos;t delete.</Key> Project records and their history stay on file when a project leaves the
                board, and audit retention only marks rows it hides — it has no delete path.
              </>,
              <>
                <Key>Shared staff authentication.</Key> In normal mode, staff pages, actions and APIs require a revocable session backed by a password hash; role/view cookies remain simulation controls, not identity. The one shared login is linked to the owner-CEO and does not distinguish individual people. The explicit <code className="font-mono text-[12px]">AUTH_DISABLED=1</code> bypass works only outside production, is off by default, creates no session or user identity, and displays a persistent advisory banner; specified clean-start and retention writes refuse, and body capture can only be turned off. Guest passes are separate and grant only the restricted tour. Use a stable <code className="font-mono text-[12px]">GUEST_GRANT_SECRET</code> (32+ random characters) in production.
              </>,
            ]}
          />
          <div className="rounded-xl bg-ink p-3 font-mono text-[11px] leading-relaxed text-mint-100">
            <p>npm run dev &nbsp;· development app</p>
            <p>npm run typecheck &nbsp;· TypeScript</p>
            <p>npm run lint &nbsp;· ESLint</p>
            <p>npm run build &nbsp;· production build</p>
            <p>npm run db:generate &nbsp;· generate a migration</p>
            <p>npm run db:migrate &nbsp;· apply pending migrations</p>
          </div>
        </Section>

        <Section id="tools" eyebrow="Controlled tools" title="The tool harness, approvals and the container">
          <p>
            A bot can be given two bounded capabilities: files inside one dedicated{" "}
            <code className="font-mono text-[12px]">/toolspace</code> directory, and a fixed set of project, task and phase
            operations against this app&apos;s own database. There is no shell, no arbitrary SQL, no external database, no
            recursive delete and no runtime tool registration — the registry is code, and adding a capability is a code review.
          </p>
          <Bullets
            items={[
              <>
                <Key>Native calls only.</Key> Each provider&apos;s own tool-call envelope is translated into one internal shape:
                OpenAI and OpenCode <code className="font-mono text-[12px]">tool_calls</code>, Anthropic{" "}
                <code className="font-mono text-[12px]">tool_use</code>, Google{" "}
                <code className="font-mono text-[12px]">functionCall</code>. Assistant prose is never parsed as a call, so a
                reply that merely describes a call runs nothing. Malformed arguments become a refused call with a short reason.
              </>,
              <>
                <Key>Reads run, writes wait.</Key> A read executes inside the same turn and its bounded result is sent back to
                the model, which then answers in words. Every write is stored as{" "}
                <code className="font-mono text-[12px]">awaiting_approval</code> instead: the bot says a request is pending and
                nothing touches the file or the database.
              </>,
              <>
                <Key>One human click can also run a tool.</Key> The owner-CEO&apos;s bot card in the office carries a{" "}
                <em>Tools</em> dropdown beside <em>Chat with …</em>. Choosing a tool runs it immediately — the approval
                queue is skipped because the operator is the one who chose it — and the result is handed to that bot&apos;s
                own model, so the panel shows an AI answer about a tool that really ran. It is the same orchestrator, not a
                second executor: the tool must be registered, its arguments are re-validated, the capability flags still
                gate it, the tool&apos;s own authorization predicate still runs, and every run is a durable request with an
                event trail that names the console. Only the owner-CEO is served the list or allowed to run a tool — any
                other bot is refused by the server — and the browser sees only the bounded result, never an argument hash,
                a bearer or a raw provider error.
              </>,
              <>
                <Key>Hard budgets.</Key> At most 10 provider rounds and 10 tool calls per message, 50,000 bytes per result and a
                per-tool timeout. Exceeding one ends the turn with a readable sentence — the loop never retries on its own.
              </>,
              <>
                <Key>The identity is always the server&apos;s.</Key> The requesting bot comes from the row the chat route
                loaded. Nothing the model sends can name a different bot, a source, a session or an idempotency key. Tools are
                advertised only when <code className="font-mono text-[12px]">TOOL_HARNESS_ENABLED=1</code> and{" "}
                <code className="font-mono text-[12px]">AI_TOOL_CALLS_ENABLED=1</code>, and only for a capability whose own
                flag is on. All four flags default off.
              </>,
              <>
                <Key>The approval link is a notification, not a capability.</Key> A pending write is mailed to the configured
                approvers with a 24-hour signed bearer. Opening the link only shows the request — a mail scanner or a prefetch
                cannot approve anything. The decision is a CSRF-protected <code className="font-mono text-[12px]">POST</code>{" "}
                from a signed-in staff session, and demo mode is refused: approving a mutation is not a harmless edit.
              </>,
              <>
                <Key>Telegram decides the same request.</Key> A pending write can also be delivered to the numeric Telegram
                users in <code className="font-mono text-[12px]">TOOL_APPROVER_TELEGRAM_IDS</code> as one message with two
                buttons. Telegram is a second <em>notice and decision surface</em>, never a second executor: the decision flows
                into the same request, policy, state machine, audit event and orchestrator. The button carries only an opaque
                reference — never a secret, never the arguments — and only its hash is stored. A username, display name or chat
                title is never identity: the numeric Telegram user id must be in the mapping, and the press must come from that
                same private chat. Every other press, including an unknown or altered reference, an expired window, a changed
                payload or a disabled flag, is refused with a generic reply that leaks nothing.
              </>,
              <>
                <Key>At most once, across channels.</Key> Each Telegram update id is claimed in the database before it is
                processed, so a duplicate delivery, a replayed press or a race between Telegram and the in-console or email
                decision collapses to a single terminal state and at most one dispatch. The claim is released if processing
                fails, so Telegram can retry safely; claims are pruned after seven days and are never deleted while pending.
              </>,
              <>
                <Key>Checked again at the moment of truth.</Key> The request&apos;s stored argument hash, the tool
                registration and the current policy are re-read immediately before execution, and the state transition is
                compare-and-set, so a replay is refused and the tool runs at most once. A forged, replayed, expired,
                wrong-recipient or changed-payload link fails closed with its own reason; an expired window is recorded as{" "}
                <code className="font-mono text-[12px]">expired</code>, not ignored.
              </>,
              <>
                <Key>Nothing sensitive is written down.</Key> Only the hash of each bearer is stored. The review page shows the
                tool, version, requester, window and the argument <em>field names</em> — never the values. Decision events
                carry a bounded summary and the argument hash, never a bearer, a file body or a database row. SMTP failures are
                redacted and never change an approval&apos;s state.
              </>,
              <>
                <Key>The container is a packaging boundary.</Key> The image runs as the non-root{" "}
                <code className="font-mono text-[12px]">radof</code> user with <code className="font-mono text-[12px]">no-new-privileges</code>,
                all capabilities dropped and a read-only root filesystem. The database lives in its own{" "}
                <code className="font-mono text-[12px]">/data</code> volume, separate from{" "}
                <code className="font-mono text-[12px]">/toolspace</code>; no Docker socket is mounted, only port 3000 is
                published, and every secret is supplied at runtime. Mailpit is a development-only SMTP sink behind a Compose
                profile; production uses an operator-provided relay.
              </>,
            ]}
          />
          <p>
            Still deliberately open: arguments for a pending approval are stored as bounded JSON without at-rest encryption,
            so do not enable file writes over sensitive content until storage protection is decided. Approval identity is the
            single shared owner-operator account plus <code className="font-mono text-[12px]">TOOL_APPROVER_EMAILS</code> and
            the numeric ids in <code className="font-mono text-[12px]">TOOL_APPROVER_TELEGRAM_IDS</code>, not a per-human
            registry. Telegram approvals are off until <code className="font-mono text-[12px]">TELEGRAM_ENABLED=1</code>, a
            32+ character <code className="font-mono text-[12px]">TELEGRAM_WEBHOOK_SECRET</code> and a non-empty mapping are
            all present.
          </p>
        </Section>

        <Section id="diagrams" eyebrow="Mermaid" title="The logic inside the simulation">
          <p>
            These diagrams are rendered with Mermaid from sources kept in{" "}
            <code className="font-mono text-[12px]">src/components/guide/diagrams.ts</code>. They are static repository content,
            rendered with Mermaid&apos;s strict security level, so no user text ever becomes a diagram instruction.
          </p>
          <div role="tablist" aria-label="Logic diagrams" className="flex flex-wrap gap-1.5">
            {GUIDE_DIAGRAMS.map((diagram) => {
              const selected = diagram.key === activeDiagram.key;
              return (
                <button
                  key={diagram.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={`rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                    selected ? "bg-ink text-on-ink" : "bg-paper text-ink-2 ring-1 ring-line ring-inset hover:text-ink"
                  }`}
                  onClick={() => setDiagramKey(diagram.key)}
                >
                  {diagram.title}
                </button>
              );
            })}
          </div>
          <div className="mt-2">
            <MermaidDiagram chart={activeDiagram.chart} title={activeDiagram.title} caption={activeDiagram.caption} />
          </div>
        </Section>
      </div>

      <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-2">
        <p className="flex items-center gap-1.5">
          <Sparkles size={14} className="text-mint-700" aria-hidden="true" />
          Everything here is simulated from workspace records.
        </p>
        <Link href="/management" className="inline-flex items-center gap-1 font-semibold text-mint-800 hover:underline">
          Open the management dashboard <ArrowUpRight size={12} aria-hidden="true" />
        </Link>
      </footer>
    </div>
  );
}
