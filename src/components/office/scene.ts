import { buildHumanAvatar } from "./avatar-mesh";
import {
  DEFAULT_BOT_GLB_URL,
  computeAnimTimeScale,
  createBotGlbPool,
  resolveActivityAnim,
  resolveBotGlbUrl,
  type BotGlbInstance,
} from "./bot-glb";
import { resolveBotOutfitColors } from "@/lib/avatar";
import type { BotModelMap } from "@/lib/bot-models";
import {
  MICRO_SHARED_SPOTS,
  facingYaw,
  initialMicroDelay,
  isMacroWork,
  isMicroParticipant,
  peerApproachCandidates,
  pickPeerConsultLabel,
  type MicroPhase,
} from "@/lib/micro-sim";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  CEO_TABLE,
  DINING_TABLES,
  ROOMS,
  ROOM_MARKERS,
  SCRUM_CENTER,
  SMOKE_BIN,
  WALLS,
  buildRanks,
  destinationFor,
  roomName,
  type Pt,
  type Spot,
} from "@/lib/office";
import { activityAt, HUDDLE_MINUTES, type ActivityKind, type SimContext } from "@/lib/schedule";
import type { TourAgentDTO } from "@/lib/types";
import {
  defaultOfficeLayout,
  EDITABLE_ROOMS,
  normalizeWalls,
  objectScreenHref,
  isOfficeObjectHref,
  OFFICE_OBJECT_HREF_LABELS,
  type EditableRoomKey,
  type OfficeLayoutConfig,
  type OfficeObjectHref,
  type WallKind,
} from "@/lib/office-layout";
import { buildOfficeRouter } from "@/lib/office-routing";
import { workstationRoomKeys, isWorkstationRoom, slotSeat, slotsFor, worldSlots } from "@/lib/office-slots";

export interface OfficeApi {
  dispose(): void;
  setSelected(id: number | null): void;
  setActiveRoom(key: string | null): void;
  setChattingAgent(id: number | null): void;
  setBotModels(overrides: BotModelMap): void;
  focusRoom(key: string): void;
  /** Frames a custom (user-added) room, which has no fixed room definition. */
  focusArea(id: string): void;
  focusAgent(id: number): void;
  resetView(): void;
  zoom(factor: number): void;
  /** Replace the set of remote employees currently shown on the floor (empty list removes them). */
  setRemotePresences(list: RemotePresence[]): void;
}

export interface TourInput {
  view: "first" | "third";
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  turnLeft: boolean;
  turnRight: boolean;
}

export interface OfficeTourOptions {
  guideId: number;
  inputRef: { current: TourInput };
  onRoomEnter: (room: { id: string; name: string; description: string } | null) => void;
}

/**
 * Employee workstation mode (employee view). Adds a human avatar standing at the
 * assigned bot's desk and re-frames the camera behind their shoulder. Rendering only; it
 * carries no authority.
 */
export interface OfficeWorkstationOptions {
  /** The assigned bot — the workstation is its desk. */
  agentId: number;
  employee: {
    name: string;
    gender: string;
    shirtColor: string;
    hairColor: string;
    accent: string;
  };
  /**
   * Walk mode: the employee avatar becomes keyboard-movable (same input shape as the tour)
   * and the assigned bot accompanies them instead of sitting at the desk.
   */
  walk?: { inputRef: { current: TourInput } };
  /**
   * Called every frame while (and only while) walk mode is on, with the world positions of
   * the employee and of the accompanying bot. Used to publish presence; the callee is
   * expected to throttle any network traffic itself.
   */
  onPresenceTick?: (sample: {
    x: number;
    z: number;
    yaw: number;
    moving: boolean;
    botX: number;
    botZ: number;
    botYaw: number;
  }) => void;
}

/**
 * A signed-in employee somewhere else in the workspace, driving a live avatar in this scene.
 * Published by their workstation session; the office is one shared floor (MMORPG-style co-
 * presence), not a per-user instance. `key` is the account row id — never the employee uuid.
 */
export interface RemotePresence {
  key: number;
  fullName: string;
  gender: string;
  department: string;
  title: string;
  shirtColor: string;
  hairColor: string;
  accent: string;
  botId: number;
  botName: string;
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  botX: number;
  botZ: number;
  botYaw: number;
}

export interface OfficeOptions {
  agents: TourAgentDTO[];
  layout: OfficeLayoutConfig;
  getSim: () => { minute: number; speed: number };
  getCtx: () => SimContext;
  onPickAgent: (id: number) => void;
  onPickRoom: (key: string) => void;
  /** Clicking empty office floor when no bot or screen was hit. Optional for previews/tours. */
  onPickEmpty?: () => void;
  /** Clicking a custom room in the 3D view. Optional so the office page can ignore it. */
  onPickArea?: (id: string) => void;
  /**
   * Clicking a dashboard screen (a `large_tv` placed on the floor plan). Optional: the floor-plan
   * preview omits it, so its screens stay non-interactive. The href is already allowlisted.
   */
  onPickScreen?: (href: OfficeObjectHref) => void;
  onWalkReturned?: (walkId: number) => void;
  tour?: OfficeTourOptions;
  /** Employee view: pin the camera a desk and spawn the employee's avatar there. */
  workstation?: OfficeWorkstationOptions;
  reducedMotion: boolean;
  dressCodeStyle?: string;
  chattingAgentId?: number | null;
  modelOverrides?: BotModelMap;
  enableMicroSim?: boolean;
}

/** What a pointer is over (or just clicked) in the scene. */
export type ScenePick =
  | { kind: "agent"; id: number }
  | { kind: "screen"; href: OfficeObjectHref; mesh: THREE.Object3D };

/** Size of the invisible click target laid over a dashboard screen, in metres. */
const SCREEN_HIT = { width: 3.0, height: 1.75, y: 2.0, z: 0.2 };

/**
 * Builds the invisible click target that sits just in front of a dashboard screen. The screen's
 * own animated bars are decorative, so picking uses this plane instead, the same way a bot is
 * picked from its invisible cylinder rather than from its body.
 */
export function createScreenHitMesh(href: OfficeObjectHref, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN_HIT.width, SCREEN_HIT.height), material);
  mesh.position.set(0, SCREEN_HIT.y, SCREEN_HIT.z);
  mesh.userData.screenHref = href;
  return mesh;
}

/**
 * Resolves a pointer pick from pre-computed raycast results. Agents are tested before screens, so
 * a bot standing in front of a dashboard always wins the click.
 */
export function resolvePick(
  agentHits: THREE.Intersection[],
  screenHits: THREE.Intersection[],
  isAgentVisible: (id: number) => boolean,
): ScenePick | null {
  for (const hit of agentHits) {
    const id = hit.object.userData.agentId as number | undefined;
    if (typeof id === "number" && isAgentVisible(id)) return { kind: "agent", id };
  }
  for (const hit of screenHits) {
    const href = hit.object.userData.screenHref as string | undefined;
    if (isOfficeObjectHref(href)) return { kind: "screen", href, mesh: hit.object };
  }
  return null;
}

/** Label shown over a dashboard screen while the pointer is on it. */
export const screenHintLabel = (href: OfficeObjectHref) => `Open ${OFFICE_OBJECT_HREF_LABELS[href]}`;

const WALL_H = 1.15;
const WALL_T = 0.18;

const C = {
  bg: 0xeaf3ee,
  ground: 0xdbe8e1,
  slab: 0xf5f8f6,
  stone: 0xf0ece2,
  wall: 0xfbfdfc,
  cap: 0xb2e3cd,
  white: 0xffffff,
  ink: 0x16332a,
  dark: 0x12241e,
  mint: 0x4fcb9b,
  mintSoft: 0xc9eddc,
  wood: 0xdcc8a6,
  woodDark: 0xb99b74,
  leaf: 0x7fc4a3,
  leafDark: 0x5aa888,
  pot: 0xe9e2d6,
  gold: 0xd8b45a,
  navy: 0x26334d,
  teal: 0x3d7c86,
  sun: 0xe2a03a,
  lake: 0x4c8fd9,
  clay: 0xd9604c,
};

const RING: Record<ActivityKind, number> = {
  work: 0x2bb583,
  wander: 0x4c8fd9,
  walk: 0x4c8fd9,
  return: 0x4c8fd9,
  overtime: 0x8c6bc9,
  scrum: 0x4c8fd9,
  meeting: 0x4c8fd9,
  huddle: 0x4c8fd9,
  chat: 0x4c8fd9,
  summon: 0x4c8fd9,
  walkabout: 0x4c8fd9,
  breakfast: 0xe2a03a,
  lunch: 0xe2a03a,
  dinner: 0xe2a03a,
  smoke: 0x93a29b,
  post: 0x2bb583,
  off: 0xb7c4bd,
};

interface Bot {
  agent: TourAgentDTO;
  group: THREE.Group;
  inner: THREE.Group;
  fallback: THREE.Group;
  glbInstance: BotGlbInstance | null;
  glbUrl: string;
  glbLoadingUrl: string | null;
  glbRequestToken: number;
  micro: MicroPhase | null;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  screen: THREE.MeshStandardMaterial | null;
  tag: HTMLButtonElement;
  statusEl: HTMLSpanElement;
  statusText: string;
  cta: boolean;
  pos: Pt;
  node: Pt;
  path: Pt[];
  destKey: string;
  journeyId: string | null;
  journeyIndex: number;
  blockedDestKey: string | null;
  face: number;
  heading: number;
  restFace: number;
  phase: number;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export function createOffice(host: HTMLElement, opts: OfficeOptions): OfficeApi {
  // Walk mode is known up front so camera and controls can be configured before the scene builds.
  const walkCfg = opts.workstation?.walk ?? null;
  const reduced = opts.reducedMotion;

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = "block";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(C.bg);
  scene.fog = new THREE.Fog(C.bg, 95, 200);

  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 400);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minDistance = 9;
  controls.maxDistance = 125;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.36;
  controls.screenSpacePanning = false;
  controls.zoomSpeed = 0.9;
  if (opts.tour || walkCfg) {
    controls.enabled = false;
    renderer.domElement.tabIndex = 0;
    renderer.domElement.style.outline = "none";
  }

  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfe3d8, 1.55));
  const sun = new THREE.DirectionalLight(0xfff6e8, 2.1);
  sun.position.set(-22, 38, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -38;
  sun.shadow.camera.right = 38;
  sun.shadow.camera.top = 32;
  sun.shadow.camera.bottom = -32;
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 120;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  /* ---------- building helpers ---------- */

  const root = new THREE.Group();
  scene.add(root);
  const layout = opts.layout ?? defaultOfficeLayout();
  const routeOffice = buildOfficeRouter(layout, opts.agents);
  /** Workstation seats per room, resolved once: the slot list is the room's capacity and geometry. */
  const roomSeats = new Map<string, Spot[]>(workstationRoomKeys(layout).map((key) => [key, worldSlots(layout, key)]));
  /**
   * A desk index outside the saved slot list still resolves onto that room's seats (the same
   * wrap-around the built-in lists used), so a bot is never stranded off the floor.
   */
  const wrapSeat = (agent: TourAgentDTO): Spot | null => {
    if (!isWorkstationRoom(layout, agent.room)) return null;
    const list = roomSeats.get(agent.room) ?? [];
    if (!list.length) return null;
    return list[((agent.deskIndex % list.length) + list.length) % list.length];
  };
  const agentDeskGroups = new Map<number, THREE.Group>();
  const hasRoomEdits = EDITABLE_ROOMS.some((key) => {
    const rect = ROOMS[key].rect!;
    const current = layout.rooms[key];
    return Math.abs(current.x - (rect[0] + rect[2]) / 2) > 0.01 || Math.abs(current.z - (rect[1] + rect[3]) / 2) > 0.01 ||
      Math.abs(current.width - (rect[2] - rect[0])) > 0.01 || Math.abs(current.depth - (rect[3] - rect[1])) > 0.01 || Math.abs(current.doorOffset) > 0.001;
  });
  const transformPoint = (roomKey: string, x: number, z: number): Pt => {
    if (!EDITABLE_ROOMS.includes(roomKey as EditableRoomKey)) return [x, z];
    const rect = ROOMS[roomKey].rect!;
    const baseX = (rect[0] + rect[2]) / 2;
    const baseZ = (rect[1] + rect[3]) / 2;
    const baseWidth = rect[2] - rect[0];
    const baseDepth = rect[3] - rect[1];
    const target = layout.rooms[roomKey as EditableRoomKey];
    return [target.x + ((x - baseX) / baseWidth) * target.width, target.z + ((z - baseZ) / baseDepth) * target.depth];
  };
  const mats = new Map<number, THREE.MeshStandardMaterial>();
  const M = (color: number) => {
    let m = mats.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.88, metalness: 0 });
      mats.set(color, m);
    }
    return m;
  };
  const leafMats = new Map<number, THREE.MeshStandardMaterial>();
  const leafMat = (color: number) => {
    let m = leafMats.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true });
      leafMats.set(color, m);
    }
    return m;
  };
  const glow = (color: number, intensity = 1) =>
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.5 });

  /** Shared invisible material for pick targets: bot cylinders and dashboard screens. */
  const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

  type Paint = number | THREE.Material;
  const paint = (p: Paint) => (typeof p === "number" ? M(p) : p);

  function box(parent: THREE.Object3D, w: number, h: number, d: number, p: Paint, x: number, y: number, z: number, cast = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), paint(p));
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function cyl(parent: THREE.Object3D, rTop: number, rBottom: number, h: number, p: Paint, x: number, y: number, z: number, cast = true, seg = 28) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), paint(p));
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function blob(parent: THREE.Object3D, r: number, color: number, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMat(color));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function plant(parent: THREE.Object3D) {
    cyl(parent, 0.2, 0.15, 0.34, C.pot, 0, 0.17, 0);
    blob(parent, 0.36, C.leaf, 0, 0.66, 0);
    blob(parent, 0.25, C.leafDark, 0.17, 0.92, -0.06);
    blob(parent, 0.2, C.leaf, -0.16, 0.98, 0.1);
  }

  function tree(parent: THREE.Object3D) {
    cyl(parent, 0.14, 0.2, 1.3, C.woodDark, 0, 0.45, 0, true, 10);
    blob(parent, 1.25, 0x9ccfb6, 0, 1.7, 0);
    blob(parent, 0.9, 0x86c2a6, 0.5, 2.5, -0.3);
    blob(parent, 0.75, 0xa9d8c1, -0.55, 2.3, 0.35);
  }

  function planter(parent: THREE.Object3D) {
    box(parent, 0.5, 0.45, 2.6, C.white, 0, 0.225, 0);
    [-0.9, 0, 0.9].forEach((z, index) => blob(parent, 0.34, index % 2 ? C.leafDark : C.leaf, 0, 0.66, z));
  }

  function roundTable(parent: THREE.Object3D, x = 0, z = 0, radius = 0.6, height = 0.74, top: Paint = C.white) {
    cyl(parent, radius, radius, 0.05, top, x, height, z);
    cyl(parent, 0.06, 0.06, height, 0xcfd9d4, x, height / 2, z, false, 12);
    cyl(parent, 0.26, 0.28, 0.04, 0xcfd9d4, x, 0.02, z, false);
  }

  function sofa(parent: THREE.Object3D) {
    const width = 2.4;
    box(parent, width, 0.36, 0.78, 0xa9dcc6, 0, 0.2, 0);
    box(parent, width, 0.44, 0.18, 0xa9dcc6, 0, 0.58, -0.3);
    box(parent, 0.16, 0.3, 0.78, 0xa9dcc6, -width / 2 + 0.08, 0.5, 0);
    box(parent, 0.16, 0.3, 0.78, 0xa9dcc6, width / 2 - 0.08, 0.5, 0);
  }

  const screens = new Map<string, THREE.MeshStandardMaterial>();
  const laptopTextures = new Map<string, THREE.CanvasTexture>();

  /** Generates a subtle laptop display texture with cyan/violet code stripes for active glow. */
  function laptopScreenTexture(accentHex: string) {
    let tex = laptopTextures.get(accentHex);
    if (tex) return tex;
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 80;
    const ctx2d = canvas.getContext("2d");
    if (ctx2d) {
      ctx2d.fillStyle = accentHex;
      ctx2d.fillRect(0, 0, 128, 80);
      ctx2d.fillStyle = "rgba(15, 23, 42, 0.28)";
      ctx2d.fillRect(0, 0, 128, 12);
      ctx2d.fillStyle = "#e0f2fe";
      ctx2d.fillRect(14, 22, 68, 7);
      ctx2d.fillStyle = "#fde047";
      ctx2d.fillRect(22, 37, 52, 7);
      ctx2d.fillStyle = "#a7f3d0";
      ctx2d.fillRect(14, 52, 62, 7);
    }
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    laptopTextures.set(accentHex, tex);
    return tex;
  }

  /**
   * Builds one 4-component workstation centered around the bot's seat origin `(0, 0, 0)` facing `+Z`:
   * 1. Office Desk (desktop, frame, modesty panel, steel legs, side drawer / executive side panels)
   * 2. Office Chair (5-star caster base, pneumatic column, seat cushion at `z = -0.22`, armrests, backrest)
   * 3. Office Laptop (aluminum deck, keys, trackpad, hinge, open display facing `-Z` toward the bot)
   * 4. Coffee Glass (cork coaster, frosted glass, espresso, crema foam, sleeve band, handle)
   *
   * Aligned so the `Typing` clip lands hips on the chair (`z = -0.20, y = 0.48`) and hands over
   * the laptop keyboard (`z = +0.36`), while `Idle`/`Walk`/`Talk` stand smoothly at `(0, 0, 0)`.
   */
  function desk(roomKey: string, index: number, spot: Spot, w = 1.5, _top: number = C.wood) {
    void _top;
    const g = new THREE.Group();
    g.position.set(spot.x, 0, spot.z);
    g.rotation.y = spot.face;
    root.add(g);
    const assignedAgent = opts.agents.find((agent) => agent.room === roomKey && agent.deskIndex === index);
    if (assignedAgent) agentDeskGroups.set(assignedAgent.id, g);

    const isExec = roomKey === "ceo";
    const deskZ = 0.55;
    const chairZ = -0.22;
    const laptopZ = 0.36;

    // 1. Office Desk
    if (isExec) {
      box(g, w, 0.08, 0.76, 0x7c4a2a, 0, 0.75, deskZ);
      box(g, w - 0.1, 0.72, 0.08, 0x5b341c, 0, 0.36, deskZ + 0.34);
      box(g, 0.1, 0.72, 0.72, 0x5b341c, -(w / 2 - 0.1), 0.36, deskZ);
      box(g, 0.1, 0.72, 0.72, 0x5b341c, w / 2 - 0.1, 0.36, deskZ);
    } else {
      box(g, w, 0.07, 0.76, 0xd6b48a, 0, 0.755, deskZ);
      box(g, w - 0.06, 0.04, 0.7, 0x334155, 0, 0.7, deskZ, false);
      box(g, w - 0.14, 0.42, 0.04, 0x475569, 0, 0.5, deskZ + 0.33, false);
      box(g, 0.06, 0.72, 0.06, 0x475569, -(w / 2 - 0.06), 0.36, deskZ - 0.33);
      box(g, 0.06, 0.72, 0.06, 0x475569, w / 2 - 0.06, 0.36, deskZ - 0.33);
      box(g, 0.06, 0.72, 0.06, 0x475569, -(w / 2 - 0.06), 0.36, deskZ + 0.33);
      box(g, 0.06, 0.72, 0.06, 0x475569, w / 2 - 0.06, 0.36, deskZ + 0.33);
      box(g, 0.34, 0.58, 0.62, 0x475569, -(w / 2 - 0.24), 0.4, deskZ);
      box(g, 0.28, 0.22, 0.02, 0x64748b, -(w / 2 - 0.24), 0.53, deskZ - 0.32, false);
      box(g, 0.28, 0.22, 0.02, 0x64748b, -(w / 2 - 0.24), 0.27, deskZ - 0.32, false);
    }

    // 2. Office Chair
    const seatColor = isExec ? 0x111827 : 0x1e293b;
    const frameColor = isExec ? 0x374151 : 0x475569;
    box(g, 0.46, 0.04, 0.07, 0x0f172a, 0, 0.05, chairZ, false);
    box(g, 0.07, 0.04, 0.46, 0x0f172a, 0, 0.05, chairZ, false);
    box(g, 0.06, 0.05, 0.06, 0x020617, -0.21, 0.025, chairZ, false);
    box(g, 0.06, 0.05, 0.06, 0x020617, 0.21, 0.025, chairZ, false);
    box(g, 0.06, 0.05, 0.06, 0x020617, 0, 0.025, chairZ + 0.21, false);
    box(g, 0.06, 0.05, 0.06, 0x020617, 0, 0.025, chairZ - 0.21, false);
    box(g, 0.08, 0.36, 0.08, frameColor, 0, 0.24, chairZ, false);
    box(g, 0.48, 0.07, 0.4, seatColor, 0, 0.435, chairZ);
    box(g, 0.05, 0.17, 0.05, frameColor, -0.26, 0.52, chairZ, false);
    box(g, 0.05, 0.17, 0.05, frameColor, 0.26, 0.52, chairZ, false);
    box(g, 0.07, 0.035, 0.24, 0x0f172a, -0.26, 0.61, chairZ + 0.02, false);
    box(g, 0.07, 0.035, 0.24, 0x0f172a, 0.26, 0.61, chairZ + 0.02, false);
    box(g, 0.08, 0.38, 0.05, frameColor, 0, 0.62, chairZ - 0.21, false);
    box(g, 0.44, 0.42, 0.07, seatColor, 0, 0.78, chairZ - 0.19);

    // 3. Office Laptop
    box(g, 0.46, 0.025, 0.3, 0xcbd5e1, 0, 0.802, laptopZ, false);
    box(g, 0.38, 0.012, 0.15, 0x1e293b, 0, 0.816, laptopZ + 0.03, false);
    box(g, 0.13, 0.011, 0.07, 0x94a3b8, 0, 0.816, laptopZ - 0.09, false);
    box(g, 0.32, 0.025, 0.025, 0x334155, 0, 0.82, laptopZ + 0.145, false);
    box(g, 0.46, 0.29, 0.022, 0x1e293b, 0, 0.96, laptopZ + 0.15);
    const screenTex = laptopScreenTexture(isExec ? "#a78bfa" : "#38bdf8");
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      map: screenTex,
      emissive: 0xffffff,
      emissiveMap: screenTex,
      emissiveIntensity: 0.04,
      roughness: 0.35,
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.24), screenMat);
    screen.position.set(0, 0.96, laptopZ + 0.138);
    screen.rotation.y = Math.PI;
    g.add(screen);

    // 4. Coffee Glass
    const gx = w >= 1.8 ? 0.48 : 0.44;
    const gz = laptopZ;
    box(g, 0.16, 0.014, 0.16, 0xb45309, gx, 0.797, gz, false);
    box(g, 0.11, 0.15, 0.11, 0xbae6fd, gx, 0.88, gz, false);
    box(g, 0.095, 0.11, 0.095, 0x451a03, gx, 0.89, gz, false);
    box(g, 0.096, 0.02, 0.096, 0xfef3c7, gx, 0.955, gz, false);
    box(g, 0.12, 0.055, 0.12, 0xd97706, gx, 0.88, gz, false);
    box(g, 0.035, 0.08, 0.025, 0xbae6fd, gx + 0.07, 0.88, gz, false);

    cyl(g, 0.44, 0.44, 0.02, C.mintSoft, 0, 0.022, 0, false, 36);
    screens.set(`${roomKey}:${index}`, screenMat);
  }

  /** Draws every saved workstation in a room, so adding or removing a slot adds or removes a desk. */
  function roomDesks(roomKey: string, w: number, top: number = C.wood) {
    (roomSeats.get(roomKey) ?? []).forEach((spot, index) => desk(roomKey, index, spot, w, top));
  }

  function textPlane(text: string, w: number, h: number, bg: string, fg: string) {
    const canvas = document.createElement("canvas");
    canvas.width = 768;
    canvas.height = Math.round((768 * h) / w);
    const g = canvas.getContext("2d");
    if (g) {
      g.fillStyle = bg;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = fg;
      g.font = `800 ${Math.round(canvas.height * 0.52)}px "Bricolage Grotesque Variable", system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, canvas.width / 2, canvas.height * 0.54);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
  }

  /* ---------- shell: ground, slab, floors, walls ---------- */

  const ground = new THREE.Mesh(new THREE.CircleGeometry(110, 72), M(C.ground));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.2;
  ground.receiveShadow = true;
  ground.userData.layoutIgnore = true;
  root.add(ground);

  // Match the scene's surroundings to the selected UI palette without rebuilding the office.
  const syncSceneTheme = () => {
    const html = document.documentElement;
    const hue = Number.parseFloat(html.style.getPropertyValue("--theme-hue")) || 0;
    const dark = html.dataset.theme !== "light" && html.dataset.theme !== "custom";
    const bg = new THREE.Color().setHSL(hue / 360, dark ? 0.25 : 0.35, dark ? 0.16 : 0.92);
    const floor = new THREE.Color().setHSL(hue / 360, dark ? 0.2 : 0.25, dark ? 0.22 : 0.85);
    (scene.background as THREE.Color).copy(bg);
    (scene.fog as THREE.Fog).color.copy(bg);
    ground.material.color.copy(floor);
  };
  syncSceneTheme();
  const themeObserver = new MutationObserver(syncSceneTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });

  for (const slab of [
    box(root, 40.6, 0.2, 22.6, C.slab, 0, -0.1, -2, false),
    box(root, 3.4, 0.2, 11, C.stone, 2, -0.1, 14.8, false),
    box(root, 7, 0.2, 3.2, C.stone, 2.6, -0.1, 10.9, false),
    box(root, 8.4, 0.2, 5.4, 0xe3d3b8, 11, -0.1, 12, false),
  ]) slab.userData.layoutIgnore = true;

  for (const room of Object.values(ROOMS)) {
    if (!room.rect) continue;
    const [x0, z0, x1, z1] = room.rect;
    const floor = box(root, x1 - x0, 0.02, z1 - z0, room.floor, (x0 + x1) / 2, 0.011, (z0 + z1) / 2, false);
    if (EDITABLE_ROOMS.includes(room.key as EditableRoomKey)) floor.userData.layoutRoom = room.key;
  }

  for (const room of layout.customRooms ?? []) {
    const floor = box(root, room.width, 0.02, room.depth, 0xdfeaf4, room.x, 0.011, room.z, false);
    floor.userData.layoutIgnore = true;
  }

  const glass = new THREE.MeshStandardMaterial({
    color: 0xbfe9d6,
    transparent: true,
    opacity: 0.2,
    roughness: 0.15,
    depthWrite: false,
  });
  /** Glazing used for the window band in a solid wall: a little more opaque so it reads as a window. */
  const windowGlass = new THREE.MeshStandardMaterial({
    color: 0xd8f0ff,
    transparent: true,
    opacity: 0.42,
    roughness: 0.1,
    metalness: 0.05,
    depthWrite: false,
  });
  const frameMat = M(0xf2f7f4);

  /**
   * Draws one room wall span with its chosen finish.
   * - solid: full-height wall with a cap.
   * - window: solid sill and header with a glazed band between them.
   * - glass: a low sill and a glass panel up to the cap, so the room stays visually open.
   */
  const wallSpan = (horizontal: boolean, from: number, to: number, fixed: number, kind: WallKind, height: number) => {
    const len = to - from;
    if (len <= 0.08) return;
    const mid = (from + to) / 2;
    const put = (w: number, h: number, d: number, material: Paint, y: number, cast = true) =>
      horizontal ? box(root, w, h, d, material, mid, y, fixed, cast) : box(root, d, h, w, material, fixed, y, mid, cast);
    if (kind === "solid") {
      put(len, height * 2, WALL_T, C.wall, height / 2);
      put(len, 0.05, WALL_T + 0.04, C.cap, height + 0.025, false);
      return;
    }
    if (kind === "glass") {
      put(len, 0.42, WALL_T, C.wall, 0.21);
      put(len, height * 2 - 0.58, 0.05, glass, 0.58 + (height * 2 - 0.58) / 2, false);
      put(len, 0.05, WALL_T + 0.04, C.cap, height + 0.025, false);
      put(0.07, height * 2 - 0.52, WALL_T * 0.8, frameMat, 0.58 + (height * 2 - 0.58) / 2, false);
      return;
    }
    // window: sill below, glazed band, header above.
    const sill = 0.42;
    const header = height * 2 - 0.12;
    put(len, sill, WALL_T, C.wall, sill / 2);
    put(len, header - sill, 0.05, windowGlass, sill + (header - sill) / 2, false);
    put(len, 0.12, WALL_T, C.wall, header + 0.06);
    put(len, 0.05, WALL_T + 0.04, C.cap, height + 0.025, false);
    const mullions = Math.max(1, Math.round(len / 2.2));
    for (let i = 0; i <= mullions; i++) {
      const at = from + (len * i) / mullions;
      if (horizontal) box(root, 0.05, header - sill, WALL_T * 0.7, frameMat, at, sill + (header - sill) / 2, fixed, false);
      else box(root, WALL_T * 0.7, header - sill, 0.05, frameMat, fixed, sill + (header - sill) / 2, at, false);
    }
  };

  const markWall = (mesh: THREE.Mesh) => {
    mesh.userData.layoutWall = true;
    return mesh;
  };

  for (const w of WALLS) {
    const gaps = [...(w.gaps ?? [])].sort((a, b) => a[0] - b[0]);
    const segs: [number, number][] = [];
    let cursor = w.from;
    for (const [c, width] of gaps) {
      segs.push([cursor, c - width / 2]);
      cursor = c + width / 2;
    }
    segs.push([cursor, w.to]);
    for (const [a, b] of segs) {
      const len = b - a;
      if (len < 0.05) continue;
      const mid = (a + b) / 2;
      if (w.axis === "x") {
        markWall(box(root, len + WALL_T, WALL_H, WALL_T, C.wall, mid, WALL_H / 2, w.at));
        markWall(box(root, len + WALL_T, 0.05, WALL_T + 0.05, C.cap, mid, WALL_H + 0.025, w.at, false));
        if (w.glass) markWall(box(root, len, 0.95, 0.04, glass, mid, WALL_H + 0.525, w.at, false));
      } else {
        markWall(box(root, WALL_T, WALL_H, len + WALL_T, C.wall, w.at, WALL_H / 2, mid));
        markWall(box(root, WALL_T + 0.05, 0.05, len + WALL_T, C.cap, w.at, WALL_H + 0.025, mid, false));
      }
    }
  }

  /* ---------- furniture ---------- */

  // CEO office
  cyl(root, 2.0, 2.0, 0.016, 0xdcc9a8, CEO_TABLE[0], 0.03, CEO_TABLE[1], false, 48);
  roomDesks("ceo", 1.9, C.woodDark);
  box(root, 0.42, 1.5, 3.4, C.woodDark, -19.6, 0.75, -9.4);
  [C.mint, C.gold, C.lake, C.clay, C.white].forEach((color, i) =>
    box(root, 0.06, 0.34, 0.5, color, -19.37, 0.5 + (i % 3) * 0.42, -10.6 + i * 0.6, false),
  );
  // C-level offices
  roomDesks("csuite", 1.6);
  box(root, 2.2, 0.8, 0.42, C.white, -9.4, 0.4, -5.5);

  // Management offices
  roomDesks("mgmt", 1.5);
  box(root, 0.42, 0.9, 2.2, C.white, 9.6, 0.45, -7.2);

  // Scrum room
  cyl(root, 1.5, 1.5, 0.016, C.mintSoft, SCRUM_CENTER[0], 0.03, SCRUM_CENTER[1], false, 48);
  box(root, 4.8, 1.6, 0.08, C.ink, 15, 1.4, -12.82);
  box(root, 4.6, 1.4, 0.04, C.white, 15, 1.4, -12.77, false);
  box(root, 0.08, 0.6, 0.08, C.ink, 13, 0.3, -12.82, false);
  box(root, 0.08, 0.6, 0.08, C.ink, 17, 0.3, -12.82, false);
  const notes = [C.sun, C.mint, C.lake, C.clay, C.mint, C.sun, C.lake, C.mint, C.mint];
  notes.forEach((color, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    box(root, 0.36, 0.28, 0.02, color, 13.6 + col * 1.4 + (row % 2) * 0.2, 1.82 - row * 0.4, -12.74, false);
  });
  // The Scrum room starts with no workstations; any added on /floorplan appear here.
  roomDesks("scrum", 1.5);

  // Employee offices
  roomDesks("employees", 1.5);
  box(root, 0.5, 0.95, 1.7, C.white, -19.5, 0.475, 3.6);

  // Receptionist workstation follows the concierge's saved desk marker.
  const concierge = opts.agents.find((agent) => agent.tier === "concierge");
  const receptionDesk = new THREE.Group();
  receptionDesk.position.set(4.3, 0, 3.6);
  root.add(receptionDesk);
  if (concierge) agentDeskGroups.set(concierge.id, receptionDesk);
  box(receptionDesk, 2.8, 1.0, 0.7, C.white, 0, 0.5, 1.0);
  box(receptionDesk, 3.0, 0.06, 0.86, C.wood, 0, 1.03, 1.0);
  box(receptionDesk, 2.82, 0.16, 0.04, C.mint, 0, 0.62, 1.37, false);
  cyl(root, 0.44, 0.44, 0.02, C.mintSoft, 4.3, 0.022, 3.6, false, 36);
  box(root, 2.5, 1.9, 0.14, C.ink, 4.5, 0.95, -1.74);
  const lobbySign = textPlane("RADOF-Ai", 2.3, 0.7, "#16332a", "#82ddb8");
  lobbySign.position.set(4.5, 1.3, -1.66);
  root.add(lobbySign);
  box(root, 2.2, 0.016, 1.2, C.ink, 2, 0.03, 8.1, false);
  box(root, 0.22, 2.4, 0.22, C.white, 0.72, 1.2, 9);
  box(root, 0.22, 2.4, 0.22, C.white, 3.28, 1.2, 9);
  box(root, 2.9, 0.18, 0.3, C.mint, 2, 2.47, 9);

  // Security workstation, positioned beside the public entrance.
  const security = opts.agents.find((agent) => agent.tier === "security");
  const securityDesk = new THREE.Group();
  securityDesk.position.set(3.9, 0, 10.7);
  root.add(securityDesk);
  if (security) agentDeskGroups.set(security.id, securityDesk);
  box(securityDesk, 0.7, 1.05, 0.5, C.navy, 1.1, 0.525, 0);
  box(securityDesk, 0.82, 0.05, 0.62, C.white, 1.1, 1.07, 0, false);

  // Street sign

  box(root, 3.2, 1.0, 0.3, C.ink, -3.4, 0.3, 11.4);
  const streetSign = textPlane("RADOF-Ai", 3.0, 0.8, "#16332a", "#ffffff");
  streetSign.position.set(-3.4, 0.34, 11.56);
  root.add(streetSign);

  // Cafeteria
  for (const [x, z] of DINING_TABLES.cafeteria) {
    roundTable(root, x, z, 0.6);
    cyl(root, 0.06, 0.05, 0.1, C.mint, x + 0.2, 0.82, z + 0.12, false, 12);
    cyl(root, 0.06, 0.05, 0.1, C.white, x - 0.18, 0.82, z - 0.2, false, 12);
  }
  box(root, 1.3, 0.95, 2.2, C.white, 12.15, 0.475, 7.6);
  box(root, 1.4, 0.05, 2.3, C.wood, 12.15, 0.975, 7.6, false);
  box(root, 0.5, 0.55, 0.5, C.dark, 12.3, 1.27, 8.2);
  cyl(root, 0.07, 0.06, 0.12, C.mint, 12.1, 1.06, 7.2, false, 12);
  cyl(root, 0.07, 0.06, 0.12, C.white, 12.3, 1.06, 7.0, false, 12);
  box(root, 0.9, 1.8, 0.7, C.ink, 6.75, 0.9, 8.3);
  const cooler = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 1.3), glow(0x9fe8cc, 0.7));
  cooler.position.set(6.75, 1.0, 7.94);
  cooler.rotation.y = Math.PI;
  root.add(cooler);
  // Restaurant
  for (const [x, z] of DINING_TABLES.restaurant) {
    box(root, 1.0, 0.05, 1.0, 0xfffaf2, x, 0.74, z);
    box(root, 1.04, 0.2, 1.04, 0xf7ecdd, x, 0.63, z, false);
    cyl(root, 0.07, 0.07, 0.56, C.woodDark, x, 0.28, z, false, 10);
    cyl(root, 0.045, 0.045, 0.13, glow(0xffc46b, 1.2), x, 0.84, z, false, 10);
  }
  box(root, 5.4, 1.0, 0.8, C.ink, 16.5, 0.5, 8.3);
  box(root, 5.5, 0.05, 0.9, C.woodDark, 16.5, 1.03, 8.3, false);
  cyl(root, 0.2, 0.2, 0.22, 0xcfd9d4, 15.2, 1.17, 8.3, true, 16);
  cyl(root, 0.26, 0.26, 0.16, 0xcfd9d4, 17.6, 1.14, 8.3, true, 16);
  // Smoking patio
  for (const [x, z] of [[7.3, 9.8], [14.7, 9.8], [7.3, 14.3], [14.7, 14.3]]) {
    box(root, 0.14, 2.3, 0.14, C.woodDark, x, 1.15, z);
  }
  box(root, 7.6, 0.1, 0.14, C.woodDark, 11, 2.3, 9.8);
  box(root, 7.6, 0.1, 0.14, C.woodDark, 11, 2.3, 14.3);
  for (let i = 0; i < 7; i++) box(root, 0.08, 0.06, 4.8, C.wood, 7.9 + i * 1.03, 2.38, 12.05);
  box(root, 3.2, 0.1, 0.5, C.wood, 11.9, 0.42, 14.3);
  box(root, 3.2, 0.4, 0.08, C.wood, 11.9, 0.72, 14.52);
  box(root, 0.1, 0.42, 0.44, C.woodDark, 10.5, 0.21, 14.3, false);
  box(root, 0.1, 0.42, 0.44, C.woodDark, 13.3, 0.21, 14.3, false);
  cyl(root, 0.2, 0.17, 0.7, 0x55635c, SMOKE_BIN[0], 0.35, SMOKE_BIN[1], true, 16);
  cyl(root, 0.19, 0.19, 0.03, 0xd8d2c4, SMOKE_BIN[0], 0.71, SMOKE_BIN[1], false, 16);
  // Enclosed site perimeter: low metal fencing, a pedestrian gate, and a wide vehicle gate.
  const fenceColor = 0x536f61;
  const fenceY = 0.82;
  const post = (x: number, z: number, h = 1.55) => box(root, 0.13, h, 0.13, fenceColor, x, h / 2, z);
  const fenceX = (x0: number, x1: number, z: number) => {
    if (x1 <= x0) return;
    for (let x = x0; x <= x1 + 0.01; x += 2.4) post(x, z);
    box(root, x1 - x0, 0.07, 0.07, fenceColor, (x0 + x1) / 2, fenceY, z, false);
    box(root, x1 - x0, 0.07, 0.07, fenceColor, (x0 + x1) / 2, 0.34, z, false);
  };
  const fenceZ = (z0: number, z1: number, x: number) => {
    if (z1 <= z0) return;
    for (let z = z0; z <= z1 + 0.01; z += 2.4) post(x, z);
    box(root, 0.07, 0.07, z1 - z0, fenceColor, x, fenceY, (z0 + z1) / 2, false);
    box(root, 0.07, 0.07, z1 - z0, fenceColor, x, 0.34, (z0 + z1) / 2, false);
  };
  const site = { left: -29, right: 29, top: -22, bottom: 21 };
  fenceX(site.left, site.right, site.top);
  fenceZ(site.top, site.bottom, site.left);
  fenceZ(site.top, site.bottom, site.right);
  fenceX(site.left, -4.2, site.bottom);
  fenceX(4.2, site.right, site.bottom);
  // Vehicle gate opening (the front driveway also reads clearly in the plan).
  post(-4.2, site.bottom, 2.05); post(4.2, site.bottom, 2.05);
  box(root, 0.11, 1.25, 3.85, 0x81998b, -2.2, 0.7, site.bottom, false);
  box(root, 0.11, 1.25, 3.85, 0x81998b, 2.2, 0.7, site.bottom, false);
  for (const z of [-13, -9, -5, -1, 3, 7]) {
    const x0 = 21.3;
    const x1 = 28.2;
    const center = (x0 + x1) / 2;
    box(root, x1 - x0, 0.035, 2.55, 0x8c9690, center, 0.012, z, false);
    for (const x of [x0, x0 + 1.75, x0 + 3.5, x0 + 5.25, x1]) {
      box(root, 0.08, 0.045, 2.4, 0xf3f1df, x, 0.04, z, false);
    }
    box(root, 0.28, 0.08, 0.08, 0xd8b45a, x0 + 0.22, 0.08, z - 1.27, false);
    box(root, 0.28, 0.08, 0.08, 0xd8b45a, x1 - 0.22, 0.08, z - 1.27, false);
  }
  box(root, 6.2, 0.035, 3.2, 0x9b9481, 0, 0.012, 19, false);
  box(root, 4.7, 0.045, 0.12, fenceColor, 0, 0.72, 17.5, false);
  const entranceSign = textPlane("RADOF AI · OFFICE GROUNDS", 8.5, 0.9, "#f4f1e7", "#29453a");
  entranceSign.position.set(0, 2.05, 20.35);
  entranceSign.rotation.x = -0.2;
  root.add(entranceSign);

  /* ---------- persisted room transforms + user-placed furniture ---------- */

  if (hasRoomEdits) {
    const roomGroups = new Map<EditableRoomKey, THREE.Group>();
    for (const key of EDITABLE_ROOMS) {
      const rect = ROOMS[key].rect!;
      const target = layout.rooms[key];
      const sx = target.width / (rect[2] - rect[0]);
      const sz = target.depth / (rect[3] - rect[1]);
      const group = new THREE.Group();
      group.position.set(target.x - sx * ((rect[0] + rect[2]) / 2), 0, target.z - sz * ((rect[1] + rect[3]) / 2));
      group.scale.set(sx, 1, sz);
      root.add(group);
      roomGroups.set(key, group);
    }
    const roomGroupSet = new Set(roomGroups.values());
    for (const child of [...root.children]) {
      if (child === ground || child.userData.layoutIgnore || child.userData.layoutWall || roomGroupSet.has(child as THREE.Group)) continue;
      let key = typeof child.userData.layoutRoom === "string" && EDITABLE_ROOMS.includes(child.userData.layoutRoom as EditableRoomKey)
        ? child.userData.layoutRoom as EditableRoomKey
        : null;
      if (!key) {
        const x = child.position.x;
        const z = child.position.z;
        const candidates = EDITABLE_ROOMS.flatMap((candidate) => {
          const rect = ROOMS[candidate].rect!;
          if (x < rect[0] - 0.25 || x > rect[2] + 0.25 || z < rect[1] - 0.25 || z > rect[3] + 0.25) return [];
          const cx = (rect[0] + rect[2]) / 2;
          const cz = (rect[1] + rect[3]) / 2;
          return [{ key: candidate, d: Math.hypot((x - cx) / (rect[2] - rect[0]), (z - cz) / (rect[3] - rect[1])) }];
        }).sort((a, b) => a.d - b.d);
        key = candidates[0]?.key ?? null;
      }
      if (!key) continue;
      root.remove(child);
      roomGroups.get(key)!.add(child);
    }

    // Replace fixed partition lines with room boundaries matching the edited rectangles.
    for (const child of root.children) if (child.userData.layoutWall) child.visible = false;
    for (const key of EDITABLE_ROOMS) {
      const r = layout.rooms[key];
      const left = r.x - r.width / 2;
      const right = r.x + r.width / 2;
      const top = r.z - r.depth / 2;
      const bottom = r.z + r.depth / 2;
      const doorGap = Math.min(1.8, r.width * 0.3);
      const doorX = r.x + r.doorOffset * r.width;
      const doorZ = ["employees", "lobby", "cafeteria", "restaurant"].includes(key) ? top : bottom;
      const edgeY = 0.53;
      const kinds = normalizeWalls(layout.wallKinds?.[key]);
      for (const [side, edgeZ] of [["north", top], ["south", bottom]] as const) {
        const gaps: [number, number][] = [];
        if (edgeZ === doorZ) gaps.push([doorX - doorGap / 2, doorX + doorGap / 2]);
        if (key === "lobby" && edgeZ === bottom) gaps.push([2 - 1.3, 2 + 1.3]);
        if (key === "cafeteria" && edgeZ === bottom && 9.5 >= left && 9.5 <= right) gaps.push([9.5 - 0.95, 9.5 + 0.95]);
        gaps.sort((a, b) => a[0] - b[0]);
        let cursor = left;
        for (const [gapStart, gapEnd] of gaps) {
          const start = Math.max(left, gapStart);
          const end = Math.min(right, gapEnd);
          wallSpan(true, cursor, start, edgeZ, kinds[side], edgeY);
          cursor = Math.max(cursor, end);
        }
        wallSpan(true, cursor, right, edgeZ, kinds[side], edgeY);
      }
      wallSpan(false, top, bottom, left, kinds.west, edgeY);
      wallSpan(false, top, bottom, right, kinds.east, edgeY);
    }
  }

  // User-added rooms are standalone spaces with a visible floor, walls, and a doorway.
  for (const room of layout.customRooms ?? []) {
    const left = room.x - room.width / 2;
    const right = room.x + room.width / 2;
    const top = room.z - room.depth / 2;
    const bottom = room.z + room.depth / 2;
    box(root, room.width, 0.025, room.depth, 0xdce8e2, room.x, 0.018, room.z, false);
    const wallY = 0.52;
    const halfGap = Math.min(0.9, (room.doorSide === "east" || room.doorSide === "west" ? room.depth : room.width) * 0.15);
    const center = room.doorSide === "east" || room.doorSide === "west" ? room.z + room.doorOffset * room.depth : room.x + room.doorOffset * room.width;
    const kinds = normalizeWalls(room.walls);
    const horizontal = (z: number, door: boolean, kind: WallKind) => {
      const cuts: [number, number][] = door ? [[center - halfGap, center + halfGap]] : [];
      let cursor = left;
      for (const [a, b] of cuts) {
        wallSpan(true, cursor, Math.max(cursor, a), z, kind, wallY);
        cursor = b;
      }
      wallSpan(true, cursor, right, z, kind, wallY);
    };
    const vertical = (x: number, door: boolean, kind: WallKind) => {
      const cuts: [number, number][] = door ? [[center - halfGap, center + halfGap]] : [];
      let cursor = top;
      for (const [a, b] of cuts) {
        wallSpan(false, cursor, Math.max(cursor, a), x, kind, wallY);
        cursor = b;
      }
      wallSpan(false, cursor, bottom, x, kind, wallY);
    };
    horizontal(top, room.doorSide === "north", kinds.north);
    horizontal(bottom, room.doorSide === "south", kinds.south);
    vertical(left, room.doorSide === "west", kinds.west);
    vertical(right, room.doorSide === "east", kinds.east);
    const sign = textPlane(room.name.slice(0, 24), Math.min(4.5, room.width * 0.7), 0.6, "#f8fcfa", "#17392d");
    sign.position.set(room.x, 1.35, room.z);
    sign.rotation.x = -Math.PI / 2;
    root.add(sign);
  }
  for (const room of layout.customRooms ?? []) {
    roomDesks(room.id, 1.5);
  }

  for (const [id, placement] of Object.entries(layout.desks)) {
    const deskGroup = agentDeskGroups.get(Number(id));
    if (!deskGroup) continue;
    root.attach(deskGroup);
    deskGroup.position.set(placement.x, 0, placement.z);
    deskGroup.rotation.y = (placement.rotation * Math.PI) / 180;
    deskGroup.scale.set(1, 1, 1);
  }

  const dashboardBars: THREE.Mesh[] = [];
  /** Invisible click targets over each dashboard screen; only filled when the host navigates. */
  const screenHits: THREE.Mesh[] = [];
  for (const item of layout.objects) {
    const room = layout.rooms[item.room as EditableRoomKey] ?? layout.customRooms.find((entry) => entry.id === item.room);
    if (!room) continue;
    const x = room.x + item.x * room.width;
    const z = room.z + item.z * room.depth;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = (item.rotation * Math.PI) / 180;
    root.add(g);
    const itemBox = (w: number, h: number, d: number, color: number, px: number, py: number, pz: number) => box(g, w, h, d, color, px, py, pz);
    const itemCyl = (radius: number, h: number, color: number, px: number, py: number, pz: number) => cyl(g, radius, radius, h, color, px, py, pz, false, 18);

    if (item.type === "large_tv") {
      itemBox(3.2, 1.9, 0.16, C.dark, 0, 2.0, 0);
      itemBox(2.92, 1.62, 0.025, 0x193c33, 0, 2.02, 0.095);
      itemBox(0.12, 0.82, 0.12, C.ink, 0, 0.48, 0);
      itemBox(0.9, 0.08, 0.56, C.woodDark, 0, 0.08, 0);
      for (let i = 0; i < 5; i++) {
        const bar = itemBox(0.24, 0.32 + i * 0.08, 0.025, [C.mint, C.lake, C.sun, C.clay, C.mint][i], -1.04 + i * 0.42, 1.62, 0.125);
        bar.userData.dashboardIndex = i;
        dashboardBars.push(bar);
      }
      itemBox(1.22, 0.06, 0.025, C.white, 0.72, 2.48, 0.125);
      itemBox(1.02, 0.045, 0.025, C.mintSoft, 0.82, 2.25, 0.125);
      if (opts.onPickScreen) {
        const hit = createScreenHitMesh(objectScreenHref(item), pickMat);
        g.add(hit);
        screenHits.push(hit);
      }
    } else if (item.type === "round_table") {
      itemCyl(0.85, 0.12, C.wood, 0, 0.76, 0);
      itemCyl(0.1, 0.72, C.woodDark, 0, 0.36, 0);
    } else if (item.type === "rectangular_table" || item.type === "conference_table") {
      const width = item.type === "conference_table" ? 3.0 : 1.6;
      const depth = item.type === "conference_table" ? 1.35 : 0.9;
      itemBox(width, 0.12, depth, C.wood, 0, 0.76, 0);
      for (const [dx, dz] of [[-width / 2 + 0.12, -depth / 2 + 0.12], [width / 2 - 0.12, -depth / 2 + 0.12], [-width / 2 + 0.12, depth / 2 - 0.12], [width / 2 - 0.12, depth / 2 - 0.12]]) itemBox(0.1, 0.72, 0.1, C.woodDark, dx, 0.36, dz);
    } else if (item.type === "chair") {
      itemBox(0.66, 0.14, 0.66, C.teal, 0, 0.52, 0);
      itemBox(0.66, 0.66, 0.14, C.teal, 0, 0.88, -0.26);
      for (const dx of [-0.24, 0.24]) for (const dz of [-0.23, 0.23]) itemBox(0.07, 0.48, 0.07, C.dark, dx, 0.24, dz);
    } else if (item.type === "laptop") {
      itemBox(0.9, 0.05, 0.65, C.dark, 0, 0.46, 0.12);
      itemBox(0.84, 0.55, 0.06, C.navy, 0, 0.75, -0.18);
      itemBox(0.72, 0.42, 0.02, C.mint, 0, 0.76, -0.14);
    } else if (item.type === "computer") {
      itemBox(1.05, 0.06, 0.58, C.wood, 0, 0.58, 0.18);
      itemBox(0.9, 0.72, 0.08, C.dark, 0, 1.12, -0.1);
      itemBox(0.78, 0.58, 0.025, C.mint, 0, 1.13, -0.05);
      itemBox(0.42, 0.34, 0.44, C.navy, -0.58, 0.28, -0.06);
    }
  }

  for (const decoration of layout.decorations ?? []) {
    const group = new THREE.Group();
    group.position.set(decoration.x, 0, decoration.z);
    group.rotation.y = (decoration.rotation * Math.PI) / 180;
    group.scale.setScalar(decoration.scale);
    group.userData.layoutIgnore = true;
    root.add(group);
    if (decoration.type === "plant") plant(group);
    else if (decoration.type === "tree") tree(group);
    else if (decoration.type === "planter") planter(group);
    else if (decoration.type === "sofa") sofa(group);
    else roundTable(group);
  }

  /* ---------- labels ---------- */

  const labels = document.createElement("div");
  labels.className = "office-labels";
  labels.dataset.compact = "0";
  host.appendChild(labels);

  /**
   * Hint shown over a dashboard screen while the pointer is on it. It is decorative and never
   * takes the click itself (the room panel carries the keyboard-reachable button), so it is
   * hidden from assistive technology and from pointer events.
   */
  const screenHint = opts.onPickScreen ? document.createElement("div") : null;
  if (screenHint) {
    screenHint.className = "office-screen-hint";
    screenHint.setAttribute("aria-hidden", "true");
    screenHint.style.display = "none";
    labels.appendChild(screenHint);
  }

  const markers = ROOM_MARKERS.map((baseRoom) => {
    const room = EDITABLE_ROOMS.includes(baseRoom.key as EditableRoomKey) && baseRoom.marker
      ? { ...baseRoom, marker: transformPoint(baseRoom.key, baseRoom.marker[0], baseRoom.marker[1]), rect: (() => { const r = layout.rooms[baseRoom.key as EditableRoomKey]; return [r.x - r.width / 2, r.z - r.depth / 2, r.x + r.width / 2, r.z + r.depth / 2] as [number, number, number, number]; })() }
      : baseRoom;
    const el = document.createElement("button");
    el.type = "button";
    el.className = "office-marker";
    el.setAttribute("aria-label", `${room.name}: show details`);
    const full = document.createElement("span");
    full.className = "full";
    full.textContent = room.name;
    const short = document.createElement("span");
    short.className = "short";
    short.textContent = room.short;
    el.append(full, short);
    el.addEventListener("click", () => opts.onPickRoom(room.key));
    labels.appendChild(el);
    return { el, room };
  });

  /** User-added rooms are not in the fixed plan, so they get their own pickable marker. */
  const areaMarkers = (layout.customRooms ?? []).map((room) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "office-marker";
    el.setAttribute("aria-label", `${room.name}: show details`);
    const full = document.createElement("span");
    full.className = "full";
    full.textContent = room.name;
    const short = document.createElement("span");
    short.className = "short";
    short.textContent = room.name.slice(0, 6);
    el.append(full, short);
    el.addEventListener("click", () => (opts.onPickArea ?? opts.onPickRoom)(room.id));
    labels.appendChild(el);
    return { el, id: room.id, x: room.x, z: room.z };
  });

  /* ---------- bots ---------- */

  const ranks = buildRanks(opts.agents);
  const hitMeshes: THREE.Mesh[] = [];
  const botGlbPool = createBotGlbPool();
  const enableMicroSim = opts.enableMicroSim ?? true;
  let chattingAgentId: number | null = opts.chattingAgentId ?? null;
  let modelOverrides: BotModelMap | undefined = opts.modelOverrides;
  let disposed = false;

  function loadBotModel(b: Bot) {
    const override = modelOverrides?.get(b.agent.id);
    const nextUrl = resolveBotGlbUrl(b.agent, override?.url);
    const isCustom = Boolean(override);
    if (b.glbUrl === nextUrl && (b.glbInstance || b.glbLoadingUrl === nextUrl)) return;
    b.glbUrl = nextUrl;
    b.glbLoadingUrl = nextUrl;
    const token = ++b.glbRequestToken;

    if (b.glbInstance) {
      b.inner.remove(b.glbInstance.root);
      b.glbInstance.disposeInstance();
      b.glbInstance = null;
      b.fallback.visible = true;
    }

    const colors = resolveBotOutfitColors(b.agent, opts.dressCodeStyle);
    void botGlbPool
      .instantiate({
        url: nextUrl,
        isCustom,
        agent: b.agent,
        colors,
        phase: b.phase,
      })
      .then((instance) => {
        if (disposed || token !== b.glbRequestToken) {
          instance.disposeInstance();
          return;
        }
        b.glbLoadingUrl = null;
        b.glbInstance = instance;
        b.fallback.visible = false;
        b.inner.position.set(0, 0, 0);
        b.inner.rotation.set(0, 0, 0);
        b.inner.add(instance.root);
      })
      .catch((err) => {
        if (!disposed && token === b.glbRequestToken) {
          b.glbLoadingUrl = null;
          console.warn(`Using procedural fallback for ${b.agent.name}`, err);
          b.fallback.visible = true;
        }
      });
  }

  function makeBot(a: TourAgentDTO, index: number): Bot {
    const group = new THREE.Group();
    const inner = new THREE.Group();
    group.add(inner);

    const fallback = new THREE.Group();
    inner.add(fallback);
    buildHumanAvatar(fallback, a, opts.dressCodeStyle, box);

    const ringMat = new THREE.MeshBasicMaterial({ color: RING.work, transparent: true, opacity: 0.95, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 36), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.045;
    group.add(ring);

    const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.8, 10), pickMat);
    hit.position.y = 0.9;
    hit.userData.agentId = a.id;
    group.add(hit);
    hitMeshes.push(hit);

    root.add(group);

    const cta = a.tier === "security" || a.tier === "concierge";
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "office-tag";
    tag.dataset.cta = cta ? "1" : "0";
    tag.style.display = "none";
    const nameEl = document.createElement("strong");
    nameEl.textContent = a.tier === "security" ? `${a.name} · Security` : a.tier === "concierge" ? `${a.name} · Concierge` : a.name;
    const statusEl = document.createElement("span");
    statusEl.textContent = a.tier === "security" ? "Check in here" : a.tier === "concierge" ? "Ask me anything" : "";
    statusEl.className = "long";
    tag.append(nameEl, statusEl);
    if (cta) {
      const mini = document.createElement("span");
      mini.className = "mini";
      mini.textContent = a.tier === "security" ? "Check in" : `Ask ${a.name}`;
      tag.append(mini);
    }
    tag.setAttribute(
      "aria-label",
      a.tier === "security" ? `Check in with ${a.name}, the security guard` : a.tier === "concierge" ? `Chat with ${a.name}, the concierge` : `${a.name}, ${a.title}`,
    );
    tag.addEventListener("click", () => opts.onPickAgent(a.id));
    labels.appendChild(tag);

    const bot: Bot = {
      agent: a,
      group,
      inner,
      fallback,
      glbInstance: null,
      glbUrl: "",
      glbLoadingUrl: null,
      glbRequestToken: 0,
      micro: null,
      ring,
      ringMat,
      screen: screens.get(`${a.room}:${a.deskIndex}`) ?? null,
      tag,
      statusEl,
      statusText: statusEl.textContent ?? "",
      cta,
      pos: [0, 0],
      node: [0, 0],
      path: [],
      destKey: "",
      journeyId: null,
      journeyIndex: 0,
      blockedDestKey: null,
      face: 0,
      heading: 0,
      restFace: 0,
      phase: index * 1.7,
    };
    loadBotModel(bot);
    return bot;
  }

  const bots = opts.agents.map(makeBot);
  const botById = new Map(bots.map((b) => [b.agent.id, b]));
  let liveWalkId: number | null = null;
  let liveWalkIndex = 0;
  const returnedWalkIds = new Set<number>();
  const tourGuest = opts.tour ? new THREE.Group() : null;
  const tourGuestInner = opts.tour ? new THREE.Group() : null;
  const tourGuestFallback = opts.tour ? new THREE.Group() : null;
  let tourGuestGlb: BotGlbInstance | null = null;
  let tourGuestRing: THREE.Mesh | null = null;
  const tourPosition: Pt = opts.tour
    ? [layout.rooms.lobby.x, layout.rooms.lobby.z + layout.rooms.lobby.depth / 2 - 0.8]
    : [0, 0];
  let tourYaw = Math.PI;
  let tourRoom: string | null = null;
  let tourDrag: { x: number; y: number } | null = null;
  if (tourGuest && tourGuestInner && tourGuestFallback) {
    const visitorAgent: Pick<
      TourAgentDTO,
      "id" | "gender" | "avatar" | "accent" | "isOwner" | "tier" | "shirtColor" | "hairColor"
    > = {
      id: 0,
      gender: "neutral",
      avatar: "reed",
      accent: "#456fce",
      shirtColor: "#456fce",
      hairColor: "#2d1b10",
      isOwner: false,
      tier: "employee",
    };
    buildHumanAvatar(tourGuestFallback, visitorAgent, opts.dressCodeStyle, box);
    tourGuestInner.add(tourGuestFallback);
    tourGuest.add(tourGuestInner);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x456fce,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    tourGuestRing = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 36), ringMat);
    tourGuestRing.rotation.x = -Math.PI / 2;
    tourGuestRing.position.y = 0.045;
    tourGuest.add(tourGuestRing);

    tourGuest.position.set(tourPosition[0], 0, tourPosition[1]);
    root.add(tourGuest);

    const visitorColors = resolveBotOutfitColors(visitorAgent, opts.dressCodeStyle);
    void botGlbPool
      .instantiate({
        url: DEFAULT_BOT_GLB_URL,
        isCustom: false,
        agent: visitorAgent,
        colors: visitorColors,
        phase: 0.5,
      })
      .then((instance) => {
        if (disposed) {
          instance.disposeInstance();
          return;
        }
        tourGuestGlb = instance;
        tourGuestFallback.visible = false;
        tourGuestInner.position.set(0, 0, 0);
        tourGuestInner.rotation.set(0, 0, 0);
        tourGuestInner.add(instance.root);
      })
      .catch((err) => {
        if (!disposed) {
          console.warn("Using procedural fallback for tour visitor", err);
          tourGuestFallback.visible = true;
        }
      });
  }

  /* ---------- employee workstation mode ---------- */
  const workstation = opts.workstation ?? null;
  const workAgent = workstation ? opts.agents.find((agent) => agent.id === workstation.agentId) ?? null : null;
  const workSpot = workAgent ? (slotSeat(layout, workAgent.room, workAgent.deskIndex) ?? wrapSeat(workAgent)) : null;
  const employeeGuest = workSpot && workstation ? new THREE.Group() : null;
  let employeeGuestInner: THREE.Group | null = null;
  if (employeeGuest && workstation) {
    const inner = new THREE.Group();
    employeeGuestInner = inner;
    buildHumanAvatar(
      inner,
      {
        id: -1,
        gender: workstation.employee.gender,
        avatar: "reed",
        accent: workstation.employee.accent,
        shirtColor: workstation.employee.shirtColor,
        hairColor: workstation.employee.hairColor,
        isOwner: false,
        tier: "employee",
      },
      opts.dressCodeStyle,
      box,
    );
    employeeGuest.add(inner);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.5, 36),
      new THREE.MeshBasicMaterial({ color: 0x2bb583, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.045;
    employeeGuest.add(ring);
    employeeGuest.position.set(workSpot!.x, 0, workSpot!.z);
    employeeGuest.rotation.y = workSpot!.face;
    root.add(employeeGuest);
  }

  /* ---------- employee walk mode ---------- */
  const walker = walkCfg && workSpot && employeeGuest
    ? { pos: [workSpot.x, workSpot.z] as Pt, yaw: workSpot.face, drag: null as { x: number; y: number } | null, moving: false }
    : null;
  const firstNameOf = (full: string) => full.trim().split(/\s+/)[0] ?? full;

  /* ---------- remote co-presence (other signed-in employees) ---------- */
  interface RemoteVisual {
    group: THREE.Group;
    inner: THREE.Group;
    label: HTMLSpanElement;
    key: number;
    target: { x: number; z: number; yaw: number; moving: boolean };
  }
  const remoteVisuals = new Map<number, RemoteVisual>();
  const presenceBotTargets = new Map<number, { x: number; z: number; yaw: number; label: string }>();

  function syncRemotePresences(list: RemotePresence[]) {
    const seen = new Set<number>();
    presenceBotTargets.clear();
    for (const p of list) {
      seen.add(p.key);
      if (p.botId) presenceBotTargets.set(p.botId, { x: p.botX, z: p.botZ, yaw: p.botYaw, label: firstNameOf(p.fullName) });
      const existing = remoteVisuals.get(p.key);
      if (existing) {
        existing.target = { x: p.x, z: p.z, yaw: p.yaw, moving: p.moving };
        continue;
      }
      const group = new THREE.Group();
      const inner = new THREE.Group();
      buildHumanAvatar(
        inner,
        { id: -p.key, gender: p.gender, avatar: "reed", accent: p.accent, shirtColor: p.shirtColor, hairColor: p.hairColor, isOwner: false, tier: "employee" },
        opts.dressCodeStyle,
        box,
      );
      group.add(inner);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.5, 36),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.9, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.045;
      group.add(ring);
      group.position.set(p.x, 0, p.z);
      group.rotation.y = p.yaw;
      root.add(group);
      const label = document.createElement("span");
      label.className = "office-tag office-tag--remote";
      label.setAttribute("aria-hidden", "true");
      const nameEl = document.createElement("strong");
      nameEl.textContent = p.fullName;
      const deptEl = document.createElement("span");
      deptEl.textContent = p.department || "Employee";
      label.append(nameEl, deptEl);
      labels.appendChild(label);
      remoteVisuals.set(p.key, { group, inner, label, key: p.key, target: { x: p.x, z: p.z, yaw: p.yaw, moving: p.moving } });
    }
    for (const [key, visual] of [...remoteVisuals]) {
      if (seen.has(key)) continue;
      root.remove(visual.group);
      visual.label.remove();
      visual.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[];
        for (const m of Array.isArray(material) ? material : [material]) m.dispose();
      });
      remoteVisuals.delete(key);
    }
  }

  function updateRemotePresences(dt: number, t: number) {
    for (const visual of remoteVisuals.values()) {
      const k = 1 - Math.exp(-dt * 6);
      const g = visual.group;
      g.position.x += (visual.target.x - g.position.x) * k;
      g.position.z += (visual.target.z - g.position.z) * k;
      const dyaw = Math.atan2(Math.sin(visual.target.yaw - g.rotation.y), Math.cos(visual.target.yaw - g.rotation.y));
      g.rotation.y += dyaw * k;
      const gap = Math.hypot(visual.target.x - g.position.x, visual.target.z - g.position.z);
      const moving = visual.target.moving || gap > 0.05;
      if (!reduced) {
        if (moving) {
          visual.inner.position.y = Math.abs(Math.sin(t * 9 + visual.key)) * 0.07;
          visual.inner.rotation.z = Math.sin(t * 9 + visual.key) * 0.05;
        } else {
          visual.inner.position.y = 0.012 + Math.sin(t * 2 + visual.key) * 0.012;
          visual.inner.rotation.z = 0;
        }
      }
      place(visual.label, g.position.x, 2.12, g.position.z, "above");
    }
  }

  const tourRoomAt = (x: number, z: number) => {
    const fixed = EDITABLE_ROOMS.find((key) => {
      const room = layout.rooms[key];
      return x >= room.x - room.width / 2 && x <= room.x + room.width / 2 &&
        z >= room.z - room.depth / 2 && z <= room.z + room.depth / 2;
    });
    if (fixed) return fixed;
    const custom = layout.customRooms.find((room) =>
      x >= room.x - room.width / 2 && x <= room.x + room.width / 2 &&
      z >= room.z - room.depth / 2 && z <= room.z + room.depth / 2,
    );
    if (custom) return custom.id;
    if (x >= 10 && x <= 14 && z >= 10.3 && z <= 15) return "smoking";
    if (x >= 0.3 && x <= 4 && z >= 9 && z <= 12.5) return "gate";
    return null;
  };

  const setTourKey = (key: string, pressed: boolean) => {
    if (!opts.tour) return;
    const input = opts.tour.inputRef.current;
    if (key === "w" || key === "arrowup" || key === "forward") input.forward = pressed;
    else if (key === "s" || key === "arrowdown" || key === "backward") input.backward = pressed;
    else if (key === "a" || key === "left") input.left = pressed;
    else if (key === "d" || key === "right") input.right = pressed;
    else if (key === "arrowleft" || key === "turnLeft") input.turnLeft = pressed;
    else if (key === "arrowright" || key === "turnRight") input.turnRight = pressed;
  };

  function updateTour(dt: number, t: number) {
    if (!opts.tour || !tourGuest) return;
    const input = opts.tour.inputRef.current;
    const turn = Number(input.turnRight) - Number(input.turnLeft);
    tourYaw -= turn * dt * 1.7;
    const forward = Number(input.forward) - Number(input.backward);
    const strafe = Number(input.right) - Number(input.left);
    const magnitude = Math.hypot(forward, strafe);
    const prevX = tourPosition[0];
    const prevZ = tourPosition[1];
    if (magnitude > 0) {
      const f = forward / magnitude;
      const s = strafe / magnitude;
      const dx = Math.sin(tourYaw) * f - Math.cos(tourYaw) * s;
      const dz = Math.cos(tourYaw) * f + Math.sin(tourYaw) * s;
      // Keep the route target above the router's short-distance cutoff at normal frame rates.
      const distance = Math.max(0.1, Math.min(0.24, 2.4 * dt));
      const destination: Pt = [tourPosition[0] + dx * distance, tourPosition[1] + dz * distance];
      destination[0] = Math.max(-22, Math.min(22, destination[0]));
      destination[1] = Math.max(-16, Math.min(22, destination[1]));
      const path = routeOffice(tourPosition, destination);
      let remaining = 2.4 * dt;
      for (const point of path) {
        const leg = Math.hypot(point[0] - tourPosition[0], point[1] - tourPosition[1]);
        if (leg < 1e-5) continue;
        const step = Math.min(remaining, leg);
        tourPosition[0] += ((point[0] - tourPosition[0]) / leg) * step;
        tourPosition[1] += ((point[1] - tourPosition[1]) / leg) * step;
        remaining -= step;
        if (remaining <= 1e-5) break;
      }
    }

    const tourMoving = magnitude > 0 && Math.hypot(tourPosition[0] - prevX, tourPosition[1] - prevZ) > 1e-4;
    const thirdPerson = input.view !== "first";
    if (tourGuestInner) tourGuestInner.visible = thirdPerson;
    if (tourGuestRing) {
      tourGuestRing.visible = thirdPerson;
      const ringMat = tourGuestRing.material as THREE.MeshBasicMaterial;
      ringMat.opacity = tourMoving ? 0.55 : 0.95;
    }

    if (tourGuestGlb) {
      if (tourGuestInner) {
        tourGuestInner.position.y = 0;
        tourGuestInner.rotation.z = 0;
      }
      const anim = tourMoving ? "Walk" : "Idle";
      const timeScale = computeAnimTimeScale({
        anim,
        simSpeed: 1,
        walkSpeed: tourMoving ? 2.4 : 0,
        reducedMotion: false,
      });
      tourGuestGlb.update(anim, dt, timeScale, reduced);
    } else if (tourGuestInner && !reduced) {
      if (tourMoving) {
        tourGuestInner.position.y = Math.abs(Math.sin(t * 9 + 0.5)) * 0.07;
        tourGuestInner.rotation.z = Math.sin(t * 9 + 0.5) * 0.05;
      } else {
        tourGuestInner.position.y = 0.012 + Math.sin(t * 2 + 0.5) * 0.012;
        tourGuestInner.rotation.z = 0;
      }
    }

    tourGuest.position.set(tourPosition[0], 0, tourPosition[1]);
    tourGuest.rotation.y = tourYaw;
    const roomId = tourRoomAt(tourPosition[0], tourPosition[1]);
    if (roomId !== tourRoom) {
      tourRoom = roomId;
      if (roomId) {
        const room = ROOMS[roomId];
        const custom = layout.customRooms.find((entry) => entry.id === roomId);
        const workstations = custom ? slotsFor(layout, custom.id).length : 0;
        const furnishings = custom ? layout.objects.filter((object) => object.room === custom.id).length : 0;
        const customDescription = custom
          ? `${custom.name} is a custom room in the office with ${workstations} workstation${workstations === 1 ? "" : "s"} and ${furnishings} furnishing${furnishings === 1 ? "" : "s"}.`
          : null;
        opts.tour.onRoomEnter({
          id: roomId,
          name: room?.name ?? custom?.name ?? "Office room",
          description: room?.blurb ?? customDescription ?? "This is part of the office.",
        });
      } else {
        opts.tour.onRoomEnter(null);
      }
    }
  }

  /* ---------- employee walk mode ---------- */
  function updateWalker(dt: number, t: number) {
    if (!walker || !walkCfg || !employeeGuest || !employeeGuestInner) return;
    const input = walkCfg.inputRef.current;
    const turn = Number(input.turnRight) - Number(input.turnLeft);
    walker.yaw -= turn * dt * 1.7;
    const forward = Number(input.forward) - Number(input.backward);
    const strafe = Number(input.right) - Number(input.left);
    const magnitude = Math.hypot(forward, strafe);
    const prevX = walker.pos[0];
    const prevZ = walker.pos[1];
    if (magnitude > 0) {
      const f = forward / magnitude;
      const s = strafe / magnitude;
      const dx = Math.sin(walker.yaw) * f - Math.cos(walker.yaw) * s;
      const dz = Math.cos(walker.yaw) * f + Math.sin(walker.yaw) * s;
      // Keep the route target above the router's short-distance cutoff at normal frame rates.
      const distance = Math.max(0.1, Math.min(0.24, 2.4 * dt));
      const destination: Pt = [walker.pos[0] + dx * distance, walker.pos[1] + dz * distance];
      destination[0] = Math.max(-22, Math.min(22, destination[0]));
      destination[1] = Math.max(-16, Math.min(22, destination[1]));
      const path = routeOffice(walker.pos, destination);
      let remaining = 2.4 * dt;
      for (const point of path) {
        const leg = Math.hypot(point[0] - walker.pos[0], point[1] - walker.pos[1]);
        if (leg < 1e-5) continue;
        const step = Math.min(remaining, leg);
        walker.pos[0] += ((point[0] - walker.pos[0]) / leg) * step;
        walker.pos[1] += ((point[1] - walker.pos[1]) / leg) * step;
        remaining -= step;
        if (remaining <= 1e-5) break;
      }
    }
    walker.moving = magnitude > 0 && Math.hypot(walker.pos[0] - prevX, walker.pos[1] - prevZ) > 1e-4;
    const thirdPerson = input.view !== "first";
    employeeGuestInner.visible = thirdPerson;
    if (!reduced) {
      if (walker.moving) {
        employeeGuestInner.position.y = Math.abs(Math.sin(t * 9 + 0.5)) * 0.07;
        employeeGuestInner.rotation.z = Math.sin(t * 9 + 0.5) * 0.05;
      } else {
        employeeGuestInner.position.y = 0.012 + Math.sin(t * 2 + 0.5) * 0.012;
        employeeGuestInner.rotation.z = 0;
      }
    }
    employeeGuest.position.set(walker.pos[0], 0, walker.pos[1]);
    employeeGuest.rotation.y = walker.yaw;
  }

  const liveWalkTarget = (walk: NonNullable<SimContext["liveWalk"]>, agentId: number, index: number): Pt => {
    const point = walk.waypoints[index] ?? walk.waypoints[walk.waypoints.length - 1];
    if (!point) return [0, 0];
    const participantIndex = walk.participantIds.indexOf(agentId);
    const offset = (participantIndex - (walk.participantIds.length - 1) / 2) * 0.52;
    if (index === 0) return walk.gatherAxis === "x" ? [point[0] + offset, point[1]] : [point[0], point[1] + offset];
    return [point[0], point[1] + offset];
  };

  /* ---------- camera + interaction ---------- */

  const size = { w: 1, h: 1 };
  // Wide canvases look at the building from the front; tall (phone) canvases look along its
  // long axis so the whole floor plan still fills the width.
  const LANDSCAPE_DIR = new THREE.Vector3(-0.22, 0.74, 0.64).normalize();
  const PORTRAIT_DIR = new THREE.Vector3(-0.66, 0.74, 0.07).normalize();
  const LANDSCAPE_TARGET = new THREE.Vector3(0, 0, 1);
  const PORTRAIT_TARGET = new THREE.Vector3(-3.5, 0, -0.5);
  const aspectOf = () => size.w / Math.max(size.h, 1);
  const homeDir = () => (aspectOf() < 1 ? PORTRAIT_DIR : LANDSCAPE_DIR);
  const homeTarget = () => (aspectOf() < 1 ? PORTRAIT_TARGET : LANDSCAPE_TARGET);
  const homeDistance = () => (aspectOf() < 1 ? Math.min(125, 64 / aspectOf()) : 54 * Math.max(1, 1.5 / aspectOf()));

  let fly: { target: THREE.Vector3; pos: THREE.Vector3 } | null = null;

  function flyTo(target: THREE.Vector3, dist: number, dir?: THREE.Vector3) {
    const d = (dir ?? camera.position.clone().sub(controls.target)).clone().normalize();
    if (d.y < 0.45) d.set(d.x, 0.6, d.z).normalize();
    const pos = target.clone().add(d.multiplyScalar(dist));
    if (reduced) {
      controls.target.copy(target);
      camera.position.copy(pos);
      fly = null;
    } else {
      fly = { target: target.clone(), pos };
    }
  }

  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    size.w = w;
    size.h = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  if (workSpot && !walker) {
    // Third person: behind the employee's shoulder, looking at the desk and the assistant beside it.
    const fx = Math.sin(workSpot.face);
    const fz = Math.cos(workSpot.face);
    camera.position.set(workSpot.x - fx * 2.4, 1.95, workSpot.z - fz * 2.4);
    controls.target.set(workSpot.x, 0.85, workSpot.z);
    controls.minDistance = 1.2;
    controls.maxDistance = 5.5;
    controls.minPolarAngle = 0.4;
    controls.maxPolarAngle = 1.35;
    controls.enablePan = false;
    const baseAz = Math.atan2(camera.position.x - workSpot.x, camera.position.z - workSpot.z);
    controls.minAzimuthAngle = baseAz - 1.25;
    controls.maxAzimuthAngle = baseAz + 1.25;
  } else if (walker) {
    // Behind the employee's shoulder, third-person by default; W/A/S/D drives from there.
    const fx = Math.sin(walker.yaw);
    const fz = Math.cos(walker.yaw);
    camera.position.set(workSpot!.x - fx * 7.5, 4.4, workSpot!.z - fz * 7.5);
    controls.target.set(workSpot!.x, 1.0, workSpot!.z);
    controls.enabled = false;
    renderer.domElement.tabIndex = 0;
    renderer.domElement.style.outline = "none";
  } else {
    controls.target.copy(homeTarget());
    camera.position.copy(homeTarget()).add(homeDir().clone().multiplyScalar(homeDistance()));
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);
  controls.addEventListener("start", () => {
    fly = null;
  });

  let selectedId: number | null = null;
  let hoverId: number | null = null;
  /** The dashboard screen the pointer is over, so the hint can be placed over it. */
  let hoverScreen: THREE.Object3D | null = null;
  let activeRoom: string | null = null;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pickAt(clientX: number, clientY: number): ScenePick | null {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return resolvePick(
      raycaster.intersectObjects(hitMeshes, false),
      screenHits.length ? raycaster.intersectObjects(screenHits, false) : [],
      (id) => Boolean(botById.get(id)?.group.visible),
    );
  }

  let down: { x: number; y: number } | null = null;
  const dragState = () => (walker ? walker.drag : tourDrag);
  const setDragState = (value: { x: number; y: number } | null) => {
    if (walker) walker.drag = value;
    else tourDrag = value;
  };
  const onDown = (e: PointerEvent) => {
    if (opts.tour || walker) {
      renderer.domElement.focus();
      setDragState({ x: e.clientX, y: e.clientY });
      return;
    }
    down = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    if (opts.tour || walker) {
      setDragState(null);
      return;
    }
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 6) return;
    const pick = pickAt(e.clientX, e.clientY);
    if (!pick) {
      // Clicking empty office floor deselects the active bot so it sits back down to work.
      opts.onPickEmpty?.();
      return;
    }
    if (pick.kind === "agent") opts.onPickAgent(pick.id);
    else opts.onPickScreen?.(pick.href);
  };
  let lastHover = 0;
  const onMove = (e: PointerEvent) => {
    if (opts.tour || walker) {
      const drag = dragState();
      if (drag) {
        const delta = (e.clientX - drag.x) * 0.006;
        if (walker) walker.yaw -= delta;
        else tourYaw -= delta;
        setDragState({ x: e.clientX, y: e.clientY });
      }
      return;
    }
    if (e.pointerType === "touch") return;
    const now = performance.now();
    if (now - lastHover < 50) return;
    lastHover = now;
    const pick = e.buttons ? null : pickAt(e.clientX, e.clientY);
    hoverId = pick?.kind === "agent" ? pick.id : null;
    hoverScreen = pick?.kind === "screen" ? pick.mesh : null;
    renderer.domElement.style.cursor = pick ? "pointer" : "grab";
    if (screenHint) {
      if (pick?.kind === "screen") {
        const label = screenHintLabel(pick.href);
        if (screenHint.textContent !== label) screenHint.textContent = label;
      } else if (screenHint.textContent) {
        screenHint.textContent = "";
      }
    }
  };
  const onLeave = () => {
    hoverId = null;
    hoverScreen = null;
    tourDrag = null;
    if (walker) walker.drag = null;
  };
  renderer.domElement.style.cursor = "grab";
  renderer.domElement.addEventListener("pointerdown", onDown);
  renderer.domElement.addEventListener("pointerup", onUp);
  renderer.domElement.addEventListener("pointermove", onMove);
  renderer.domElement.addEventListener("pointerleave", onLeave);
  /* ---------- frame loop ---------- */

  const v = new THREE.Vector3();
  const hintAt = new THREE.Vector3();
  const tourCameraTarget = new THREE.Vector3();
  const shown = new WeakMap<HTMLElement, boolean>();
  function hide(el: HTMLElement) {
    if (shown.get(el) === false) return;
    shown.set(el, false);
    el.style.display = "none";
  }
  function place(el: HTMLElement, x: number, y: number, z: number, anchor: "above" | "center" | "below") {
    v.set(x, y, z).project(camera);
    if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.15 || Math.abs(v.y) > 1.15) {
      hide(el);
      return;
    }
    if (shown.get(el) !== true) {
      shown.set(el, true);
      el.style.display = "";
    }
    const sx = (v.x * 0.5 + 0.5) * size.w;
    const sy = (-v.y * 0.5 + 0.5) * size.h;
    const shift = anchor === "above" ? "-100%" : anchor === "below" ? "0%" : "-50%";
    const py = anchor === "above" ? sy - 8 : anchor === "below" ? sy + 9 : sy;
    el.style.transform = `translate(-50%, ${shift}) translate(${sx.toFixed(1)}px, ${py.toFixed(1)}px)`;
  }

  let microClock = 0;
  let microSeed = 1337;
  let microSlotCounter = 0;
  const nextRand = () => {
    microSeed = (microSeed * 1664525 + 1013904223) >>> 0;
    return microSeed / 0x100000000;
  };

  function releaseMicroPartner(caller: Bot) {
    if (caller.micro?.kind !== "visit_peer") return;
    const partner = botById.get(caller.micro.partnerId);
    if (
      partner?.micro?.kind === "locked" &&
      partner.micro.partnerId === caller.agent.id
    ) {
      partner.micro = { kind: "desk", until: microClock + 6 + nextRand() * 6 };
    }
  }

  function clearMicroAll() {
    microSlotCounter = 0;
    for (const b of bots) b.micro = null;
  }

  function stepMicroSim(minute: number, ctx: SimContext, microDt: number) {
    microClock += microDt;

    for (const b of bots) {
      const act = activityAt(b.agent, minute, ctx);
      const tourGuide =
        Boolean(presenceBotTargets.get(b.agent.id)) ||
        (opts.tour?.guideId === b.agent.id && tourGuest !== null) ||
        (walker !== null && b.agent.id === workstation?.agentId);
      const pauseMicro = b.agent.id === chattingAgentId || b.agent.id === selectedId;
      const eligible =
        enableMicroSim &&
        !tourGuide &&
        !pauseMicro &&
        isMicroParticipant(b.agent) &&
        isMacroWork(act.kind);

      if (!eligible) {
        releaseMicroPartner(b);
        b.micro = null;
        if (b.agent.id === chattingAgentId && isMacroWork(act.kind)) {
          b.path = [];
        }
        continue;
      }

      if (b.micro === null) {
        b.micro = {
          kind: "desk",
          until: microClock + initialMicroDelay(microSlotCounter++),
        };
      }
    }

    const activeAwayCount = () =>
      bots.filter(
        (b) =>
          b.micro?.kind === "visit_peer" || b.micro?.kind === "visit_spot",
      ).length;
    const maxAway = Math.max(4, Math.floor(bots.length * 0.34));

    const targetedPartnerIds = new Set<number>();
    for (const b of bots) {
      if (b.micro?.kind === "visit_peer") {
        targetedPartnerIds.add(b.micro.partnerId);
      }
    }

    for (const b of bots) {
      const m = b.micro;
      if (!m) continue;

      if (m.kind === "locked") {
        const caller = botById.get(m.partnerId);
        if (
          !caller ||
          caller.micro?.kind !== "visit_peer" ||
          caller.micro.partnerId !== b.agent.id ||
          microClock >= m.until
        ) {
          b.micro = { kind: "desk", until: microClock + 6 + nextRand() * 6 };
        }
        continue;
      }

      if (m.kind === "visit_peer") {
        const partner = botById.get(m.partnerId);
        if (
          !partner ||
          !partner.micro ||
          partner.agent.id === chattingAgentId ||
          !isMacroWork(activityAt(partner.agent, minute, ctx).kind)
        ) {
          b.micro = { kind: "desk", until: microClock + 4 + nextRand() * 4 };
          continue;
        }

        if (m.stage === "walk") {
          if (partner.micro.kind !== "desk" || microClock >= m.until) {
            b.micro = { kind: "desk", until: microClock + 4 + nextRand() * 4 };
            continue;
          }
          const distToTarget = Math.hypot(
            b.pos[0] - m.target[0],
            b.pos[1] - m.target[1],
          );
          if (distToTarget < 0.35 && b.path.length === 0) {
            const partnerDist = Math.hypot(
              partner.pos[0] - b.pos[0],
              partner.pos[1] - b.pos[1],
            );
            if (partnerDist < 2.4) {
              const talkUntil = microClock + 4.8 + nextRand() * 2.4;
              b.micro = {
                ...m,
                stage: "talk",
                face: facingYaw(b.pos, partner.pos),
                until: talkUntil,
              };
              partner.micro = {
                kind: "locked",
                partnerId: b.agent.id,
                face: facingYaw(partner.pos, b.pos),
                until: talkUntil,
                label: `Chatting with ${b.agent.name}`,
              };
            } else {
              b.micro = { kind: "desk", until: microClock + 4 + nextRand() * 4 };
            }
          }
        } else if (microClock >= m.until) {
          releaseMicroPartner(b);
          b.micro = { kind: "desk", until: microClock + 7 + nextRand() * 7 };
        }
        continue;
      }

      if (m.kind === "visit_spot") {
        if (m.stage === "walk") {
          const distToSpot = Math.hypot(
            b.pos[0] - m.target[0],
            b.pos[1] - m.target[1],
          );
          if (distToSpot < 0.35 && b.path.length === 0) {
            b.micro = {
              ...m,
              stage: "idle",
              until: microClock + 3.8 + nextRand() * 2.2,
            };
          } else if (microClock >= m.until) {
            b.micro = { kind: "desk", until: microClock + 6 + nextRand() * 5 };
          }
        } else if (microClock >= m.until) {
          b.micro = { kind: "desk", until: microClock + 7 + nextRand() * 7 };
        }
        continue;
      }

      // m.kind === "desk"
      if (microClock < m.until) continue;
      if (b.path.length > 0 || activeAwayCount() >= maxAway) {
        m.until = microClock + 1.5 + nextRand() * 2;
        continue;
      }

      let dispatched = false;
      const preferPeer = nextRand() < 0.6;
      if (preferPeer) {
        const candidates = bots.filter(
          (p) =>
            p !== b &&
            p.micro?.kind === "desk" &&
            p.path.length === 0 &&
            !targetedPartnerIds.has(p.agent.id),
        );
        if (candidates.length > 0) {
          const startIdx = Math.floor(nextRand() * candidates.length);
          for (let offset = 0; offset < candidates.length; offset++) {
            const partner = candidates[(startIdx + offset) % candidates.length];
            const spots = peerApproachCandidates(partner.pos, partner.face);
            const reachable = spots.find(
              (pt) => routeOffice(b.pos, pt).length > 0,
            );
            if (reachable) {
              targetedPartnerIds.add(partner.agent.id);
              b.micro = {
                kind: "visit_peer",
                partnerId: partner.agent.id,
                stage: "walk",
                target: reachable,
                face: facingYaw(reachable, partner.pos),
                until: microClock + 25,
                label: pickPeerConsultLabel(b.agent, partner.agent),
              };
              dispatched = true;
              break;
            }
          }
        }
      }

      if (!dispatched) {
        const spotStart = Math.floor(nextRand() * MICRO_SHARED_SPOTS.length);
        for (let offset = 0; offset < MICRO_SHARED_SPOTS.length; offset++) {
          const spot =
            MICRO_SHARED_SPOTS[(spotStart + offset) % MICRO_SHARED_SPOTS.length];
          const target = transformPoint(spot.room, spot.x, spot.z);
          if (Math.hypot(b.pos[0] - target[0], b.pos[1] - target[1]) < 1.5) {
            continue;
          }
          if (routeOffice(b.pos, target).length > 0) {
            const lookAt = transformPoint(spot.room, spot.lookX, spot.lookZ);
            b.micro = {
              kind: "visit_spot",
              room: spot.room,
              label: spot.label,
              stage: "walk",
              target,
              face: facingYaw(target, lookAt),
              until: microClock + 25,
            };
            dispatched = true;
            break;
          }
        }
      }

      if (!dispatched) {
        m.until = microClock + 5 + nextRand() * 5;
      }
    }
  }

  function updateBot(
    b: Bot,
    minute: number,
    ctx: SimContext,
    initialLoad: boolean,
    timeJumped: boolean,
    walk: number,
    simSpeed: number,
    dt: number,
    t: number,
  ) {
    const act = activityAt(b.agent, minute, ctx);
    const wasVisible = b.group.visible;
    const presenceBot = presenceBotTargets.get(b.agent.id) ?? null;
    const tourGuide = !presenceBot && opts.tour?.guideId === b.agent.id && tourGuest !== null;
    const walkGuide = !presenceBot && !tourGuide && walker !== null && b.agent.id === workstation?.agentId;
    const companionActive = Boolean(presenceBot || tourGuide || walkGuide);
    const followLeader: Pt | null = presenceBot ? null : walkGuide ? walker!.pos : tourGuide ? tourPosition : null;
    const preservingWalkMovement = Boolean(
      ctx.liveWalk?.participantIds.includes(b.agent.id) &&
      (ctx.liveWalk.returning || act.kind === "walk"),
    );
    const walkingToLiveMeeting = Boolean(
      ctx.liveMeeting &&
      minute >= ctx.liveMeeting.until - HUDDLE_MINUTES &&
      minute < ctx.liveMeeting.until &&
      ctx.liveMeeting.participantIds.includes(b.agent.id),
    );
    const working = act.kind === "work" || act.kind === "overtime" || act.kind === "return";
    // A bot works at its own saved workstation; the built-in seat list is only the fallback.
    const seatSpot: Spot | null = working ? (slotSeat(layout, b.agent.room, b.agent.deskIndex) ?? wrapSeat(b.agent)) : null;
    const activeWalk = act.kind === "walk" && ctx.liveWalk?.participantIds.includes(b.agent.id) ? ctx.liveWalk : null;
    const journey = activeWalk?.waypoints ?? (act.kind === "wander" ? act.journey : undefined);
    const journeyId = activeWalk ? `walk-${activeWalk.id}` : journey ? act.journeyId ?? null : null;
    if (journeyId !== b.journeyId) {
      b.journeyId = journeyId;
      b.journeyIndex = 0;
      b.blockedDestKey = null;
    }
    if (journey && !activeWalk && b.journeyIndex < journey.length - 1) {
      const current = journey[b.journeyIndex];
      if (current && Math.hypot(b.pos[0] - current[0], b.pos[1] - current[1]) < 0.35) b.journeyIndex++;
    }
    const routeIndex = activeWalk ? liveWalkIndex : b.journeyIndex;
    const guideTarget: Pt | null = presenceBot
      ? [presenceBot.x, presenceBot.z]
      : walkGuide
        ? (() => {
            const input = walkCfg!.inputRef.current;
            const ahead = input.view === "first" ? 1.8 : -1.6;
            return [
              Math.round((walker!.pos[0] + Math.sin(walker!.yaw) * ahead) * 2) / 2,
              Math.round((walker!.pos[1] + Math.cos(walker!.yaw) * ahead) * 2) / 2,
            ];
          })()
        : tourGuide
          ? (() => {
              const ahead = opts.tour!.inputRef.current.view === "first" ? 1.8 : -1.6;
              return [
                Math.round((tourPosition[0] + Math.sin(tourYaw) * ahead) * 2) / 2,
                Math.round((tourPosition[1] + Math.cos(tourYaw) * ahead) * 2) / 2,
              ];
            })()
          : null;
    const routeTarget = guideTarget ?? journey?.[Math.min(routeIndex, journey.length - 1)];
    const rawSpot: Spot = routeTarget
      ? {
          x: routeTarget[0],
          z: routeTarget[1],
          face: presenceBot
            ? presenceBot.yaw
            : companionActive && followLeader
              ? (() => {
                  const dx = followLeader[0] - routeTarget[0];
                  const dz = followLeader[1] - routeTarget[1];
                  const fallback = walkGuide ? walker!.yaw : tourYaw;
                  return Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : fallback;
                })()
              : 0,
        }
      : seatSpot ?? destinationFor(b.agent, act, ranks, ctx);
    const roomKey = act.kind === "work" || act.kind === "overtime" || act.kind === "return" ? b.agent.room
      : act.kind === "scrum" ? "scrum"
        : act.kind === "huddle" || act.kind === "chat" || act.kind === "summon" ? act.room
        : act.kind === "meeting" ? "ceo"
          : act.kind === "walkabout" ? "employees"
            : act.kind === "breakfast" ? "cafeteria"
              : act.kind === "lunch" ? act.room
                : act.kind === "dinner" ? "restaurant"
                  : act.kind === "smoke" ? "smoking"
                    : act.kind === "post" ? (b.agent.tier === "security" ? "gate" : "lobby") : "outside";
    const deskOverride = (act.kind === "work" || act.kind === "overtime" || act.kind === "return" || act.kind === "post") ? layout.desks[String(b.agent.id)] : undefined;
    // Meetings can be booked into a user-added room, which has no fixed room definition.
    const meetingInCustomRoom = (act.kind === "huddle" || act.kind === "chat" || act.kind === "summon")
      ? (layout.customRooms ?? []).find((room) => room.id === roomKey)
      : undefined;
    let customSpot: { x: number; z: number; face: number } | null = null;
    if (meetingInCustomRoom) {
      const attendees = act.participantIds ?? [];
      const i = Math.max(0, attendees.indexOf(b.agent.id));
      const around = Math.max(1, attendees.length);
      const radius = Math.max(0.9, Math.min(meetingInCustomRoom.width, meetingInCustomRoom.depth) * 0.1);
      const angle = (i / around) * Math.PI * 2;
      const x = meetingInCustomRoom.x + Math.sin(angle) * radius;
      const z = meetingInCustomRoom.z + Math.cos(angle) * radius;
      customSpot = { x, z, face: Math.atan2(meetingInCustomRoom.x - x, meetingInCustomRoom.z - z) };
    } else if ((act.kind === "huddle" || act.kind === "chat" || act.kind === "summon") && typeof roomKey === "string" &&
      layout.rooms[roomKey as EditableRoomKey] && !ROOMS[roomKey as EditableRoomKey]?.stand.length) {
      // A meeting booked into a fixed room (any room can be a place): gather in a ring in the
      // middle of that room. Rooms that already have stand positions (the CEO table, the scrum
      // ring) reuse those spots instead.
      const room = layout.rooms[roomKey as EditableRoomKey];
      const attendees = act.participantIds ?? [];
      const i = Math.max(0, attendees.indexOf(b.agent.id));
      const around = Math.max(1, attendees.length);
      const radius = Math.min(1.7, Math.max(0.75, Math.min(room.width, room.depth) * 0.12));
      const angle = (i / around) * Math.PI * 2;
      const x = room.x + Math.sin(angle) * radius;
      const z = room.z + Math.cos(angle) * radius;
      customSpot = { x, z, face: Math.atan2(room.x - x, room.z - z) };
    }
    const [baseX, baseZ] = routeTarget ? activeWalk ? liveWalkTarget(activeWalk, b.agent.id, routeIndex) : routeTarget
      : customSpot ? [customSpot.x, customSpot.z]
      : deskOverride ? [deskOverride.x, deskOverride.z]
        : seatSpot ? [seatSpot.x, seatSpot.z] : transformPoint(roomKey, rawSpot.x, rawSpot.z);
    const baseFace = customSpot ? customSpot.face : deskOverride ? (deskOverride.rotation * Math.PI) / 180 : rawSpot.face;
    const micro = !routeTarget && isMacroWork(act.kind) ? b.micro : null;
    const [x, z] =
      micro?.kind === "visit_peer" || micro?.kind === "visit_spot"
        ? micro.target
        : [baseX, baseZ];
    const spotFace =
      micro?.kind === "visit_peer" || micro?.kind === "visit_spot" || micro?.kind === "locked"
        ? micro.face
        : baseFace;
    const spot: Spot = { ...rawSpot, x, z, face: spotFace };
    const key = `${spot.x},${spot.z},${spot.face}`;
    const dest: Pt = [spot.x, spot.z];

    const shouldTeleport =
      initialLoad || (timeJumped && (!wasVisible || act.kind === "off"));
    if (shouldTeleport && !walkingToLiveMeeting && !preservingWalkMovement) {
      b.pos = [spot.x, spot.z];
      b.node = dest;
      b.path = [];
      b.face = spot.face;
    } else if (key !== b.destKey) {
      b.path = routeOffice(b.pos, dest);
      b.blockedDestKey = b.path.length === 0 && Math.hypot(b.pos[0] - dest[0], b.pos[1] - dest[1]) >= 0.3 ? key : null;
    }
    b.destKey = key;
    b.restFace = spot.face;

    let step = walk * dt;
    while (step > 0 && b.path.length) {
      const [tx, tz] = b.path[0];
      const dx = tx - b.pos[0];
      const dz = tz - b.pos[1];
      const dist = Math.hypot(dx, dz);
      if (dist <= step) {
        b.pos = [tx, tz];
        b.node = b.path[0];
        b.path.shift();
        step -= dist;
      } else {
        b.pos = [b.pos[0] + (dx / dist) * step, b.pos[1] + (dz / dist) * step];
        b.heading = Math.atan2(dx, dz);
        step = 0;
      }
    }

    const moving = b.path.length > 0;
    const want = moving ? b.heading : b.restFace;
    b.face = reduced ? want : lerpAngle(b.face, want, 1 - Math.exp(-dt * 10));

    const hidden = act.kind === "off" && !moving && !companionActive;
    b.group.visible = !hidden;
    b.group.position.set(b.pos[0], 0, b.pos[1]);
    b.group.rotation.y = b.face;

    const selected = b.agent.id === selectedId;
    const isChatting = b.agent.id === chattingAgentId;
    const isTourSpeaking = tourGuide && tourRoom !== null;
    const workFirstName = walkGuide && workstation ? firstNameOf(workstation.employee.name) : "";
    const microAnim =
      micro?.kind === "visit_peer" && micro.stage === "talk"
        ? "Talk"
        : micro?.kind === "locked"
          ? "Talk"
          : micro?.kind === "visit_spot" && micro.stage === "idle"
            ? "Idle"
            : null;
    const resolvedAnim = resolveActivityAnim({
      activityKind: act.kind,
      moving,
      isChatting,
      isTourSpeaking,
      isSelected: selected,
      microAnim,
    });
    if (b.glbInstance) {
      b.inner.position.y = 0;
      b.inner.rotation.z = 0;
      if (!hidden) {
        const timeScale = computeAnimTimeScale({
          anim: resolvedAnim,
          simSpeed,
          walkSpeed: walk,
          isChatting,
          isTourSpeaking,
          isSelected: selected,
          reducedMotion: false,
        });
        b.glbInstance.update(resolvedAnim, dt, timeScale, reduced);
      }
    } else if (!reduced) {
      if (moving && walk > 0) {
        b.inner.position.y = Math.abs(Math.sin(t * 9 + b.phase)) * 0.07;
        b.inner.rotation.z = Math.sin(t * 9 + b.phase) * 0.05;
      } else {
        b.inner.position.y = 0.012 + Math.sin(t * 2 + b.phase) * 0.012;
        b.inner.rotation.z = 0;
      }
    }

    const isMicroAway =
      micro?.kind === "visit_peer" ||
      micro?.kind === "visit_spot" ||
      micro?.kind === "locked";
    b.ringMat.color.setHex(
      moving || isMicroAway ? RING.walk : RING[act.kind],
    );
    b.ringMat.opacity = moving ? 0.55 : 0.95;
    b.ring.scale.setScalar(selected ? 1.5 + (reduced ? 0 : Math.sin(t * 4) * 0.08) : 1);

    if (b.screen) {
      const on =
        !moving &&
        (act.kind === "work" || act.kind === "overtime") &&
        (!micro || micro.kind === "desk");
      b.screen.emissiveIntensity += ((on ? 1 : 0.04) - b.screen.emissiveIntensity) * Math.min(1, dt * 6);
    }

    if (!hidden && (b.cta || selected || b.agent.id === hoverId)) {
      if (!b.cta) {
        const microLabel =
          micro?.kind === "visit_peer"
            ? micro.label
            : micro?.kind === "locked"
              ? micro.label
              : micro?.kind === "visit_spot"
                ? micro.label
                : null;
        const text = presenceBot
          ? moving ? `Walking with ${presenceBot.label}` : `With ${presenceBot.label}`
          : walkGuide
            ? moving ? `Walking with ${workFirstName}` : `With ${workFirstName}`
            : tourGuide
              ? moving ? "Accompanying the tour" : isTourSpeaking ? "Presenting this room" : "Tour guide"
              : microLabel
                ? microLabel
                : moving ? (act.kind === "off" ? "Heading home" : `Walking to ${roomName(act.room).toLowerCase()}`) : act.label;
        if (text !== b.statusText) {
          b.statusText = text;
          b.statusEl.textContent = text;
        }
      }
      const below = b.cta && compactMode;
      const seated = resolvedAnim === "Typing";
      const tagY = below ? 0 : (b.agent.isOwner ? 2.05 : 1.9) - (seated ? 0.22 : 0);
      place(b.tag, b.pos[0], tagY, b.pos[1], below ? "below" : "above");
    } else {
      hide(b.tag);
    }
  }

  let compactMode = false;
  let raf = 0;
  let last = performance.now();
  let lastMinute = -1;

  function frame(now: number) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const t = now / 1000;

    const sim = opts.getSim();
    const ctx = opts.getCtx();
    const initialLoad = lastMinute < 0;
    const delta = Math.abs(sim.minute - lastMinute);
    const timeJumped = !initialLoad && delta > 3 && delta < 1437;
    lastMinute = sim.minute;
    const walk =
      sim.speed <= 0
        ? 0
        : 2.4 * Math.min(2.4, Math.pow(Math.max(1, sim.speed), 0.16));

    if (timeJumped) {
      clearMicroAll();
    } else if (enableMicroSim && !initialLoad && sim.speed > 0) {
      const microScale =
        sim.speed > 1 ? Math.min(2.2, 0.9 + Math.log10(sim.speed) * 0.65) : 1;
      stepMicroSim(sim.minute, ctx, dt * microScale);
    }

    const live = ctx.liveWalk && !ctx.liveWalk.returning && sim.minute >= ctx.liveWalk.startedAt && sim.minute < ctx.liveWalk.until
      ? ctx.liveWalk
      : null;
    if (live && live.id !== liveWalkId) {
      liveWalkId = live.id;
      liveWalkIndex = 0;
    } else if (!live) {
      liveWalkId = null;
      liveWalkIndex = 0;
    }
    if (live && liveWalkIndex < live.waypoints.length - 1) {
      const group = live.participantIds.map((id) => botById.get(id)).filter((bot): bot is Bot => Boolean(bot));
      const blocked = group.some((bot) => {
        const target = liveWalkTarget(live, bot.agent.id, liveWalkIndex);
        const key = `${target[0]},${target[1]},0`;
        return bot.blockedDestKey === key;
      });
      const gathered = group.length === live.participantIds.length && group.every((bot) => {
        const target = liveWalkTarget(live, bot.agent.id, liveWalkIndex);
        return Math.hypot(bot.pos[0] - target[0], bot.pos[1] - target[1]) < 0.75;
      });
      if (blocked || gathered) liveWalkIndex++;
    }

    updateTour(dt, t);
    updateWalker(dt, t);
    updateRemotePresences(dt, t);
    if (walker && workstation?.onPresenceTick) {
      const companion = workstation ? botById.get(workstation.agentId) : undefined;
      workstation.onPresenceTick({
        x: Math.round(walker.pos[0] * 1000) / 1000,
        z: Math.round(walker.pos[1] * 1000) / 1000,
        yaw: Math.round(walker.yaw * 1000) / 1000,
        moving: walker.moving,
        botX: Math.round((companion?.group.position.x ?? walker.pos[0]) * 1000) / 1000,
        botZ: Math.round((companion?.group.position.z ?? walker.pos[1]) * 1000) / 1000,
        botYaw: Math.round((companion ? companion.group.rotation.y : walker.yaw) * 1000) / 1000,
      });
    }
    if ((tourGuest && opts.tour) || walker) {
      const input = walker && walkCfg ? walkCfg.inputRef.current : opts.tour!.inputRef.current;
      const anchor = walker ? walker.pos : tourPosition;
      const yaw = walker ? walker.yaw : tourYaw;
      const forwardX = Math.sin(yaw);
      const forwardZ = Math.cos(yaw);
      if (input.view === "first") {
        camera.position.set(anchor[0], 1.58, anchor[1]);
        tourCameraTarget.set(anchor[0] + forwardX, 1.58, anchor[1] + forwardZ);
      } else {
        tourCameraTarget.set(anchor[0], 1.0, anchor[1]);
        const desired = new THREE.Vector3(
          anchor[0] - forwardX * 7.5,
          4.4,
          anchor[1] - forwardZ * 7.5,
        );
        camera.position.lerp(desired, 1 - Math.exp(-dt * 5));
      }
      camera.lookAt(tourCameraTarget);
      controls.target.copy(tourCameraTarget);
    }

    if (!tourGuest && !walker) {
      if (fly) {
        const k = 1 - Math.exp(-dt * 4.5);
        controls.target.lerp(fly.target, k);
        camera.position.lerp(fly.pos, k);
        if (camera.position.distanceTo(fly.pos) < 0.04) fly = null;
      }
      controls.update();
      controls.target.x = Math.max(-28, Math.min(28, controls.target.x));
      controls.target.z = Math.max(-20, Math.min(22, controls.target.z));
      controls.target.y = 0;
    }
    camera.updateMatrixWorld();

    const dist = camera.position.distanceTo(controls.target);
    const pxPerUnit = size.h / (2 * dist * Math.tan((camera.fov * Math.PI) / 360));
    compactMode = pxPerUnit < 12;
    const compact = compactMode ? "1" : "0";
    if (labels.dataset.compact !== compact) labels.dataset.compact = compact;

    for (const b of bots) updateBot(b, sim.minute, ctx, initialLoad, timeJumped, walk, sim.speed, dt, t);
    const returningWalk = ctx.liveWalk?.returning ? ctx.liveWalk : null;
    if (returningWalk && !returnedWalkIds.has(returningWalk.id)) {
      const group = returningWalk.participantIds.map((id) => botById.get(id)).filter((bot): bot is Bot => Boolean(bot));
      const returned = group.length === returningWalk.participantIds.length && group.every((bot) => {
        const override = layout.desks[String(bot.agent.id)];
        const seat = override
          ? { x: override.x, z: override.z }
          : slotSeat(layout, bot.agent.room, bot.agent.deskIndex) ?? wrapSeat(bot.agent);
        return Boolean(seat && bot.path.length === 0 && Math.hypot(bot.pos[0] - seat.x, bot.pos[1] - seat.z) < 0.55);
      });
      if (returned) {
        returnedWalkIds.add(returningWalk.id);
        opts.onWalkReturned?.(returningWalk.id);
      }
    }
    for (const [index, bar] of dashboardBars.entries()) {
      bar.scale.y = 0.72 + 0.38 * (0.5 + 0.5 * Math.sin(t * 2.2 + index * 0.9));
    }

    for (const m of markers) {
      if (!m.room.marker) continue;
      // When zoomed far out, the concierge and guard call-outs stand in for the reception marker.
      if (compactMode && m.room.key === "lobby") {
        hide(m.el);
        continue;
      }
      place(m.el, m.room.marker[0], 0.1, m.room.marker[1], "center");
      const active = m.room.key === activeRoom ? "1" : "0";
      if (m.el.dataset.active !== active) m.el.dataset.active = active;
    }
    for (const marker of areaMarkers) {
      place(marker.el, marker.x, 0.1, marker.z, "center");
      const active = marker.id === activeRoom ? "1" : "0";
      if (marker.el.dataset.active !== active) marker.el.dataset.active = active;
    }

    if (screenHint) {
      if (hoverScreen) {
        hoverScreen.getWorldPosition(hintAt);
        place(screenHint, hintAt.x, hintAt.y + 1, hintAt.z, "above");
      } else {
        hide(screenHint);
      }
    }

    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      themeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerleave", onLeave);
      if (opts.tour) {
        for (const key of ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"]) setTourKey(key, false);
      }
      if (walkCfg) {
        const input = walkCfg.inputRef.current;
        input.forward = input.backward = input.left = input.right = input.turnLeft = input.turnRight = false;
      }
      controls.dispose();
      tourGuestGlb?.disposeInstance();
      for (const b of bots) b.glbInstance?.disposeInstance();
      botGlbPool.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of list) {
          const map = (m as THREE.MeshBasicMaterial).map;
          if (map) map.dispose();
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      labels.remove();
    },
    setSelected(id) {
      selectedId = id;
    },
    setActiveRoom(key) {
      activeRoom = key;
    },
    setChattingAgent(id) {
      chattingAgentId = id;
    },
    setBotModels(overrides) {
      modelOverrides = overrides;
      for (const b of bots) loadBotModel(b);
    },
    focusRoom(key) {
      const room = ROOMS[key];
      if (!room) return;
      const p = room.marker ?? [room.stand[0]?.x ?? 0, room.stand[0]?.z ?? 0];
      const focus = transformPoint(key, p[0], p[1]);
      flyTo(new THREE.Vector3(focus[0], 0, focus[1]), room.focusDist, homeDir());
    },
    focusArea(id) {
      const room = (layout.customRooms ?? []).find((entry) => entry.id === id);
      if (!room) return;
      flyTo(new THREE.Vector3(room.x, 0, room.z), Math.max(20, Math.max(room.width, room.depth) * 3), homeDir());
    },
    focusAgent(id) {
      const b = botById.get(id);
      if (!b) return;
      if (!b.group.visible) {
        flyTo(new THREE.Vector3(2, 0, 9), 22, homeDir());
        return;
      }
      flyTo(new THREE.Vector3(b.pos[0], 0, b.pos[1]), 20, homeDir());
    },
    resetView() {
      if (workSpot) {
        const fx = Math.sin(workSpot.face);
        const fz = Math.cos(workSpot.face);
        flyTo(new THREE.Vector3(workSpot.x, 0.85, workSpot.z), 2.4, new THREE.Vector3(-fx, 0.75, -fz).normalize());
        return;
      }
      flyTo(homeTarget().clone(), homeDistance(), homeDir());
    },
    zoom(factor) {
      const offset = camera.position.clone().sub(controls.target);
      const dist = Math.max(controls.minDistance, Math.min(controls.maxDistance, offset.length() * factor));
      fly = null;
      camera.position.copy(controls.target).add(offset.normalize().multiplyScalar(dist));
    },
    setRemotePresences(list) {
      syncRemotePresences(list);
    },
  };
}
