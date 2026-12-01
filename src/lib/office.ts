import type { Activity, SimContext } from "./schedule";
import type { TourAgentDTO } from "./types";

/** [x, z] on the floor plan, in metres. +x is east, +z is south (towards the front door). */
export type Pt = [number, number];

export interface Spot {
  x: number;
  z: number;
  /** Rotation around Y so the bot faces the right way once it arrives. */
  face: number;
  /** Extra waypoints between the room entry and the spot, so bots walk around furniture. */
  via?: Pt[];
}

export interface RoomDef {
  key: string;
  name: string;
  short: string;
  blurb: string;
  rect: [number, number, number, number] | null;
  floor: number;
  /** Waypoints from the corridor into the room. The first one always sits on the corridor line. */
  route: Pt[];
  marker: Pt | null;
  focusDist: number;
  desks: Spot[];
  seats: Spot[];
  stand: Spot[];
}

export interface WallDef {
  /** "x" runs east–west at z = at, "z" runs north–south at x = at. */
  axis: "x" | "z";
  at: number;
  from: number;
  to: number;
  gaps?: [number, number][];
  glass?: boolean;
}

const CORRIDOR_Z = -3.5;
const toward = (x: number, z: number, cx: number, cz: number) => Math.atan2(cx - x, cz - z);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Desks that face the door: the bot sits behind the desk and walks in through a gap beside it. */
function frontDesks(xs: number[], gaps: number[], z = -11.2): Spot[] {
  return xs.map((x, i) => ({ x, z, face: 0, via: [[gaps[i], -9.2], [gaps[i], z]] as Pt[] }));
}

function circle(cx: number, cz: number, radius: number, count: number): Spot[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const x = r2(cx + Math.sin(a) * radius);
    const z = r2(cz + Math.cos(a) * radius);
    return { x, z, face: toward(x, z, cx, cz) };
  });
}

const DINING_ROWS = [0.4, 3.2, 6.0];

function diningTables(leftX: number, rightX: number): Pt[] {
  return DINING_ROWS.flatMap((z) => [[leftX, z], [rightX, z]] as Pt[]);
}

/** Three places per table, all reachable from the centre aisle without crossing the table. */
function diningSeats(leftX: number, rightX: number, aisleX: number): Spot[] {
  const seats: Spot[] = [];
  for (const tz of DINING_ROWS) {
    for (const [tx, side] of [[leftX, 1], [rightX, -1]] as const) {
      const offsets: Pt[] = [[side * 0.98, 0], [0, -0.98], [0, 0.98]];
      for (const [ox, oz] of offsets) {
        const x = r2(tx + ox);
        const z = r2(tz + oz);
        seats.push({ x, z, face: toward(x, z, tx, tz), via: [[aisleX, tz]] });
      }
    }
  }
  return seats;
}

export const DINING_TABLES: Record<"cafeteria" | "restaurant", Pt[]> = {
  cafeteria: diningTables(7.8, 11.2),
  restaurant: diningTables(14.8, 18.2),
};

export const CEO_TABLE: Pt = [-13.2, -8.2];
export const SCRUM_CENTER: Pt = [15, -9.2];
export const SMOKE_BIN: Pt = [11.9, 12.5];

const EMPLOYEE_XS = [-17.5, -13.5, -9.5, -5.5];
const employeeDesks: Spot[] = [
  ...EMPLOYEE_XS.map((x) => ({ x, z: 1.5, face: Math.PI, via: [[-11, 3.6], [x, 3.6]] as Pt[] })),
  ...EMPLOYEE_XS.map((x) => ({ x, z: 5.7, face: 0, via: [[-11, 3.6], [x, 3.6]] as Pt[] })),
];

const FRONT_ROUTE: Pt[] = [[2, CORRIDOR_Z], [2, -0.8], [2, 8], [2, 10.3]];
const CAFE_ROUTE: Pt[] = [[9.5, CORRIDOR_Z], [9.5, -1]];

export const ROOMS: Record<string, RoomDef> = {
  ceo: {
    key: "ceo",
    name: "CEO office",
    short: "CEO",
    blurb: "The owner's corner office. The C-level team gathers at the round table for the 11:00 executive sync.",
    rect: [-20, -13, -11, -5],
    floor: 0xede3d0,
    route: [[-15.5, CORRIDOR_Z], [-15.5, -6]],
    marker: [-15.5, -9],
    focusDist: 26,
    desks: [{ x: -17, z: -11.2, face: 0, via: [[-15.4, -9.2], [-15.4, -11.2]] }],
    seats: [],
    stand: [
      { x: -14.19, z: -7.21, face: toward(-14.19, -7.21, CEO_TABLE[0], CEO_TABLE[1]) },
      { x: -12.21, z: -7.21, face: toward(-12.21, -7.21, CEO_TABLE[0], CEO_TABLE[1]) },
      { x: -14.19, z: -9.19, face: toward(-14.19, -9.19, CEO_TABLE[0], CEO_TABLE[1]) },
      { x: -12.21, z: -9.19, face: toward(-12.21, -9.19, CEO_TABLE[0], CEO_TABLE[1]), via: [[-14.9, -9.6]] },
    ],
  },
  csuite: {
    key: "csuite",
    name: "C-level offices",
    short: "C-suite",
    blurb: "Glass-fronted offices for the CTO, CFO and COO, next door to the CEO.",
    rect: [-11, -13, -1, -5],
    floor: 0xe2efe8,
    route: [[-6, CORRIDOR_Z], [-6, -6.2]],
    marker: [-6, -9],
    focusDist: 26,
    desks: frontDesks([-9.2, -6, -2.8], [-7.6, -4.4, -4.4]),
    seats: [],
    stand: [],
  },
  mgmt: {
    key: "mgmt",
    name: "Management offices",
    short: "Mgmt",
    blurb: "Engineering, product, finance and delivery managers. They walk the employee floor at 15:00.",
    rect: [-1, -13, 10, -5],
    floor: 0xe6eff3,
    route: [[4.5, CORRIDOR_Z], [4.5, -6.2]],
    marker: [4.5, -9],
    focusDist: 27,
    desks: frontDesks([0.8, 3.4, 6.0, 8.6], [2.1, 2.1, 7.3, 7.3]),
    seats: [],
    stand: [],
  },
  scrum: {
    key: "scrum",
    name: "Scrum room",
    short: "Scrum",
    blurb: "Project teams meet here for their 15-minute daily stand-up around the board.",
    rect: [10, -13, 20, -5],
    floor: 0xe1f5ea,
    route: [[15, CORRIDOR_Z], [15, -6]],
    marker: [15, -9.4],
    focusDist: 26,
    desks: [],
    seats: [],
    stand: circle(SCRUM_CENTER[0], SCRUM_CENTER[1], 2.3, 10),
  },
  employees: {
    key: "employees",
    name: "Employee offices",
    short: "Staff",
    blurb: "The open floor for engineers, designers, analysts and customer success.",
    rect: [-20, -2, -2, 9],
    floor: 0xeef4f1,
    route: [[-11, CORRIDOR_Z], [-11, -0.8]],
    marker: [-11, 3.6],
    focusDist: 34,
    desks: employeeDesks,
    seats: [],
    stand: [
      { x: -15.5, z: 3.6, face: Math.PI, via: [[-11, 3.6]] },
      { x: -7.5, z: 3.6, face: 0, via: [[-11, 3.6]] },
      { x: -12.6, z: 3.6, face: 0, via: [[-11, 3.6]] },
      { x: -4, z: 3.6, face: Math.PI, via: [[-11, 3.6]] },
    ],
  },
  lobby: {
    key: "lobby",
    name: "Reception",
    short: "Front desk",
    blurb: "Visitors check in with security at the door, then Mira at the front desk answers their questions.",
    rect: [-2, -2, 6, 9],
    floor: 0xf7f3e9,
    route: [[2, CORRIDOR_Z], [2, -0.8]],
    marker: [0.2, 1.4],
    focusDist: 28,
    desks: [{ x: 4.3, z: 3.6, face: 0, via: [[2, 3]] }],
    seats: [],
    stand: [],
  },
  cafeteria: {
    key: "cafeteria",
    name: "Cafeteria",
    short: "Café",
    blurb: "Breakfast in the half hour before each shift, and a quick lunch during the midday break.",
    rect: [6, -2, 13, 9],
    floor: 0xe8f6ef,
    route: CAFE_ROUTE,
    marker: [11.8, 1.6],
    focusDist: 28,
    desks: [],
    seats: diningSeats(7.8, 11.2, 9.5),
    stand: [],
  },
  restaurant: {
    key: "restaurant",
    name: "Restaurant",
    short: "Dining",
    blurb: "Sit-down lunch, and dinner for anyone working overtime before they head back to their desk.",
    rect: [13, -2, 20, 9],
    floor: 0xf2e7d6,
    route: [[16.5, CORRIDOR_Z], [16.5, -1]],
    marker: [17.4, 4.2],
    focusDist: 28,
    desks: [],
    seats: diningSeats(14.8, 18.2, 16.5),
    stand: [],
  },
  smoking: {
    key: "smoking",
    name: "Smoking area",
    short: "Smoking",
    blurb: "A covered patio outside the cafeteria for short breaks away from the desk.",
    rect: null,
    floor: 0xe3d3b8,
    route: [...CAFE_ROUTE, [9.5, 8.2], [9.5, 10.4]],
    marker: [12.6, 13.0],
    focusDist: 22,
    desks: [],
    seats: [],
    stand: [
      [10.6, 12.0],
      [11.9, 11.3],
      [13.2, 12.1],
      [11.2, 13.6],
      [12.8, 13.6],
    ].map(([x, z]) => ({ x, z, face: toward(x, z, SMOKE_BIN[0], SMOKE_BIN[1]) })),
  },
  gate: {
    key: "gate",
    name: "Front door",
    short: "Door",
    blurb: "The security post in front of the main entrance.",
    rect: null,
    floor: 0xffffff,
    route: FRONT_ROUTE,
    marker: null,
    focusDist: 22,
    desks: [],
    seats: [],
    stand: [{ x: 3.9, z: 10.7, face: 0 }],
  },
  outside: {
    key: "outside",
    name: "Off site",
    short: "Away",
    blurb: "",
    rect: null,
    floor: 0xffffff,
    route: FRONT_ROUTE,
    marker: null,
    focusDist: 30,
    desks: [],
    seats: [],
    stand: [{ x: 2, z: 19.5, face: 0 }],
  },
};

/** Rooms shown as clickable markers, in reading order. */
export const ROOM_MARKERS = [
  "ceo",
  "csuite",
  "mgmt",
  "scrum",
  "employees",
  "lobby",
  "cafeteria",
  "restaurant",
  "smoking",
].map((key) => ROOMS[key]);

export const WALLS: WallDef[] = [
  { axis: "x", at: -13, from: -20, to: 20 },
  { axis: "x", at: -5, from: -20, to: 20, gaps: [[-15.5, 1.9], [-6, 1.9], [4.5, 1.9], [15, 2.2]], glass: true },
  { axis: "x", at: -2, from: -20, to: 20, gaps: [[-11, 2.2], [2, 2.2], [9.5, 1.9], [16.5, 1.9]] },
  { axis: "x", at: 9, from: -20, to: 20, gaps: [[2, 2.6], [9.5, 1.9]] },
  { axis: "z", at: -20, from: -13, to: 9 },
  { axis: "z", at: 20, from: -13, to: 9 },
  { axis: "z", at: -11, from: -13, to: -5 },
  { axis: "z", at: -1, from: -13, to: -5 },
  { axis: "z", at: 10, from: -13, to: -5 },
  { axis: "z", at: -2, from: -2, to: 9 },
  { axis: "z", at: 6, from: -2, to: 9 },
  { axis: "z", at: 13, from: -2, to: 9 },
];

/* ---------- walking graph ---------- */

const keyOf = (p: Pt) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;

interface Graph {
  pts: Map<string, Pt>;
  adj: Map<string, Map<string, number>>;
}

let graph: Graph | null = null;

function getGraph(): Graph {
  if (graph) return graph;
  const pts = new Map<string, Pt>();
  const adj = new Map<string, Map<string, number>>();
  const edges = (k: string) => {
    let m = adj.get(k);
    if (!m) {
      m = new Map();
      adj.set(k, m);
    }
    return m;
  };
  const link = (a: Pt, b: Pt) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka === kb) return;
    pts.set(ka, a);
    pts.set(kb, b);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    edges(ka).set(kb, d);
    edges(kb).set(ka, d);
  };

  const corridor = new Map<string, Pt>();
  for (const room of Object.values(ROOMS)) {
    corridor.set(keyOf(room.route[0]), room.route[0]);
    for (const s of [...room.desks, ...room.seats, ...room.stand]) {
      const chain: Pt[] = [...room.route, ...(s.via ?? []), [s.x, s.z]];
      for (let i = 1; i < chain.length; i++) link(chain[i - 1], chain[i]);
    }
  }
  const line = [...corridor.values()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < line.length; i++) link(line[i - 1], line[i]);

  graph = { pts, adj };
  return graph;
}

/** Shortest walk between two plan nodes. Returns the waypoints after `from`, ending at `to`. */
export function findPath(from: Pt, to: Pt): Pt[] {
  const g = getGraph();
  const start = keyOf(from);
  const goal = keyOf(to);
  if (start === goal) return [];
  if (!g.adj.has(start) || !g.adj.has(goal)) return [to];

  const dist = new Map<string, number>([[start, 0]]);
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (;;) {
    let cur: string | null = null;
    let best = Infinity;
    for (const [k, d] of dist) {
      if (!done.has(k) && d < best) {
        best = d;
        cur = k;
      }
    }
    if (cur === null) return [to];
    if (cur === goal) break;
    done.add(cur);
    for (const [n, w] of g.adj.get(cur) ?? []) {
      const nd = best + w;
      if (nd < (dist.get(n) ?? Infinity)) {
        dist.set(n, nd);
        prev.set(n, cur);
      }
    }
  }
  const out: Pt[] = [];
  let k = goal;
  while (k !== start) {
    const p = g.pts.get(k);
    const before = prev.get(k);
    if (!p || before === undefined) return [to];
    out.push(p);
    k = before;
  }
  return out.reverse();
}

/* ---------- who stands where ---------- */

export interface Ranks {
  order: Map<number, number>;
  tierRank: Map<number, number>;
  smoke: Map<number, number>;
  /** Position inside the standing order, so a discussion group spreads round the board rather than stacking. */
  seat: Map<number, number>;
}

export function buildRanks(agents: TourAgentDTO[]): Ranks {
  const order = new Map<number, number>();
  const tierRank = new Map<number, number>();
  const smoke = new Map<number, number>();
  const seat = new Map<number, number>();
  const perTier = new Map<string, number>();
  let n = 0;
  let s = 0;
  for (const a of agents) {
    if (a.tier === "security" || a.tier === "concierge") continue;
    order.set(a.id, n);
    seat.set(a.id, n++);
    const t = perTier.get(a.tier) ?? 0;
    tierRank.set(a.id, t);
    perTier.set(a.tier, t + 1);
    if (a.smoker) smoke.set(a.id, s++);
  }
  return { order, tierRank, smoke, seat };
}

const pick = (list: Spot[], i: number): Spot => list[((i % list.length) + list.length) % list.length];

export function destinationFor(a: TourAgentDTO, act: Activity, ranks: Ranks, ctx: SimContext): Spot {
  const order = ranks.order.get(a.id) ?? 0;
  const tierRank = ranks.tierRank.get(a.id) ?? 0;
  switch (act.kind) {
    case "off":
      return ROOMS.outside.stand[0];
    case "post":
      return a.tier === "security" ? ROOMS.gate.stand[0] : ROOMS.lobby.desks[0];
    case "work":
    case "overtime": {
      // The live scene resolves a bot's own saved workstation first (`office-slots.ts`), so this
      // built-in list is the fallback for a room with no slots and for the static plan graph.
      const home = ROOMS[a.room];
      return pick(home && home.desks.length ? home.desks : ROOMS.employees.desks, a.deskIndex);
    }
    case "return": {
      const home = ROOMS[a.room];
      return pick(home && home.desks.length ? home.desks : ROOMS.employees.desks, a.deskIndex);
    }
    case "wander":
      return act.journey?.length
        ? { x: act.journey[0][0], z: act.journey[0][1], face: 0 }
        : ROOMS.employees.stand[0];
    case "walk":
      return ROOMS.employees.stand[0];
    case "breakfast":
      return pick(ROOMS.cafeteria.seats, order);
    case "lunch":
      return pick(ROOMS[act.room === "restaurant" ? "restaurant" : "cafeteria"].seats, order);
    case "dinner":
      return pick(ROOMS.restaurant.seats, order);
    case "smoke":
      return pick(ROOMS.smoking.stand, ranks.smoke.get(a.id) ?? order);
    case "meeting":
      return pick(ROOMS.ceo.stand, tierRank);
    case "walkabout":
      return pick(ROOMS.employees.stand, tierRank);
    case "huddle":
    case "chat":
    case "summon": {
      // A called meeting gathers in whichever room it was booked into; the Scrum room
      // has seats around the board, other rooms fall back to standing spots or desks.
      const room = ROOMS[act.room] ?? ROOMS.scrum;
      const spots = room.stand.length ? room.stand : room.desks.length ? room.desks : ROOMS.scrum.stand;
      const i = Math.max(0, act.participantIds?.indexOf(a.id) ?? 0);
      return pick(spots, Math.floor((i * spots.length) / Math.max(act.participantIds?.length ?? 1, 1)));
    }
    case "scrum": {
      const p = ctx.projects.find((x) => x.id === act.projectId);
      const spots = ROOMS.scrum.stand;
      if (!p) return pick(spots, order);
      const i = Math.max(0, p.memberIds.indexOf(a.id));
      return pick(spots, Math.floor((i * spots.length) / Math.max(p.memberIds.length, 1)));
    }
  }
}

export function roomName(key: string): string {
  return ROOMS[key]?.name ?? "the office";
}
