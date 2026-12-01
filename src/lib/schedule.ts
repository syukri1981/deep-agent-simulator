import type { LiveMeeting, TourAgentDTO } from "./types";

export type ActivityKind =
  | "off"
  | "breakfast"
  | "work"
  | "wander"
  | "walk"
  | "return"
  | "scrum"
  | "meeting"
  | "huddle"
  | "chat"
  | "summon"
  | "walkabout"
  | "lunch"
  | "smoke"
  | "dinner"
  | "overtime"
  | "post";

export interface Activity {
  kind: ActivityKind;
  /** Room key from the office plan. */
  room: string;
  label: string;
  projectId?: number;
  /** Everyone at a called discussion or urgent meeting, caller first. */
  participantIds?: number[];
  journeyId?: string;
  journey?: [number, number][];
}

export interface LiveWalk {
  id: number;
  callerId: number;
  participantIds: number[];
  source: "user" | "autonomous";
  returning?: boolean;
  startedAt: number;
  until: number;
  waypoints: [number, number][];
  gatherAxis: "x" | "z";
  label: string;
}

export interface SimProject {
  id: number;
  name: string;
  standupMin: number;
  memberIds: number[];
}

export interface SimContext {
  projects: SimProject[];
  /** A stand-up called by hand from the office view. Minutes are office-clock minutes. */
  scrumOverride: { projectId: number; from: number; until: number } | null;
  /**
   * A discussion or urgent meeting that just happened. The invited bots walk to the
   * Scrum room while the office clock is inside the meeting's window.
   */
  liveMeeting?: LiveMeeting | null;
  liveWalk?: LiveWalk | null;
}

export const STANDUP_MINUTES = 15;
/** Length of a simulated discussion, in office-clock minutes. */
export const HUDDLE_MINUTES = 20;
export const BREAKFAST_MINUTES = 30;
export const DINNER_MINUTES = 45;
export const EXEC_SYNC = { from: 11 * 60, to: 11 * 60 + 30 };
export const FLOOR_WALK = { from: 15 * 60, to: 15 * 60 + 20 };
export const OFFICE_WALK_POINTS: [number, number][] = [
  [-15.5, -3.5],
  [-6, -3.5],
  [4.5, -3.5],
  [15, -3.5],
];

type ShiftFields = Pick<
  TourAgentDTO,
  "shiftStartMin" | "breakStartMin" | "workMinutes" | "breakMinutes" | "overtimeMinutes" | "breakfast"
>;

export interface ShiftPlan {
  arrive: number;
  start: number;
  breakStart: number;
  breakEnd: number;
  end: number;
  dinnerEnd: number;
  leave: number;
}

/** The working day: nine working hours wrapped around a one-hour midday break, plus optional overtime. */
export function planShift(a: ShiftFields): ShiftPlan {
  const start = a.shiftStartMin;
  const breakStart = a.breakStartMin;
  const breakEnd = breakStart + a.breakMinutes;
  const end = start + a.workMinutes + a.breakMinutes;
  const arrive = a.breakfast ? start - BREAKFAST_MINUTES : start;
  const overtime = a.overtimeMinutes > 0;
  const dinnerEnd = overtime ? end + DINNER_MINUTES : end;
  const leave = overtime ? dinnerEnd + a.overtimeMinutes : end;
  return { arrive, start, breakStart, breakEnd, end, dinnerEnd, leave };
}

export interface DayBlock {
  from: number;
  to: number;
  kind: "breakfast" | "work" | "break" | "dinner" | "overtime";
}

export function dayBlocks(a: ShiftFields): DayBlock[] {
  const s = planShift(a);
  const out: DayBlock[] = [];
  if (s.arrive < s.start) out.push({ from: s.arrive, to: s.start, kind: "breakfast" });
  out.push(
    { from: s.start, to: s.breakStart, kind: "work" },
    { from: s.breakStart, to: s.breakEnd, kind: "break" },
    { from: s.breakEnd, to: s.end, kind: "work" },
  );
  if (a.overtimeMinutes > 0) {
    out.push(
      { from: s.end, to: s.dinnerEnd, kind: "dinner" },
      { from: s.dinnerEnd, to: s.leave, kind: "overtime" },
    );
  }
  return out;
}

/** What a bot is doing at a given office-clock minute. Pure, so the 3D scene and the roster always agree. */
export function activityAt(a: TourAgentDTO, minute: number, ctx: SimContext): Activity {
  if (a.tier === "security") return { kind: "post", room: "gate", label: "On post at the front door" };
  if (a.tier === "concierge") return { kind: "post", room: "lobby", label: "At the reception desk" };

  const liveWalk = ctx.liveWalk;
  if (liveWalk?.returning && liveWalk.participantIds.includes(a.id)) {
    return { kind: "return", room: a.room, label: "Returning to the workstation" };
  }

  const live = ctx.liveMeeting;
  if (live && minute >= live.until - HUDDLE_MINUTES && minute < live.until && live.participantIds.includes(a.id)) {
    return {
      kind: live.kind === "summon" ? "summon" : live.kind === "smallTalk" ? "chat" : "huddle",
      room: live.room,
      label: live.label,
      participantIds: live.participantIds,
    };
  }

  const ov = ctx.scrumOverride;
  if (ov && minute >= ov.from && minute < ov.until) {
    const p = ctx.projects.find((x) => x.id === ov.projectId);
    if (p && p.memberIds.includes(a.id)) {
      return { kind: "scrum", room: "scrum", label: `In the ${p.name} stand-up`, projectId: p.id };
    }
  }

  const s = planShift(a);
  if (minute < s.arrive || minute >= s.leave) return { kind: "off", room: "outside", label: "Off shift" };
  if (minute < s.start) return { kind: "breakfast", room: "cafeteria", label: "Breakfast in the cafeteria" };

  if (minute >= s.breakStart && minute < s.breakEnd) {
    if (a.smoker && minute >= s.breakEnd - 12) {
      return { kind: "smoke", room: "smoking", label: "In the smoking area" };
    }
    return a.lunchVenue === "restaurant"
      ? { kind: "lunch", room: "restaurant", label: "Lunch at the restaurant" }
      : { kind: "lunch", room: "cafeteria", label: "Lunch in the cafeteria" };
  }

  if (minute >= s.end) {
    if (minute < s.dinnerEnd) return { kind: "dinner", room: "restaurant", label: "Overtime dinner at the restaurant" };
    if (liveWalk && minute >= liveWalk.startedAt && minute < liveWalk.until && liveWalk.participantIds.includes(a.id)) {
      return { kind: "walk", room: "office", label: liveWalk.label, participantIds: liveWalk.participantIds, journeyId: `walk-${liveWalk.id}` };
    }
    return { kind: "overtime", room: a.room, label: "Working overtime" };
  }

  for (const p of ctx.projects) {
    if (minute >= p.standupMin && minute < p.standupMin + STANDUP_MINUTES && p.memberIds.includes(a.id)) {
      return { kind: "scrum", room: "scrum", label: `In the ${p.name} stand-up`, projectId: p.id };
    }
  }

  if (a.tier === "c_level" && minute >= EXEC_SYNC.from && minute < EXEC_SYNC.to) {
    return { kind: "meeting", room: "ceo", label: "Executive sync in the CEO office" };
  }
  if (a.tier === "management" && minute >= FLOOR_WALK.from && minute < FLOOR_WALK.to) {
    return { kind: "walkabout", room: "employees", label: "Floor walk with the team" };
  }
  if (
    a.smoker &&
    ((minute >= s.start + 140 && minute < s.start + 150) || (minute >= s.breakEnd + 150 && minute < s.breakEnd + 160))
  ) {
    return { kind: "smoke", room: "smoking", label: "In the smoking area" };
  }

  if (
    liveWalk &&
    minute >= liveWalk.startedAt &&
    minute < liveWalk.until &&
    liveWalk.participantIds.includes(a.id)
  ) {
    return {
      kind: "walk",
      room: "office",
      label: liveWalk.label,
      participantIds: liveWalk.participantIds,
      journeyId: `walk-${liveWalk.id}`,
    };
  }

  const elapsed = minute - s.start;
  const wanderPeriod = 150;
  const wanderWindow = elapsed % wanderPeriod;
  if (elapsed >= 45 && wanderWindow >= 0 && wanderWindow < 5) {
    const period = Math.floor(elapsed / wanderPeriod);
    const start = (a.id + period) % OFFICE_WALK_POINTS.length;
    const direction = a.id % 2 === 0 ? 1 : -1;
    const journey = [0, 1, 2].map((step) =>
      OFFICE_WALK_POINTS[(start + step * direction + OFFICE_WALK_POINTS.length * 2) % OFFICE_WALK_POINTS.length],
    );
    return {
      kind: "wander",
      room: "office",
      label: "Taking a short walk around the office",
      journeyId: `wander-${a.id}-${period}`,
      journey,
    };
  }

  return { kind: "work", room: a.room, label: "Working at the desk" };
}

export function fmtMin(m: number): string {
  const total = ((Math.floor(m) % 1440) + 1440) % 1440;
  const h = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function parseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}
