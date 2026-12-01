export const SMART_ROOM_ITEM_TYPES = [
  "desk", "monitor", "tv", "chair", "rug", "plant", "shelf", "desktop", "speaker", "keyboard", "mouse", "lamp", "book", "vase",
] as const;
export type SmartRoomItemType = (typeof SMART_ROOM_ITEM_TYPES)[number];

export interface SmartDisplayContent {
  kind: "html" | "mermaid" | "url";
  content: string;
}

/** Only absolute HTTP(S) URLs can be embedded as a remote screen document. */
export function isSafeSmartDisplayUrl(value: string): boolean {
  if (value.length === 0 || value.length > 2_048 || value.trim() !== value) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:")
      && Boolean(url.hostname)
      && url.username === ""
      && url.password === "";
  } catch {
    return false;
  }
}

export interface SmartRoomItem {
  id: string;
  type: SmartRoomItemType;
  x: number;
  y: number;
  z: number;
  /** Euler angles, in degrees. */
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  /** Present on monitors/TVs; each screen owns its own display document. */
  displayContent?: SmartDisplayContent;
}

export interface SmartWorkstationPreferences {
  showTasks: boolean;
  showManagement: boolean;
  showEmail: boolean;
  showSwarm: boolean;
  notificationThreshold: "all" | "urgent";
  roomSizeMeters: number;
  fairyCount: number;
  roomTheme: "mint" | "sky" | "lilac" | "sunset";
  roomItems: SmartRoomItem[];
}

export const DEFAULT_DISPLAY_CONTENT: SmartDisplayContent = {
  kind: "html",
  content: "<main style=\"height:100%;display:grid;place-content:center;text-align:center;background:linear-gradient(135deg,#153e35,#24785e);color:#f0fff8;font-family:system-ui;padding:2rem\"><p style=\"letter-spacing:.2em;text-transform:uppercase\">RATIH · SMART WORKSTATION</p><h1 style=\"font-size:3rem;margin:.2em 0\">Your private room</h1><p>Choose a screen to display HTML, a URL, or a Mermaid diagram.</p></main>",
};

export const DEFAULT_ROOM_ITEMS: SmartRoomItem[] = [
  { id: "desk", type: "desk", x: 0, y: 0, z: -1.45, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "monitor", type: "monitor", x: 0, y: 0, z: -1.83, rotationX: 0, rotationY: 0, rotationZ: 0, displayContent: DEFAULT_DISPLAY_CONTENT },
  { id: "desktop", type: "desktop", x: 1.72, y: 0, z: -1.43, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "speaker-left", type: "speaker", x: -1.1, y: 0, z: -1.74, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "speaker-right", type: "speaker", x: 1.1, y: 0, z: -1.74, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "keyboard", type: "keyboard", x: -0.03, y: 0, z: -1.25, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "mouse", type: "mouse", x: 0.58, y: 0, z: -1.27, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "chair", type: "chair", x: -0.9, y: 0, z: -0.35, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "rug", type: "rug", x: 0, y: 0, z: 0.72, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "plant", type: "plant", x: 1.95, y: 0, z: 1.95, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "shelf", type: "shelf", x: 1.68, y: 0, z: -2.2, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "rug-book", type: "book", x: 1.35, y: 0, z: 0.72, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "rug-vase", type: "vase", x: 1.78, y: 0, z: 0.72, rotationX: 0, rotationY: 0, rotationZ: 0 },
  { id: "floor-lamp", type: "lamp", x: -1.8, y: 0, z: 0.9, rotationX: 0, rotationY: 0, rotationZ: 0 },
];

export const DEFAULT_SMART_WORKSTATION_PREFERENCES: SmartWorkstationPreferences = {
  showTasks: true,
  showManagement: true,
  showEmail: true,
  showSwarm: true,
  notificationThreshold: "all",
  roomSizeMeters: 5,
  fairyCount: 3,
  roomTheme: "mint",
  roomItems: DEFAULT_ROOM_ITEMS,
};

const PREFERENCE_KEYS = [
  "showTasks", "showManagement", "showEmail", "showSwarm", "notificationThreshold",
  "roomSizeMeters", "fairyCount", "roomTheme", "roomItems", "displayContent", // legacy global field accepted only for conversion
] as const;
const BOOLEAN_KEYS = ["showTasks", "showManagement", "showEmail", "showSwarm"] as const;
const ROOM_THEMES = new Set(["mint", "sky", "lilac", "sunset"]);
const ITEM_TYPE_SET = new Set<string>(SMART_ROOM_ITEM_TYPES);
const ITEM_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_SMART_ROOM_ITEMS = 30;
export const MAX_SMART_ROOM_DISPLAYS = 4;
export const MAX_SMART_DISPLAY_CONTENT_LENGTH = 20_000;
const ROOM_ITEM_BOUNDS: Record<SmartRoomItemType, [number, number, number]> = {
  desk: [3.25, 1, 1.15], monitor: [1.85, 2, 0.24], tv: [2.45, 2.5, 0.5], chair: [0.9, 1.6, 1.05], rug: [3.8, 0.03, 2.05],
  plant: [0.52, 1.2, 0.52], shelf: [1.4, 1.8, 0.4], desktop: [0.55, 0.8, 0.6], speaker: [0.22, 0.35, 0.24], keyboard: [0.8, 0.12, 0.3], mouse: [0.17, 0.1, 0.22],
  lamp: [0.48, 1.8, 0.48], book: [0.3, 0.2, 0.22], vase: [0.24, 0.4, 0.24],
};

/** Keeps the item's rotated 3D bounds inside the room's X/Z footprint. */
export function clampSmartRoomItem(item: SmartRoomItem, roomSize: number): SmartRoomItem {
  const [width, height, depth] = ROOM_ITEM_BOUNDS[item.type];
  const rx = item.rotationX * Math.PI / 180;
  const ry = item.rotationY * Math.PI / 180;
  const rz = item.rotationZ * Math.PI / 180;
  const sx = Math.sin(rx), cx = Math.cos(rx);
  const sy = Math.sin(ry), cy = Math.cos(ry);
  const sz = Math.sin(rz), cz = Math.cos(rz);
  const halfWidth = width / 2, halfHeight = height / 2, halfDepth = depth / 2;
  const extentX = Math.abs(cy * cz) * halfWidth + Math.abs(-cy * sz) * halfHeight + Math.abs(sy) * halfDepth;
  const extentZ = Math.abs(sx * sz - cx * sy * cz) * halfWidth + Math.abs(sx * cz + cx * sy * sz) * halfHeight + Math.abs(cx * cy) * halfDepth;
  const half = roomSize / 2 - 0.1;
  const xLimit = Math.max(0, half - extentX);
  const zLimit = Math.max(0, half - extentZ);
  return {
    ...item,
    x: Math.max(-xLimit, Math.min(xLimit, item.x)),
    y: Math.max(0, Math.min(3, item.y)),
    z: Math.max(-zLimit, Math.min(zLimit, item.z)),
  };
}

export function clampSmartRoomItems(items: SmartRoomItem[], roomSize: number): SmartRoomItem[] {
  return items.map((item) => clampSmartRoomItem(item, roomSize));
}

/** Convert Three.js positive Y yaw into the top-down CSS screen angle (where +Y points down). */
export function smartRoomItemPlanRotation(rotationY: number): number {
  if (!Number.isFinite(rotationY) || rotationY === 0) return 0;
  return -rotationY;
}

/** Translate an item in the private top-down editor while keeping its rotated footprint inside the room. */
export function moveSmartRoomItem(item: SmartRoomItem, deltaX: number, deltaZ: number, roomSize: number): SmartRoomItem | null {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaZ) || !Number.isFinite(roomSize) || roomSize < 1) return null;
  return clampSmartRoomItem({ ...item, x: item.x + deltaX, z: item.z + deltaZ }, roomSize);
}

function parseDisplayContent(value: unknown): SmartDisplayContent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !["kind", "content"].includes(key))) return null;
  if (input.kind !== "html" && input.kind !== "mermaid" && input.kind !== "url") return null;
  if (typeof input.content !== "string" || input.content.length > MAX_SMART_DISPLAY_CONTENT_LENGTH) return null;
  if (input.kind === "url" && !isSafeSmartDisplayUrl(input.content)) return null;
  return { kind: input.kind, content: input.content };
}

function parseRoomItems(value: unknown, legacyDisplayContent?: SmartDisplayContent): SmartRoomItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_SMART_ROOM_ITEMS) return null;
  const ids = new Set<string>();
  const items: SmartRoomItem[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    const input = candidate as Record<string, unknown>;
    if (typeof input.id !== "string" || !ITEM_ID.test(input.id) || ids.has(input.id)) return null;
    if (typeof input.type !== "string" || !ITEM_TYPE_SET.has(input.type)) return null;
    if (typeof input.x !== "number" || !Number.isFinite(input.x) || input.x < -8 || input.x > 8) return null;
    if (typeof input.z !== "number" || !Number.isFinite(input.z) || input.z < -8 || input.z > 8) return null;
    const isDisplay = input.type === "monitor" || input.type === "tv";
    let y = 0;
    let rotationX = 0;
    let rotationY = 0;
    let rotationZ = 0;
    let itemDisplayContent: SmartDisplayContent | undefined;
    if (Object.hasOwn(input, "rotation")) {
      if (Object.keys(input).some((key) => !["id", "type", "x", "z", "rotation"].includes(key))) return null;
      if (typeof input.rotation !== "number" || !Number.isInteger(input.rotation) || input.rotation < 0 || input.rotation > 3) return null;
      rotationY = ((input.rotation * 90 + 180) % 360) - 180;
      if (isDisplay) itemDisplayContent = legacyDisplayContent ?? DEFAULT_DISPLAY_CONTENT;
    } else {
      if (Object.keys(input).some((key) => !["id", "type", "x", "y", "z", "rotationX", "rotationY", "rotationZ", "displayContent"].includes(key))) return null;
      if (typeof input.y !== "number" || !Number.isFinite(input.y) || input.y < 0 || input.y > 3) return null;
      for (const axis of ["rotationX", "rotationY", "rotationZ"] as const) {
        if (typeof input[axis] !== "number" || !Number.isFinite(input[axis]) || input[axis] < -180 || input[axis] > 180) return null;
      }
      y = input.y;
      rotationX = input.rotationX as number;
      rotationY = input.rotationY as number;
      rotationZ = input.rotationZ as number;
      if (Object.hasOwn(input, "displayContent")) {
        if (!isDisplay) return null;
        itemDisplayContent = parseDisplayContent(input.displayContent) ?? undefined;
        if (!itemDisplayContent) return null;
      } else if (isDisplay) {
        itemDisplayContent = DEFAULT_DISPLAY_CONTENT;
      }
    }
    ids.add(input.id);
    items.push({
      id: input.id,
      type: input.type as SmartRoomItemType,
      x: input.x,
      y,
      z: input.z,
      rotationX,
      rotationY,
      rotationZ,
      ...(itemDisplayContent ? { displayContent: itemDisplayContent } : {}),
    });
  }
  if (items.filter((item) => item.type === "monitor" || item.type === "tv").length > MAX_SMART_ROOM_DISPLAYS) return null;
  return items;
}

/** Strict parser that converts the previous global-display/quarter-turn schema on read. */
export function parseSmartWorkstationPreferences(value: unknown): SmartWorkstationPreferences | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !(PREFERENCE_KEYS as readonly string[]).includes(key))) return null;
  if (BOOLEAN_KEYS.some((key) => typeof input[key] !== "boolean")) return null;
  if (input.notificationThreshold !== "all" && input.notificationThreshold !== "urgent") return null;
  if (typeof input.roomSizeMeters !== "number" || !Number.isInteger(input.roomSizeMeters) || input.roomSizeMeters < 5 || input.roomSizeMeters > 8) return null;
  if (typeof input.fairyCount !== "number" || !Number.isInteger(input.fairyCount) || input.fairyCount < 1 || input.fairyCount > 6) return null;
  if (typeof input.roomTheme !== "string" || !ROOM_THEMES.has(input.roomTheme)) return null;
  const legacyDisplayContent = Object.hasOwn(input, "displayContent") ? parseDisplayContent(input.displayContent) : undefined;
  if (Object.hasOwn(input, "displayContent") && !legacyDisplayContent) return null;
  const roomItems = parseRoomItems(input.roomItems, legacyDisplayContent ?? undefined);
  if (!roomItems) return null;
  return {
    showTasks: input.showTasks as boolean,
    showManagement: input.showManagement as boolean,
    showEmail: input.showEmail as boolean,
    showSwarm: input.showSwarm as boolean,
    notificationThreshold: input.notificationThreshold,
    roomSizeMeters: input.roomSizeMeters,
    fairyCount: input.fairyCount,
    roomTheme: input.roomTheme as SmartWorkstationPreferences["roomTheme"],
    roomItems: clampSmartRoomItems(roomItems, input.roomSizeMeters),
  };
}
