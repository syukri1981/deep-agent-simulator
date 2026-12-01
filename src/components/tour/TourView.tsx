"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Headphones, Map, Mic, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BotAvatar, PageHeader } from "@/components/ui";
import type { TourAgentDTO } from "@/lib/types";
import type { OfficeLayoutConfig } from "@/lib/office-layout";
import type { SimContext } from "@/lib/schedule";
import OfficeScene from "@/components/office/OfficeScene";
import type { TourInput } from "@/components/office/scene";

type TourRoom = { id: string; name: string; description: string };
type MoveKey = "forward" | "backward" | "left" | "right" | "turnLeft" | "turnRight";

const STAFF_TIERS = ["c_level", "management", "employee"];
const MOVE_KEYS: MoveKey[] = ["forward", "backward", "left", "right", "turnLeft", "turnRight"];

function freshInput(view: TourInput["view"]): TourInput {
  return { view, forward: false, backward: false, left: false, right: false, turnLeft: false, turnRight: false };
}

export default function TourView({
  agents,
  layout,
  guestGreeting,
}: {
  agents: TourAgentDTO[];
  layout: OfficeLayoutConfig;
  guestGreeting: string;
}) {
  const guides = useMemo(() => agents.filter((agent) => STAFF_TIERS.includes(agent.tier)), [agents]);
  const [guideId, setGuideId] = useState<number | null>(guides[0]?.id ?? null);
  const [started, setStarted] = useState(false);
  const [view, setView] = useState<TourInput["view"]>("third");
  const [room, setRoom] = useState<TourRoom | null>(null);
  const [speak, setSpeak] = useState(false);
  const inputRef = useRef<TourInput>(freshInput("third"));
  const simRef = useRef({ minute: 10 * 60, speed: 1 });
  const ctxRef = useRef<SimContext>({ projects: [], scrumOverride: null, liveMeeting: null });
  const guide = guides.find((agent) => agent.id === guideId) ?? null;

  const onRoomEnter = useCallback((nextRoom: TourRoom | null) => setRoom(nextRoom), []);
  const chooseView = (next: TourInput["view"]) => {
    setView(next);
    inputRef.current.view = next;
  };
  const press = (key: MoveKey, pressed: boolean) => {
    inputRef.current[key] = pressed;
  };

  useEffect(() => {
    if (!started) return;
    const input = inputRef.current;
    const keyToInput: Record<string, MoveKey> = {
      w: "forward",
      arrowup: "forward",
      s: "backward",
      arrowdown: "backward",
      a: "left",
      d: "right",
      arrowleft: "turnLeft",
      arrowright: "turnRight",
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const action = keyToInput[key];
      if (!action) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      event.preventDefault();
      input[action] = true;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const action = keyToInput[event.key.toLowerCase()];
      if (action) input[action] = false;
    };
    const onBlur = () => {
      for (const key of MOVE_KEYS) input[key] = false;
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const key of MOVE_KEYS) input[key] = false;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, [started]);

  useEffect(() => {
    if (!speak || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    if (!room) return;
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(`${room.name}. ${room.description}`));
  }, [room, speak]);

  if (!guide) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-10">
        <PageHeader eyebrow="Guest experience" title="Virtual office tour">
          Add a staff bot before starting a tour.
        </PageHeader>
      </div>
    );
  }

  return (
    <div className="relative min-h-[calc(100dvh-8rem)] overflow-hidden bg-paper lg:h-dvh lg:min-h-0">
      {!started ? (
        <div className="mx-auto flex min-h-[calc(100dvh-8rem)] max-w-3xl items-center px-5 py-10 lg:min-h-0">
          <section className="card w-full p-6 sm:p-8">
            <PageHeader eyebrow="Guest experience" title="Explore the office">
              Walk freely through the office with a staff bot as your guide. Enter a room to hear what it is used for.
            </PageHeader>
            <p className="mt-5 rounded-xl border border-mint-200 bg-mint-50 px-4 py-3 text-[15px] font-semibold text-mint-900" aria-live="polite">
              {guestGreeting}
            </p>
            <button
              type="button"
              className="btn btn-outline mt-3 w-full"
              onClick={() => {
                if (!("speechSynthesis" in window)) return;
                window.speechSynthesis.cancel();
                window.speechSynthesis.speak(new SpeechSynthesisUtterance(guestGreeting));
              }}
            >
              Hear your welcome
            </button>
            <label htmlFor="tour-guide" className="label mt-7 block">Choose your staff guide</label>
            <select id="tour-guide" className="field mt-1" value={guide.id} onChange={(event) => setGuideId(Number(event.target.value))}>
              {guides.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.title}</option>)}
            </select>
            <ul className="mt-5 space-y-2 text-sm text-ink-2">
              <li>Use W/A/S/D or the on-screen controls to move; the guide will accompany you.</li>
              <li>Choose first-person or third-person view at any time.</li>
              <li>Movement follows doors and avoids walls, windows, desks, and furniture.</li>
            </ul>
            <button type="button" className="btn btn-primary mt-7 w-full" onClick={() => setStarted(true)}>
              Start free-roam tour
            </button>
          </section>
        </div>
      ) : (
        <>
          <OfficeScene
            agents={agents}
            layout={layout}
            simRef={simRef}
            ctxRef={ctxRef}
            selectedAgentId={guide.id}
            activeRoom={room?.id ?? null}
            focus={null}
            onPickAgent={() => {}}
            onPickRoom={() => {}}
            tour={{ guideId: guide.id, inputRef, onRoomEnter }}
          />
          <header className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-3 sm:inset-x-5 sm:top-5">
            <div className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-2xl border border-line bg-surface/95 p-2.5 shadow-float backdrop-blur-xl">
              <BotAvatar agent={guide} size={38} />
              <div className="min-w-0">
                <p className="text-[11px] text-ink-3">Your office guide</p>
                <p className="truncate text-sm font-bold">{guide.name}</p>
              </div>
              <button type="button" className="btn btn-sm btn-outline ml-1" onClick={() => setSpeak((enabled) => !enabled)} aria-pressed={speak}>
                {speak ? <Headphones size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
                <span className="hidden sm:inline">{speak ? "Voice on" : "Voice off"}</span>
              </button>
            </div>
            <button
              type="button"
              className="pointer-events-auto btn btn-sm btn-outline border-line bg-surface/95 shadow-float"
              onClick={() => {
                for (const key of MOVE_KEYS) inputRef.current[key] = false;
                setRoom(null);
                setStarted(false);
              }}
            >
              <X size={15} aria-hidden="true" /> End tour
            </button>
          </header>

          {room && (
            <section aria-live="polite" className="absolute bottom-28 left-3 max-w-md rounded-2xl border border-line bg-surface/95 p-4 shadow-float backdrop-blur-xl sm:bottom-5 sm:left-5">
              <p className="eyebrow">{guide.name} · Room guide</p>
              <h1 className="mt-1 font-display text-lg font-bold">{room.name}</h1>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{room.description}</p>
            </section>
          )}

          <div className="absolute right-3 bottom-28 flex flex-col gap-2 sm:right-5 sm:bottom-5">
            <div className="flex overflow-hidden rounded-xl border border-line bg-surface/95 shadow-float backdrop-blur-xl">
              <button type="button" className={`grid size-11 place-items-center ${view === "third" ? "bg-mint-100 text-mint-800" : "text-ink-2"}`} onClick={() => chooseView("third")} aria-label="Third-person view" aria-pressed={view === "third"}><Map size={18} aria-hidden="true" /></button>
              <button type="button" className={`grid size-11 place-items-center border-l border-line ${view === "first" ? "bg-mint-100 text-mint-800" : "text-ink-2"}`} onClick={() => chooseView("first")} aria-label="First-person view" aria-pressed={view === "first"}><span className="font-mono text-xs font-bold">1P</span></button>
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:hidden" aria-label="Movement controls">
              <span />
              <MoveButton label="Move forward" icon={<ArrowUp size={18} />} onPress={(down) => press("forward", down)} />
              <span />
              <MoveButton label="Turn left" icon={<ArrowLeft size={18} />} onPress={(down) => press("turnLeft", down)} />
              <MoveButton label="Move backward" icon={<ArrowDown size={18} />} onPress={(down) => press("backward", down)} />
              <MoveButton label="Turn right" icon={<ArrowRight size={18} />} onPress={(down) => press("turnRight", down)} />
            </div>
          </div>
          <p className="pointer-events-none absolute bottom-3 left-1/2 hidden -translate-x-1/2 rounded-lg bg-surface/85 px-3 py-1.5 text-[11px] text-ink-2 shadow sm:block">
            Drag to look · W/A/S/D to move · Arrow keys to turn
          </p>
        </>
      )}
    </div>
  );
}

export function MoveButton({ label, icon, onPress }: { label: string; icon: ReactNode; onPress: (down: boolean) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      className="grid size-12 touch-none place-items-center rounded-xl border border-line bg-surface/95 text-ink shadow-float active:bg-mint-100"
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        onPress(true);
      }}
      onPointerUp={() => onPress(false)}
      onPointerCancel={() => onPress(false)}
      onLostPointerCapture={() => onPress(false)}
    >
      {icon}
    </button>
  );
}
