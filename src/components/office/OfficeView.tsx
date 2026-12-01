"use client";

import { ArrowRight, ChevronRight, LocateFixed, MessageCircle, Network, Pause, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ACTIVITY_META, BotAvatar, Chip, HEALTH_META, HealthBadge, Progress } from "@/components/ui";
import { ROOMS, ROOM_MARKERS } from "@/lib/office";
import { dueLabel } from "@/lib/projects";
import { HUDDLE_MINUTES, OFFICE_WALK_POINTS, activityAt, dayBlocks, fmtMin, planShift, type Activity, type LiveWalk, type SimContext } from "@/lib/schedule";
import { chainOfCommand, discussionCandidates, rankLabel, toHierarchyAgent } from "@/lib/hierarchy";
import type { MeetingPlaceOption } from "@/components/meetings/MeetingComposer";
import {
  DEFAULT_SCREEN_HREF,
  isOfficeObjectHref,
  objectScreenHref,
  OFFICE_OBJECT_HREF_LABELS,
  type CustomRoomPlacement,
  type OfficeLayoutConfig,
  type OfficeObjectHref,
} from "@/lib/office-layout";
import type { AgentDTO, LiveMeeting, MeetingDTO, ModelDTO, ProjectDTO, ScrumNoteDTO, Tier, VisitorDTO, Workspace } from "@/lib/types";
import type { OperatorResolutionState } from "@/lib/auth/ceo";
import { PROVIDER_LABEL, TIER_LABEL } from "@/lib/types";
import OfficeScene, { type SceneFocus } from "./OfficeScene";
import { ChatPanel, GuardPanel, MeetingPanel, PanelHeader, ScrumPanel, WalkPanel, type ScrumState } from "./panels";
import { ToolsLauncher } from "./ToolsLauncher";
import { roomDoorOutside } from "@/lib/office-slots";

type Panel =
  | { kind: "overview" }
  | { kind: "agent"; id: number }
  | { kind: "room"; key: string }
  | { kind: "area"; key: string }
  | { kind: "guard" }
  | { kind: "chat"; agentId: number }
  | { kind: "scrum"; projectId: number }
  | { kind: "meeting"; room?: string }
  | { kind: "walk"; callerId: number };

type Mode = "live" | "replay";

const DAY_START = 360;
const DAY_END = 1320;
const SPEEDS = [
  { v: 1, label: "1×" },
  { v: 60, label: "60×" },
  { v: 600, label: "600×" },
];
const JUMPS = [
  { m: 7 * 60 + 45, label: "Breakfast" },
  { m: 9 * 60 + 32, label: "Stand-up" },
  { m: 11 * 60 + 3, label: "Exec sync" },
  { m: 12 * 60 + 40, label: "Lunch" },
  { m: 15 * 60 + 3, label: "Floor walk" },
  { m: 18 * 60 + 50, label: "Overtime dinner" },
];
const STAFF_TIERS: Tier[] = ["c_level", "management", "employee"];
const WALK_DURATION_MINUTES = 12;
const AUTONOMOUS_WALK_LIMITS = {
  maxWalksPerWorkday: 2,
  maxInvitees: 2,
  attemptDelayMinutes: 60,
  attemptSpreadMinutes: 10,
  attemptSlots: 6,
} as const;

const nowMinute = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
};

function makeWalk(
  caller: AgentDTO,
  inviteeIds: number[],
  startedAt: number,
  source: LiveWalk["source"],
  layout: OfficeLayoutConfig,
): LiveWalk | null {
  const entrance = roomDoorOutside(layout, caller.room);
  if (!entrance) return null;
  const nearest = OFFICE_WALK_POINTS.reduce((best, point, index) => {
    const distance = Math.hypot(point[0] - entrance.point[0], point[1] - entrance.point[1]);
    return distance < best.distance ? { index, distance } : best;
  }, { index: 0, distance: Infinity }).index;
  const direction = nearest < OFFICE_WALK_POINTS.length / 2 ? 1 : -1;
  const tour = Array.from({ length: OFFICE_WALK_POINTS.length }, (_, step) =>
    OFFICE_WALK_POINTS[(nearest + step * direction + OFFICE_WALK_POINTS.length * 2) % OFFICE_WALK_POINTS.length],
  );
  return {
    id: source === "user" ? Date.now() : 1_000_000 + Math.round(startedAt) * 1000 + caller.id,
    callerId: caller.id,
    participantIds: [caller.id, ...inviteeIds],
    source,
    startedAt,
    until: startedAt + WALK_DURATION_MINUTES,
    waypoints: [entrance.point, ...tour],
    gatherAxis: entrance.gatherAxis,
    label: `${caller.name} is taking an office walk with ${inviteeIds.length} ${inviteeIds.length === 1 ? "colleague" : "colleagues"}`,
  };
}

function planAutonomousWalks(
  staff: AgentDTO[],
  agents: AgentDTO[],
  ctx: SimContext,
  layout: OfficeLayoutConfig,
): LiveWalk[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const hierarchyAgents = agents.map(toHierarchyAgent);
  const available = (agent: AgentDTO, minute: number) =>
    ["work", "overtime", "wander"].includes(activityAt(agent, minute, ctx).kind);
  const attempts = staff
    .map((agent) => ({
      agent,
      minute: planShift(agent).start + AUTONOMOUS_WALK_LIMITS.attemptDelayMinutes +
        (agent.id % AUTONOMOUS_WALK_LIMITS.attemptSlots) * AUTONOMOUS_WALK_LIMITS.attemptSpreadMinutes,
    }))
    .sort((a, b) => a.minute - b.minute || a.agent.id - b.agent.id);
  const walks: LiveWalk[] = [];

  for (const { agent, minute } of attempts) {
    if (walks.length >= AUTONOMOUS_WALK_LIMITS.maxWalksPerWorkday || !available(agent, minute)) continue;
    if (walks.some((walk) => walk.until > minute)) continue;
    const candidates = discussionCandidates(toHierarchyAgent(agent), hierarchyAgents)
      .map((candidate) => byId.get(candidate.id))
      .filter((candidate): candidate is AgentDTO => Boolean(
        candidate &&
        STAFF_TIERS.includes(candidate.tier) &&
        available(candidate, minute),
      ));
    if (!candidates.length) continue;
    const offset = agent.id % candidates.length;
    const invitees = [...candidates.slice(offset), ...candidates.slice(0, offset)]
      .slice(0, AUTONOMOUS_WALK_LIMITS.maxInvitees);
    const walk = makeWalk(agent, invitees.map((invitee) => invitee.id), minute, "autonomous", layout);
    if (walk) walks.push(walk);
  }
  return walks;
}

interface Props {
  workspace: Workspace;
  initialPanel?: string;
  initialAgentId?: number;
  /** A conversation named in the URL, resumed instead of this browser's last one. */
  initialChatSession?: string;
  /** The newest discussion or urgent meeting, so it can be brought back into the scene. */
  latestMeeting?: MeetingDTO | null;
  /** Server-resolved operator used as the caller; never supplied by the browser. */
  meetingOperatorId: number | null;
  meetingOperatorState: OperatorResolutionState;
  /** Rooms a meeting can be booked into, including rooms added on the floor plan. */
  places?: MeetingPlaceOption[];
}

export default function OfficeView({
  workspace,
  initialPanel,
  initialAgentId,
  initialChatSession,
  latestMeeting = null,
  meetingOperatorId,
  meetingOperatorState,
  places = [],
}: Props) {
  const { agents, models, skills, dressCode, officeLayout, requestOptions } = workspace;
  const projects = useMemo(() => workspace.projects.filter((project) => !project.archivedAt), [workspace.projects]);
  const router = useRouter();
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const meetingOperator = meetingOperatorId === null ? null : byId.get(meetingOperatorId) ?? null;
  const guard = useMemo(() => agents.find((a) => a.tier === "security") ?? null, [agents]);
  const concierge = useMemo(() => agents.find((a) => a.tier === "concierge") ?? null, [agents]);
  const staff = useMemo(() => agents.filter((a) => STAFF_TIERS.includes(a.tier)), [agents]);
  const managers = useMemo(() => chainOfCommand(agents.map(toHierarchyAgent)), [agents]);

  /**
   * Only the first chat opened from a link uses the session named in the URL; picking another bot
   * afterwards resumes that bot's own last conversation, not the one from the link.
   */
  const [linkedChat, setLinkedChat] = useState<string | undefined>(initialChatSession);
  /** Live co-presence: full names of employees currently signed into their workstation. */
  const [onlineNames, setOnlineNames] = useState<string[]>([]);
  const onPresences = useCallback((list: { fullName: string }[]) => {
    setOnlineNames((current) => {
      const next = list.map((p) => p.fullName).sort((a, b) => a.localeCompare(b));
      return current.length === next.length && current.every((name, i) => name === next[i]) ? current : next;
    });
  }, []);

  const [panel, setPanel] = useState<Panel>(() => {
    if (initialPanel === "guard" && guard) return { kind: "guard" };
    if (initialPanel === "chat" && concierge) return { kind: "chat", agentId: concierge.id };
    if (initialAgentId !== undefined && byId.has(initialAgentId)) return { kind: "agent", id: initialAgentId };
    return { kind: "overview" };
  });

  const selectedAgentId =
    panel.kind === "agent"
      ? panel.id
      : panel.kind === "chat"
        ? panel.agentId
        : panel.kind === "meeting"
          ? (meetingOperator?.id ?? null)
          : panel.kind === "walk"
            ? panel.callerId
            : panel.kind === "guard"
              ? (guard?.id ?? null)
              : null;

  /* ---------- office clock ---------- */

  const [minute, setMinute] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("live");
  const [speed, setSpeed] = useState(60);
  const simRef = useRef({ minute: 9 * 60 + 15, speed: 1 });
  const modeRef = useRef<Mode>("live");
  const speedRef = useRef(60);

  useEffect(() => {
    const m = nowMinute();
    // Outside office hours the live office is empty, so start with a replay of the working day.
    if (m < 450 || m > 1230) {
      modeRef.current = "replay";
      simRef.current = { minute: 9 * 60 + 15, speed: 60 };
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMode("replay");
    } else {
      simRef.current = { minute: m, speed: 1 };
    }
    setMinute(Math.floor(simRef.current.minute));

    let last = performance.now();
    const id = window.setInterval(() => {
      const t = performance.now();
      const dt = Math.min(2, (t - last) / 1000);
      last = t;
      if (modeRef.current === "live") {
        simRef.current.minute = nowMinute();
        simRef.current.speed = 1;
      } else {
        simRef.current.minute = (simRef.current.minute + (dt * speedRef.current) / 60) % 1440;
        simRef.current.speed = speedRef.current;
      }
      const whole = Math.floor(simRef.current.minute);
      setMinute((prev) => (prev === whole ? prev : whole));
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const goLive = useCallback(() => {
    modeRef.current = "live";
    simRef.current = { minute: nowMinute(), speed: 1 };
    setMode("live");
    setMinute(Math.floor(simRef.current.minute));
  }, []);

  const replayAt = useCallback((m: number | null, nextSpeed?: number) => {
    modeRef.current = "replay";
    if (nextSpeed !== undefined) {
      speedRef.current = nextSpeed;
      setSpeed(nextSpeed);
    }
    if (m !== null) simRef.current.minute = m;
    simRef.current.speed = speedRef.current;
    setMode("replay");
    setMinute(Math.floor(simRef.current.minute));
  }, []);

  /* ---------- simulation context ---------- */

  const [liveMeeting, setLiveMeeting] = useState<LiveMeeting | null>(null);
  const [liveWalk, setLiveWalk] = useState<LiveWalk | null>(null);
  const [override, setOverride] = useState<SimContext["scrumOverride"]>(null);
  const scheduleContext = useMemo<SimContext>(
    () => ({
      projects: projects
        .filter((p) => p.health !== "done")
        .map((p) => ({ id: p.id, name: p.name, standupMin: p.standupMin, memberIds: p.memberIds })),
      scrumOverride: override,
      liveMeeting,
    }),
    [projects, override, liveMeeting],
  );
  const autonomousWalk = useMemo(() => {
    if (minute === null) return null;
    const scheduled = planAutonomousWalks(staff, agents, scheduleContext, officeLayout)
      .find((walk) => minute >= walk.startedAt && minute < walk.until) ?? null;
    if (!scheduled || !liveWalk) return scheduled;
    if (liveWalk.returning) return null;
    return scheduled.startedAt < liveWalk.until && scheduled.until > liveWalk.startedAt ? null : scheduled;
  }, [minute, staff, agents, scheduleContext, officeLayout, liveWalk]);
  const userWalkInControl = liveWalk !== null &&
    (liveWalk.returning || minute !== null && minute < liveWalk.until);
  const ctx = useMemo<SimContext>(
    () => ({ ...scheduleContext, liveWalk: userWalkInControl ? liveWalk : autonomousWalk }),
    [scheduleContext, userWalkInControl, liveWalk, autonomousWalk],
  );
  const ctxRef = useRef<SimContext>(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);

  const acts = useMemo(() => {
    const map = new Map<number, Activity>();
    if (minute === null) return map;
    for (const a of agents) map.set(a.id, activityAt(a, minute, ctx));
    return map;
  }, [agents, minute, ctx]);
  const availableWalkIds = useMemo(
    () => staff.filter((agent) => ["work", "overtime", "wander"].includes(acts.get(agent.id)?.kind ?? "")).map((agent) => agent.id),
    [staff, acts],
  );

  const counts = useMemo(() => {
    const c = { working: 0, meeting: 0, onBreak: 0, away: 0 };
    for (const a of staff) {
      const kind = acts.get(a.id)?.kind;
      if (kind === "work" || kind === "overtime") c.working++;
      else if (kind === "scrum" || kind === "meeting" || kind === "walkabout" || kind === "walk" || kind === "wander") c.meeting++;
      else if (kind === "off" || kind === undefined) c.away++;
      else c.onBreak++;
    }
    return c;
  }, [staff, acts]);

  /* ---------- scene focus + panels ---------- */

  const focusN = useRef(0);
  const [focus, setFocus] = useState<SceneFocus | null>(null);
  const focusRoom = useCallback((key: string) => setFocus({ kind: "room", key, n: ++focusN.current }), []);
  const focusAgent = useCallback((id: number) => setFocus({ kind: "agent", id, n: ++focusN.current }), []);
  const focusArea = useCallback((key: string) => setFocus({ kind: "area", key, n: ++focusN.current }), []);

  const asideRef = useRef<HTMLElement>(null);
  const firstPanel = useRef(true);
  useEffect(() => {
    const wasFirst = firstPanel.current;
    firstPanel.current = false;
    if (panel.kind === "overview" && wasFirst) return;
    if (window.matchMedia("(min-width: 1024px)").matches) {
      asideRef.current?.scrollTo({ top: 0 });
      return;
    }
    if (panel.kind === "overview") return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    asideRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }, [panel]);

  const openGuard = useCallback(() => {
    setPanel({ kind: "guard" });
    focusRoom("gate");
  }, [focusRoom]);

  const openChat = useCallback(
    (agentId: number) => {
      setLinkedChat(undefined);
      setPanel({ kind: "chat", agentId });
      focusAgent(agentId);
    },
    [focusAgent],
  );

  const pickAgent = useCallback(
    (id: number) => {
      // Clicking the already-selected bot again returns to the overview without resetting camera zoom
      // so the user can watch it sit back down onto its office chair and resume typing.
      if (id === selectedAgentId) {
        setPanel({ kind: "overview" });
        return;
      }
      const a = byId.get(id);
      if (!a) return;
      if (a.tier === "security") openGuard();
      else if (a.tier === "concierge") openChat(id);
      else {
        setPanel({ kind: "agent", id });
        focusAgent(id);
      }
    },
    [selectedAgentId, byId, openGuard, openChat, focusAgent],
  );

  /** Clicking empty office floor deselects the active bot panel so the bot sits back down cleanly. */
  const pickEmpty = useCallback(() => {
    setPanel((current) =>
      current.kind === "agent" || current.kind === "chat" || current.kind === "guard"
        ? { kind: "overview" }
        : current,
    );
  }, []);

  const pickRoom = useCallback(
    (key: string) => {
      setPanel({ kind: "room", key });
      focusRoom(key);
    },
    [focusRoom],
  );

  /** A user-added room has no ROOMS entry, so it opens the floor-plan room card instead. */
  const pickArea = useCallback(
    (key: string) => {
      setPanel({ kind: "area", key });
      focusArea(key);
    },
    [focusArea],
  );

  /**
   * A dashboard screen placed on the floor plan is a shortcut to the page it points at. The href
   * is allowlisted when the layout is saved; this re-check keeps a hand-edited record from
   * navigating anywhere else.
   */
  const openScreen = useCallback(
    (href: OfficeObjectHref) => {
      router.push(isOfficeObjectHref(href) ? href : DEFAULT_SCREEN_HREF);
    },
    [router],
  );

  /** The pages this room's dashboard screens open, one entry per distinct target. */
  const screenHrefsForRoom = useCallback(
    (roomKey: string): OfficeObjectHref[] => {
      const hrefs = officeLayout.objects
        .filter((item) => item.room === roomKey && item.type === "large_tv")
        .map((item) => objectScreenHref(item));
      return [...new Set(hrefs)];
    },
    [officeLayout],
  );

  /** Open the meeting form with a room pre-selected; the server supplies the caller. */
  const bookRoom = useCallback(
    (roomKey: string) => {
      setPanel({ kind: "meeting", room: roomKey });
      if (ROOMS[roomKey]) focusRoom(roomKey);
      else focusArea(roomKey);
    },
    [focusArea, focusRoom],
  );

  const backToOverview = useCallback(() => {
    setPanel({ kind: "overview" });
    setFocus({ kind: "home", n: ++focusN.current });
  }, []);

  /* ---------- stand-ups ---------- */

  const [scrum, setScrum] = useState<ScrumState | null>(null);

  const fetchScrum = useCallback(
    async (projectId: number) => {
      setScrum({ projectId, status: "loading" });
      try {
        const res = await fetch("/api/scrum", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId }),
        });
        const data = (await res.json().catch(() => ({}))) as { note?: ScrumNoteDTO; error?: string };
        if (!res.ok || !data.note) throw new Error(data.error || "The stand-up notes could not be saved.");
        setScrum({ projectId, status: "ready", note: data.note });
        router.refresh();
      } catch (err) {
        setScrum({
          projectId,
          status: "error",
          error:
            err instanceof Error && !(err instanceof TypeError)
              ? err.message
              : "The stand-up notes could not be saved. Check your connection and try again.",
        });
      }
    },
    [router],
  );

  const callScrum = useCallback(
    (projectId: number) => {
      const from = simRef.current.minute;
      setOverride({ projectId, from: from - 0.01, until: from + 20 });
      // Keep the meeting watchable: resume a paused replay and slow down a fast one.
      if (modeRef.current === "replay" && (speedRef.current === 0 || speedRef.current > 60)) replayAt(null, 60);
      setPanel({ kind: "scrum", projectId });
      focusRoom("scrum");
      void fetchScrum(projectId);
    },
    [fetchScrum, focusRoom, replayAt],
  );

  const scrumActive = override !== null && minute !== null && minute + 1 > override.from && minute < override.until;

  /* ---------- discussions and urgent meetings ---------- */

  /**
   * A meeting just ran: send everyone to the room it was booked into so the office
   * shows it happening. Custom rooms are framed with `focusArea`.
   */
  const showMeeting = useCallback(
    (meeting: MeetingDTO, guests: number[]) => {
      const room = meeting.place || "scrum";
      const kindLabel = meeting.kind === "summon" ? "Urgent meeting" : meeting.kind === "smallTalk" ? "Small talk" : "Discussion";
      const until = simRef.current.minute + HUDDLE_MINUTES;
      setLiveMeeting({
        id: meeting.id || Date.now(),
        kind: meeting.kind,
        room,
        participantIds: [...new Set([meeting.callerId, ...guests])],
        label: `${kindLabel} in ${meeting.placeLabel || "the meeting room"}: ${meeting.topic || meeting.agenda}`,
        until,
      });
      if (modeRef.current === "replay" && (speedRef.current === 0 || speedRef.current > 60)) replayAt(null, 60);
      setPanel({ kind: "meeting" });
      if (ROOMS[room]) focusRoom(room);
      else focusArea(room);
    },
    [focusArea, focusRoom, replayAt],
  );

  const startWalk = useCallback((callerId: number, inviteeIds: number[]) => {
    const now = simRef.current.minute;
    if (ctx.liveWalk) return;
    const caller = byId.get(callerId);
    if (!caller || !availableWalkIds.includes(callerId) || !inviteeIds.length || inviteeIds.length > 8) return;
    const eligible = new Set(discussionCandidates(toHierarchyAgent(caller), agents.map(toHierarchyAgent))
      .filter((candidate) => availableWalkIds.includes(candidate.id) &&
        staff.some((agent) => agent.id === candidate.id))
      .map((candidate) => candidate.id));
    const guests = [...new Set(inviteeIds)].filter((id) => eligible.has(id));
    if (!guests.length) return;
    const walk = makeWalk(caller, guests, now, "user", officeLayout);
    if (!walk) return;
    setLiveWalk(walk);
    if (modeRef.current === "replay" && (speedRef.current === 0 || speedRef.current > 60)) replayAt(null, 60);
    setPanel({ kind: "walk", callerId });
    focusAgent(callerId);
  }, [ctx.liveWalk, byId, availableWalkIds, agents, staff, officeLayout, replayAt, focusAgent]);

  const meetingActive = liveMeeting !== null && minute !== null && minute < liveMeeting.until && minute >= liveMeeting.until - HUDDLE_MINUTES;
  const walkActive = Boolean(ctx.liveWalk && !ctx.liveWalk.returning &&
    minute !== null && minute >= ctx.liveWalk.startedAt && minute < ctx.liveWalk.until);
  const stopWalk = useCallback(() => {
    setLiveWalk((current) => current && current.source === "user" && !current.returning
      ? { ...current, returning: true }
      : current);
  }, []);
  const onWalkReturned = useCallback((walkId: number) => {
    setLiveWalk((current) => current?.id === walkId && current.returning ? null : current);
  }, []);

  /** Bring the most recent meeting (held from the org chart, say) into the office scene. */
  const replayMeeting = useCallback(() => {
    if (!latestMeeting) return;
    showMeeting(latestMeeting, latestMeeting.participantIds.filter((id) => id !== latestMeeting.callerId));
    if (!byId.has(latestMeeting.callerId)) setPanel({ kind: "overview" });
  }, [latestMeeting, showMeeting, byId]);

  /* ---------- visitor identity for the concierge ---------- */

  const [visitorName, setVisitorName] = useState<string | null>(null);
  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem("radof.visitor");
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (stored) setVisitorName(stored);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const onCheckedIn = useCallback((v: VisitorDTO) => {
    setVisitorName(v.fullName);
    try {
      window.sessionStorage.setItem("radof.visitor", v.fullName);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const activeRoom =
    panel.kind === "room" || panel.kind === "area"
      ? panel.key
      : panel.kind === "scrum"
        ? "scrum"
        : panel.kind === "meeting"
          ? liveMeeting?.room ?? "scrum"
          : null;

  const chatAgent = panel.kind === "chat" ? byId.get(panel.agentId) : undefined;
  const panelAgent = panel.kind === "agent" ? byId.get(panel.id) : undefined;
  const panelProject = panel.kind === "scrum" ? projects.find((p) => p.id === panel.projectId) : undefined;
  const modelOf = (a: AgentDTO) => models.find((m) => m.id === a.modelId) ?? null;
  /** A model is usable when its selected numeric slot is filled; names stay server-side. */
  const modelReady = (model: ModelDTO) => {
    const slots = requestOptions.keySlots[model.provider] ?? [];
    if (model.keySlotIndex !== null) return Boolean(slots[model.keySlotIndex]);
    return slots.some(Boolean);
  };

  return (
    <div className="flex flex-col lg:h-dvh lg:flex-row">
      <section aria-label="3D office" className="relative flex flex-col bg-paper lg:min-h-0 lg:flex-1">

        {/* Clock */}
        <div className="z-10 border-b border-line bg-surface px-4 py-3 backdrop-blur-xl sm:absolute sm:top-3 sm:left-3 sm:w-[352px] sm:rounded-2xl sm:border sm:bg-surface/95 sm:p-3.5 sm:shadow-float sm:backdrop-blur-sm">
          <div className="flex items-center justify-between gap-3 sm:items-start">
            <div>
              <p className="eyebrow sr-only sm:not-sr-only">Office clock</p>
              <p className="font-mono text-[26px] leading-none font-semibold tracking-tight tabular-nums sm:mt-1.5 sm:text-[28px]">
                {minute === null ? "--:--" : fmtMin(minute)}
              </p>
            </div>
            <div role="group" aria-label="Clock mode" className="flex rounded-xl bg-paper p-1 ring-1 ring-line ring-inset">
              <button
                type="button"
                aria-pressed={mode === "live"}
                onClick={goLive}
                className={`min-h-9 rounded-lg px-3 text-[13px] font-semibold ${mode === "live" ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
              >
                Live
              </button>
              <button
                type="button"
                aria-pressed={mode === "replay"}
                onClick={() => replayAt(null)}
                className={`min-h-9 rounded-lg px-3 text-[13px] font-semibold ${mode === "replay" ? "bg-ink text-on-ink" : "text-ink-2 hover:text-ink"}`}
              >
                Replay
              </button>
            </div>
          </div>

          <p className="mt-1.5 hidden text-[12px] text-ink-3 sm:block">
            {mode === "live"
              ? "Following your local time."
              : speed === 0
                ? "Replay paused. Drag the timeline to scrub."
                : `Replaying the day at ${speed}× speed.`}
          </p>

          <input
            type="range"
            className="scrub mt-1 sm:mt-1.5"
            min={DAY_START}
            max={DAY_END}
            step={5}
            value={Math.max(DAY_START, Math.min(DAY_END, minute ?? DAY_START))}
            onChange={(e) => replayAt(Number(e.target.value))}
            aria-label="Office time"
            aria-valuetext={minute === null ? undefined : fmtMin(minute)}
          />
          <div className="hidden justify-between font-mono text-[10px] text-ink-3 sm:flex" aria-hidden="true">
            {["06", "10", "14", "18", "22"].map((h) => (
              <span key={h}>{h}:00</span>
            ))}
          </div>

          {mode === "replay" && (
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => replayAt(null, speed === 0 ? 60 : 0)}
                aria-pressed={speed === 0}
                className={`btn btn-sm ${speed === 0 ? "btn-dark" : "btn-outline"}`}
              >
                <Pause size={14} aria-hidden="true" />
                {speed === 0 ? "Paused" : "Pause"}
              </button>
              <div role="group" aria-label="Replay speed" className="flex flex-1 rounded-lg bg-paper p-0.5 ring-1 ring-line ring-inset">
                {SPEEDS.map((s) => (
                  <button
                    key={s.v}
                    type="button"
                    aria-pressed={speed === s.v}
                    onClick={() => replayAt(null, s.v)}
                    className={`min-h-8 flex-1 rounded-md font-mono text-[12px] font-semibold ${speed === s.v ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-ink-3 hover:text-ink"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-2.5 hidden flex-wrap gap-1.5 sm:flex" role="group" aria-label="Jump to a moment in the day">
            {JUMPS.map((j) => (
              <button
                key={j.label}
                type="button"
                onClick={() => replayAt(j.m, speedRef.current === 0 ? 60 : undefined)}
                className="min-h-8 rounded-full border border-line-2 bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-mint-600 hover:bg-mint-50 hover:text-ink"
              >
                {j.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative h-[50dvh] min-h-[360px] overflow-hidden sm:h-[58dvh] lg:h-auto lg:min-h-0 lg:flex-1">
        <OfficeScene
          agents={agents}
          layout={officeLayout}
          dressCodeStyle={dressCode?.style}
          simRef={simRef}
          ctxRef={ctxRef}
          selectedAgentId={selectedAgentId}
          chattingAgentId={chatAgent?.id ?? null}
          activeRoom={activeRoom}
          focus={focus}
          onPickAgent={pickAgent}
          onPickRoom={pickRoom}
          onPickEmpty={pickEmpty}
          onPickArea={pickArea}
          onPickScreen={openScreen}
          onWalkReturned={onWalkReturned}
          presenceUrl="/api/presence"
          onPresences={onPresences}
        />
        {/* Legend */}
        <div className="pointer-events-none absolute bottom-3 left-3 hidden rounded-xl border border-line bg-surface/90 px-3 py-2 backdrop-blur-xl text-[11px] font-medium text-ink-2 shadow-float sm:block">
          <ul className="flex items-center gap-3">
            {[
              ["bg-mint-500", "Working"],
              ["bg-lake-500", "Meeting"],
              ["bg-sun-500", "Meal"],
              ["bg-plum-500", "Overtime"],
            ].map(([dot, label]) => (
              <li key={label} className="flex items-center gap-1.5">
                <span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />
                {label}
              </li>
            ))}
            {onlineNames.length > 0 && (
              <li className="flex items-center gap-1.5 font-semibold text-ink">
                <span className="size-2 rounded-full bg-lake-500" aria-hidden="true" />
                {onlineNames.length} {onlineNames.length === 1 ? "employee" : "employees"} on the floor
              </li>
            )}
          </ul>
          {dressCode && <p className="mt-1 font-semibold text-mint-800">Today: {dressCode.label}</p>}
          <p className="mt-1 text-ink-3">Drag to orbit · scroll to zoom · right-drag to pan</p>
        </div>
        </div>
      </section>

      <aside
        ref={asideRef}
        aria-label="Office details"
        className="thin-scroll scroll-mt-14 border-line bg-surface backdrop-blur-xl lg:h-dvh lg:w-[400px] lg:shrink-0 lg:overflow-y-auto lg:border-l"
      >
        {panel.kind === "guard" && guard ? (
          <GuardPanel
            guard={guard}
            concierge={concierge}
            hosts={staff}
            minute={minute}
            onBack={backToOverview}
            onCheckedIn={onCheckedIn}
            onAskConcierge={() => concierge && openChat(concierge.id)}
          />
        ) : panel.kind === "chat" && chatAgent ? (
          <ChatPanel
            key={chatAgent.id}
            agent={chatAgent}
            model={modelOf(chatAgent)}
            connected={Boolean(modelOf(chatAgent) && modelReady(modelOf(chatAgent)!))}
            initialSessionId={linkedChat}
            visitorName={chatAgent.tier === "concierge" ? visitorName : null}
            suggestions={
              chatAgent.tier === "concierge"
                ? ["Which projects are at risk?", "Who should I talk to about data pipelines?", "What are the working hours?", "Where can I get lunch?"]
                : ["What are you working on?", "Which projects are at risk?", "When are the daily stand-ups?"]
            }
            onBack={() => (chatAgent.tier === "concierge" ? backToOverview() : setPanel({ kind: "agent", id: chatAgent.id }))}
          />
        ) : panel.kind === "scrum" && panelProject ? (
          <ScrumPanel
            project={panelProject}
            agents={byId}
            state={scrum && scrum.projectId === panelProject.id ? scrum : null}
            active={scrumActive && override?.projectId === panelProject.id}
            onEnd={() => setOverride(null)}
            onRetry={() => void fetchScrum(panelProject.id)}
            onBack={() => {
              setOverride(null);
              backToOverview();
            }}
          />
        ) : panel.kind === "walk" ? (
          <WalkPanel
            key={panel.callerId}
            caller={byId.get(panel.callerId) ?? null}
            agents={agents}
            availableIds={availableWalkIds}
            liveWalk={ctx.liveWalk ?? null}
            active={walkActive}
            onStart={(inviteeIds) => startWalk(panel.callerId, inviteeIds)}
            onBack={backToOverview}
            onEnd={stopWalk}
          />
        ) : panel.kind === "meeting" ? (
          <MeetingPanel
            key={meetingOperator?.id ?? "no-operator"}
            caller={meetingOperator}
            operatorState={meetingOperatorState}
            agents={agents}
            places={places}
            defaultRoom={panel.room}
            live={liveMeeting}
            active={meetingActive}
            onHeld={showMeeting}
            onBack={backToOverview}
            onEnd={() => setLiveMeeting(null)}
          />
        ) : panel.kind === "agent" && panelAgent ? (
          <AgentCard
            agent={panelAgent}
            activity={acts.get(panelAgent.id)}
            minute={minute}
            modelLabel={modelOf(panelAgent)?.label ?? null}
            providerLabel={modelOf(panelAgent) ? PROVIDER_LABEL[modelOf(panelAgent)!.provider] : null}
            connected={Boolean(modelOf(panelAgent) && modelReady(modelOf(panelAgent)!))}
            skills={skills.filter((s) => panelAgent.skillIds.includes(s.id)).map((s) => s.name)}
            projects={projects.filter((p) => p.memberIds.includes(panelAgent.id))}
            canWalk={availableWalkIds.includes(panelAgent.id) && !ctx.liveWalk}
            onBack={backToOverview}
            onChat={() => openChat(panelAgent.id)}
            onLocate={() => focusAgent(panelAgent.id)}
            onWalk={() => {
              setPanel({ kind: "walk", callerId: panelAgent.id });
              focusAgent(panelAgent.id);
            }}
            onConvene={() => {
              setPanel({ kind: "meeting" });
              focusRoom("scrum");
            }}
          />
        ) : panel.kind === "area" ? (
          <AreaCard
            key={panel.key}
            area={(officeLayout.customRooms ?? []).find((room) => room.id === panel.key) ?? null}
            agents={agents}
            acts={acts}
            screenHrefs={screenHrefsForRoom(panel.key)}
            onBack={backToOverview}
            onPickAgent={pickAgent}
            onOpenScreen={openScreen}
            onBook={({ room }: { room: string }) => {
              setPanel({ kind: "meeting", room });
              focusArea(room);
            }}
          />
        ) : panel.kind === "room" && ROOMS[panel.key] ? (
          <RoomCard
            roomKey={panel.key}
            agents={agents}
            acts={acts}
            projects={projects}
            guard={guard}
            concierge={concierge}
            screenHrefs={screenHrefsForRoom(panel.key)}
            onBack={backToOverview}
            onPickAgent={pickAgent}
            onGuard={openGuard}
            onChat={openChat}
            onScrum={callScrum}
            onOpenScreen={openScreen}
            onBook={() => bookRoom(panel.key)}
          />
        ) : (
          <Overview
            staff={staff}
            acts={acts}
            counts={counts}
            ready={minute !== null}
            projects={projects}
            guard={guard}
            concierge={concierge}
            onPickAgent={pickAgent}
            onPickRoom={pickRoom}
            onGuard={openGuard}
            onChat={openChat}
            onScrum={callScrum}
            latestMeeting={latestMeeting}
            onReplayMeeting={replayMeeting}
            onlineNames={onlineNames}
          />
        )}
      </aside>
    </div>
  );
}

/* ---------- overview ---------- */

function ActionRow({ icon, title, sub, onClick }: { icon: ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 rounded-2xl border border-line bg-surface p-3 text-left transition-colors hover:border-mint-500 hover:bg-mint-50"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-mint-100 text-mint-800">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-ink-2">{sub}</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-ink-3 group-hover:text-ink" aria-hidden="true" />
    </button>
  );
}

function AgentRow({ agent, activity, onClick }: { agent: AgentDTO; activity: Activity | undefined; onClick: () => void }) {
  const meta = activity ? ACTIVITY_META[activity.kind] : null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-paper"
    >
      <BotAvatar agent={agent} size={34} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <span className="truncate">{agent.name}</span>
          {agent.isOwner && <span className="rounded bg-[#f3e7c4] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#6b5210]">YOU</span>}
        </span>
        <span className="block truncate text-[12px] text-ink-3">{agent.title}</span>
      </span>
      {meta ? (
        <Chip tone={meta.tone} dot>
          {meta.short}
        </Chip>
      ) : (
        <span className="h-6 w-20 animate-pulse rounded-full bg-paper" aria-hidden="true" />
      )}
    </button>
  );
}

function ProjectMini({ project, onScrum }: { project: ProjectDTO; onScrum: (id: number) => void }) {
  return (
    <li className="rounded-2xl border border-line p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[15px] font-semibold">
          <span className="mr-2 font-mono text-[11px] font-medium text-ink-3">{project.code}</span>
          {project.name}
        </p>
        <HealthBadge health={project.health} />
      </div>
      <div className="mt-3">
        <Progress value={project.progress} expected={project.expected} barClass={HEALTH_META[project.health].bar} label={`${project.name} progress`} />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <p className="text-[12px] text-ink-2">
          <span className="font-mono font-semibold text-ink">{project.progress}%</span> delivered · {dueLabel(project.daysLeft)}
        </p>
        <button type="button" className="btn btn-sm btn-outline" onClick={() => onScrum(project.id)}>
          <Users size={14} aria-hidden="true" />
          Call stand-up
        </button>
      </div>
    </li>
  );
}

function Overview({
  staff,
  acts,
  counts,
  ready,
  projects,
  guard,
  concierge,
  onPickAgent,
  onPickRoom,
  onGuard,
  onChat,
  onScrum,
  latestMeeting,
  onReplayMeeting,
  onlineNames,
}: {
  staff: AgentDTO[];
  acts: Map<number, Activity>;
  counts: { working: number; meeting: number; onBreak: number; away: number };
  ready: boolean;
  projects: ProjectDTO[];
  guard: AgentDTO | null;
  concierge: AgentDTO | null;
  onPickAgent: (id: number) => void;
  onPickRoom: (key: string) => void;
  onGuard: () => void;
  onChat: (id: number) => void;
  onScrum: (id: number) => void;
  latestMeeting: MeetingDTO | null;
  onReplayMeeting: () => void;
  onlineNames: string[];
}) {
  const stats: [string, number][] = [
    ["Working", counts.working],
    ["Roaming / meetings", counts.meeting],
    ["On a break", counts.onBreak],
    ["Off shift", counts.away],
  ];
  return (
    <div className="space-y-7 p-5">
      <div>
        <p className="eyebrow">Headquarters</p>
        <h1 className="mt-2 font-display text-[28px] leading-[1.05] font-bold tracking-tight">RADOF-Ai office</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-2">
          Pick a room marker or a bot in the scene to look closer. Everyone works nine hours around a one-hour midday
          break.
        </p>
        <dl className="mt-4 grid grid-cols-4 divide-x divide-line rounded-2xl border border-line">
          {stats.map(([label, value]) => (
            <div key={label} className="px-2 py-3 text-center">
              <dd className="font-display text-2xl leading-none font-bold tabular-nums">{ready ? value : "–"}</dd>
              <dt className="mt-1.5 text-[11px] leading-tight font-medium text-ink-3">{label}</dt>
            </div>
          ))}
        </dl>
      </div>

      <section aria-labelledby="front-door">
        <h2 id="front-door" className="eyebrow mb-2.5">
          Front door
        </h2>
        <div className="space-y-2">
          {guard && (
            <ActionRow
              icon={<ShieldCheck size={20} aria-hidden="true" />}
              title="Check in a visitor"
              sub={`${guard.name}, the guard, takes your details at the door`}
              onClick={onGuard}
            />
          )}
          {concierge && (
            <ActionRow
              icon={<MessageCircle size={20} aria-hidden="true" />}
              title={`Ask ${concierge.name}, the concierge`}
              sub="Projects, people, hours and directions"
              onClick={() => onChat(concierge.id)}
            />
          )}
        </div>
      </section>

      <section aria-labelledby="hierarchy">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 id="hierarchy" className="eyebrow">
            Organization
          </h2>
          <Link href="/organization" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-[13px] font-semibold text-mint-800 hover:underline">
            Org chart
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="space-y-2">
          {latestMeeting && (
            <ActionRow
              icon={<Users size={20} aria-hidden="true" />}
              title={latestMeeting.kind === "summon" ? "Replay the urgent meeting" : "Replay the last discussion"}
              sub={`${latestMeeting.callerName} · ${latestMeeting.participantIds.length} bots · ${latestMeeting.topic || "agenda"}`}
              onClick={onReplayMeeting}
            />
          )}
          <ActionRow
            icon={<Network size={20} aria-hidden="true" />}
            title="Convene a discussion"
            sub="Call a colleague or a peer into the Scrum room"
            onClick={() => onPickRoom("scrum")}
          />
        </div>
      </section>

      <section aria-labelledby="rooms">
        <h2 id="rooms" className="eyebrow mb-2.5">
          Rooms
        </h2>
        <ul className="flex flex-wrap gap-1.5">
          {ROOM_MARKERS.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                onClick={() => onPickRoom(r.key)}
                className="min-h-9 rounded-full border border-line-2 px-3 text-[13px] font-medium text-ink hover:border-ink hover:bg-ink hover:text-on-ink"
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="roster">
        <h2 id="roster" className="eyebrow mb-1">
          On the floor
        </h2>
        {onlineNames.length > 0 && (
          <div className="mb-2 rounded-xl border border-line bg-paper px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Employees on the floor</p>
            <ul className="mt-1 space-y-0.5">
              {onlineNames.map((name) => (
                <li key={name} className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                  <span className="size-1.5 rounded-full bg-lake-500" aria-hidden="true" />
                  {name}
                </li>
              ))}
            </ul>
          </div>
        )}
        {staff.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line-2 p-4 text-sm text-ink-2">
            No bots are on the payroll yet. Add agents to the database to staff the office.
          </p>
        ) : (
          STAFF_TIERS.map((tier) => {
            const group = staff.filter((a) => a.tier === tier);
            if (!group.length) return null;
            return (
              <div key={tier} className="mt-3">
                <h3 className="px-2 text-[12px] font-semibold text-ink-2">{TIER_LABEL[tier]}</h3>
                <ul className="mt-1">
                  {group.map((a) => (
                    <li key={a.id}>
                      <AgentRow agent={a} activity={acts.get(a.id)} onClick={() => onPickAgent(a.id)} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        )}
      </section>

      <section aria-labelledby="health">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 id="health" className="eyebrow">
            Project health
          </h2>
          <Link href="/dashboard" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-[13px] font-semibold text-mint-800 hover:underline">
            Dashboard
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        {projects.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line-2 p-4 text-sm text-ink-2">No projects are running yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {projects.map((p) => (
              <ProjectMini key={p.id} project={p} onScrum={onScrum} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ---------- agent card ---------- */

const BLOCK_COLOR = {
  breakfast: "bg-sun-500/55",
  work: "bg-mint-500",
  break: "bg-sun-500",
  dinner: "bg-sun-500/55",
  overtime: "bg-plum-500",
} as const;

function ScheduleBar({ agent, minute }: { agent: AgentDTO; minute: number | null }) {
  const span = DAY_END - DAY_START;
  const pct = (m: number) => Math.max(0, Math.min(100, ((m - DAY_START) / span) * 100));
  const s = planShift(agent);
  return (
    <div>
      <div className="relative">
        <div className="relative h-3 overflow-hidden rounded-full bg-line">
          {dayBlocks(agent).map((b) => (
            <span
              key={`${b.kind}-${b.from}`}
              className={`absolute inset-y-0 ${BLOCK_COLOR[b.kind]}`}
              style={{ left: `${pct(b.from)}%`, width: `${pct(b.to) - pct(b.from)}%` }}
            />
          ))}
        </div>
        {minute !== null && minute >= DAY_START && minute <= DAY_END && (
          <span className="absolute -top-1 h-5 w-0.5 rounded-full bg-ink" style={{ left: `calc(${pct(minute)}% - 1px)` }} aria-hidden="true" />
        )}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-ink-3" aria-hidden="true">
        {["06", "10", "14", "18", "22"].map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
        <span className="font-mono font-semibold text-ink">
          {fmtMin(s.start)}–{fmtMin(s.end)}
        </span>{" "}
        · 9h work + 1h break at {fmtMin(s.breakStart)}
        {agent.breakfast ? ` · breakfast from ${fmtMin(s.arrive)}` : ""}
        {agent.overtimeMinutes > 0 ? ` · dinner, then overtime until ${fmtMin(s.leave)}` : ""}
      </p>
    </div>
  );
}

function AgentCard({
  agent,
  activity,
  minute,
  modelLabel,
  providerLabel,
  connected,
  skills,
  projects,
  canWalk,
  onBack,
  onChat,
  onLocate,
  onConvene,
  onWalk,
}: {
  agent: AgentDTO;
  activity: Activity | undefined;
  minute: number | null;
  modelLabel: string | null;
  providerLabel: string | null;
  connected: boolean;
  skills: string[];
  projects: ProjectDTO[];
  canWalk: boolean;
  onBack: () => void;
  onChat: () => void;
  onLocate: () => void;
  onConvene: () => void;
  onWalk: () => void;
}) {
  const meta = activity ? ACTIVITY_META[activity.kind] : null;
  return (
    <div>
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">
          {rankLabel(agent.rank)} · {TIER_LABEL[agent.tier]}
          {agent.department ? ` · ${agent.department}` : ""}
        </p>
      </PanelHeader>
      <div className="space-y-6 p-5">
        <div className="flex items-center gap-4">
          <BotAvatar agent={agent} size={60} />
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-2xl leading-tight font-bold">
              <span className="truncate">{agent.name}</span>
              {agent.isOwner && <span className="rounded bg-[#f3e7c4] px-1.5 py-0.5 font-sans text-[10px] font-bold tracking-wide text-[#6b5210]">YOU</span>}
            </h2>
            <p className="text-sm text-ink-2">{agent.title}</p>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-paper p-3.5">
          <p className="eyebrow">Right now</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {meta && activity ? (
              <>
                <Chip tone={meta.tone} dot>
                  {meta.short}
                </Chip>
                <span className="text-sm text-ink-2">{activity.label}</span>
              </>
            ) : (
              <span className="h-6 w-40 animate-pulse rounded-full bg-line" aria-hidden="true" />
            )}
          </div>
        </div>

        <section>
          <h3 className="eyebrow mb-2">AI model</h3>
          {modelLabel ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] font-semibold">{modelLabel}</span>
              <span className="text-sm text-ink-3">{providerLabel}</span>
              {connected ? (
                <Chip tone="mint" dot>
                  Connected
                </Chip>
              ) : (
                <Chip tone="sun" dot>
                  No key · local assistant
                </Chip>
              )}
            </div>
          ) : (
            <p className="text-sm text-ink-2">No model assigned. The local assistant answers for this bot.</p>
          )}
        </section>

        <section>
          <h3 className="eyebrow mb-2">Skills</h3>
          {skills.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {skills.map((s) => (
                <li key={s}>
                  <Chip>{s}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">No skills assigned yet.</p>
          )}
        </section>

        <section>
          <h3 className="eyebrow mb-2.5">Working day</h3>
          <ScheduleBar agent={agent} minute={minute} />
        </section>

        <section>
          <h3 className="eyebrow mb-2">Projects</h3>
          {projects.length ? (
            <ul className="space-y-2">
              {projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium">
                    {p.name}
                    {p.leadId === agent.id && <span className="ml-1.5 text-ink-3">· lead</span>}
                  </span>
                  <span className="shrink-0 font-mono text-[12px] text-ink-2">stand-up {fmtMin(p.standupMin)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">Not on a project team.</p>
          )}
        </section>

        <div className="flex flex-col gap-2.5">
          <div className="flex gap-2.5">
            <button type="button" className="btn btn-primary flex-1" onClick={onChat}>
              <MessageCircle size={17} aria-hidden="true" />
              Chat with {agent.name}
            </button>
            {/* The owner-CEO alone gets the direct tools console: a dropdown of the registered
                harness tools that runs one immediately, without the approval queue. */}
            {agent.rank === "ceo" && agent.isOwner && <ToolsLauncher agentId={agent.id} />}
          </div>
          <button type="button" className="btn btn-outline" onClick={onConvene}>
            <Users size={17} aria-hidden="true" />
            Convene a discussion
          </button>
          <button type="button" className="btn btn-outline" onClick={onWalk} disabled={!canWalk}>
            <Users size={17} aria-hidden="true" />
            Invite for an office walk
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className="btn btn-outline" onClick={onLocate}>
              <LocateFixed size={16} aria-hidden="true" />
              Find in office
            </button>
            <Link href={`/agents?agent=${agent.id}`} className="btn btn-outline">
              <SlidersHorizontal size={16} aria-hidden="true" />
              Configure
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- room card ---------- */

function mealWindows(roomKey: string, agents: AgentDTO[]): string[] {
  const staff = agents.filter((a) => STAFF_TIERS.includes(a.tier));
  const range = (from: number[], to: number[]) => (from.length ? `${fmtMin(Math.min(...from))}–${fmtMin(Math.max(...to))}` : null);
  const out: string[] = [];
  if (roomKey === "cafeteria") {
    const early = staff.filter((a) => a.breakfast).map(planShift);
    const b = range(early.map((s) => s.arrive), early.map((s) => s.start));
    if (b) out.push(`Breakfast ${b}`);
  }
  if (roomKey === "cafeteria" || roomKey === "restaurant") {
    const lunch = staff.filter((a) => a.lunchVenue === roomKey).map(planShift);
    const l = range(lunch.map((s) => s.breakStart), lunch.map((s) => s.breakEnd));
    if (l) out.push(`Lunch ${l}`);
  }
  if (roomKey === "restaurant") {
    const late = staff.filter((a) => a.overtimeMinutes > 0).map(planShift);
    const d = range(late.map((s) => s.end), late.map((s) => s.dinnerEnd));
    if (d) out.push(`Overtime dinner ${d}`);
  }
  return out;
}

/**
 * The keyboard-reachable twin of clicking a dashboard screen in the 3D scene. A WebGL surface is
 * not focusable, so any room holding a `large_tv` also gets a plain button that opens the same page.
 */
function ScreenShortcut({ hrefs, onOpen }: { hrefs: OfficeObjectHref[]; onOpen: (href: OfficeObjectHref) => void }) {
  const many = hrefs.length > 1;
  return (
    <section>
      <h3 className="eyebrow mb-1.5">Dashboard screen{many ? "s" : ""}</h3>
      <ul className="space-y-2">
        {hrefs.map((href) => (
          <li key={href}>
            <button type="button" className="btn btn-outline w-full" onClick={() => onOpen(href)}>
              Open {OFFICE_OBJECT_HREF_LABELS[href]}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[12px] leading-relaxed text-ink-3">
        The same shortcut as clicking the screen in the 3D office. Point it at another page from the floor-plan editor.
      </p>
    </section>
  );
}

function RoomCard({
  roomKey,
  agents,
  acts,
  projects,
  guard,
  concierge,
  screenHrefs,
  onBack,
  onPickAgent,
  onGuard,
  onChat,
  onScrum,
  onOpenScreen,
  onBook,
}: {
  roomKey: string;
  agents: AgentDTO[];
  acts: Map<number, Activity>;
  projects: ProjectDTO[];
  guard: AgentDTO | null;
  concierge: AgentDTO | null;
  /** The pages this room's dashboard screens open; empty when it has none. */
  screenHrefs: OfficeObjectHref[];
  onBack: () => void;
  onPickAgent: (id: number) => void;
  onGuard: () => void;
  onChat: (id: number) => void;
  onScrum: (id: number) => void;
  onOpenScreen: (href: OfficeObjectHref) => void;
  /** Opens the meeting form with this room pre-selected; the server supplies the caller. */
  onBook?: () => void;
}) {
  const room = ROOMS[roomKey];
  const here = agents.filter((a) => {
    const act = acts.get(a.id);
    if (!act || act.kind === "off") return false;
    return act.room === roomKey || (roomKey === "lobby" && act.room === "gate");
  });
  const windows = mealWindows(roomKey, agents);
  const assigned = agents.filter((a) => a.room === roomKey && STAFF_TIERS.includes(a.tier)).length;

  return (
    <div>
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">Room</p>
        <h2 className="truncate font-display text-lg leading-tight font-bold">{room.name}</h2>
      </PanelHeader>
      <div className="space-y-6 p-5">
        <p className="text-[15px] leading-relaxed text-ink-2">{room.blurb}</p>

        {windows.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {windows.map((w) => (
              <li key={w}>
                <Chip tone="sun">{w}</Chip>
              </li>
            ))}
          </ul>
        )}

        {roomKey !== "scrum" && screenHrefs.length > 0 && <ScreenShortcut hrefs={screenHrefs} onOpen={onOpenScreen} />}

        {roomKey === "lobby" && (
          <div className="space-y-2">
            {guard && (
              <ActionRow icon={<ShieldCheck size={20} aria-hidden="true" />} title="Check in a visitor" sub={`Talk to ${guard.name} at the front door`} onClick={onGuard} />
            )}
            {concierge && (
              <ActionRow icon={<MessageCircle size={20} aria-hidden="true" />} title={`Ask ${concierge.name}`} sub="The concierge answers visitor questions" onClick={() => onChat(concierge.id)} />
            )}
          </div>
        )}

        {roomKey === "scrum" && (
          <section>
            <h3 className="eyebrow mb-2.5">Daily stand-ups</h3>
            {projects.length === 0 ? (
              <p className="text-sm text-ink-2">No projects have a stand-up scheduled.</p>
            ) : (
              <ul className="divide-y divide-line rounded-2xl border border-line">
                {projects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{p.name}</span>
                      <span className="block font-mono text-[12px] text-ink-3">
                        {fmtMin(p.standupMin)} · {p.memberIds.length} bots
                      </span>
                    </span>
                    <button type="button" className="btn btn-sm btn-outline shrink-0" onClick={() => onScrum(p.id)}>
                      Call now
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {screenHrefs.length > 0 && (
              <div className="mt-5">
                <ScreenShortcut hrefs={screenHrefs} onOpen={onOpenScreen} />
              </div>
            )}
          </section>
        )}

        {onBook && here.length > 0 && (
          <section>
            <h3 className="eyebrow mb-1.5">Book this room</h3>
            <p className="mb-2 text-[12px] leading-relaxed text-ink-3">
              The server-resolved operator convenes the meeting here; invitees are checked against the hierarchy on the server.
            </p>
            <button type="button" className="btn btn-outline w-full" onClick={onBook}>
              Open meeting form
            </button>
          </section>
        )}

        <section>
          <h3 className="eyebrow mb-1.5">Here now · {acts.size ? here.length : "–"}</h3>
          {here.length ? (
            <ul>
              {here.map((a) => (
                <li key={a.id}>
                  <AgentRow agent={a} activity={acts.get(a.id)} onClick={() => onPickAgent(a.id)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-line-2 p-4 text-sm leading-relaxed text-ink-2">
              Nobody is in the {room.name.toLowerCase()} at this time
              {assigned ? `. ${assigned} ${assigned === 1 ? "bot has a desk" : "bots have desks"} here.` : "."} Drag the
              office clock to see it at another hour.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

/* ---------- rooms added on the floor plan ---------- */

/**
 * A user-added room has no fixed definition in `ROOMS`, so it gets a light card:
 * who is in it now and a shortcut to book a meeting there.
 */
function AreaCard({
  area,
  agents,
  acts,
  screenHrefs,
  onBack,
  onPickAgent,
  onOpenScreen,
  onBook,
}: {
  area: CustomRoomPlacement | null;
  agents: AgentDTO[];
  acts: Map<number, Activity>;
  /** The pages this room's dashboard screens open; empty when it has none. */
  screenHrefs: OfficeObjectHref[];
  onBack: () => void;
  onPickAgent: (id: number) => void;
  onOpenScreen: (href: OfficeObjectHref) => void;
  onBook: (target: { room: string }) => void;
}) {
  const here = area
    ? agents.filter((agent) => {
        const act = acts.get(agent.id);
        return act && act.kind !== "off" && act.room === area.id;
      })
    : [];
  return (
    <div>
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">Added room</p>
        <h2 className="truncate font-display text-lg leading-tight font-bold">{area?.name ?? "Room removed"}</h2>
      </PanelHeader>
      <div className="space-y-6 p-5">
        {!area ? (
          <p className="text-sm leading-relaxed text-ink-2">
            This room was removed from the floor plan. Rooms are managed on the floor-plan page.
          </p>
        ) : (
          <>
            <p className="text-[15px] leading-relaxed text-ink-2">
              {area.width.toFixed(1)} × {area.depth.toFixed(1)} m room added by the CEO. Meetings can be booked here, and
              bots walk in through the door on the {area.doorSide} wall.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {(area.walls ? (["north", "south", "east", "west"] as const).map((side) => `${side}: ${area.walls?.[side] ?? "solid"}`) : ["All walls solid"]).map((label) => (
                <Chip key={label}>{label}</Chip>
              ))}
            </div>
            <section>
              <h3 className="eyebrow mb-1.5">Here now · {here.length}</h3>
              {here.length ? (
                <ul>
                  {here.map((agent) => (
                    <li key={agent.id}>
                      <AgentRow agent={agent} activity={acts.get(agent.id)} onClick={() => onPickAgent(agent.id)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-2xl border border-dashed border-line-2 p-4 text-sm leading-relaxed text-ink-2">
                  Nobody is in this room at this time.
                </p>
              )}
            </section>
            {screenHrefs.length > 0 && <ScreenShortcut hrefs={screenHrefs} onOpen={onOpenScreen} />}
            <section>
              <h3 className="eyebrow mb-1.5">Book a meeting here</h3>
              <p className="mb-2 text-[12px] leading-relaxed text-ink-3">
                The server-resolved operator convenes the meeting; the caller identity is not sent by the browser.
              </p>
              <button type="button" className="btn btn-outline w-full" onClick={() => onBook({ room: area.id })}>
                Open meeting form
              </button>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
