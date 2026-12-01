"use client";

import { CalendarClock, ChevronRight, CornerDownRight, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { BotAvatar, Chip, PageHeader } from "@/components/ui";
import {
  chainOfCommand,
  hierarchyLevels,
  hierarchyTree,
  rankLabel,
  rankLevel,
  toHierarchyAgent,
  isHigherManagement,
  type HierarchyNode,
} from "@/lib/hierarchy";
import type { AgentDTO, MeetingDTO } from "@/lib/types";
import type { OperatorResolutionState } from "@/lib/auth/ceo";
import type { MeetingPlaceOption } from "@/components/meetings/MeetingComposer";
import { MeetingRoom } from "./MeetingRoom";

const RANK_TONE: Record<number, string> = {
  1: "bg-[#f3e7c4] text-[#6b5210]",
  2: "bg-lake-100 text-lake-800",
  3: "bg-lake-100 text-lake-800",
  4: "bg-mint-100 text-mint-800",
  5: "bg-mint-100 text-mint-800",
  6: "bg-mint-100 text-mint-800",
  7: "bg-paper text-ink-2 ring-1 ring-inset ring-line",
  8: "bg-paper text-ink-2 ring-1 ring-inset ring-line",
};

export default function OrganizationView({
  agents,
  meetings,
  places,
  operatorId,
  operatorState,
}: {
  agents: AgentDTO[];
  meetings: MeetingDTO[];
  places: MeetingPlaceOption[];
  operatorId: number | null;
  operatorState: OperatorResolutionState;
}) {
  const roster = useMemo(() => agents.map(toHierarchyAgent), [agents]);
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const tree = useMemo(() => hierarchyTree(roster), [roster]);
  const levels = useMemo(() => hierarchyLevels(roster), [roster]);
  const managerOf = useMemo(() => chainOfCommand(roster), [roster]);
  const [selectedId, setSelectedId] = useState<number | null>(agents[0]?.id ?? null);
  const operator = operatorId === null ? null : byId.get(operatorId) ?? null;

  const stats = useMemo(() => {
    const management = roster.filter((a) => isHigherManagement(a.rank)).length;
    return [
      { label: "Bots on the ladder", value: roster.length },
      { label: "Rungs filled", value: levels.filter((l) => l.members.length).length },
      { label: "Higher management", value: management },
      { label: "Meetings held", value: meetings.length },
    ];
  }, [roster, levels, meetings.length]);

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Company" title="Organization hierarchy">
        Every bot has a place on the ladder — CEO, CFO, CTO, COO, Director, Vice President, General Manager, Manager,
        Officer, Staff. In normal mode, meetings use the owner-CEO linked to the authenticated shared workspace login, and the server checks every invitee against the same rank rules. That login does not distinguish individual people. In unauthenticated development demo mode, no staff account is active and the CEO gate is advisory.
      </PageHeader>

      <dl className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface px-3 py-3 text-center">
            <dd className="font-display text-2xl leading-none font-bold tabular-nums">{s.value}</dd>
            <dt className="mt-1.5 text-[11px] leading-tight font-medium text-ink-3">{s.label}</dt>
          </div>
        ))}
      </dl>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start">
        <div className="space-y-6">
          <section className="card p-5" aria-labelledby="ladder-title">
            <h2 id="ladder-title" className="font-display text-lg font-bold">
              The ladder
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
              Who sits on each rung. Select a bot to highlight its place in the hierarchy; in normal mode the meeting caller is the owner-CEO linked to the shared staff login, which does not identify an individual person.
            </p>
            <ol className="mt-4 space-y-2">
              {levels.map((level) => (
                <li key={level.level} className="rounded-2xl border border-line p-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold">
                      <span className="mr-2 font-mono text-[11px] font-medium text-ink-3">{level.level}</span>
                      {level.ranks.map(rankLabel).join(" / ")}
                    </p>
                    <Chip tone={level.members.length ? "mint" : "neutral"}>{level.members.length}</Chip>
                  </div>
                  {level.members.length ? (
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {level.members.map((member) => {
                        const agent = byId.get(member.id);
                        if (!agent) return null;
                        const managerId = managerOf.get(member.id) ?? null;
                        const manager = managerId === null ? null : byId.get(managerId);
                        return (
                          <li key={member.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedId(member.id)}
                              aria-pressed={member.id === selectedId}
                              className={`flex min-h-11 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                                member.id === selectedId
                                  ? "border-ink bg-paper"
                                  : "border-line hover:border-mint-600 hover:bg-mint-50"
                              }`}
                            >
                              <BotAvatar agent={agent} size={26} />
                              <span className="min-w-0">
                                <span className="block truncate text-[13px] font-semibold">{member.name}</span>
                                <span className="block truncate text-[11px] text-ink-3">
                                  {manager ? `reports to ${manager.name}` : member.department || "unassigned"}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[12px] text-ink-3">Nobody on this rung yet.</p>
                  )}
                </li>
              ))}
            </ol>
          </section>

          <section className="card p-5" aria-labelledby="tree-title">
            <h2 id="tree-title" className="font-display text-lg font-bold">
              Reporting tree
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
              Each bot answers to the most senior bot above it in its own organization, otherwise the nearest senior bot
              in the company.
            </p>
            <ul className="mt-4 space-y-1">
              {tree.map((node) => (
                <TreeNode key={node.agent.id} node={node} byId={byId} selectedId={selectedId} onSelect={setSelectedId} depth={0} />
              ))}
            </ul>
          </section>

          <section className="card p-2 sm:p-3" aria-labelledby="history-title">
            <h2 id="history-title" className="px-3 pt-2 font-display text-lg font-bold">
              Recent meetings
            </h2>
            <p className="px-3 pb-2 text-[13px] leading-relaxed text-ink-2">
              Discussions and urgent meetings held in this workspace, newest first.
            </p>
            <MeetingHistory meetings={meetings} byId={byId} />
          </section>
        </div>

        <div className="lg:sticky lg:top-6">
          <MeetingRoom
            key={operator?.id ?? "no-operator"}
            caller={operator}
            operatorState={operatorState}
            agents={agents}
            managers={managerOf}
            places={places}
          />
        </div>
      </div>
    </div>
  );
}

function TreeNode({
  node,
  byId,
  selectedId,
  onSelect,
  depth,
}: {
  node: HierarchyNode;
  byId: Map<number, AgentDTO>;
  selectedId: number | null;
  onSelect: (id: number) => void;
  depth: number;
}) {
  const agent = byId.get(node.agent.id);
  if (!agent || depth > 6) return null;
  const active = agent.id === selectedId;
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(agent.id)}
        aria-pressed={active}
        className={`flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors ${
          active ? "bg-paper ring-1 ring-line" : "hover:bg-paper"
        }`}
        style={{ paddingLeft: `${depth * 18 + 8}px` }}
      >
        {depth > 0 && <CornerDownRight size={13} className="shrink-0 text-ink-3" aria-hidden="true" />}
        <BotAvatar agent={agent} size={28} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold">{agent.name}</span>
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${RANK_TONE[rankLevel(agent.rank)] ?? RANK_TONE[8]}`}>
              {rankLabel(agent.rank)}
            </span>
          </span>
          <span className="block truncate text-[11px] text-ink-3">
            {agent.title}
            {agent.department ? ` · ${agent.department}` : ""} · {node.reports.length} direct
          </span>
        </span>
        <ChevronRight size={15} className="shrink-0 text-ink-3" aria-hidden="true" />
      </button>
      {node.reports.length > 0 && (
        <ul className="space-y-1">
          {node.reports.map((child) => (
            <TreeNode key={child.agent.id} node={child} byId={byId} selectedId={selectedId} onSelect={onSelect} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function MeetingHistory({ meetings, byId }: { meetings: MeetingDTO[]; byId: Map<number, AgentDTO> }) {
  const [openId, setOpenId] = useState<number | null>(null);
  if (!meetings.length) {
    return (
      <p className="m-3 rounded-2xl border border-dashed border-line-2 p-4 text-sm leading-relaxed text-ink-2">
        No meetings yet. Pick a bot on the ladder, choose who to bring in and set the agenda.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line">
      {meetings.map((meeting) => {
        const open = openId === meeting.id;
        const caller = byId.get(meeting.callerId);
        return (
          <li key={meeting.id} className="px-3 py-3">
            <button
              type="button"
              onClick={() => setOpenId(open ? null : meeting.id)}
              aria-expanded={open}
              className="flex w-full items-center gap-3 text-left"
            >
              {caller ? <BotAvatar agent={caller} size={32} /> : <span className="size-8 shrink-0 rounded-lg bg-paper" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[14px] font-semibold">{meeting.topic || meeting.agenda.slice(0, 40)}</span>
                  {meeting.kind === "summon" ? (
                    <Chip tone="clay">Urgent</Chip>
                  ) : meeting.kind === "smallTalk" ? (
                    <Chip tone="mint">Small talk</Chip>
                  ) : (
                    <Chip tone="lake">Discussion</Chip>
                  )}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-ink-3">
                  <CalendarClock size={12} aria-hidden="true" />
                  {meeting.callerName} · {rankLabel(meeting.callerRank)} · {meeting.participantIds.length} bots · {meeting.placeLabel || "Scrum room"}
                </span>
              </span>
              <ChevronRight size={16} className={`shrink-0 text-ink-3 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
            </button>
            {open && (
              <div className="mt-3 rounded-2xl border border-line bg-paper p-3">
                <p className="eyebrow">Agenda</p>
                <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-line text-ink-2">{meeting.agenda}</p>
                {meeting.transcript.length > 0 ? (
                  <ul className="mt-3 space-y-2">
                    {meeting.transcript.map((line, i) => (
                      <li key={`${line.agentId}-${i}`} className="text-[13px] leading-relaxed">
                        <span className="font-semibold">{line.name}</span>
                        <span className="ml-1.5 rounded bg-surface px-1 py-0.5 text-[10px] font-semibold text-ink-3 ring-1 ring-line ring-inset">
                          {rankLabel(line.rank)}
                        </span>
                        <span className="mt-0.5 block text-ink-2">{line.text}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[13px] text-ink-2">No transcript was recorded for this meeting.</p>
                )}
                <p className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-3">
                  <Users size={12} aria-hidden="true" />
                  {meeting.source === "model" ? meeting.sourceLabel : "Local assistant"} · stored in the workspace
                </p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
