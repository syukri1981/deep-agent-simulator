import { CEO_TABLE, ROOMS, SCRUM_CENTER, type Pt, type Spot } from "@/lib/office";
import type { CustomRoomPlacement, OfficeLayoutConfig } from "@/lib/office-layout";

/**
 * Workstation slots are data, not code.
 *
 * A room's seats live in the saved `office_layout` setting under `slots`, as the room's own
 * base-plan metres (the coordinate system `ROOMS[key].desks` uses), so moving or resizing a
 * room on `/floorplan` carries its workstations with it exactly like the built-in desks did.
 * A bot still owns its seat through `agents.room` + `agents.deskIndex`, which is an index into
 * this list — so the number of workstations in a room *is* that room's capacity.
 *
 * The lobby keeps its fixed reception counter (the concierge is not seated through the roster),
 * and the cafeteria, restaurant, front door, smoking area and user-added rooms hold no home
 * workstations; they are venues. Live walking uses the wall-aware router in `office-routing.ts`,
 * so a new seat is reached through the room's doorway. Each resolved `Spot` also carries `via`
 * waypoints (doorway → the seat's row) for the static plan graph in `office.ts`.
 */

export const SLOT_ROOMS = ["ceo", "csuite", "mgmt", "scrum", "employees"] as const;
export type SlotRoomKey = (typeof SLOT_ROOMS)[number];

export const isSlotRoom = (value: unknown): value is SlotRoomKey =>
  typeof value === "string" && (SLOT_ROOMS as readonly string[]).includes(value);

/** The most workstations a single room may hold, enforced by `validateOfficeLayout` and the actions. */
export const MAX_SLOTS_PER_ROOM = 12;

export const SLOT_ROOM_LABELS: Record<SlotRoomKey, string> = {
  ceo: "CEO office",
  csuite: "C-level offices",
  mgmt: "Management offices",
  scrum: "Scrum room",
  employees: "Employee offices",
};

/** One workstation in a room's base-plan metres. `rotation` is the seat's facing, in degrees. */
export interface DeskSlot {
  x: number;
  z: number;
  rotation: number;
}

export type RoomSlots = Record<SlotRoomKey, DeskSlot[]>;
export type WorkstationRoomKey = SlotRoomKey | string;

/**
 * Standard 4-component workstation assembly rendered at every staff desk slot in the 3D scene
 * (`src/components/office/scene.ts`) and displayed in the `/floorplan` workstation inspector.
 */
export const WORKSTATION_COMPONENTS = [
  { name: "Office Desk", icon: "🪵" },
  { name: "Office Chair", icon: "🪑" },
  { name: "Office Laptop", icon: "💻" },
  { name: "Coffee Glass", icon: "☕" },
] as const;

/** Metres from the bot's seat origin to the middle of the Office Desk top (matches scene.ts). */
const DESK_FRONT = 0.55;
/** Two seats closer than this would stack their desks. */
const SLOT_GAP = 1.5;
/** Lattice used to place the next workstation inside a room. */
const STEP_X = 2.4;
const STEP_Z = 2.6;
/**
 * Rooms whose doorway sits on their corridor-facing north (negative-z) wall. Every other room's
 * doorway is on its south wall. This mirrors the door the wall model in `office-routing.ts` cuts.
 */
const DOOR_ON_NORTH_WALL = ["employees", "lobby", "cafeteria", "restaurant"];

const r2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const baseRect = (key: SlotRoomKey) => ROOMS[key].rect!;
const baseCenter = (key: SlotRoomKey): Pt => {
  const rect = baseRect(key);
  return [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
};

/** A `Spot` face (radians) as a stored rotation in degrees, 0–360. */
const rotationOf = (face: number) => Math.round((((face * 180) / Math.PI) % 360 + 360) % 360);

/** The built-in seat list, used when a room has never had its slots saved. */
export function defaultSlots(): RoomSlots {
  return Object.fromEntries(SLOT_ROOMS.map((key) => [
    key,
    ROOMS[key].desks.map((desk) => ({ x: r2(desk.x), z: r2(desk.z), rotation: rotationOf(desk.face) })),
  ])) as RoomSlots;
}

const DEFAULTS = defaultSlots();
const fallbackSlots = (key: SlotRoomKey): DeskSlot[] => DEFAULTS[key].map((slot) => ({ ...slot }));

/**
 * Tolerant decoder for a saved slot map: an array (even an empty one) means "this room has
 * exactly these workstations", while a missing or malformed value falls back to the built-in
 * seats, so a plan saved before workstations were editable still loads.
 */
export function normalizeSlots(input: unknown): RoomSlots {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const out = {} as RoomSlots;
  for (const key of SLOT_ROOMS) {
    const list = raw[key];
    if (!Array.isArray(list)) {
      out[key] = fallbackSlots(key);
      continue;
    }
    const rect = baseRect(key);
    out[key] = list.slice(0, MAX_SLOTS_PER_ROOM).flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const slot = entry as Record<string, unknown>;
      if (![slot.x, slot.z, slot.rotation].every((value) => typeof value === "number" && Number.isFinite(value))) return [];
      return [{
        x: r2(clamp(slot.x as number, rect[0] + 0.3, rect[2] - 0.3)),
        z: r2(clamp(slot.z as number, rect[1] + 0.3, rect[3] - 0.3)),
        rotation: clamp(slot.rotation as number, -360, 360),
      }];
    });
  }
  return out;
}

export function normalizeCustomSlots(input: unknown, rooms: CustomRoomPlacement[]): Record<string, DeskSlot[]> {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  return Object.fromEntries(rooms.map((room) => {
    const list = raw[room.id];
    if (!Array.isArray(list)) return [room.id, []];
    return [room.id, list.slice(0, MAX_SLOTS_PER_ROOM).flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const slot = entry as Record<string, unknown>;
      if (![slot.x, slot.z, slot.rotation].every((value) => typeof value === "number" && Number.isFinite(value))) return [];
      return [{
        x: r2(clamp(slot.x as number, -0.44, 0.44)),
        z: r2(clamp(slot.z as number, -0.44, 0.44)),
        rotation: clamp(slot.rotation as number, -360, 360),
      }];
    })];
  }));
}

/** The slots a layout really uses; tolerates a layout object that was never normalized. */
export function isWorkstationRoom(layout: OfficeLayoutConfig, key: string): boolean {
  return isSlotRoom(key) || (layout.customRooms ?? []).some((room) => room.id === key);
}

export function workstationRoomKeys(layout: OfficeLayoutConfig): string[] {
  return [...SLOT_ROOMS, ...(layout.customRooms ?? []).map((room) => room.id)];
}

export function roomWorkstationLabel(layout: OfficeLayoutConfig, key: string): string {
  return isSlotRoom(key) ? SLOT_ROOM_LABELS[key] : layout.customRooms.find((room) => room.id === key)?.name ?? key;
}

export function slotsFor(layout: OfficeLayoutConfig, key: string): DeskSlot[] {
  if (isSlotRoom(key)) {
    const saved = layout.slots?.[key];
    return Array.isArray(saved) ? saved : fallbackSlots(key);
  }
  const saved = layout.customSlots?.[key];
  return Array.isArray(saved) ? saved : [];
}

export const slotCount = (layout: OfficeLayoutConfig, key: string) => slotsFor(layout, key).length;

/** Workstations per room — this map is a room's capacity. */
export function workstationCounts(layout: OfficeLayoutConfig): Record<SlotRoomKey, number> {
  return Object.fromEntries(SLOT_ROOMS.map((key) => [key, slotCount(layout, key)])) as Record<SlotRoomKey, number>;
}

/** Rooms a bot can actually be seated in, in reading order. */
export function seatableRooms(layout: OfficeLayoutConfig): string[] {
  return workstationRoomKeys(layout).filter((key) => slotCount(layout, key) > 0);
}

/** Where a slot sits in the office, in world metres. */
export function slotWorldPoint(layout: OfficeLayoutConfig, key: string, slot: DeskSlot): Pt {
  if (!isSlotRoom(key)) {
    const room = layout.customRooms.find((item) => item.id === key);
    return room ? [room.x + slot.x * room.width, room.z + slot.z * room.depth] : [slot.x, slot.z];
  }
  const rect = baseRect(key);
  const [cx, cz] = baseCenter(key);
  const room = layout.rooms[key];
  return [
    room.x + ((slot.x - cx) / (rect[2] - rect[0])) * room.width,
    room.z + ((slot.z - cz) / (rect[3] - rect[1])) * room.depth,
  ];
}

/** World metres back to the room's base-plan metres, which is how slots are stored. */
function basePoint(layout: OfficeLayoutConfig, key: string, x: number, z: number): Pt {
  if (!isSlotRoom(key)) {
    const room = layout.customRooms.find((item) => item.id === key);
    return room ? [(x - room.x) / room.width, (z - room.z) / room.depth] : [x, z];
  }
  const rect = baseRect(key);
  const [cx, cz] = baseCenter(key);
  const room = layout.rooms[key];
  return [
    cx + ((x - room.x) / room.width) * (rect[2] - rect[0]),
    cz + ((z - room.z) / room.depth) * (rect[3] - rect[1]),
  ];
}

export function slotCoordinatesAtWorld(layout: OfficeLayoutConfig, key: string, x: number, z: number): Pt {
  const [slotX, slotZ] = basePoint(layout, key, x, z);
  if (!isSlotRoom(key)) return [r2(clamp(slotX, -0.44, 0.44)), r2(clamp(slotZ, -0.44, 0.44))];
  const rect = baseRect(key);
  return [r2(clamp(slotX, rect[0] + 0.3, rect[2] - 0.3)), r2(clamp(slotZ, rect[1] + 0.3, rect[3] - 0.3))];
}

/** The doorway of a room in world metres, plus how far inside the room is. */
function doorway(layout: OfficeLayoutConfig, key: string): { x: number; z: number; inwardX: number; inwardZ: number } {
  if (!isSlotRoom(key)) {
    const room = layout.customRooms.find((item) => item.id === key);
    if (!room) return { x: 0, z: 0, inwardX: 0, inwardZ: 0 };
    const horizontal = room.doorSide === "north" || room.doorSide === "south";
    const along = horizontal ? room.x + room.doorOffset * room.width : room.z + room.doorOffset * room.depth;
    return {
      x: horizontal ? along : room.x + (room.doorSide === "west" ? -room.width / 2 : room.width / 2),
      z: horizontal ? room.z + (room.doorSide === "north" ? -room.depth / 2 : room.depth / 2) : along,
      inwardX: room.doorSide === "west" ? 1.1 : room.doorSide === "east" ? -1.1 : 0,
      inwardZ: room.doorSide === "north" ? 1.1 : room.doorSide === "south" ? -1.1 : 0,
    };
  }
  const room = layout.rooms[key];
  const doorOnNorth = DOOR_ON_NORTH_WALL.includes(key);
  return {
    x: room.x + room.doorOffset * room.width,
    z: room.z + (doorOnNorth ? -room.depth / 2 : room.depth / 2),
    inwardX: 0,
    inwardZ: doorOnNorth ? 1.1 : -1.1,
  };
}

export function roomDoorOutside(layout: OfficeLayoutConfig, key: string): { point: Pt; gatherAxis: "x" | "z" } | null {
  const outside = 0.75;
  if (isSlotRoom(key)) {
    const room = layout.rooms[key];
    const north = DOOR_ON_NORTH_WALL.includes(key);
    return {
      point: [room.x + room.doorOffset * room.width, room.z + (north ? -room.depth / 2 - outside : room.depth / 2 + outside)],
      gatherAxis: "x",
    };
  }
  const room = layout.customRooms.find((entry) => entry.id === key);
  if (!room) return null;
  const horizontal = room.doorSide === "north" || room.doorSide === "south";
  const along = horizontal ? room.x + room.doorOffset * room.width : room.z + room.doorOffset * room.depth;
  return {
    point: [
      horizontal ? along : room.x + (room.doorSide === "west" ? -room.width / 2 - outside : room.width / 2 + outside),
      horizontal ? room.z + (room.doorSide === "north" ? -room.depth / 2 - outside : room.depth / 2 + outside) : along,
    ],
    gatherAxis: horizontal ? "x" : "z",
  };
}

/**
 * A seat resolved to world space, with the two walking hints a `Spot` carries: in through the
 * doorway, then across to the seat's row. `office-routing.ts` still owns the real path, so a
 * desk can never be reached through a wall.
 */
export function slotSpot(layout: OfficeLayoutConfig, key: string, slot: DeskSlot): Spot {
  const [x, z] = slotWorldPoint(layout, key, slot);
  const door = doorway(layout, key);
  const rowX = door.x + door.inwardX;
  const rowZ = door.z + door.inwardZ;
  return {
    x: r2(x),
    z: r2(z),
    face: (slot.rotation * Math.PI) / 180,
    via: [
      [r2(rowX), r2(rowZ)],
      [r2(door.inwardX ? rowX : x), r2(door.inwardZ ? rowZ : z)],
    ],
  };
}

/** Every seat in a room, world space, in slot order. */
export function worldSlots(layout: OfficeLayoutConfig, key: string): Spot[] {
  return slotsFor(layout, key).map((slot) => slotSpot(layout, key, slot));
}

/** The seat of one desk index in a room, or null when that index does not exist. */
export function slotSeat(layout: OfficeLayoutConfig, key: string, index: number): Spot | null {
  if (!isWorkstationRoom(layout, key) || !Number.isInteger(index) || index < 0) return null;
  const slot = slotsFor(layout, key)[index];
  return slot ? slotSpot(layout, key, slot) : null;
}

interface KeepOut { x: number; z: number; radius: number }

/** Room furniture a new desk must not be dropped on top of, in world metres. */
function keepOut(layout: OfficeLayoutConfig, key: string): KeepOut[] {
  if (!isSlotRoom(key)) return [];
  const room = layout.rooms[key];
  const rect = baseRect(key);
  const scale = Math.max(room.width / (rect[2] - rect[0]), room.depth / (rect[3] - rect[1]));
  const at = (point: Pt): KeepOut => {
    const [x, z] = slotWorldPoint(layout, key, { x: point[0], z: point[1], rotation: 0 });
    return { x, z, radius: 0 };
  };
  const list: KeepOut[] = [];
  if (key === "ceo") list.push({ ...at(CEO_TABLE), radius: 2.2 * scale });
  if (key === "scrum") {
    list.push({ ...at(SCRUM_CENTER), radius: 2.75 * scale });
    list.push({ ...at([11.4, -6.4]), radius: 1.6 * scale });
  }
  for (const item of layout.objects) {
    if (item.room !== key) continue;
    const placement = layout.rooms[key];
    list.push({ x: placement.x + item.x * placement.width, z: placement.z + item.z * placement.depth, radius: 1.6 });
  }
  return list;
}

/**
 * The next workstation position for a room, auto-laid-out on the room's desk lattice. Returns
 * `null` when the room has no free floor space left (furniture, the doorway, existing desks, or
 * a room that is too small), so the caller can answer with a specific error.
 */
export function nextSlotPosition(layout: OfficeLayoutConfig, key: string): DeskSlot | null {
  if (!isSlotRoom(key)) {
    const room = layout.customRooms.find((item) => item.id === key);
    if (!room) return null;
    const left = -0.5 + 1.1 / room.width;
    const right = 0.5 - 1.1 / room.width;
    const top = -0.5 + 1.35 / room.depth;
    const bottom = 0.5 - 2 / room.depth;
    if (right < left || bottom < top) return null;
    const taken = slotsFor(layout, key).map((slot) => slotWorldPoint(layout, key, slot));
    const furniture = layout.objects.filter((item) => item.room === key).map((item) => ({
      x: room.x + item.x * room.width,
      z: room.z + item.z * room.depth,
      radius: 1.6,
    }));
    const door = doorway(layout, key);
    const stepsX = Math.max(1, Math.floor((right - left) * room.width / STEP_X) + 1);
    const stepsZ = Math.max(1, Math.floor((bottom - top) * room.depth / STEP_Z) + 1);
    for (let row = 0; row < stepsZ; row++) {
      for (let col = 0; col < stepsX; col++) {
        const x = room.x + (left + col * STEP_X / room.width) * room.width;
        const z = room.z + (top + row * STEP_Z / room.depth) * room.depth;
        const points: Pt[] = [[x, z], [x, z + DESK_FRONT]];
        if (taken.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < SLOT_GAP)) continue;
        if (Math.hypot(x - door.x, z - door.z) < 1.6) continue;
        if (furniture.some((item) => points.some(([px, pz]) => Math.hypot(px - item.x, pz - item.z) < item.radius))) continue;
        return { x: r2((x - room.x) / room.width), z: r2((z - room.z) / room.depth), rotation: 0 };
      }
    }
    return null;
  }
  const room = layout.rooms[key];
  const left = room.x - room.width / 2 + 1.1;
  const right = room.x + room.width / 2 - 1.1;
  const top = room.z - room.depth / 2 + 1.35;
  const bottom = room.z + room.depth / 2 - 2.0;
  if (right - left < 0 || bottom - top < 0) return null;
  const taken = slotsFor(layout, key).map((slot) => slotWorldPoint(layout, key, slot));
  const furniture = keepOut(layout, key);
  const door = doorway(layout, key);
  for (let z = top; z <= bottom + 0.01; z += STEP_Z) {
    for (let x = left; x <= right + 0.01; x += STEP_X) {
      // A seat faces south (rotation 0), so its desk top sits just in front of it.
      const points: Pt[] = [[x, z], [x, z + DESK_FRONT]];
      if (taken.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < SLOT_GAP)) continue;
      if (Math.hypot(x - door.x, z - door.z) < 1.6) continue;
      if (furniture.some((item) => points.some(([px, pz]) => Math.hypot(px - item.x, pz - item.z) < item.radius))) continue;
      const [bx, bz] = basePoint(layout, key, x, z);
      return { x: r2(bx), z: r2(bz), rotation: 0 };
    }
  }
  return null;
}

export const slotRoomName = (key: SlotRoomKey) => SLOT_ROOM_LABELS[key];
