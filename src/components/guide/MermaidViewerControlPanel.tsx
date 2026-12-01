"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Move, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import {
  formatMermaidZoomPercent,
  isMermaidViewerDefault,
  MERMAID_VIEWER_MAX_ZOOM,
  MERMAID_VIEWER_MIN_ZOOM,
  type MermaidViewerState,
} from "@/lib/mermaid-viewer";

interface MermaidViewerControlPanelProps {
  state: MermaidViewerState;
  onPan: (dx: number, dy: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  panStep: number;
}

const CONTROL_BTN =
  "inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-ink transition-colors hover:border-ink-3 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-45";

export function MermaidViewerControlPanel({
  state,
  onPan,
  onZoomIn,
  onZoomOut,
  onReset,
  panStep,
}: MermaidViewerControlPanelProps) {
  const isDefault = isMermaidViewerDefault(state);
  const canZoomOut = state.zoom > MERMAID_VIEWER_MIN_ZOOM;
  const canZoomIn = state.zoom < MERMAID_VIEWER_MAX_ZOOM;
  const hasPan = state.panX !== 0 || state.panY !== 0;

  return (
    <div
      className="mermaid-viewer-control-panel mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper px-2.5 py-1.5"
      role="toolbar"
      aria-label="Mermaid viewer control panel"
      data-testid="mermaid-viewer-control-panel"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Move diagram">
          <span className="mr-0.5 hidden items-center gap-1 text-[11px] font-medium text-ink-3 sm:inline-flex">
            <Move size={12} aria-hidden="true" />
            Move
          </span>
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Move diagram left"
            title="Move left (Left arrow)"
            onClick={() => onPan(-panStep, 0)}
          >
            <ArrowLeft size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Move diagram up"
            title="Move up (Up arrow)"
            onClick={() => onPan(0, -panStep)}
          >
            <ArrowUp size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Move diagram down"
            title="Move down (Down arrow)"
            onClick={() => onPan(0, panStep)}
          >
            <ArrowDown size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Move diagram right"
            title="Move right (Right arrow)"
            onClick={() => onPan(panStep, 0)}
          >
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>

        <span className="hidden h-5 w-px bg-line sm:inline-block" aria-hidden="true" />

        <div className="flex items-center gap-1" role="group" aria-label="Zoom diagram">
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Zoom out"
            title="Zoom out (-)"
            disabled={!canZoomOut}
            onClick={onZoomOut}
          >
            <ZoomOut size={14} aria-hidden="true" />
          </button>
          <span
            className="min-w-12 text-center font-mono text-[11px] font-semibold text-ink tabular-nums"
            aria-live="polite"
            data-testid="mermaid-zoom-level"
          >
            {formatMermaidZoomPercent(state.zoom)}
          </span>
          <button
            type="button"
            className={CONTROL_BTN}
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={!canZoomIn}
            onClick={onZoomIn}
          >
            <ZoomIn size={14} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink transition-colors hover:border-ink-3 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-45"
          aria-label="Reset diagram position and zoom"
          title="Reset view (0)"
          disabled={isDefault}
          onClick={onReset}
        >
          <RotateCcw size={12} aria-hidden="true" />
          Reset
        </button>
      </div>

      <p className="text-[11px] text-ink-3">
        {hasPan
          ? `Offset ${Math.round(state.panX)}px, ${Math.round(state.panY)}px · Drag or Ctrl+scroll`
          : "Drag to move · Ctrl+scroll to zoom"}
      </p>
    </div>
  );
}
