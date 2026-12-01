"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { addWorkstation, removeWorkstation, saveOfficeFloorplan } from "@/app/actions";
import {
  DEFAULT_SCREEN_HREF,
  DEFAULT_WALLS,
  doorOffsetLimit,
  EDITABLE_ROOMS,
  isOfficeObjectHref,
  objectScreenHref,
  OFFICE_OBJECT_HREF_LABELS,
  OFFICE_OBJECT_HREFS,
  OFFICE_OBJECT_TYPES,
  OFFICE_DECORATION_TYPES,
  ROOM_LABELS,
  WALL_KIND_LABELS,
  WALL_KINDS,
  WALL_SIDES,
  normalizeWalls,
  validateOfficeLayout,
  type CustomRoomPlacement,
  type DeskPlacement,
  type EditableRoomKey,
  type OfficeLayoutConfig,
  type OfficeDecorationPlacement,
  type OfficeDecorationType,
  type OfficeObjectHref,
  type OfficeObjectPlacement,
  type OfficeObjectType,
  type RoomPlacement,
  type WallKind,
  type WallSide,
} from "@/lib/office-layout";
import { ROOMS } from "@/lib/office";
import {
  MAX_SLOTS_PER_ROOM,
  WORKSTATION_COMPONENTS,
  isSlotRoom,
  isWorkstationRoom,
  roomWorkstationLabel,
  slotCoordinatesAtWorld,
  slotWorldPoint,
  slotsFor,
  workstationRoomKeys,
  type DeskSlot,
} from "@/lib/office-slots";
import type { AgentDTO } from "@/lib/types";

const OBJECT_LABELS: Record<OfficeObjectType, string> = {
  large_tv: "Large TV / dashboard",
  round_table: "Round table",
  conference_table: "Conference table",
  rectangular_table: "Rectangular table",
  chair: "Chair",
  laptop: "Laptop",
  computer: "Desktop computer",
};
const OBJECT_MARKS: Record<OfficeObjectType, string> = {
  large_tv: "TV",
  round_table: "RT",
  conference_table: "CT",
  rectangular_table: "TB",
  chair: "CH",
  laptop: "LP",
  computer: "PC",
};
const DECORATION_LABELS: Record<OfficeDecorationType, string> = {
  plant: "Plant",
  tree: "Tree",
  planter: "Planter",
  sofa: "Sofa",
  round_table: "Round table",
};
const DECORATION_MARKS: Record<OfficeDecorationType, string> = {
  plant: "PL",
  tree: "TR",
  planter: "BX",
  sofa: "SF",
  round_table: "TB",
};

interface DragState {
  kind: "room" | "resize" | "object" | "door" | "desk" | "slot" | "decoration";
  id: string;
  startX: number;
  startZ: number;
  x: number;
  z: number;
  width?: number;
  depth?: number;
  room?: string;
  rotation?: number;
}

const clone = (value: OfficeLayoutConfig): OfficeLayoutConfig => structuredClone(value);

/** Lists the 4 standard workstation pieces (Office Desk, Office Chair, Office Laptop, Coffee Glass). */
function WorkstationComponentsList() {
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface/70 px-3 py-2.5">
      <div className="text-[11px] font-semibold text-ink-3">Workstation components</div>
      <ul className="mt-1.5 grid grid-cols-2 gap-1.5 text-[11px] font-medium text-ink-2">
        {WORKSTATION_COMPONENTS.map((part) => (
          <li key={part.name} className="flex items-center gap-1.5 rounded-lg border border-line/80 bg-paper px-2 py-1">
            <span aria-hidden="true">{part.icon}</span>
            <span>{part.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface DeskMarker extends DeskPlacement { id: number; name: string; isStaffWorkstation: boolean; }

export default function OfficeLayoutEditor({
  initialLayout,
  agents,
  onLayoutChange,
  onChangeUnsaved,
}: {
  initialLayout: OfficeLayoutConfig;
  agents: AgentDTO[];
  /** Lets the floor-plan page mirror unsaved edits into the live 3D preview. */
  onLayoutChange?: (layout: OfficeLayoutConfig) => void;
  /** Called when the layout is modified but not yet saved. */
  onChangeUnsaved?: (unsaved: boolean) => void;
}) {
  const router = useRouter();
  const svgRef = useRef<SVGSVGElement>(null);
  const isInitialLayout = useRef(true);
  const [layout, setLayoutState] = useState(() => clone(initialLayout));
  const [saved, setSaved] = useState(() => JSON.stringify(initialLayout));
  const [selectedRoom, setSelectedRoom] = useState<string>("ceo");
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [selectedDeskId, setSelectedDeskId] = useState<number | null>(null);
  const [selectedFreeSlot, setSelectedFreeSlot] = useState<{ room: string; index: number } | null>(null);
  const [selectedDecorationId, setSelectedDecorationId] = useState<string | null>(null);
  const [newType, setNewType] = useState<OfficeObjectType>("large_tv");
  const [newDecorationType, setNewDecorationType] = useState<OfficeDecorationType>("plant");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [slotBusy, setSlotBusy] = useState(false);
  const [slotMessage, setSlotMessage] = useState("");


  const setLayout = (update: OfficeLayoutConfig | ((current: OfficeLayoutConfig) => OfficeLayoutConfig)) => {
    setLayoutState(update);
  };

  useEffect(() => {
    if (isInitialLayout.current) {
      isInitialLayout.current = false;
      return;
    }
    onLayoutChange?.(layout);
  }, [layout, onLayoutChange]);

  const selectedObject = layout.objects.find((item) => item.id === selectedObjectId) ?? null;
  const getRoom = (id: string): RoomPlacement | CustomRoomPlacement | undefined => EDITABLE_ROOMS.includes(id as EditableRoomKey) ? layout.rooms[id as EditableRoomKey] : layout.customRooms.find((room) => room.id === id);
  const roomName = (id: string) => ROOM_LABELS[id as EditableRoomKey] ?? layout.customRooms.find((room) => room.id === id)?.name ?? id;
  const selectedPlacement = getRoom(selectedRoom);
  const deskMarkers = useMemo<DeskMarker[]>(() => agents.flatMap((agent) => {
    // A bot's marker sits on its own saved workstation, which is an index into the room's slot list.
    let baseSlot: { room: string | null; x: number; z: number; rotation: number };
    if (agent.tier === "security") {
      const post = ROOMS.gate.stand[0];
      baseSlot = { room: null, x: post.x, z: post.z, rotation: (post.face * 180 / Math.PI + 360) % 360 };
    } else if (agent.tier === "concierge") {
      const counter = ROOMS.lobby.desks[0];
      baseSlot = { room: null, x: counter.x, z: counter.z, rotation: (counter.face * 180 / Math.PI + 360) % 360 };
    } else {
      const key = isWorkstationRoom(layout, agent.room) ? agent.room : "employees";
      const list = slotsFor(layout, key);
      if (!list.length) return [];
      const slot = list[((agent.deskIndex % list.length) + list.length) % list.length];
      baseSlot = { room: key, x: slot.x, z: slot.z, rotation: slot.rotation };
    }
    const transformed = baseSlot.room
      ? (() => { const [x, z] = slotWorldPoint(layout, baseSlot.room!, baseSlot); return { x, z }; })()
      : { x: baseSlot.x, z: baseSlot.z };
    const override = layout.desks[String(agent.id)];
    return [{
      id: agent.id,
      name: agent.name,
      isStaffWorkstation: agent.tier !== "security" && agent.tier !== "concierge",
      x: override?.x ?? transformed.x,
      z: override?.z ?? transformed.z,
      rotation: override?.rotation ?? baseSlot.rotation,
    }];
  }), [agents, layout]);

  /** Workstations with no bot seated at them, drawn as small squares on the plan. */
  const freeSlots = useMemo(() => workstationRoomKeys(layout).flatMap((key) => {
    const list = slotsFor(layout, key);
    const taken = new Set(agents.filter((agent) => agent.room === key && agent.tier !== "concierge").map((agent) => agent.deskIndex));
    return list.flatMap((slot, index) => {
      if (taken.has(index)) return [];
      const [x, z] = slotWorldPoint(layout, key, slot);
      return [{
        key: `${key}-${index}`,
        room: key,
        index,
        rotation: slot.rotation,
        x,
        z,
      }];
    });
  }), [agents, layout]);
  const selectedDesk = deskMarkers.find((desk) => desk.id === selectedDeskId) ?? null;
  const selectedDecoration = layout.decorations.find((item) => item.id === selectedDecorationId) ?? null;
  const selectedFreeWorkstation = selectedFreeSlot
    ? freeSlots.find((slot) => slot.room === selectedFreeSlot.room && slot.index === selectedFreeSlot.index) ?? null
    : null;
  const validation = useMemo(() => validateOfficeLayout(layout), [layout]);
  const dirty = JSON.stringify(layout) !== saved;

  function pointerPoint(event: ReactPointerEvent<SVGSVGElement>) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, z: 0 };
    return { x: ((event.clientX - rect.left) / rect.width) * 48 - 24, z: ((event.clientY - rect.top) / rect.height) * 34 - 16 };
  }

  function beginDrag(event: ReactPointerEvent<SVGElement>, state: Omit<DragState, "startX" | "startZ">) {
    event.preventDefault();
    event.stopPropagation();
    const point = pointerPoint(event as ReactPointerEvent<SVGSVGElement>);
    svgRef.current?.setPointerCapture(event.pointerId);
    setDrag({ ...state, startX: point.x, startZ: point.z });
  }

  function movePointer(event: ReactPointerEvent<SVGSVGElement>) {
    if (!drag) return;
    const point = pointerPoint(event);
    const dx = point.x - drag.startX;
    const dz = point.z - drag.startZ;
    setLayout((current) => {
      const next = clone(current);
      if (drag.kind === "object") {
        const item = next.objects.find((object) => object.id === drag.id);
        if (!item) return current;
        const room = EDITABLE_ROOMS.includes(item.room as EditableRoomKey) ? next.rooms[item.room as EditableRoomKey] : next.customRooms.find((entry) => entry.id === item.room);
        if (!room) return current;
        item.x = Math.max(-0.48, Math.min(0.48, drag.x + dx / room.width));
        item.z = Math.max(-0.48, Math.min(0.48, drag.z + dz / room.depth));
      } else if (drag.kind === "desk") {
        const prior = next.desks[drag.id] ?? { x: drag.x, z: drag.z, rotation: drag.rotation ?? 0 };
        next.desks[drag.id] = { ...prior, x: Math.max(-26, Math.min(26, drag.x + dx)), z: Math.max(-18, Math.min(22, drag.z + dz)) };
      } else if (drag.kind === "slot") {
        const roomKey = drag.room;
        if (!roomKey || !isWorkstationRoom(next, roomKey)) return current;
        const index = Number(drag.id);
        const slots = slotsFor(next, roomKey);
        if (!slots[index]) return current;
        const [x, z] = slotCoordinatesAtWorld(next, roomKey, drag.x + dx, drag.z + dz);
        const updated = slots.map((slot, slotIndex) => slotIndex === index ? { ...slot, x, z } : slot);
        if (isSlotRoom(roomKey)) next.slots = { ...next.slots, [roomKey]: updated };
        else next.customSlots = { ...next.customSlots, [roomKey]: updated };
      } else if (drag.kind === "decoration") {
        next.decorations = next.decorations.map((item) => item.id === drag.id
          ? { ...item, x: Math.max(-32, Math.min(32, drag.x + dx)), z: Math.max(-24, Math.min(24, drag.z + dz)) }
          : item);
      } else if (drag.kind === "door") {
        const custom = next.customRooms.find((entry) => entry.id === drag.id);
        const room = custom ?? next.rooms[drag.id as EditableRoomKey];
        const alongEastWest = custom && (custom.doorSide === "east" || custom.doorSide === "west");
        const sideLength = alongEastWest ? room.depth : room.width;
        const limit = doorOffsetLimit(sideLength);
        const delta = alongEastWest ? (drag.z + dz - room.z) : (drag.x + dx - room.x);
        room.doorOffset = Math.max(-limit, Math.min(limit, delta / sideLength));
      } else {
        const custom = next.customRooms.find((entry) => entry.id === drag.id);
        const room = custom ?? next.rooms[drag.id as EditableRoomKey];
        if (drag.kind === "room") {
          room.x = drag.x + dx;
          room.z = drag.z + dz;
        } else {
          room.width = Math.max(5, Math.min(28, (drag.width ?? room.width) + dx));
          room.depth = Math.max(5, Math.min(24, (drag.depth ?? room.depth) + dz));
          room.x = drag.x + dx / 2;
          room.z = drag.z + dz / 2;
        }
      }
      return next;
    });
  }

  function endDrag(event: ReactPointerEvent<SVGSVGElement>) {
    if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    setDrag(null);
  }

  function setRoomField(key: EditableRoomKey, field: "x" | "z" | "width" | "depth" | "doorOffset", value: string) {
    const number = Number(value);
    if (!Number.isFinite(number)) return;
    setLayout((current) => ({ ...current, rooms: { ...current.rooms, [key]: { ...current.rooms[key], [field]: number } } }));
  }

  function updateFreeSlot(patch: Partial<DeskSlot>) {
    if (!selectedFreeSlot) return;
    setLayout((current) => {
      const slots = slotsFor(current, selectedFreeSlot.room);
      if (!slots[selectedFreeSlot.index]) return current;
      const updated = slots.map((slot, index) => index === selectedFreeSlot.index ? { ...slot, ...patch } : slot);
      return isSlotRoom(selectedFreeSlot.room)
        ? { ...current, slots: { ...current.slots, [selectedFreeSlot.room]: updated } }
        : { ...current, customSlots: { ...current.customSlots, [selectedFreeSlot.room]: updated } };
    });
  }

  function updateDecoration(patch: Partial<OfficeDecorationPlacement>) {
    if (!selectedDecorationId) return;
    setLayout((current) => ({
      ...current,
      decorations: current.decorations.map((item) =>
        item.id === selectedDecorationId ? { ...item, ...patch } : item),
    }));
  }

  function addDecoration(type: OfficeDecorationType) {
    if (layout.decorations.length >= 200) return;
    const item: OfficeDecorationPlacement = {
      id: typeof crypto !== "undefined" && "randomUUID" in crypto ? `decoration-${crypto.randomUUID()}` : `decoration-${Date.now()}`,
      type,
      x: selectedPlacement?.x ?? 0,
      z: selectedPlacement?.z ?? 0,
      rotation: 0,
      scale: 1,
    };
    setLayout((current) => ({ ...current, decorations: [...current.decorations, item] }));
    setSelectedDecorationId(item.id);
    setSelectedObjectId(null);
    setSelectedDeskId(null);
    setSelectedFreeSlot(null);
  }

  function removeDecoration() {
    if (!selectedDecorationId) return;
    setLayout((current) => ({ ...current, decorations: current.decorations.filter((item) => item.id !== selectedDecorationId) }));
    setSelectedDecorationId(null);
  }

  function addRoom() {
    if (layout.customRooms.length >= 20) return;
    const slots = [-21, -15, -9, -3, 3, 9, 15, 21];
    const x = slots.find((candidateX) => {
      const overlapsFixed = EDITABLE_ROOMS.some((key) => {
        const fixed = layout.rooms[key];
        return Math.abs(candidateX - fixed.x) < (5 + fixed.width) / 2 && Math.abs(14 - fixed.z) < (5 + fixed.depth) / 2;
      });
      const overlapsCustom = layout.customRooms.some((room) => Math.abs(candidateX - room.x) < (5 + room.width) / 2 && Math.abs(14 - room.z) < (5 + room.depth) / 2);
      return !overlapsFixed && !overlapsCustom;
    });
    if (x === undefined) {
      setMessage("There is no free room space in the current layout. Move or remove a room first.");
      return;
    }
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? `custom-${crypto.randomUUID()}` : `custom-${Date.now()}`;
    const room: CustomRoomPlacement = { id, name: `New room ${layout.customRooms.length + 1}`, x, z: 14, width: 5, depth: 5, doorOffset: 0, doorSide: "north" };
    setLayout((current) => ({ ...current, customRooms: [...current.customRooms, room] }));
    setMessage("");
    setSelectedRoom(id);
    setSelectedObjectId(null);
    setSelectedDeskId(null);
    setSelectedFreeSlot(null);
    setSelectedDecorationId(null);
  }
  function removeRoom() {
    const selected = layout.customRooms.find((room) => room.id === selectedRoom);
    if (!selected) return;
    const seatedAgents = agents.filter((agent) => agent.room === selected.id && agent.tier !== "concierge");
    if (seatedAgents.length) {
      setMessage(`Move ${seatedAgents.map((agent) => agent.name).join(", ")} to another room before removing ${selected.name}.`);
      return;
    }
    setLayout((current) => {
      const customSlots = { ...current.customSlots };
      delete customSlots[selected.id];
      return { ...current, customRooms: current.customRooms.filter((room) => room.id !== selected.id), objects: current.objects.filter((object) => object.room !== selected.id), customSlots };
    });
    setSelectedRoom("ceo");
    setSelectedFreeSlot(null);
    setSelectedDecorationId(null);
  }
  function updateSelectedRoom(patch: Partial<CustomRoomPlacement>) {
    if (EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey)) return;
    setLayout((current) => ({ ...current, customRooms: current.customRooms.map((room) => room.id === selectedRoom ? { ...room, ...patch } : room) }));
  }

  const selectedSlotRoom = isWorkstationRoom(layout, selectedRoom) ? selectedRoom : null;
  const selectedSlotCount = selectedSlotRoom ? slotsFor(layout, selectedSlotRoom).length : 0;
  const selectedSeated = selectedSlotRoom ? agents.filter((agent) => agent.room === selectedSlotRoom && agent.tier !== "concierge").length : 0;

  /** Walls of the selected room (fixed rooms keep their wall set in `wallKinds`). */
  const selectedWalls = EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey)
    ? normalizeWalls(layout.wallKinds?.[selectedRoom as EditableRoomKey])
    : normalizeWalls(layout.customRooms.find((room) => room.id === selectedRoom)?.walls);

  function setWall(side: WallSide, kind: WallKind) {
    if (EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey)) {
      const key = selectedRoom as EditableRoomKey;
      const next = { ...normalizeWalls(layout.wallKinds?.[key]), [side]: kind };
      setLayout((current) => ({ ...current, wallKinds: { ...current.wallKinds, [key]: next } }));
      return;
    }
    updateSelectedRoom({ walls: { ...selectedWalls, [side]: kind } });
  }

  function applyWallToAll(kind: WallKind) {
    if (EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey)) {
      const key = selectedRoom as EditableRoomKey;
      setLayout((current) => ({ ...current, wallKinds: { ...current.wallKinds, [key]: { ...DEFAULT_WALLS, north: kind, south: kind, east: kind, west: kind } } }));
      return;
    }
    updateSelectedRoom({ walls: { north: kind, south: kind, east: kind, west: kind } });
  }

  function addObject() {
    const item: OfficeObjectPlacement = {
      id: typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `object-${Date.now()}`,
      room: selectedRoom,
      type: newType,
      x: 0,
      z: 0,
      rotation: 0,
      // A dashboard screen opens a page when its screen is clicked in the 3D office.
      ...(newType === "large_tv" ? { href: DEFAULT_SCREEN_HREF } : {}),
    };
    setLayout((current) => ({ ...current, objects: [...current.objects, item] }));
    setSelectedObjectId(item.id);
    setSelectedDecorationId(null);
    setSelectedFreeSlot(null);
    setSelectedDeskId(null);
  }

  /** Writes the page a selected dashboard screen opens; the value is checked against the allowlist. */
  function setScreenHref(href: string) {
    if (!selectedObjectId || !isOfficeObjectHref(href)) return;
    setLayout((current) => ({
      ...current,
      objects: current.objects.map((item) => (item.id === selectedObjectId ? { ...item, href } : item)),
    }));
  }

  function removeObject() {
    if (!selectedObjectId) return;
    setLayout((current) => ({ ...current, objects: current.objects.filter((item) => item.id !== selectedObjectId) }));
    setSelectedObjectId(null);
  }

  /**
   * Adds or removes one workstation and saves it immediately. The server decides where the desk
   * goes and whether the removal is allowed, and returns the saved plan so the preview follows.
   */
  async function changeWorkstations(kind: "add" | "remove") {
    if (slotBusy || dirty || validation) return;
    setSlotBusy(true);
    setSlotMessage("");
    try {
      const result = kind === "add" ? await addWorkstation(selectedRoom) : await removeWorkstation(selectedRoom);
      if (!result.ok) setSlotMessage(result.error);
      else {
        setLayout(result.data.layout);
        setSaved(JSON.stringify(result.data.layout));
        if (kind === "remove" && selectedFreeSlot?.room === selectedRoom && selectedFreeSlot.index >= result.data.count) {
          setSelectedFreeSlot(null);
        }
        setSlotMessage(kind === "add"
          ? `Workstation added to ${roomName(selectedRoom)}. It now has ${result.data.count}.`
          : `Last workstation removed from ${roomName(selectedRoom)}. It now has ${result.data.count}.`);
        router.refresh();
      }
    } catch {
      setSlotMessage("The workstation change could not be saved. Check your connection and try again.");
    } finally {
      setSlotBusy(false);
    }
  }

  async function save() {
    if (busy || !dirty || validation) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await saveOfficeFloorplan(layout);
      if (!result.ok) setMessage(result.error);
      else {
        setSaved(JSON.stringify(layout));
        setMessage("Office floor plan saved to the database.");
        // //TODO::
        // let update:OfficeLayoutConfig | ((current: OfficeLayoutConfig) => OfficeLayoutConfig);
        // const next = typeof update === "function" ? update(current) : update;
      //onLayoutChange?.(next);

        router.refresh();
      }
    } catch {
      setMessage("The office floor plan could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="floorplan-editor-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="floorplan-editor-title" className="font-display text-lg font-bold">3D office floor plan</h2>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-2">Drag rooms to reposition them, use the corner handle to resize, drag the purple door marker to move a doorway, and drag blue bot markers to relocate their workstations. Add and arrange scene decorations, then give each wall a window or glass finish. Saved changes update the navigable office and route bots around walls.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" className="btn btn-outline" onClick={addRoom} disabled={layout.customRooms.length >= 20}>
            <span aria-hidden="true">+</span> Add room
          </button>
          <label className="sr-only" htmlFor="add-decoration-type">Decoration type</label>
          <select id="add-decoration-type" className="field max-w-36" value={newDecorationType} onChange={(event) => setNewDecorationType(event.target.value as OfficeDecorationType)}>
            {OFFICE_DECORATION_TYPES.map((type) => <option key={type} value={type}>{DECORATION_LABELS[type]}</option>)}
          </select>
          <button type="button" className="btn btn-outline" onClick={() => addDecoration(newDecorationType)} disabled={layout.decorations.length >= 200}>
            Add decoration
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!dirty || busy || Boolean(validation)}>{busy ? "Saving…" : "Save floor plan"}</button>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_270px]">
        <div className="min-w-0">
          <svg
            ref={svgRef}
            viewBox="-24 -16 48 34"
            preserveAspectRatio="none"
            className="h-[310px] w-full touch-none rounded-2xl border border-line bg-paper sm:h-[390px]"
            role="application"
            aria-label="Editable top-down office plan. Drag rooms and objects; drag the square room handle to resize."
            onPointerMove={movePointer}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <defs>
              <pattern id="plan-grid" width="1" height="1" patternUnits="userSpaceOnUse">
                <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#d5e3db" strokeWidth="0.025" />
              </pattern>
            </defs>
            <rect x={-24} y={-16} width={48} height={34} fill="url(#plan-grid)" />
            <path d="M -22 -3.5 H 22" stroke="#b6c8be" strokeWidth="0.18" strokeDasharray="0.4 0.25" />
            <text x={-22} y={-4} fontSize="0.55" fill="#73887c">MAIN CORRIDOR</text>
            {EDITABLE_ROOMS.map((key) => {
              const room = layout.rooms[key];
              const x = room.x - room.width / 2;
              const z = room.z - room.depth / 2;
              const active = key === selectedRoom && !selectedObjectId && selectedDeskId === null && selectedFreeSlot === null && selectedDecorationId === null;
              const doorOnTop = ["employees", "lobby", "cafeteria", "restaurant"].includes(key);
              const doorX = room.x + room.doorOffset * room.width;
              const doorZ = doorOnTop ? z : z + room.depth;
              const doorGap = Math.min(1.8, room.width * 0.3);
              return (
                <g key={key}>
                  <rect
                    x={x} y={z} width={room.width} height={room.depth} rx="0.28"
                    fill={active ? "#cdebdc" : "#f9fcfa"}
                    stroke={active ? "#16845e" : "#8ca99a"}
                    strokeWidth={active ? "0.14" : "0.08"}
                    className="cursor-move"
                    onPointerDown={(event) => {
                      setSelectedRoom(key);
                      setSelectedObjectId(null);
                      setSelectedDeskId(null);
                      setSelectedFreeSlot(null);
                      setSelectedDecorationId(null);
                      beginDrag(event, { kind: "room", id: key, x: room.x, z: room.z });
                    }}
                  />
                  <text x={room.x} y={room.z - 0.15} textAnchor="middle" fontSize="0.66" fontWeight="700" fill="#17392d" pointerEvents="none">{ROOM_LABELS[key]}</text>
                  <text x={room.x} y={room.z + 0.65} textAnchor="middle" fontSize="0.45" fill="#668276" pointerEvents="none">{room.width.toFixed(1)} × {room.depth.toFixed(1)} m</text>
                  <WallNotes walls={normalizeWalls(layout.wallKinds?.[key])} x={x} z={z} width={room.width} depth={room.depth} doorOnTop={doorOnTop} />
                  <line x1={doorX - doorGap / 2} y1={doorZ} x2={doorX + doorGap / 2} y2={doorZ} stroke="#f9fcfa" strokeWidth="0.22" pointerEvents="none" />
                  <circle cx={doorX} cy={doorZ} r="0.26" fill="#8264bd" stroke="white" strokeWidth="0.08" className="cursor-ew-resize" onPointerDown={(event) => {
                    setSelectedRoom(key);
                    setSelectedObjectId(null);
                    setSelectedDeskId(null);
                    setSelectedFreeSlot(null);
                    setSelectedDecorationId(null);
                    beginDrag(event, { kind: "door", id: key, x: doorX, z: doorZ });
                  }} />
                  {key === "lobby" && 2 >= x && 2 <= x + room.width && <circle cx="2" cy={z + room.depth} r="0.2" fill="#b5a3d4" stroke="white" strokeWidth="0.06" aria-label="Public entrance" />}
                  {key === "cafeteria" && 9.5 >= x && 9.5 <= x + room.width && <circle cx="9.5" cy={z + room.depth} r="0.2" fill="#b5a3d4" stroke="white" strokeWidth="0.06" aria-label="Patio exit" />}
                  {active && <rect
                    x={x + room.width - 0.42} y={z + room.depth - 0.42} width="0.78" height="0.78" rx="0.14"
                    fill="#16845e" stroke="white" strokeWidth="0.1" className="cursor-nwse-resize"
                    onPointerDown={(event) => beginDrag(event, { kind: "resize", id: key, x: room.x, z: room.z, width: room.width, depth: room.depth })}
                  />}
                </g>
              );
            })}
            {layout.customRooms.map((room) => {
              const x = room.x - room.width / 2;
              const z = room.z - room.depth / 2;
              const active = room.id === selectedRoom && !selectedObjectId && selectedDeskId === null && selectedFreeSlot === null && selectedDecorationId === null;
              const horizontal = room.doorSide === "north" || room.doorSide === "south";
              const doorX = horizontal ? room.x + room.doorOffset * room.width : room.doorSide === "west" ? x : x + room.width;
              const doorZ = horizontal ? room.doorSide === "north" ? z : z + room.depth : room.z + room.doorOffset * room.depth;
              return <g key={room.id}>
                <rect x={x} y={z} width={room.width} height={room.depth} rx="0.28" fill={active ? "#d9e9f5" : "#f8fbfd"} stroke={active ? "#327cc2" : "#8098aa"} strokeWidth={active ? "0.14" : "0.08"} className="cursor-move" onPointerDown={(event) => { setSelectedRoom(room.id); setSelectedObjectId(null); setSelectedDeskId(null); setSelectedFreeSlot(null); setSelectedDecorationId(null); beginDrag(event, { kind: "room", id: room.id, x: room.x, z: room.z }); }} />
                <text x={room.x} y={room.z} textAnchor="middle" fontSize="0.66" fontWeight="700" fill="#17392d" pointerEvents="none">{room.name}</text>
                <text x={room.x} y={room.z + 0.65} textAnchor="middle" fontSize="0.45" fill="#668276" pointerEvents="none">{room.width.toFixed(1)} × {room.depth.toFixed(1)} m</text>
                <WallNotes walls={normalizeWalls(room.walls)} x={x} z={z} width={room.width} depth={room.depth} />
                {horizontal ? <line x1={doorX - Math.min(0.9, room.width * 0.15)} y1={doorZ} x2={doorX + Math.min(0.9, room.width * 0.15)} y2={doorZ} stroke="#f8fbfd" strokeWidth="0.22" pointerEvents="none" /> : <line x1={doorX} y1={doorZ - Math.min(0.9, room.depth * 0.15)} x2={doorX} y2={doorZ + Math.min(0.9, room.depth * 0.15)} stroke="#f8fbfd" strokeWidth="0.22" pointerEvents="none" />}
                <circle cx={doorX} cy={doorZ} r="0.26" fill="#8264bd" stroke="white" strokeWidth="0.08" className="cursor-move" onPointerDown={(event) => { setSelectedRoom(room.id); setSelectedObjectId(null); setSelectedDeskId(null); setSelectedFreeSlot(null); setSelectedDecorationId(null); beginDrag(event, { kind: "door", id: room.id, x: doorX, z: doorZ }); }} />
                {active && <rect x={x + room.width - 0.42} y={z + room.depth - 0.42} width="0.78" height="0.78" rx="0.14" fill="#16845e" stroke="white" strokeWidth="0.1" className="cursor-nwse-resize" onPointerDown={(event) => beginDrag(event, { kind: "resize", id: room.id, x: room.x, z: room.z, width: room.width, depth: room.depth })} />}
              </g>;
            })}
            {layout.objects.map((object) => {
              const room = getRoom(object.room);
              if (!room) return null;
              const x = room.x + object.x * room.width;
              const z = room.z + object.z * room.depth;
              const active = selectedObjectId === object.id;
              return (
                <g key={object.id} transform={`translate(${x} ${z})`} className="cursor-move" onPointerDown={(event) => {
                  setSelectedRoom(object.room);
                  setSelectedObjectId(object.id);
                  setSelectedDeskId(null);
                  setSelectedFreeSlot(null);
                  setSelectedDecorationId(null);
                  beginDrag(event, { kind: "object", id: object.id, x: object.x, z: object.z, room: object.room });
                }}>
                  <circle r="0.52" fill={active ? "#d7b95f" : "#edc95e"} stroke={active ? "#8b6920" : "#b18a2b"} strokeWidth="0.08" />
                  <text y="0.16" textAnchor="middle" fontSize="0.42" fontWeight="800" fill="#312d1f" pointerEvents="none">{OBJECT_MARKS[object.type]}</text>
                </g>
              );
            })}
            {deskMarkers.map((desk) => {
              const active = selectedDeskId === desk.id;
              return <g key={`desk-${desk.id}`} transform={`translate(${desk.x} ${desk.z})`} className="cursor-move" aria-label={`${desk.name} workstation`} onPointerDown={(event) => {
                setSelectedRoom(EDITABLE_ROOMS.find((key) => {
                  const r = layout.rooms[key];
                  return desk.x >= r.x - r.width / 2 && desk.x <= r.x + r.width / 2 && desk.z >= r.z - r.depth / 2 && desk.z <= r.z + r.depth / 2;
                }) ?? selectedRoom);
                setSelectedDeskId(desk.id);
                setSelectedObjectId(null);
                setSelectedFreeSlot(null);
                setSelectedDecorationId(null);
                beginDrag(event, { kind: "desk", id: String(desk.id), x: desk.x, z: desk.z, rotation: desk.rotation });
              }}>
                <circle r="0.38" fill={active ? "#327cc2" : "#70a9db"} stroke={active ? "#174d7e" : "#ffffff"} strokeWidth="0.1" />
                <text y="0.13" textAnchor="middle" fontSize="0.34" fontWeight="800" fill="white" pointerEvents="none">{desk.name.slice(0, 1).toUpperCase()}</text>
              </g>;
            })}
            {layout.decorations.map((decoration) => {
              const active = selectedDecorationId === decoration.id;
              return (
                <g
                  key={decoration.id}
                  transform={`translate(${decoration.x} ${decoration.z})`}
                  className="cursor-move"
                  aria-label={DECORATION_LABELS[decoration.type]}
                  onPointerDown={(event) => {
                    setSelectedDecorationId(decoration.id);
                    setSelectedObjectId(null);
                    setSelectedDeskId(null);
                    setSelectedFreeSlot(null);
                    beginDrag(event, { kind: "decoration", id: decoration.id, x: decoration.x, z: decoration.z });
                  }}
                >
                  <circle r="0.5" fill={active ? "#d9eddf" : "#b9d8c6"} stroke={active ? "#286447" : "#5c9875"} strokeWidth="0.1" />
                  <text y="0.14" textAnchor="middle" fontSize="0.34" fontWeight="800" fill="#17392d" pointerEvents="none">{DECORATION_MARKS[decoration.type]}</text>
                </g>
              );
            })}
            {freeSlots.map((slot) => {
              const active = selectedFreeSlot?.room === slot.room && selectedFreeSlot.index === slot.index;
              return (
              <g
                key={`free-${slot.key}`}
                transform={`translate(${slot.x} ${slot.z}) rotate(${slot.rotation})`}
                className="cursor-move"
                aria-label={`Free workstation ${slot.index + 1} · ${roomWorkstationLabel(layout, slot.room)}`}
                onPointerDown={(event) => {
                  setSelectedRoom(slot.room);
                  setSelectedObjectId(null);
                  setSelectedDeskId(null);
                  setSelectedFreeSlot({ room: slot.room, index: slot.index });
                  setSelectedDecorationId(null);
                  beginDrag(event, { kind: "slot", id: String(slot.index), room: slot.room, x: slot.x, z: slot.z });
                }}
              >
                <rect x="-0.24" y="-0.24" width="0.48" height="0.48" rx="0.1" fill={active ? "#dcebf7" : "#ffffff"} stroke={active ? "#327cc2" : "#70a9db"} strokeWidth={active ? "0.13" : "0.09"} strokeDasharray="0.16 0.1" />
              </g>
            );
            })}
          </svg>
          <p className="mt-2 text-[12px] text-ink-3">Room coordinates are metres. Blue dots are bot workstations, hollow squares are free workstations, green markers are scene decorations, purple dots are doors, and gold dots are added furniture. Bots route through door openings instead of crossing room walls.</p>
        </div>

        <div className="space-y-4">
          {selectedDecoration ? (
            <div className="rounded-2xl border border-line bg-paper p-4">
              <h3 className="text-sm font-bold">{DECORATION_LABELS[selectedDecoration.type]}</h3>
              <p className="mt-1 text-[12px] text-ink-3">Scene decoration · drag its marker to move it. Save the floor plan to persist the change.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {([["x", "Position X"], ["z", "Position Z"]] as const).map(([field, label]) => (
                  <label key={field} className="text-[11px] font-medium text-ink-3">
                    {label} (m)
                    <input type="number" step="0.25" className="field mt-1 py-2 font-mono" value={selectedDecoration[field]} onChange={(event) => {
                      const value = Number(event.target.value);
                      if (Number.isFinite(value)) updateDecoration({ [field]: value });
                    }} />
                  </label>
                ))}
              </div>
              <label className="label mt-4">Rotation · {Math.round(selectedDecoration.rotation)}°</label>
              <input type="range" min="-360" max="360" step="15" className="w-full accent-[#327cc2]" value={selectedDecoration.rotation} onChange={(event) => updateDecoration({ rotation: Number(event.target.value) })} />
              <label className="label mt-4">Size · {selectedDecoration.scale.toFixed(2)}×</label>
              <input type="range" min="0.35" max="3" step="0.05" className="w-full accent-[#327cc2]" value={selectedDecoration.scale} onChange={(event) => updateDecoration({ scale: Number(event.target.value) })} />
              <button type="button" className="btn btn-outline mt-4 w-full text-clay-800" onClick={removeDecoration}>Delete decoration</button>
            </div>
          ) : selectedFreeWorkstation ? (
            <div className="rounded-2xl border border-line bg-paper p-4">
              <h3 className="text-sm font-bold">
                Workstation {selectedFreeWorkstation.index + 1} · {roomWorkstationLabel(layout, selectedFreeWorkstation.room)}
              </h3>
              <p className="mt-1 text-[12px] text-ink-3">
                This workstation belongs to {roomWorkstationLabel(layout, selectedFreeWorkstation.room)}. Drag its hollow marker or edit its position below, then save the floor plan.
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {([["x", "Position X"], ["z", "Position Z"]] as const).map(([field, label]) => {
                  const slot = slotsFor(layout, selectedFreeWorkstation.room)[selectedFreeWorkstation.index];
                  const customRoom = isSlotRoom(selectedFreeWorkstation.room)
                    ? undefined
                    : layout.customRooms.find((room) => room.id === selectedFreeWorkstation.room);
                  const dimension = field === "x" ? customRoom?.width : customRoom?.depth;
                  return (
                    <label key={field} className="text-[11px] font-medium text-ink-3">
                      {label} (m)
                      <input
                        type="number"
                        step="0.25"
                        className="field mt-1 py-2 font-mono"
                        value={dimension ? slot[field] * dimension : slot[field]}
                        onChange={(event) => {
                          const value = Number(event.target.value);
                          if (Number.isFinite(value)) updateFreeSlot({ [field]: dimension ? value / dimension : value });
                        }}
                      />
                    </label>
                  );
                })}
              </div>
              <label className="label mt-4">Facing · {Math.round(selectedFreeWorkstation.rotation)}°</label>
              <input
                type="range"
                min="-360"
                max="360"
                step="15"
                className="w-full accent-[#327cc2]"
                value={selectedFreeWorkstation.rotation}
                onChange={(event) => updateFreeSlot({ rotation: Number(event.target.value) })}
              />
              <WorkstationComponentsList />
              <p className="mt-2 text-[11px] text-ink-3">Workstation positions are saved with the room in the office layout.</p>
            </div>
          ) : selectedDesk ? (
            <div className="rounded-2xl border border-line bg-paper p-4">
              <h3 className="text-sm font-bold">{selectedDesk.name} · {selectedDesk.isStaffWorkstation ? "workstation" : "post"}</h3>
              <p className="mt-1 text-[12px] text-ink-3">Drag the blue marker to move this bot’s desk position. Bot routing will use the saved location.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {([ ["x", "Position X"], ["z", "Position Z"] ] as const).map(([field, label]) => (
                  <label key={field} className="text-[11px] font-medium text-ink-3">{label}<input type="number" step="0.25" className="field mt-1 py-2 font-mono" value={selectedDesk[field]} onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isFinite(value)) setLayout((current) => ({ ...current, desks: { ...current.desks, [String(selectedDesk.id)]: { ...selectedDesk, [field]: value } } }));
                  }} /></label>
                ))}
              </div>
              <label className="label mt-4">Facing · {Math.round(selectedDesk.rotation)}°</label>
              <input type="range" min="0" max="360" step="15" className="w-full accent-[#327cc2]" value={selectedDesk.rotation} onChange={(event) => setLayout((current) => ({ ...current, desks: { ...current.desks, [String(selectedDesk.id)]: { ...selectedDesk, rotation: Number(event.target.value) } } }))} />
              {selectedDesk.isStaffWorkstation && <WorkstationComponentsList />}
              <button type="button" className="btn btn-outline mt-3 w-full" onClick={() => setLayout((current) => { const desks = { ...current.desks }; delete desks[String(selectedDesk.id)]; return { ...current, desks }; })}>Reset to default position</button>
            </div>
          ) : !selectedObject ? (
            <div className="rounded-2xl border border-line bg-paper p-4">
              <h3 className="text-sm font-bold">{roomName(selectedRoom)}</h3>
              <p className="mt-1 text-[12px] text-ink-3">Move by dragging the room. Resize from its lower-right handle.</p>
              {selectedSlotRoom && (
                <fieldset className="mt-4 rounded-xl border border-line p-3">
                  <legend className="px-1 text-[11px] font-semibold text-ink-3">{roomWorkstationLabel(layout, selectedSlotRoom)} workstations</legend>
                  <p className="text-[12px] leading-relaxed text-ink-2">
                    <strong>{selectedSlotCount}</strong> of {MAX_SLOTS_PER_ROOM} workstations · {selectedSeated}{" "}
                    {selectedSeated === 1 ? "bot seated" : "bots seated"} · capacity {selectedSlotCount}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => void changeWorkstations("add")}
                      disabled={slotBusy || dirty || selectedSlotCount >= MAX_SLOTS_PER_ROOM}
                    >
                      Add workstation
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost text-clay-800"
                      onClick={() => void changeWorkstations("remove")}
                      disabled={slotBusy || dirty || selectedSlotCount === 0}
                      title={selectedSeated > 0 ? "A workstation with a bot in it cannot be removed." : undefined}
                    >
                      Remove last workstation
                    </button>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
                    One workstation is one seat, so this number is the room&apos;s capacity. Changes save straight away and
                    the desk appears or disappears in the 3D office at its slot; bots walk to it through the doorway. A
                    seated bot is never deleted — a workstation with a bot in it is refused, naming the bot.
                  </p>
                  <WorkstationComponentsList />
                  {dirty && <p className="mt-1 text-[11px] text-clay-800">Save the floor plan first: adding or removing a workstation writes the saved layout.</p>}
                  {slotMessage && <p role="status" className="mt-2 text-[12px] leading-relaxed text-ink-2">{slotMessage}</p>}
                </fieldset>
              )}
              {!EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey) && selectedPlacement && "doorSide" in selectedPlacement && <>
                <label className="label mt-3">Room name<input className="field mt-1" maxLength={48} value={selectedPlacement.name} onChange={(event) => updateSelectedRoom({ name: event.target.value })} /></label>
                <label className="label mt-2">Door wall<select className="field mt-1" value={selectedPlacement.doorSide} onChange={(event) => updateSelectedRoom({ doorSide: event.target.value as CustomRoomPlacement["doorSide"] })}><option value="north">North</option><option value="south">South</option><option value="east">East</option><option value="west">West</option></select></label>
                <button type="button" className="btn btn-sm btn-ghost mt-2 text-clay-800" onClick={removeRoom}><span aria-hidden="true">×</span> Remove room</button>
              </>}
              <fieldset className="mt-4 rounded-xl border border-line p-3">
                <legend className="px-1 text-[11px] font-semibold text-ink-3">Walls</legend>
                <div className="space-y-1.5">
                  {WALL_SIDES.map((side) => (
                    <div key={side} className="flex items-center gap-2">
                      <span className="w-12 shrink-0 text-[11px] font-medium capitalize text-ink-3">{side}</span>
                      <select
                        aria-label={`${side} wall finish`}
                        className="field flex-1 py-1.5 text-[12px]"
                        value={selectedWalls[side]}
                        onChange={(event) => setWall(side, event.target.value as WallKind)}
                      >
                        {WALL_KINDS.map((kind) => <option key={kind} value={kind}>{WALL_KIND_LABELS[kind]}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => applyWallToAll("window")}>All windows</button>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => applyWallToAll("glass")}>All glass</button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => applyWallToAll("solid")}>All solid</button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-3">Glass and window walls stay walk-through-proof: bots still use the doorway.</p>
              </fieldset>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {([ ["x", "Center X"], ["z", "Center Z"], ["width", "Width"], ["depth", "Depth"] ] as const).map(([field, label]) => (
                  <label key={field} className="text-[11px] font-medium text-ink-3">{label} (m)<input type="number" step="0.5" className="field mt-1 py-2 font-mono" value={selectedPlacement?.[field] ?? 0} onChange={(event) => EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey) ? setRoomField(selectedRoom as EditableRoomKey, field, event.target.value) : updateSelectedRoom({ [field]: Number(event.target.value) })} /></label>
                ))}
              </div>
              <label className="label mt-4">Door position · {Math.round((selectedPlacement?.doorOffset ?? 0) * 100)}% from center</label>
              <input type="range" min={-doorOffsetLimit(selectedPlacement && "doorSide" in selectedPlacement && (selectedPlacement.doorSide === "east" || selectedPlacement.doorSide === "west") ? selectedPlacement.depth : selectedPlacement?.width ?? 8)} max={doorOffsetLimit(selectedPlacement && "doorSide" in selectedPlacement && (selectedPlacement.doorSide === "east" || selectedPlacement.doorSide === "west") ? selectedPlacement.depth : selectedPlacement?.width ?? 8)} step="0.01" className="w-full accent-[#8264bd]" value={selectedPlacement?.doorOffset ?? 0} onChange={(event) => EDITABLE_ROOMS.includes(selectedRoom as EditableRoomKey) ? setRoomField(selectedRoom as EditableRoomKey, "doorOffset", event.target.value) : updateSelectedRoom({ doorOffset: Number(event.target.value) })} />
              <div className="mt-4 border-t border-line pt-3">
                <label htmlFor="add-object-type" className="label">Add to this room</label>
                <select id="add-object-type" className="field" value={newType} onChange={(event) => setNewType(event.target.value as OfficeObjectType)}>
                  {OFFICE_OBJECT_TYPES.map((type) => <option key={type} value={type}>{OBJECT_LABELS[type]}</option>)}
                </select>
                <button type="button" className="btn btn-outline mt-2 w-full" onClick={addObject} disabled={layout.objects.length >= 100}>Add furniture / equipment</button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-line bg-paper p-4">
              <h3 className="text-sm font-bold">{OBJECT_LABELS[selectedObject.type]}</h3>
              <p className="mt-1 text-[12px] text-ink-3">In {roomName(selectedObject.room)} · drag the marker to move it.</p>
              <label className="label mt-4">Rotation · {Math.round(selectedObject.rotation)}°</label>
              <input type="range" min="0" max="360" step="15" className="w-full accent-[#16845e]" value={selectedObject.rotation} onChange={(event) => setLayout((current) => ({ ...current, objects: current.objects.map((item) => item.id === selectedObject.id ? { ...item, rotation: Number(event.target.value) } : item) }))} />
              {selectedObject.type === "large_tv" && (
                <>
                  <label className="label mt-4" htmlFor="object-href">Opens when its screen is clicked</label>
                  <select
                    id="object-href"
                    className="field"
                    value={objectScreenHref(selectedObject)}
                    onChange={(event) => setScreenHref(event.target.value)}
                  >
                    {OFFICE_OBJECT_HREFS.map((href: OfficeObjectHref) => (
                      <option key={href} value={href}>{OFFICE_OBJECT_HREF_LABELS[href]}</option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
                    Clicking the screen in the 3D office opens this page. The room panel carries the same shortcut as a button.
                  </p>
                </>
              )}
              <button type="button" className="btn btn-outline mt-3 w-full text-clay-800" onClick={removeObject}>Remove item</button>
              <div className="mt-4 border-t border-line pt-3">
                <label htmlFor="add-object-type" className="label">Add another item to {roomName(selectedRoom)}</label>
                <select id="add-object-type" className="field" value={newType} onChange={(event) => setNewType(event.target.value as OfficeObjectType)}>
                  {OFFICE_OBJECT_TYPES.map((type) => <option key={type} value={type}>{OBJECT_LABELS[type]}</option>)}
                </select>
                <button type="button" className="btn btn-outline mt-2 w-full" onClick={addObject} disabled={layout.objects.length >= 100}>Add furniture / equipment</button>
              </div>
            </div>
          )}
          <div className={`rounded-xl px-3 py-2.5 text-[12px] leading-relaxed ${validation ? "bg-clay-50 text-clay-800" : "bg-mint-50 text-mint-900"}`} role={validation ? "alert" : "status"}>
            {validation ?? (message || (dirty ? "Unsaved layout edits" : "Floor plan is saved"))}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Draws a window/glass hint on the 2D plan so the CEO can see which walls are glazed
 * without saving first. Solid walls draw nothing.
 */
function WallNotes({
  walls,
  x,
  z,
  width,
  depth,
  doorOnTop,
}: {
  walls: Record<WallSide, WallKind>;
  x: number;
  z: number;
  width: number;
  depth: number;
  doorOnTop?: boolean;
}) {
  const edges: { side: WallSide; x1: number; y1: number; x2: number; y2: number }[] = [
    { side: "north", x1: x, y1: z, x2: x + width, y2: z },
    { side: "south", x1: x, y1: z + depth, x2: x + width, y2: z + depth },
    { side: "west", x1: x, y1: z, x2: x, y2: z + depth },
    { side: "east", x1: x + width, y1: z, x2: x + width, y2: z + depth },
  ];
  return (
    <g pointerEvents="none">
      {edges.map(({ side, x1, y1, x2, y2 }) => {
        const kind = walls[side];
        if (kind === "solid") return null;
        // The corridor-facing door wall keeps its opening visible.
        if (doorOnTop && side === "south") return null;
        return (
          <line
            key={side}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={kind === "glass" ? "#327cc2" : "#7fb7d9"}
            strokeWidth={0.16}
            strokeDasharray={kind === "glass" ? "0.5 0.18" : "0.18 0.18"}
            strokeLinecap="round"
          />
        );
      })}
    </g>
  );
}
