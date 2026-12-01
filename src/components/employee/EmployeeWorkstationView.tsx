"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, LogOut, Map, MessageSquare, Mic } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SimContext } from "@/lib/schedule";
import type { EmployeeWorkstationProjection } from "@/lib/employee/projection";
import type { SmartWorkstationData } from "@/lib/employee/smart-workstation";
import SmartWorkstationPanels from "@/components/employee/SmartWorkstationPanels";
import SmartVirtualOfficeScene from "@/components/employee/SmartVirtualOfficeScene";
import { employeeSignOutAction } from "@/app/employee/actions";
import OfficeScene from "@/components/office/OfficeScene";
import { MoveButton } from "@/components/tour/TourView";
import type { TourInput } from "@/components/office/scene";
import EmployeeChatPanel from "@/components/employee/EmployeeChatPanel";
import type { VoicePhase } from "@/components/employee/voice";
import { BotAvatar } from "@/components/ui";

const MOVE_KEYS = ["forward", "backward", "left", "right", "turnLeft", "turnRight"] as const;
type MoveKey = (typeof MOVE_KEYS)[number];

const freshInput = (view: TourInput["view"]): TourInput => ({
  view,
  forward: false,
  backward: false,
  left: false,
  right: false,
  turnLeft: false,
  turnRight: false,
});

const VOICE_HUD_LABELS: Record<Exclude<VoicePhase, "idle">, string> = {
  listening: "Voice active · Listening",
  confirming: "Voice active · Confirm send",
  speaking: "Voice active · Assistant speaking",
};

interface PresenceSample {
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  botX: number;
  botZ: number;
  botYaw: number;
}

/** The employee's own desk in the 3D office, their human avatar and their assistant bot. */
export default function EmployeeWorkstationView({
  projection,
  smartMode = false,
  smartData,
}: {
  projection: EmployeeWorkstationProjection;
  smartMode?: boolean;
  smartData?: SmartWorkstationData;
}) {
  const { employee, bot, layout, workspaceLabel } = projection;
  const simRef = useRef({ minute: 10 * 60, speed: 1 });
  const ctxRef = useRef<SimContext>({ projects: [], scrumOverride: null, liveMeeting: null });
  const [chatOpen, setChatOpen] = useState(false);
  const [roomPreferences, setRoomPreferences] = useState(smartData?.preferences);
  const roomPreferencesRef = useRef(smartData?.preferences);
  const saveRoomPreferences = useCallback(async (next: NonNullable<typeof roomPreferences>) => {
    const previous = roomPreferencesRef.current;
    roomPreferencesRef.current = next;
    setRoomPreferences(next);
    try {
      const response = await fetch("/api/employee/smart-workstation/preferences", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!response.ok) throw new Error("Workstation preferences could not be saved.");
      return true;
    } catch {
      if (roomPreferencesRef.current === next && previous) {
        roomPreferencesRef.current = previous;
        setRoomPreferences(previous);
      }
      return false;
    }
  }, []);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("idle");
  const [view, setView] = useState<TourInput["view"]>("third");
  /** Publishing stops (and remote avatars withdraw) when the server says the presence API is unavailable. */
  const [presenceBlocked, setPresenceBlocked] = useState(false);
  const inputRef = useRef<TourInput>(freshInput("third"));
  const sampleRef = useRef<PresenceSample | null>(null);

  const onPresenceTick = useCallback((sample: PresenceSample) => {
    sampleRef.current = sample;
  }, []);

  const press = (key: MoveKey, pressed: boolean) => {
    inputRef.current[key] = pressed;
  };
  const chooseView = (next: TourInput["view"]) => {
    setView(next);
    inputRef.current.view = next;
  };

  useEffect(() => {
    const input = inputRef.current;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setChatOpen(false);
      if (smartMode) return;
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
      const action = keyToInput[event.key.toLowerCase()];
      if (!action) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select"))) return;
      event.preventDefault();
      input[action] = true;
    }
    const onKeyUp = (event: KeyboardEvent) => {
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
    };
  }, [smartMode]);

  // Heartbeat: publish where this employee (and their bot) is, so everyone on the floor sees them.
  useEffect(() => {
    if (presenceBlocked || smartMode) return;
    const id = window.setInterval(() => {
      const sample = sampleRef.current;
      if (!sample) return;
      void fetch("/api/employee/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(sample),
      }).then((res) => {
        if (res.status === 401 || res.status === 404 || res.status === 429) setPresenceBlocked(true);
      }).catch(() => {
        // Transient network error — next beat tries again.
      });
    }, 800);
    return () => window.clearInterval(id);
  }, [presenceBlocked, smartMode]);

  // Best-effort leave so colleagues stop seeing a ghost on sign-out or tab close.
  useEffect(
    () => () => {
      if (!smartMode) void fetch("/api/employee/presence", { method: "DELETE", credentials: "same-origin", keepalive: true }).catch(() => {});
    },
    [smartMode],
  );

  const firstName = employee.fullName.split(" ")[0] ?? employee.fullName;
  const botFirstName = bot.name.split(" ")[0] ?? bot.name;
  // Stable reference so the scene effect does not rebuild on every render.
  const workstation = useMemo(
    () => ({
      agentId: bot.id,
      employee: {
        name: employee.fullName,
        gender: employee.gender,
        shirtColor: employee.shirtColor,
        hairColor: employee.hairColor,
        accent: employee.accent,
      },
      walk: { inputRef },
      onPresenceTick,
    }),
    [bot.id, employee.fullName, employee.gender, employee.shirtColor, employee.hairColor, employee.accent, onPresenceTick, inputRef],
  );

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-paper">
      {smartMode && smartData ? (
        <SmartVirtualOfficeScene
          employee={employee}
          orchestrator={bot}
          preferences={roomPreferences ?? smartData.preferences}
          onPreferencesChange={saveRoomPreferences}
        />
      ) : (
        <OfficeScene
          agents={[bot]}
          layout={layout}
          simRef={simRef}
          ctxRef={ctxRef}
          selectedAgentId={bot.id}
          chattingAgentId={chatOpen ? bot.id : null}
          activeRoom={null}
          focus={null}
          onPickAgent={() => {}}
          onPickRoom={() => {}}
          workstation={workstation}
          presenceUrl={presenceBlocked ? undefined : "/api/employee/presence"}
        />
      )}

      {smartMode && smartData ? <SmartWorkstationPanels data={smartData} preferences={roomPreferences ?? smartData.preferences} onPreferencesChange={saveRoomPreferences} /> : null}

      {/* Top chrome: workspace identity, employee identity, sign-out. */}
      <header className="pointer-events-none absolute left-0 right-0 top-0 z-10 flex items-start justify-between gap-3 p-4">
        <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line bg-surface/90 px-4 py-2.5 shadow-float backdrop-blur-xl">
          <span className="grid size-9 place-items-center rounded-xl bg-mint-400 font-display text-sm font-extrabold text-on-accent" aria-hidden="true">R</span>
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
              RADOF-Ai
              <span className="rounded-full bg-mint-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-mint-800">{smartMode ? "Smart workstation" : "Employee view"}</span>
            </p>
            <p className="font-mono text-[11px] text-ink-3">{workspaceLabel}</p>
          </div>
        </div>
        <form action={employeeSignOutAction} className="pointer-events-auto">
          <input type="hidden" name="returnTo" value={smartMode ? "smart-workstation" : "employee"} />
          <button
            type="submit"
            className="btn btn-outline flex items-center gap-2 border-line bg-surface/90 px-4 backdrop-blur-xl"
            aria-label="Sign out of your workstation"
          >
            <LogOut size={15} aria-hidden="true" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </form>
      </header>

      {/* HUD pill: voice turns announce themselves outside the chat panel too. */}
      {voicePhase !== "idle" ? (
        <div className="pointer-events-none absolute left-1/2 top-[4.5rem] z-10 -translate-x-1/2 sm:top-4" role="status" aria-live="polite">
          <div className="flex items-center gap-2 rounded-full border border-mint-600 bg-surface/95 py-1.5 pl-3 pr-4 shadow-float backdrop-blur-xl">
            <span className="relative flex size-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-mint-500 opacity-75" />
              <span className="relative inline-flex size-2.5 rounded-full bg-mint-600" />
            </span>
            <Mic size={13} aria-hidden="true" className="text-mint-800" />
            <span className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wider text-mint-800">{VOICE_HUD_LABELS[voicePhase]}</span>
          </div>
        </div>
      ) : null}

      {/* Bottom-left: who and where you are, and how to reach your assistant. */}
      <section className="pointer-events-none absolute bottom-4 left-4 z-10 max-w-xs">
        <div className="pointer-events-auto rounded-2xl border border-line bg-surface/90 p-4 shadow-float backdrop-blur-xl">
          <p className="eyebrow">{employee.department || "Your desk"}</p>
          <h1 className="mt-1 font-display text-lg font-bold leading-tight text-ink">{employee.fullName}</h1>
          <p className="text-[12px] text-ink-2">{employee.title || "Employee"} · you</p>
          <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
            <BotAvatar agent={bot} size={44} />
            <div className="min-w-0">
              <p className="truncate text-[14px] font-bold text-ink">{bot.name}</p>
              <p className="truncate text-[11px] text-ink-2">your AI assistant</p>
            </div>
          </div>
          {!chatOpen ? (
            <button type="button" onClick={() => setChatOpen(true)} className="btn btn-primary mt-3 w-full justify-center">
              <MessageSquare size={16} aria-hidden="true" />
              Talk to {botFirstName}
            </button>
          ) : null}
        </div>
      </section>

      {!smartMode ? (
        /* Bottom-right: shared-office view toggle and touch movement controls. */
        <div className="absolute right-3 bottom-28 z-10 flex flex-col gap-2 sm:right-5 sm:bottom-5">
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
      ) : null}

      {chatOpen ? <EmployeeChatPanel bot={bot} onClose={() => setChatOpen(false)} onVoicePhaseChange={setVoicePhase} /> : null}
      {!smartMode ? <p className="pointer-events-none absolute bottom-4 right-4 z-10 hidden rounded-full border border-line bg-surface/80 px-3 py-1.5 text-[11px] font-medium text-ink-2 backdrop-blur-xl lg:block">Walk with W/A/S/D · drag to look · Esc closes chat</p> : null}
    </main>
  );
}
