import { EDITABLE_ROOMS, type OfficeLayoutConfig } from "./office-layout";
import { isSlotRoom, slotWorldPoint, slotsFor } from "./office-slots";
import { CEO_TABLE, DINING_TABLES, ROOMS, type Pt } from "./office";
import type { TourAgentDTO } from "./types";

const GRID = 0.5;
const HALF_WALL = 0.12;
const MIN_X = -26;
const MIN_Z = -18;
const GRID_OFFSET = 0.25;
const MAX_I = Math.round((52 - GRID_OFFSET * 2) / GRID);
const MAX_J = Math.round((40 - GRID_OFFSET * 2) / GRID);

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

function segmentIntersectsRect(a: Pt, b: Pt, rect: Rect): boolean {
  let near = 0;
  let far = 1;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  for (const [origin, delta, min, max] of [[a[0], dx, rect.minX, rect.maxX], [a[1], dz, rect.minZ, rect.maxZ]] as const) {
    if (Math.abs(delta) < 1e-9) {
      if (origin < min || origin > max) return false;
      continue;
    }
    let t1 = (min - origin) / delta;
    let t2 = (max - origin) / delta;
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1);
    far = Math.min(far, t2);
    if (near > far) return false;
  }
  return far >= 0 && near <= 1;
}

function transformRoomPoint(layout: OfficeLayoutConfig, key: typeof EDITABLE_ROOMS[number], x: number, z: number): Pt {
  const rect = ROOMS[key].rect!;
  const room = layout.rooms[key];
  return [room.x + ((x - (rect[0] + rect[2]) / 2) / (rect[2] - rect[0])) * room.width,
    room.z + ((z - (rect[1] + rect[3]) / 2) / (rect[3] - rect[1])) * room.depth];
}

function layoutWalls(layout: OfficeLayoutConfig, agents: TourAgentDTO[]): Rect[] {
  const walls: Rect[] = [];
  const addObstacle = (x: number, z: number, halfX: number, halfZ: number, rotation = 0, clearance = 0.28) => {
    const angle = rotation;
    const expandedX = Math.abs(Math.cos(angle)) * halfX + Math.abs(Math.sin(angle)) * halfZ + clearance;
    const expandedZ = Math.abs(Math.sin(angle)) * halfX + Math.abs(Math.cos(angle)) * halfZ + clearance;
    walls.push({ minX: x - expandedX, maxX: x + expandedX, minZ: z - expandedZ, maxZ: z + expandedZ });
  };
  for (const key of EDITABLE_ROOMS) {
    const room = layout.rooms[key];
    const left = room.x - room.width / 2;
    const right = room.x + room.width / 2;
    const top = room.z - room.depth / 2;
    const bottom = room.z + room.depth / 2;
    const doorX = room.x + room.doorOffset * room.width;
    const gapHalf = Math.max(0.25, Math.min(0.9, room.width * 0.15) - 0.24);
    const lowerSideFacesCorridor = ["employees", "lobby", "cafeteria", "restaurant"].includes(key);
    const doorZ = lowerSideFacesCorridor ? top : bottom;

    // Vertical side walls have no door opening.
    walls.push(
      { minX: left - HALF_WALL, maxX: left + HALF_WALL, minZ: top - HALF_WALL, maxZ: bottom + HALF_WALL },
      { minX: right - HALF_WALL, maxX: right + HALF_WALL, minZ: top - HALF_WALL, maxZ: bottom + HALF_WALL },
    );

    // North/south walls are split around the room's actual door opening.
    for (const edgeZ of [top, bottom]) {
      const gaps: [number, number][] = [];
      if (edgeZ === doorZ) gaps.push([doorX - gapHalf, doorX + gapHalf]);
      // The lobby also has a permanent public entrance on its south wall.
      if (key === "lobby" && edgeZ === bottom) gaps.push([2 - 1.3 + HALF_WALL, 2 + 1.3 - HALF_WALL]);
      if (key === "cafeteria" && edgeZ === bottom && 9.5 >= left && 9.5 <= right) gaps.push([9.5 - 0.95 + HALF_WALL, 9.5 + 0.95 - HALF_WALL]);
      gaps.sort((a, b) => a[0] - b[0]);
      const segments: [number, number][] = [];
      let cursor = left;
      for (const [gapStart, gapEnd] of gaps) {
        const start = Math.max(left, gapStart);
        const end = Math.min(right, gapEnd);
        if (start > cursor) segments.push([cursor, start]);
        cursor = Math.max(cursor, end);
      }
      if (cursor < right) segments.push([cursor, right]);
      for (const [x0, x1] of segments) {
        if (x1 - x0 <= 0) continue;
        walls.push({ minX: x0 - HALF_WALL, maxX: x1 + HALF_WALL, minZ: edgeZ - HALF_WALL, maxZ: edgeZ + HALF_WALL });
      }
    }
  }

  for (const room of layout.customRooms ?? []) {
    const left = room.x - room.width / 2;
    const right = room.x + room.width / 2;
    const top = room.z - room.depth / 2;
    const bottom = room.z + room.depth / 2;
    const horizontalDoor = room.doorSide === "north" || room.doorSide === "south";
    const doorCenter = horizontalDoor ? room.x + room.doorOffset * room.width : room.z + room.doorOffset * room.depth;
    const gapHalf = Math.max(0.25, (horizontalDoor ? Math.min(0.9, room.width * 0.15) : Math.min(0.9, room.depth * 0.15)) - 0.24);
    const addHorizontal = (z: number, hasDoor: boolean) => {
      const gapStart = hasDoor ? doorCenter - gapHalf : right;
      const gapEnd = hasDoor ? doorCenter + gapHalf : right;
      if (gapStart > left) walls.push({ minX: left - HALF_WALL, maxX: Math.min(right, gapStart) + HALF_WALL, minZ: z - HALF_WALL, maxZ: z + HALF_WALL });
      if (gapEnd < right) walls.push({ minX: Math.max(left, gapEnd) - HALF_WALL, maxX: right + HALF_WALL, minZ: z - HALF_WALL, maxZ: z + HALF_WALL });
    };
    const addVertical = (x: number, hasDoor: boolean) => {
      const gapStart = hasDoor ? doorCenter - gapHalf : bottom;
      const gapEnd = hasDoor ? doorCenter + gapHalf : bottom;
      if (gapStart > top) walls.push({ minX: x - HALF_WALL, maxX: x + HALF_WALL, minZ: top - HALF_WALL, maxZ: Math.min(bottom, gapStart) + HALF_WALL });
      if (gapEnd < bottom) walls.push({ minX: x - HALF_WALL, maxX: x + HALF_WALL, minZ: Math.max(top, gapEnd) - HALF_WALL, maxZ: bottom + HALF_WALL });
    };
    addHorizontal(top, room.doorSide === "north");
    addHorizontal(bottom, room.doorSide === "south");
    addVertical(left, room.doorSide === "west");
    addVertical(right, room.doorSide === "east");
  }

  for (const key of EDITABLE_ROOMS) {
    const baseRoom = ROOMS[key];
    const baseRect = baseRoom.rect!;
    const placement = layout.rooms[key];
    const scaleX = placement.width / (baseRect[2] - baseRect[0]);
    const scaleZ = placement.depth / (baseRect[3] - baseRect[1]);
    // Office rooms and the Scrum room read their workstations from the saved slot list; the
    // lobby keeps its fixed reception counter, which is not a roster seat.
    const seats = isSlotRoom(key)
      ? slotsFor(layout, key).map((slot) => ({ x: slot.x, z: slot.z, face: (slot.rotation * Math.PI) / 180 }))
      : baseRoom.desks.map((spot) => ({ x: spot.x, z: spot.z, face: spot.face }));
    for (const [index, spot] of seats.entries()) {
      const agent = key === "lobby" ? agents.find((item) => item.tier === "concierge") : agents.find((item) => item.room === key && item.deskIndex === index);
      const override = agent ? layout.desks[String(agent.id)] : undefined;
      const point = override ? [override.x, override.z] as Pt : transformRoomPoint(layout, key, spot.x, spot.z);
      const face = override ? override.rotation * Math.PI / 180 : spot.face;
      const isConciergeDesk = key === "lobby";
      // Staff workstations place the Office Chair at z = -0.22 and Office Desk centered at +0.55
      // in front of the bot's seat origin so seated Typing hands reach the Office Laptop cleanly.
      const deskOffset = isConciergeDesk ? 1.0 : 0.55;
      const tableX = point[0] + Math.sin(face) * deskOffset * (override ? 1 : scaleX);
      const tableZ = point[1] + Math.cos(face) * deskOffset * (override ? 1 : scaleZ);
      const halfWidth = (isConciergeDesk ? 1.5 : key === "ceo" ? 1.9 : key === "csuite" ? 1.6 : 1.5) / 2 * (override ? 1 : scaleX);
      const halfDepth = (isConciergeDesk ? 0.43 : 0.38) * (override ? 1 : scaleZ);
      // Keep the bot's seat origin (0, 0) strictly clear of the desk obstacle even if resized.
      const deskClearance = isConciergeDesk ? 0.28 : Math.min(0.12, 0.12 * (override ? 1 : scaleZ));
      addObstacle(tableX, tableZ, halfWidth, halfDepth, face, deskClearance);
    }
  }

  for (const room of layout.customRooms ?? []) {
    const slots = slotsFor(layout, room.id);
    slots.forEach((slot, index) => {
      const agent = agents.find((item) => item.room === room.id && item.deskIndex === index);
      const override = agent ? layout.desks[String(agent.id)] : undefined;
      const [x, z] = override ? [override.x, override.z] : slotWorldPoint(layout, room.id, slot);
      const face = override ? override.rotation * Math.PI / 180 : slot.rotation * Math.PI / 180;
      addObstacle(x + Math.sin(face) * 0.55, z + Math.cos(face) * 0.55, 0.75, 0.38, face, 0.12);
    });
  }

  const security = agents.find((agent) => agent.tier === "security");
  const securityPlacement = security ? layout.desks[String(security.id)] : undefined;
  const securityPoint: Pt = securityPlacement ? [securityPlacement.x, securityPlacement.z] : ROOMS.gate.stand[0] ? [ROOMS.gate.stand[0].x, ROOMS.gate.stand[0].z] : [3.9, 10.7];
  const securityAngle = securityPlacement ? securityPlacement.rotation * Math.PI / 180 : 0;
  addObstacle(securityPoint[0] + Math.cos(securityAngle) * 1.1, securityPoint[1] - Math.sin(securityAngle) * 1.1, 0.41, 0.31, securityAngle);

  const CEO_TABLE_POS = transformRoomPoint(layout, "ceo", CEO_TABLE[0], CEO_TABLE[1]);
  addObstacle(CEO_TABLE_POS[0], CEO_TABLE_POS[1], 0.8 * (layout.rooms.ceo.width / 9), 0.8 * (layout.rooms.ceo.depth / 8));
  for (const [key, tables] of Object.entries(DINING_TABLES) as ["cafeteria" | "restaurant", Pt[]][]) {
    for (const [x, z] of tables) {
      const [tx, tz] = transformRoomPoint(layout, key, x, z);
      const sx = layout.rooms[key].width / (ROOMS[key].rect![2] - ROOMS[key].rect![0]);
      const sz = layout.rooms[key].depth / (ROOMS[key].rect![3] - ROOMS[key].rect![1]);
      addObstacle(tx, tz, (key === "cafeteria" ? 0.6 : 0.5) * sx, (key === "cafeteria" ? 0.6 : 0.5) * sz);
    }
  }
  const scrumTable = transformRoomPoint(layout, "scrum", 11.4, -6.4);
  addObstacle(scrumTable[0], scrumTable[1], 0.42 * (layout.rooms.scrum.width / 10), 0.42 * (layout.rooms.scrum.depth / 8));

  const furnitureSize: Record<string, [number, number]> = {
    large_tv: [1.65, 0.18],
    round_table: [0.85, 0.85],
    conference_table: [1.5, 0.68],
    rectangular_table: [0.8, 0.45],
    chair: [0.38, 0.38],
  };
  for (const item of layout.objects) {
    const size = furnitureSize[item.type];
    if (!size) continue;
    const room = layout.rooms[item.room as (typeof EDITABLE_ROOMS)[number]] ?? layout.customRooms.find((entry) => entry.id === item.room);
    if (!room) continue;
    const x = room.x + item.x * room.width;
    const z = room.z + item.z * room.depth;
    const angle = item.rotation * Math.PI / 180;
    const halfX = Math.abs(Math.cos(angle)) * size[0] + Math.abs(Math.sin(angle)) * size[1] + 0.28;
    const halfZ = Math.abs(Math.sin(angle)) * size[0] + Math.abs(Math.cos(angle)) * size[1] + 0.28;
    walls.push({ minX: x - halfX, maxX: x + halfX, minZ: z - halfZ, maxZ: z + halfZ });
  }
  return walls;
}

function makeGridPoint(i: number, j: number): Pt {
  return [MIN_X + GRID_OFFSET + i * GRID, MIN_Z + GRID_OFFSET + j * GRID];
}
const keyOf = (i: number, j: number) => `${i},${j}`;
const decode = (key: string): [number, number] => key.split(",").map(Number) as [number, number];

function nearestVisibleNodes(point: Pt, walls: Rect[]): { key: string; point: Pt; cost: number }[] {
  const centerI = Math.round((point[0] - MIN_X - GRID_OFFSET) / GRID);
  const centerJ = Math.round((point[1] - MIN_Z - GRID_OFFSET) / GRID);
  const candidates: { key: string; point: Pt; cost: number }[] = [];
  for (let radius = 0; radius <= 2; radius++) {
    for (let i = centerI - radius; i <= centerI + radius; i++) {
      for (let j = centerJ - radius; j <= centerJ + radius; j++) {
        if (i < 0 || i > MAX_I || j < 0 || j > MAX_J) continue;
        if (radius > 0 && Math.max(Math.abs(i - centerI), Math.abs(j - centerJ)) !== radius) continue;
        const node = makeGridPoint(i, j);
        const cost = Math.hypot(node[0] - point[0], node[1] - point[1]);
        if (cost > 1.1 || walls.some((wall) => segmentIntersectsRect(point, node, wall))) continue;
        candidates.push({ key: keyOf(i, j), point: node, cost });
      }
    }
    if (candidates.length) break;
  }
  return candidates;
}

interface HeapItem { key: string; score: number }
function heapPush(heap: HeapItem[], item: HeapItem) {
  heap.push(item);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = (index - 1) >> 1;
    if (heap[parent].score <= item.score) break;
    heap[index] = heap[parent];
    index = parent;
  }
  heap[index] = item;
}
function heapPop(heap: HeapItem[]): HeapItem | undefined {
  if (!heap.length) return undefined;
  const first = heap[0];
  const last = heap.pop()!;
  if (heap.length) {
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= heap.length) break;
      const child = right < heap.length && heap[right].score < heap[left].score ? right : left;
      if (heap[child].score >= last.score) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
  }
  return first;
}

/** Build an A* navigator whose links cannot cross room walls except at their configured doorway. */
export function buildOfficeRouter(layout: OfficeLayoutConfig, agents: TourAgentDTO[] = []) {
  const walls = layoutWalls(layout, agents);
  const clear = (a: Pt, b: Pt) => !walls.some((wall) => segmentIntersectsRect(a, b, wall));

  return function route(from: Pt, to: Pt): Pt[] {
    if (Math.hypot(from[0] - to[0], from[1] - to[1]) < 0.08) return [];
    if (clear(from, to)) return [to];

    const starts = nearestVisibleNodes(from, walls);
    const goals = nearestVisibleNodes(to, walls);
    if (!starts.length || !goals.length) return [];
    const goalByKey = new Map(goals.map((entry) => [entry.key, entry]));
    const goalPoints = goals.map((entry) => entry.point);
    const dist = new Map<string, number>();
    const previous = new Map<string, string>();
    const open: HeapItem[] = [];
    const closed = new Set<string>();
    const heuristic = (p: Pt) => Math.min(...goalPoints.map((goal) => Math.abs(p[0] - goal[0]) + Math.abs(p[1] - goal[1])));

    for (const start of starts) {
      const old = dist.get(start.key);
      if (old !== undefined && old <= start.cost) continue;
      dist.set(start.key, start.cost);
      heapPush(open, { key: start.key, score: start.cost + heuristic(start.point) });
    }

    let reached: string | null = null;
    const directions: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (open.length) {
      const current = heapPop(open)!;
      if (closed.has(current.key)) continue;
      closed.add(current.key);
      if (goalByKey.has(current.key)) { reached = current.key; break; }
      const [i, j] = decode(current.key);
      const point = makeGridPoint(i, j);
      const baseCost = dist.get(current.key)!;
      for (const [di, dj] of directions) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || ni > MAX_I || nj < 0 || nj > MAX_J) continue;
        const nextPoint = makeGridPoint(ni, nj);
        if (!clear(point, nextPoint)) continue;
        const nextKey = keyOf(ni, nj);
        if (closed.has(nextKey)) continue;
        const nextCost = baseCost + GRID;
        if (nextCost >= (dist.get(nextKey) ?? Infinity)) continue;
        dist.set(nextKey, nextCost);
        previous.set(nextKey, current.key);
        heapPush(open, { key: nextKey, score: nextCost + heuristic(nextPoint) });
      }
    }
    if (!reached) return [];

    const reversed: Pt[] = [];
    let key = reached;
    for (;;) {
      const [i, j] = decode(key);
      reversed.push(makeGridPoint(i, j));
      const before = previous.get(key);
      if (!before) break;
      key = before;
    }
    reversed.reverse();
    const start = starts.find((candidate) => Math.abs(candidate.point[0] - reversed[0][0]) < 1e-6 && Math.abs(candidate.point[1] - reversed[0][1]) < 1e-6);
    const goal = goalByKey.get(reached)!;
    const route = [...(start && start.cost > 0.08 ? [start.point] : []), ...reversed.slice(1)];
    if (!goal || !clear(goal.point, to)) return [];
    if (!route.length || Math.hypot(route[route.length - 1][0] - to[0], route[route.length - 1][1] - to[1]) > 0.08) route.push(to);
    else route[route.length - 1] = to;

    // Collapse grid stair-steps into longer safe legs while retaining door/furniture clearance.
    const smoothed: Pt[] = [];
    let anchor = from;
    let index = 0;
    while (index < route.length) {
      let farthest = index;
      for (let candidate = route.length - 1; candidate >= index; candidate--) {
        if (clear(anchor, route[candidate])) { farthest = candidate; break; }
      }
      smoothed.push(route[farthest]);
      anchor = route[farthest];
      index = farthest + 1;
    }
    return smoothed;
  };
}
