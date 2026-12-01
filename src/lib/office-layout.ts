import { ROOMS } from "@/lib/office";
import {
  MAX_SLOTS_PER_ROOM,
  SLOT_ROOMS,
  SLOT_ROOM_LABELS,
  defaultSlots,
  isSlotRoom,
  normalizeCustomSlots,
  normalizeSlots,
  slotWorldPoint,
  slotsFor,
  type DeskSlot,
  type RoomSlots,
} from "@/lib/office-slots";

export const EDITABLE_ROOMS = ["ceo", "csuite", "mgmt", "scrum", "employees", "lobby", "cafeteria", "restaurant"] as const;
export type EditableRoomKey = (typeof EDITABLE_ROOMS)[number];

export const OFFICE_OBJECT_TYPES = [
  "large_tv",
  "round_table",
  "conference_table",
  "rectangular_table",
  "chair",
  "laptop",
  "computer",
] as const;
export type OfficeObjectType = (typeof OFFICE_OBJECT_TYPES)[number];

/**
 * The internal pages a placed dashboard screen may open. The list is enforced server-side by
 * `validateOfficeLayout`, so a screen can never point at an arbitrary URL.
 */
export const OFFICE_OBJECT_HREFS = [
  "/management",
  "/finance",
  "/dashboard",
  "/audit",
  "/notifications",
  "/chats",
  "/skills",
  "/contexts",
  "/organization",
  "/visitors",
] as const;
export type OfficeObjectHref = (typeof OFFICE_OBJECT_HREFS)[number];
/** A dashboard screen saved without a target opens the management dashboard. */
export const DEFAULT_SCREEN_HREF: OfficeObjectHref = "/management";
export const OFFICE_OBJECT_HREF_LABELS: Record<OfficeObjectHref, string> = {
  "/management": "Management dashboard",
  "/finance": "Finance",
  "/dashboard": "Project dashboard",
  "/audit": "Audit log",
  "/notifications": "Notifications",
  "/chats": "Conversations",
  "/skills": "Skills library",
  "/contexts": "Context documents",
  "/organization": "Organization chart",
  "/visitors": "Visitor log",
};
export const isOfficeObjectHref = (value: unknown): value is OfficeObjectHref =>
  typeof value === "string" && (OFFICE_OBJECT_HREFS as readonly string[]).includes(value);
/** The page a placed screen opens; a missing or unknown href falls back to the management dashboard. */
export const objectScreenHref = (object: { href?: unknown }): OfficeObjectHref =>
  isOfficeObjectHref(object.href) ? object.href : DEFAULT_SCREEN_HREF;

/** A room wall can be left solid, glazed to the floor (glass), or solid with a glazed band (window). */
export const WALL_KINDS = ["solid", "window", "glass"] as const;
export type WallKind = (typeof WALL_KINDS)[number];
export type WallSide = "north" | "south" | "east" | "west";
export const WALL_SIDES: WallSide[] = ["north", "south", "east", "west"];
export type WallKinds = Record<WallSide, WallKind>;
export const WALL_KIND_LABELS: Record<WallKind, string> = {
  solid: "Solid wall",
  window: "Window",
  glass: "Glass wall",
};
export const DEFAULT_WALLS: WallKinds = { north: "solid", south: "solid", east: "solid", west: "solid" };

export const isWallKind = (value: unknown): value is WallKind => typeof value === "string" && (WALL_KINDS as readonly string[]).includes(value);

/** Tolerant decoder for a saved wall set; anything unrecognised falls back to a solid wall. */
export function normalizeWalls(input: unknown): WallKinds {
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  return {
    north: isWallKind(raw.north) ? raw.north : "solid",
    south: isWallKind(raw.south) ? raw.south : "solid",
    east: isWallKind(raw.east) ? raw.east : "solid",
    west: isWallKind(raw.west) ? raw.west : "solid",
  };
}

export interface RoomPlacement {
  /** Room center in the floor plan's x/z coordinate system. */
  x: number;
  z: number;
  width: number;
  depth: number;
  /** Door center as a fraction of room width, measured from the room center. */
  doorOffset: number;
}

export interface CustomRoomPlacement extends RoomPlacement {
  id: string;
  name: string;
  doorSide: "north" | "south" | "east" | "west";
  /** Glass and window treatment per wall. Missing means all solid. */
  walls?: WallKinds;
}

export interface OfficeObjectPlacement {
  id: string;
  room: string;
  type: OfficeObjectType;
  /** Position as a fraction of room width/depth, from -0.5 to 0.5. */
  x: number;
  z: number;
  rotation: number;
  /** The page a `large_tv` opens when its screen is clicked in the 3D office. Screens only. */
  href?: OfficeObjectHref;
}

export interface DeskPlacement {
  /** Position in world-space metres. */
  x: number;
  z: number;
  /** Heading in degrees. */
  rotation: number;
}

export const OFFICE_DECORATION_TYPES = ["plant", "tree", "planter", "sofa", "round_table"] as const;
export type OfficeDecorationType = (typeof OFFICE_DECORATION_TYPES)[number];

export interface OfficeDecorationPlacement {
  id: string;
  type: OfficeDecorationType;
  /** Position in world-space metres, including the grounds outside rooms. */
  x: number;
  z: number;
  rotation: number;
  scale: number;
}

export interface OfficeLayoutConfig {
  rooms: Record<EditableRoomKey, RoomPlacement>;
  objects: OfficeObjectPlacement[];
  /** Freely placed landscaping and lounge props, in world-space metres. */
  decorations: OfficeDecorationPlacement[];
  /** Optional per-agent workstation overrides, keyed by agent ID. */
  desks: Record<string, DeskPlacement>;
  customRooms: CustomRoomPlacement[];
  /** Optional window / glass-wall treatment for the fixed rooms, keyed by room key. */
  wallKinds?: Partial<Record<EditableRoomKey, WallKinds>>;
  /**
   * One room's workstations, in the room's base-plan metres. The length of a room's list is that
   * room's capacity, and `agents.deskIndex` indexes into it. A missing room falls back to the
   * built-in seat list, so plans saved before workstations were editable still load.
   */
  slots: RoomSlots;
  /** Workstations in user-added rooms, stored as offsets from each room's center. */
  customSlots: Record<string, DeskSlot[]>;
}

export const ROOM_LABELS: Record<EditableRoomKey, string> = {
  ceo: "CEO office",
  csuite: "C-level offices",
  mgmt: "Management offices",
  scrum: "Scrum room",
  employees: "Employee offices",
  lobby: "Reception",
  cafeteria: "Cafeteria",
  restaurant: "Restaurant",
};

const finiteOr = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const doorOffsetLimit = (width: number) => Math.max(0, 0.5 - Math.min(0.9, width * 0.15) / width);

function deskPointOnWall(x: number, z: number, layout: OfficeLayoutConfig): boolean {
  for (const key of EDITABLE_ROOMS) {
    const room = layout.rooms[key];
    const left = room.x - room.width / 2;
    const right = room.x + room.width / 2;
    const top = room.z - room.depth / 2;
    const bottom = room.z + room.depth / 2;
    if ((Math.abs(x - left) <= 0.12 || Math.abs(x - right) <= 0.12) && z >= top - 0.12 && z <= bottom + 0.12) return true;
    const corridorEdge = ["employees", "lobby", "cafeteria", "restaurant"].includes(key) ? top : bottom;
    for (const edge of [top, bottom]) {
      if (Math.abs(z - edge) > 0.12 || x < left - 0.12 || x > right + 0.12) continue;
      let opening = Math.abs(edge - corridorEdge) < 0.01 && Math.abs(x - (room.x + room.doorOffset * room.width)) <= Math.min(0.9, room.width * 0.15) - 0.12;
      if (key === "lobby" && Math.abs(edge - bottom) < 0.01 && Math.abs(x - 2) <= 1.18) opening = true;
      if (key === "cafeteria" && Math.abs(edge - bottom) < 0.01 && Math.abs(x - 9.5) <= 0.83 && 9.5 >= left && 9.5 <= right) opening = true;
      if (!opening) return true;
    }
  }
  for (const room of layout.customRooms ?? []) {
    const left = room.x - room.width / 2;
    const right = room.x + room.width / 2;
    const top = room.z - room.depth / 2;
    const bottom = room.z + room.depth / 2;
    const doorCenter = room.doorSide === "east" || room.doorSide === "west" ? room.z + room.doorOffset * room.depth : room.x + room.doorOffset * room.width;
    if ((Math.abs(x - left) <= 0.12 || Math.abs(x - right) <= 0.12) && z >= top - 0.12 && z <= bottom + 0.12) {
      const opening = (room.doorSide === "west" && Math.abs(x - left) <= 0.12 || room.doorSide === "east" && Math.abs(x - right) <= 0.12) && Math.abs(z - doorCenter) <= Math.min(0.9, room.depth * 0.15) - 0.12;
      if (!opening) return true;
    }
    if ((Math.abs(z - top) <= 0.12 || Math.abs(z - bottom) <= 0.12) && x >= left - 0.12 && x <= right + 0.12) {
      const opening = (room.doorSide === "north" && Math.abs(z - top) <= 0.12 || room.doorSide === "south" && Math.abs(z - bottom) <= 0.12) && Math.abs(x - doorCenter) <= Math.min(0.9, room.width * 0.15) - 0.12;
      if (!opening) return true;
    }
  }
  return false;
}

export function defaultOfficeLayout(): OfficeLayoutConfig {
  const rooms = Object.fromEntries(EDITABLE_ROOMS.map((key) => {
    const rect = ROOMS[key].rect!;
    return [key, { x: (rect[0] + rect[2]) / 2, z: (rect[1] + rect[3]) / 2, width: rect[2] - rect[0], depth: rect[3] - rect[1], doorOffset: 0 }];
  })) as Record<EditableRoomKey, RoomPlacement>;
  return { rooms, objects: [], decorations: defaultOfficeDecorations(), desks: {}, customRooms: [], wallKinds: {}, slots: defaultSlots(), customSlots: {} };
}

function defaultOfficeDecorations(): OfficeDecorationPlacement[] {
  const decorations: OfficeDecorationPlacement[] = [];
  const add = (type: OfficeDecorationType, positions: Array<[number, number, number?, number?]>) => {
    positions.forEach(([x, z, scale = 1, rotation = 0], index) => {
      decorations.push({ id: `${type}-${decorations.length + 1}-${index + 1}`, type, x, z, rotation, scale });
    });
  };
  add("plant", [
    [-11.7, -12.3, 1.2], [-19.3, -5.8],
    [-10.4, -12.4], [-1.6, -12.4], [-1.7, -5.7, 0.9],
    [-0.4, -12.4], [9.4, -12.4],
    [18.9, -5.9], [11, -12.3, 0.9],
    [-19.2, -3.5, 0.9], [19.2, -3.5, 0.9],
    [-19.2, 8.2, 1.1], [-19.2, -1.2], [-2.8, -1.2],
    [-1.3, 8.2, 1.1], [5.3, 8.2, 1.1], [-1.3, -1.2],
    [6.6, -1.3], [13.6, -1.3], [19.4, -1.3],
  ]);
  add("tree", [
    [-24, -8], [-25, 3, 1.15], [-16, 13.5, 0.95], [-9, 15.5, 1.1], [20, 13.5], [25, 5, 1.1],
    [25, -9, 0.95], [-6, -17.5, 1.05], [8, -18, 0.9], [18, -17, 1.1], [-17, -17], [-27, -15, 1.2], [29, -17, 1.1],
  ]);
  add("planter", [[7.2, 12.4], [14.8, 12.4]]);
  add("sofa", [[-3.3, 7.4, 0.92, -90], [-1.25, 5.4, 1, 90]]);
  add("round_table", [[-11.4, -12.4, 1.33], [11.4, -6.4, 0.7], [-4.9, 7.4, 0.6], [0.1, 5.4, 0.6]]);
  return decorations;
}

/** Tolerant decoder for persisted settings; strict validation is done before saving. */
export function normalizeOfficeLayout(input: unknown): OfficeLayoutConfig {
  const fallback = defaultOfficeLayout();
  if (!input || typeof input !== "object") return fallback;
  const record = input as { rooms?: unknown; objects?: unknown; decorations?: unknown; desks?: unknown; customRooms?: unknown; wallKinds?: unknown; slots?: unknown; customSlots?: unknown };
  const rawRooms = record.rooms && typeof record.rooms === "object" ? record.rooms as Record<string, unknown> : {};
  const rooms = Object.fromEntries(EDITABLE_ROOMS.map((key) => {
    const raw = rawRooms[key] && typeof rawRooms[key] === "object" ? rawRooms[key] as Record<string, unknown> : {};
    const base = fallback.rooms[key];
    return [key, {
      x: clamp(finiteOr(raw.x, base.x), -24, 24),
      z: clamp(finiteOr(raw.z, base.z), -15, 17),
      width: clamp(finiteOr(raw.width, base.width), 5, 28),
      depth: clamp(finiteOr(raw.depth, base.depth), 5, 24),
      doorOffset: clamp(finiteOr(raw.doorOffset, base.doorOffset), -doorOffsetLimit(clamp(finiteOr(raw.width, base.width), 5, 28)), doorOffsetLimit(clamp(finiteOr(raw.width, base.width), 5, 28))),
    } satisfies RoomPlacement];
  })) as Record<EditableRoomKey, RoomPlacement>;

  const rawCustomRooms = Array.isArray(record.customRooms) ? record.customRooms : [];
  const customRooms: CustomRoomPlacement[] = rawCustomRooms.slice(0, 20).flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id.startsWith("custom-") || typeof raw.name !== "string") return [];
    const width = clamp(finiteOr(raw.width, 8), 5, 28);
    const depth = clamp(finiteOr(raw.depth, 6), 5, 24);
    const rawSide = raw.doorSide;
    const doorSide = rawSide === "south" || rawSide === "east" || rawSide === "west" ? rawSide : "north";
    return [{
      id: raw.id.slice(0, 48),
      name: raw.name.trim().slice(0, 48) || "New room",
      x: clamp(finiteOr(raw.x, 0), -24, 24),
      z: clamp(finiteOr(raw.z, 0), -15, 17),
      width,
      depth,
      doorOffset: clamp(finiteOr(raw.doorOffset, 0), -doorOffsetLimit(doorSide === "east" || doorSide === "west" ? depth : width), doorOffsetLimit(doorSide === "east" || doorSide === "west" ? depth : width)),
      doorSide,
      walls: normalizeWalls(raw.walls),
    } satisfies CustomRoomPlacement];
  });
  const validRoom = (key: string) => EDITABLE_ROOMS.includes(key as EditableRoomKey) || customRooms.some((room) => room.id === key);

  const objects = Array.isArray(record.objects) ? record.objects.slice(0, 100).flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || typeof raw.room !== "string" || !validRoom(raw.room) ||
        typeof raw.type !== "string" || !OFFICE_OBJECT_TYPES.includes(raw.type as OfficeObjectType)) return [];
    return [{
      id: raw.id.slice(0, 48),
      room: raw.room as EditableRoomKey,
      type: raw.type as OfficeObjectType,
      x: clamp(finiteOr(raw.x, 0), -0.48, 0.48),
      z: clamp(finiteOr(raw.z, 0), -0.48, 0.48),
      rotation: clamp(finiteOr(raw.rotation, 0), -360, 360),
      // A missing or unknown link is dropped here rather than failing the read: the screen then
      // opens the management dashboard. Strict checking happens in `validateOfficeLayout`.
      href: raw.type === "large_tv" && isOfficeObjectHref(raw.href) ? raw.href : undefined,
    } satisfies OfficeObjectPlacement];
  }) : [];
  const rawDecorations = Array.isArray(record.decorations) ? record.decorations : fallback.decorations;
  const decorationIds = new Set<string>();
  const decorations: OfficeDecorationPlacement[] = rawDecorations.slice(0, 200).flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id || typeof raw.type !== "string" ||
        !OFFICE_DECORATION_TYPES.includes(raw.type as OfficeDecorationType) || decorationIds.has(raw.id)) return [];
    decorationIds.add(raw.id);
    return [{
      id: raw.id.slice(0, 48),
      type: raw.type as OfficeDecorationType,
      x: clamp(finiteOr(raw.x, 0), -32, 32),
      z: clamp(finiteOr(raw.z, 0), -24, 24),
      rotation: clamp(finiteOr(raw.rotation, 0), -360, 360),
      scale: clamp(finiteOr(raw.scale, 1), 0.35, 3),
    }];
  });
  const rawDesks = record.desks && typeof record.desks === "object" ? record.desks as Record<string, unknown> : {};
  const desks: Record<string, DeskPlacement> = {};
  for (const [id, value] of Object.entries(rawDesks).slice(0, 100)) {
    if (!id || !Number.isInteger(Number(id)) || Number(id) < 0 || !value || typeof value !== "object") continue;
    const raw = value as Record<string, unknown>;
    desks[id] = {
      x: clamp(finiteOr(raw.x, 0), -26, 26),
      z: clamp(finiteOr(raw.z, 0), -18, 22),
      rotation: clamp(finiteOr(raw.rotation, 0), -360, 360),
    };
  }
  const rawWalls = record.wallKinds && typeof record.wallKinds === "object" ? record.wallKinds as Record<string, unknown> : {};
  const wallKinds: Partial<Record<EditableRoomKey, WallKinds>> = {};
  for (const key of EDITABLE_ROOMS) {
    if (rawWalls[key] !== undefined) wallKinds[key] = normalizeWalls(rawWalls[key]);
  }
  // A room with no saved slot array keeps the built-in seats; an empty array means zero workstations.
  const slots = normalizeSlots(record.slots);
  const customSlots = normalizeCustomSlots(record.customSlots, customRooms);
  return { rooms, objects, decorations, desks, customRooms, wallKinds, slots, customSlots };
}

export function validateOfficeLayout(input: OfficeLayoutConfig): string | null {
  if (!input || typeof input !== "object" || !input.rooms || typeof input.rooms !== "object") return "The office layout is invalid.";
  for (const key of EDITABLE_ROOMS) {
    const r = input.rooms[key];
    if (!r || typeof r !== "object" || ![r.x, r.z, r.width, r.depth, r.doorOffset].every(Number.isFinite)) return "Every room needs a valid location, size, and door position.";
    if (r.width < 5 || r.width > 28 || r.depth < 5 || r.depth > 24) return "Room width must be 5–28 m and depth 5–24 m.";
    if (Math.abs(r.doorOffset) > doorOffsetLimit(r.width)) return "Keep each room door fully inside its corridor-facing wall.";
    if (r.x - r.width / 2 < -24 || r.x + r.width / 2 > 24 || r.z - r.depth / 2 < -15 || r.z + r.depth / 2 > 17) {
      return `${ROOM_LABELS[key]} must stay inside the office plan.`;
    }
  }
  if (!Array.isArray(input.customRooms) || input.customRooms.length > 20) return "Use no more than 20 custom rooms.";
  const customIds = new Set<string>();
  const customNames = new Set<string>();
  for (const room of input.customRooms) {
    if (!room || typeof room !== "object" || typeof room.id !== "string" || !room.id.startsWith("custom-") || typeof room.name !== "string" ||
        room.name.trim().length < 2 || room.name.length > 48 || customIds.has(room.id) || customNames.has(room.name.trim().toLowerCase()) ||
        ![room.x, room.z, room.width, room.depth, room.doorOffset].every(Number.isFinite) ||
        !["north", "south", "east", "west"].includes(room.doorSide)) return "One or more custom rooms are invalid.";
    if (room.walls !== undefined && (typeof room.walls !== "object" || !WALL_SIDES.every((side) => isWallKind((room.walls as Record<string, unknown>)?.[side])))) {
      return `${room.name} has an invalid wall finish. Choose solid, window or glass for each wall.`;
    }
    customIds.add(room.id);
    customNames.add(room.name.trim().toLowerCase());
    if (room.width < 5 || room.width > 28 || room.depth < 5 || room.depth > 24 ||
        Math.abs(room.doorOffset) > doorOffsetLimit(room.doorSide === "east" || room.doorSide === "west" ? room.depth : room.width) ||
        room.x - room.width / 2 < -24 || room.x + room.width / 2 > 24 || room.z - room.depth / 2 < -15 || room.z + room.depth / 2 > 17) {
      return `${room.name} must fit inside the office boundary with its door on the wall.`;
    }
    for (const key of EDITABLE_ROOMS) {
      const fixed = input.rooms[key];
      const overlapX = Math.min(room.x + room.width / 2, fixed.x + fixed.width / 2) - Math.max(room.x - room.width / 2, fixed.x - fixed.width / 2);
      const overlapZ = Math.min(room.z + room.depth / 2, fixed.z + fixed.depth / 2) - Math.max(room.z - room.depth / 2, fixed.z - fixed.depth / 2);
      if (overlapX > 0.15 && overlapZ > 0.15) return `${room.name} overlaps ${ROOM_LABELS[key]}. Move it before saving.`;
    }
  }
  for (let i = 0; i < input.customRooms.length; i++) {
    for (let j = i + 1; j < input.customRooms.length; j++) {
      const a = input.customRooms[i];
      const b = input.customRooms[j];
      const overlapX = Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2);
      const overlapZ = Math.min(a.z + a.depth / 2, b.z + b.depth / 2) - Math.max(a.z - a.depth / 2, b.z - b.depth / 2);
      if (overlapX > 0.15 && overlapZ > 0.15) return `${a.name} overlaps ${b.name}. Move one of them.`;
    }
  }
  for (let i = 0; i < EDITABLE_ROOMS.length; i++) {
    const a = input.rooms[EDITABLE_ROOMS[i]];
    for (let j = i + 1; j < EDITABLE_ROOMS.length; j++) {
      const b = input.rooms[EDITABLE_ROOMS[j]];
      const overlapX = Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2);
      const overlapZ = Math.min(a.z + a.depth / 2, b.z + b.depth / 2) - Math.max(a.z - a.depth / 2, b.z - b.depth / 2);
      if (overlapX > 0.15 && overlapZ > 0.15) return `${ROOM_LABELS[EDITABLE_ROOMS[i]]} overlaps ${ROOM_LABELS[EDITABLE_ROOMS[j]]}. Move or resize one of them.`;
    }
  }
  if (input.wallKinds !== undefined) {
    if (!input.wallKinds || typeof input.wallKinds !== "object" || Array.isArray(input.wallKinds)) return "The wall finishes are invalid.";
    for (const [key, walls] of Object.entries(input.wallKinds)) {
      if (!EDITABLE_ROOMS.includes(key as EditableRoomKey)) return "Wall finishes can only be set on rooms in the plan.";
      if (!walls || typeof walls !== "object" || !WALL_SIDES.every((side) => isWallKind((walls as Record<string, unknown>)[side]))) {
        return "Choose solid, window or glass for every wall of a room.";
      }
    }
  }
  if (!Array.isArray(input.objects) || input.objects.length > 100) return "Use no more than 100 furniture or equipment items.";
  const ids = new Set<string>();
  for (const object of input.objects) {
    if (!object || typeof object !== "object" || typeof object.id !== "string" || typeof object.room !== "string" || typeof object.type !== "string" ||
        !object.id || object.id.length > 48 || ids.has(object.id) || !(EDITABLE_ROOMS.includes(object.room as EditableRoomKey) || input.customRooms.some((room) => room.id === object.room)) || !OFFICE_OBJECT_TYPES.includes(object.type as OfficeObjectType)) {
      return "One or more furniture items are invalid.";
    }
    if (!Array.isArray(input.decorations) || input.decorations.length > 200) return "Use no more than 200 landscaping or lounge decorations.";
    const decorationIds = new Set<string>();
    for (const decoration of input.decorations) {
      if (!decoration || typeof decoration !== "object" || typeof decoration.id !== "string" ||
          !decoration.id || decoration.id.length > 48 || decorationIds.has(decoration.id) ||
          !OFFICE_DECORATION_TYPES.includes(decoration.type)) {
        return "One or more landscaping or lounge decorations are invalid.";
      }
      decorationIds.add(decoration.id);
      if (![decoration.x, decoration.z, decoration.rotation, decoration.scale].every(Number.isFinite) ||
          decoration.x < -32 || decoration.x > 32 || decoration.z < -24 || decoration.z > 24 ||
          Math.abs(decoration.rotation) > 360 || decoration.scale < 0.35 || decoration.scale > 3) {
        return "Keep decorations inside the scene bounds and use a valid rotation and size.";
      }
    }
    ids.add(object.id);
    if (![object.x, object.z, object.rotation].every(Number.isFinite) || Math.abs(object.rotation) > 360) {
      return "Keep furniture inside its room and use a valid rotation.";
    }
    if (object.href !== undefined) {
      if (object.type !== "large_tv") return "Only a large TV / dashboard can open a page.";
      if (!isOfficeObjectHref(object.href)) return "A dashboard screen can only open a page from the list of office pages.";
    }
    const halfSize: Record<OfficeObjectType, [number, number]> = {
      large_tv: [1.65, 0.18],
      round_table: [0.85, 0.85],
      conference_table: [1.5, 0.68],
      rectangular_table: [0.8, 0.45],
      chair: [0.38, 0.38],
      laptop: [0.48, 0.36],
      computer: [0.58, 0.38],
    };
    const [baseHalfWidth, baseHalfDepth] = halfSize[object.type];
    const radians = (object.rotation * Math.PI) / 180;
    const halfWidth = Math.abs(Math.cos(radians)) * baseHalfWidth + Math.abs(Math.sin(radians)) * baseHalfDepth;
    const halfDepth = Math.abs(Math.sin(radians)) * baseHalfWidth + Math.abs(Math.cos(radians)) * baseHalfDepth;
    const objectRoom = input.rooms[object.room as EditableRoomKey] ?? input.customRooms.find((room) => room.id === object.room);
    if (!objectRoom) return "One or more furniture items refer to an unknown room.";
    const availableX = objectRoom.width / 2 - halfWidth;
    const availableZ = objectRoom.depth / 2 - halfDepth;
    if (availableX < 0 || availableZ < 0 || Math.abs(object.x * objectRoom.width) > availableX || Math.abs(object.z * objectRoom.depth) > availableZ) {
      return "Keep furniture fully inside its room.";
    }
  }
  if (!input.desks || typeof input.desks !== "object" || Array.isArray(input.desks) || Object.keys(input.desks).length > 100) return "The bot workstation layout is invalid.";
  for (const [id, desk] of Object.entries(input.desks)) {
    if (!/^\d{1,10}$/.test(id) || !desk || ![desk.x, desk.z, desk.rotation].every(Number.isFinite) ||
        desk.x < -26 || desk.x > 26 || desk.z < -18 || desk.z > 22 || Math.abs(desk.rotation) > 360) {
      return "Every bot workstation needs a valid position and direction.";
    }
    if (deskPointOnWall(desk.x, desk.z, input)) return "Place bot workstations on walkable floor, not on a wall.";
  }
  const slotValidation = validateSlots(input);
  if (slotValidation) return slotValidation;
  return null;
}

/**
 * Workstations are the room's capacity, so the list is checked like geometry: only office rooms
 * and the Scrum room may hold them, each room has a hard maximum, every seat stays inside its own
 * room, and two seats are never closer than 1.2 m.
 */
function validateSlots(input: OfficeLayoutConfig): string | null {
  const slots = (input as { slots?: unknown }).slots;
  if (slots === undefined) return null;
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) return "The workstation list is invalid.";
  for (const key of Object.keys(slots)) {
    if (!isSlotRoom(key)) return `Workstations can only be added to the ${SLOT_ROOMS.map((room) => SLOT_ROOM_LABELS[room]).join(", the ")}.`;
  }
  for (const key of SLOT_ROOMS) {
    const label = SLOT_ROOM_LABELS[key];
    const list = slotsFor(input, key);
    if (!Array.isArray(list)) return `The workstations in the ${label} are invalid.`;
    if (list.length > MAX_SLOTS_PER_ROOM) return `The ${label} cannot hold more than ${MAX_SLOTS_PER_ROOM} workstations. Remove one before adding another.`;
    const room = input.rooms[key];
    const placed = list.map((slot: DeskSlot) => slotWorldPoint(input, key, slot));
    for (const [index] of list.entries()) {
      const [x, z] = placed[index];
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(list[index].rotation) || Math.abs(list[index].rotation) > 360) {
        return `Every workstation in the ${label} needs a valid position and direction.`;
      }
      if (Math.abs(x - room.x) > room.width / 2 - 0.35 || Math.abs(z - room.z) > room.depth / 2 - 0.35) {
        return `Workstation ${index + 1} in the ${label} must stay inside the room.`;
      }
      for (let other = index + 1; other < placed.length; other++) {
        if (Math.hypot(x - placed[other][0], z - placed[other][1]) < 1.2) {
          return `Two workstations in the ${label} are too close together. Leave at least 1.2 m between seats.`;
        }
      }
    }
  }
  const customSlots = input.customSlots ?? {};
  if (!customSlots || typeof customSlots !== "object" || Array.isArray(customSlots)) return "The custom-room workstation list is invalid.";
  const customRoomIds = new Set((input.customRooms ?? []).map((room) => room.id));
  if (Object.keys(customSlots).some((key) => !customRoomIds.has(key))) return "Workstations can only be added to existing custom rooms.";
  for (const room of input.customRooms ?? []) {
    const list = customSlots[room.id] ?? [];
    if (!Array.isArray(list)) return `The workstations in ${room.name} are invalid.`;
    if (list.length > MAX_SLOTS_PER_ROOM) return `${room.name} cannot hold more than ${MAX_SLOTS_PER_ROOM} workstations. Remove one before adding another.`;
    const placed = list.map((slot: DeskSlot) => slotWorldPoint(input, room.id, slot));
    for (const [index] of list.entries()) {
      const [x, z] = placed[index];
      if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(list[index].rotation) || Math.abs(list[index].rotation) > 360) {
        return `Every workstation in ${room.name} needs a valid position and direction.`;
      }
      if (Math.abs(x - room.x) > room.width / 2 - 0.35 || Math.abs(z - room.z) > room.depth / 2 - 0.35) {
        return `Workstation ${index + 1} in ${room.name} must stay inside the room.`;
      }
      for (let other = index + 1; other < placed.length; other++) {
        if (Math.hypot(x - placed[other][0], z - placed[other][1]) < 1.2) {
          return `Two workstations in ${room.name} are too close together. Leave at least 1.2 m between seats.`;
        }
      }
    }
  }
  return null;
}
