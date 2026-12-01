import type { ActivityKind } from "./schedule";
import type { AgentDTO } from "./types";

export type MicroPhase =
  | { kind: "desk"; until: number }
  | {
      kind: "visit_peer";
      partnerId: number;
      stage: "walk" | "talk";
      target: [number, number];
      face: number;
      until: number;
      label: string;
    }
  | {
      kind: "locked";
      partnerId: number;
      face: number;
      until: number;
      label: string;
    }
  | {
      kind: "visit_spot";
      room: string;
      label: string;
      stage: "walk" | "idle";
      target: [number, number];
      face: number;
      until: number;
    };

export interface SharedMicroSpot {
  room: string;
  x: number;
  z: number;
  lookX: number;
  lookZ: number;
  label: string;
}

export const MICRO_SHARED_SPOTS: SharedMicroSpot[] = [
  {
    room: "cafeteria",
    x: 9.5,
    z: 1.8,
    lookX: 7.8,
    lookZ: 0.4,
    label: "Coffee break in the cafeteria",
  },
  {
    room: "cafeteria",
    x: 9.5,
    z: 4.6,
    lookX: 11.2,
    lookZ: 6.0,
    label: "Taking a breather in the cafeteria",
  },
  {
    room: "scrum",
    x: 15.0,
    z: -7.2,
    lookX: 15.0,
    lookZ: -9.8,
    label: "Checking the scrum board",
  },
  {
    room: "lobby",
    x: 2.2,
    z: 2.2,
    lookX: 4.3,
    lookZ: 3.6,
    label: "Checking in at reception",
  },
  {
    room: "employees",
    x: -11.0,
    z: 3.6,
    lookX: -11.0,
    lookZ: 1.5,
    label: "Stretching on the floor",
  },
  {
    room: "restaurant",
    x: 16.5,
    z: 1.8,
    lookX: 14.8,
    lookZ: 0.4,
    label: "Stepping into the dining room",
  },
];

export function isMacroWork(kind: ActivityKind): boolean {
  return kind === "work" || kind === "overtime";
}

export function isMicroParticipant(agent: Pick<AgentDTO, "tier">): boolean {
  return agent.tier !== "security" && agent.tier !== "concierge";
}

export function facingYaw(
  from: readonly [number, number],
  to: readonly [number, number],
): number {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  if (Math.hypot(dx, dz) < 1e-4) return 0;
  return Math.atan2(dx, dz);
}

/**
 * Candidate standing spots around a seated/desk partner so the visitor stands in the open
 * aisle behind or beside the chair rather than inside the desk/monitor in front (`+face`).
 */
export function peerApproachCandidates(
  partnerPos: readonly [number, number],
  partnerFace: number,
  distance = 1.22,
): [number, number][] {
  const sin = Math.sin(partnerFace);
  const cos = Math.cos(partnerFace);
  // Behind = -forward; Right = (+cos, -sin); Left = (-cos, +sin)
  const dirs: [number, number][] = [
    [-sin, -cos],
    [cos, -sin],
    [-cos, sin],
    [(-sin + cos) * 0.7071, (-cos - sin) * 0.7071],
    [(-sin - cos) * 0.7071, (-cos + sin) * 0.7071],
  ];
  return dirs.map(([dx, dz]) => [
    Math.round(Math.max(-19.2, Math.min(19.2, partnerPos[0] + dx * distance)) * 20) / 20,
    Math.round(Math.max(-12.4, Math.min(8.4, partnerPos[1] + dz * distance)) * 20) / 20,
  ]);
}

/**
 * Staggers initial desk durations so 3 bots head out within the first 0.4–2.0 seconds
 * after load, while others follow over the next 4–14 seconds.
 */
export function initialMicroDelay(slotIndex: number): number {
  if (slotIndex === 0) return 0.4;
  if (slotIndex === 1) return 1.1;
  if (slotIndex === 2) return 1.9;
  return 3.5 + ((slotIndex * 2.7) % 10.5);
}

export function pickPeerConsultLabel(
  caller: Pick<AgentDTO, "tier">,
  partner: Pick<AgentDTO, "name" | "tier">,
): string {
  if (
    (partner.tier === "c_level" || partner.tier === "management") &&
    caller.tier === "employee"
  ) {
    return `Checking in with ${partner.name}`;
  }
  return `Chatting with ${partner.name}`;
}
