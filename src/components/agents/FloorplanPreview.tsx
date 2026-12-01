"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createOffice, type OfficeApi } from "@/components/office/scene";
import { useBotModelOverrides } from "@/lib/bot-models";
import type { OfficeLayoutConfig } from "@/lib/office-layout";
import type { AgentDTO } from "@/lib/types";

const SIM = { minute: 11 * 60, speed: 1 };
const CTX = { projects: [], scrumOverride: null };

/**
 * Live 3D preview of the floor plan on the floor-plan page. It renders the same scene
 * as the office, with bots frozen at 11:00 so rooms, walls and windows are easy to read.
 */
export default function FloorplanPreview({
  layout,
  agents,
  dressCodeStyle,
}: {
  layout: OfficeLayoutConfig;
  agents: AgentDTO[];
  dressCodeStyle?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<OfficeApi | null>(null);
  const modelOverrides = useBotModelOverrides();
  const initialModelsRef = useRef(modelOverrides);
  const [failed, setFailed] = useState(false);
  const serialized = JSON.stringify(layout);

  useEffect(() => {
    initialModelsRef.current = modelOverrides;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let api: OfficeApi | null = null;
    try {
      api = createOffice(host, {
        agents,
        layout: JSON.parse(serialized) as OfficeLayoutConfig,
        dressCodeStyle,
        modelOverrides: initialModelsRef.current,
        enableMicroSim: false,
        getSim: () => SIM,
        getCtx: () => CTX,
        onPickAgent: () => {},
        onPickRoom: (key) => apiRef.current?.focusRoom(key),
        onPickArea: (key) => apiRef.current?.focusArea(key),
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      apiRef.current = api;
    } catch (err) {
      console.error("3D floor-plan preview could not start", err);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailed(true);
    }
    return () => {
      api?.dispose();
      apiRef.current = null;
    };
  }, [serialized, agents, dressCodeStyle]);

  useEffect(() => {
    apiRef.current?.setBotModels(modelOverrides);
  }, [modelOverrides]);

  if (failed) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <p className="max-w-sm text-sm leading-relaxed text-ink-2">
          The 3D preview needs WebGL. The 2D plan above still shows every room, wall finish and doorway.
        </p>
      </div>
    );
  }

  return (
    <>
      <div ref={hostRef} className="absolute inset-0 touch-none" />
      <div className="absolute right-3 bottom-3 flex overflow-hidden rounded-xl border border-line bg-surface/95 shadow-float backdrop-blur-xl">
        <button
          type="button"
          onClick={() => apiRef.current?.resetView()}
          className="grid size-10 place-items-center text-ink-2 hover:bg-paper hover:text-ink"
          aria-label="Reset the 3D preview to the whole office"
        >
          <RotateCcw size={16} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
