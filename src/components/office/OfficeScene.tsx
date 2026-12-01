"use client";

import { Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useBotModelOverrides } from "@/lib/bot-models";
import type { SimContext } from "@/lib/schedule";
import type { TourAgentDTO } from "@/lib/types";
import type { OfficeLayoutConfig, OfficeObjectHref } from "@/lib/office-layout";
import { createOffice, type OfficeApi, type OfficeWorkstationOptions, type RemotePresence, type TourInput } from "./scene";

export type SceneFocus =
  | { kind: "room"; key: string; n: number }
  /** A user-added room, which has no entry in the fixed room plan. */
  | { kind: "area"; key: string; n: number }
  | { kind: "agent"; id: number; n: number }
  | { kind: "home"; n: number };

interface Props {
  agents: TourAgentDTO[];
  layout: OfficeLayoutConfig;
  dressCodeStyle?: string;
  simRef: RefObject<{ minute: number; speed: number }>;
  ctxRef: RefObject<SimContext>;
  selectedAgentId: number | null;
  chattingAgentId?: number | null;
  activeRoom: string | null;
  focus: SceneFocus | null;
  onPickAgent: (id: number) => void;
  onPickRoom: (key: string) => void;
  onPickEmpty?: () => void;
  /** Called when a user-added room is clicked in the scene. */
  onPickArea?: (key: string) => void;
  /** Called when a dashboard screen placed on the floor plan is clicked. */
  onPickScreen?: (href: OfficeObjectHref) => void;
  onWalkReturned?: (walkId: number) => void;
  tour?: {
    guideId: number;
    inputRef: RefObject<TourInput>;
    onRoomEnter: (room: { id: string; name: string; description: string } | null) => void;
  };
  workstation?: OfficeWorkstationOptions;
  /** When set, the scene polls this endpoint for live co-presence (approx. 1 Hz) and renders it. */
  presenceUrl?: string;
  /** Receives the latest co-presence snapshot after every poll (or an empty list when it stops). */
  onPresences?: (list: RemotePresence[]) => void;
}

export default function OfficeScene({
  agents,
  layout,
  dressCodeStyle,
  simRef,
  ctxRef,
  selectedAgentId,
  chattingAgentId = null,
  activeRoom,
  focus,
  onPickAgent,
  onPickRoom,
  onPickEmpty,
  onPickArea,
  onPickScreen,
  onWalkReturned,
  tour,
  workstation,
  presenceUrl,
  onPresences,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<OfficeApi | null>(null);
  const modelOverrides = useBotModelOverrides();
  const initialRef = useRef({ chattingAgentId, modelOverrides });
  const presencesRef = useRef<RemotePresence[]>([]);
  const tourGuideId = tour?.guideId;
  const tourInputRef = tour?.inputRef;
  const onRoomEnter = tour?.onRoomEnter;
  const callbacks = useRef({ onPickAgent, onPickRoom, onPickEmpty, onPickArea, onPickScreen, onWalkReturned, onRoomEnter: tour?.onRoomEnter, onPresences });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    initialRef.current = { chattingAgentId, modelOverrides };
    callbacks.current = { onPickAgent, onPickRoom, onPickEmpty, onPickArea, onPickScreen, onWalkReturned, onRoomEnter, onPresences };
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let api: OfficeApi | null = null;
    // Read from the ref, not the prop: the scene is built once, and the floor-plan preview is
    // built without a screen callback at all, so its dashboards stay non-interactive.
    const onPickScreen = callbacks.current.onPickScreen
      ? (href: OfficeObjectHref) => callbacks.current.onPickScreen?.(href)
      : undefined;
    try {
      api = createOffice(host, {
        agents,
        layout,
        dressCodeStyle,
        chattingAgentId: initialRef.current.chattingAgentId,
        modelOverrides: initialRef.current.modelOverrides,
        getSim: () => simRef.current,
        getCtx: () => ctxRef.current,
        onPickAgent: (id) => callbacks.current.onPickAgent(id),
        onPickRoom: (key) => callbacks.current.onPickRoom(key),
        onPickEmpty: () => callbacks.current.onPickEmpty?.(),
        onPickArea: (key) => callbacks.current.onPickArea?.(key),
        onPickScreen,
        onWalkReturned: (walkId) => callbacks.current.onWalkReturned?.(walkId),
        tour: tourGuideId !== undefined && tourInputRef ? {
          guideId: tourGuideId,
          inputRef: tourInputRef,
          onRoomEnter: (room) => callbacks.current.onRoomEnter?.(room),
        } : undefined,
        workstation,
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      apiRef.current = api;
      // Re-apply any presence snapshot fetched before this scene (re)built.
      api.setRemotePresences(presencesRef.current);
    } catch (err) {
      console.error("3D office could not start", err);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed(true);
    }
    return () => {
      api?.dispose();
      apiRef.current = null;
    };
  }, [agents, layout, dressCodeStyle, simRef, ctxRef, tourGuideId, tourInputRef, workstation]);

  useEffect(() => {
    apiRef.current?.setSelected(selectedAgentId);
  }, [selectedAgentId]);

  useEffect(() => {
    apiRef.current?.setChattingAgent(chattingAgentId ?? null);
  }, [chattingAgentId]);

  useEffect(() => {
    apiRef.current?.setBotModels(modelOverrides);
  }, [modelOverrides]);

  useEffect(() => {
    apiRef.current?.setActiveRoom(activeRoom);
  }, [activeRoom]);

  // Poll live co-presence (~1 Hz) so signed-in employees appear on the floor for everyone.
  useEffect(() => {
    presencesRef.current = [];
    if (!presenceUrl) return;
    let stopped = false;
    const publish = (list: RemotePresence[]) => {
      presencesRef.current = list;
      apiRef.current?.setRemotePresences(list);
      callbacks.current.onPresences?.(list);
    };
    const poll = async () => {
      try {
        const res = await fetch(presenceUrl, { cache: "no-store" });
        if (!res.ok) {
          // Flag off or session ended mid-view: stop polling and withdraw everyone.
          if (res.status === 401 || res.status === 404) {
            window.clearInterval(id);
            publish([]);
          }
          return;
        }
        const data = (await res.json()) as { presences?: RemotePresence[] };
        if (stopped) return;
        publish(Array.isArray(data.presences) ? data.presences : []);
      } catch {
        // Transient network error — keep the last known snapshot.
      }
    };
    const id = window.setInterval(() => void poll(), 1000);
    void poll();
    return () => {
      stopped = true;
      window.clearInterval(id);
      publish([]);
    };
  }, [presenceUrl]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api || !focus) return;
    if (focus.kind === "room") api.focusRoom(focus.key);
    else if (focus.kind === "area") api.focusArea(focus.key);
    else if (focus.kind === "agent") api.focusAgent(focus.id);
    else api.resetView();
  }, [focus]);

  if (failed) {
    return (
      <div className="absolute inset-0 grid place-items-center p-8 text-center">
        <div className="max-w-sm">
          <p className="font-display text-xl font-bold">The 3D view needs WebGL</p>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            Your browser could not start the 3D office. Everything else still works: use the roster and the front-door
            actions in the panel to check in, chat with the bots and call stand-ups.
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div ref={hostRef} className="absolute inset-0 touch-none" />
      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-float backdrop-blur-xl">
        <button
          type="button"
          onClick={() => apiRef.current?.zoom(0.78)}
          className="grid size-11 place-items-center text-ink-2 hover:bg-paper hover:text-ink"
          aria-label="Zoom in"
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => apiRef.current?.zoom(1.28)}
          className="grid size-11 place-items-center border-t border-line text-ink-2 hover:bg-paper hover:text-ink"
          aria-label="Zoom out"
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => apiRef.current?.resetView()}
          className="grid size-11 place-items-center border-t border-line text-ink-2 hover:bg-paper hover:text-ink"
          aria-label="Reset the view to the whole office"
        >
          <RotateCcw size={17} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
