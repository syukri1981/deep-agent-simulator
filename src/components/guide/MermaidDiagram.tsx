"use client";

/**
 * Renders one Mermaid chart in the guide.
 *
 * Mermaid ships a large browser bundle, so it is imported lazily inside an effect —
 * never on the server and never while the page is hydrating. Charts are static strings
 * authored in this repository (never user input) and render with `securityLevel: strict`,
 * so labels are plain text and click handlers are disabled. If rendering fails the raw
 * source is shown instead, which keeps the logic readable rather than blank.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { renderMermaidSvg } from "@/lib/mermaid-client";
import {
  createMermaidViewerState,
  MERMAID_VIEWER_PAN_STEP,
  panMermaidViewer,
  zoomMermaidViewerIn,
  zoomMermaidViewerOut,
  type MermaidViewerState,
} from "@/lib/mermaid-viewer";
import { MermaidViewerControlPanel } from "@/components/guide/MermaidViewerControlPanel";

let renderSequence = 0;

export function MermaidDiagram({ chart, title, caption }: { chart: string; title: string; caption?: string }) {
  const reactId = useId();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [viewerState, setViewerState] = useState<MermaidViewerState>(() => createMermaidViewerState());
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const id = `kirin-mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${++renderSequence}`;
    (async () => {
      try {
        const rendered = await renderMermaidSvg(id, chart, "guide-light");
        if (cancelled) return;
        setSvg(rendered);
        setError(null);
        setViewerState(createMermaidViewerState());
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "The diagram could not be rendered.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chart, reactId]);

  const handlePan = useCallback((dx: number, dy: number) => {
    setViewerState((prev) => panMermaidViewer(prev, dx, dy));
  }, []);

  const handleZoomIn = useCallback(() => {
    setViewerState((prev) => zoomMermaidViewerIn(prev));
  }, []);

  const handleZoomOut = useCallback(() => {
    setViewerState((prev) => zoomMermaidViewerOut(prev));
  }, []);

  const handleReset = useCallback(() => {
    setViewerState(createMermaidViewerState());
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !svg) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.deltaY < 0) {
        setViewerState((prev) => zoomMermaidViewerIn(prev));
      } else if (event.deltaY > 0) {
        setViewerState((prev) => zoomMermaidViewerOut(prev));
      }
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", onWheel);
    };
  }, [svg]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragRef.current = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support.
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.lastX;
    const dy = event.clientY - active.lastY;
    active.lastX = event.clientX;
    active.lastY = event.clientY;
    if (dx !== 0 || dy !== 0) {
      handlePan(dx, dy);
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors when pointer already left capture.
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        handlePan(-MERMAID_VIEWER_PAN_STEP, 0);
        break;
      case "ArrowRight":
        event.preventDefault();
        handlePan(MERMAID_VIEWER_PAN_STEP, 0);
        break;
      case "ArrowUp":
        event.preventDefault();
        handlePan(0, -MERMAID_VIEWER_PAN_STEP);
        break;
      case "ArrowDown":
        event.preventDefault();
        handlePan(0, MERMAID_VIEWER_PAN_STEP);
        break;
      case "+":
      case "=":
        event.preventDefault();
        handleZoomIn();
        break;
      case "-":
      case "_":
        event.preventDefault();
        handleZoomOut();
        break;
      case "0":
        event.preventDefault();
        handleReset();
        break;
    }
  };

  return (
    <figure className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
      <figcaption className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold">{title}</p>
          {caption && <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{caption}</p>}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm shrink-0"
          aria-expanded={showSource}
          onClick={() => setShowSource((value) => !value)}
        >
          {showSource ? "Hide source" : "Mermaid source"}
        </button>
      </figcaption>

      {svg ? (
        <>
          <MermaidViewerControlPanel
            state={viewerState}
            onPan={handlePan}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onReset={handleReset}
            panStep={MERMAID_VIEWER_PAN_STEP}
          />
          <div
            ref={viewportRef}
            tabIndex={0}
            role="region"
            aria-label={`${title} diagram viewport`}
            onKeyDown={handleKeyDown}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`relative flex h-[420px] touch-none items-center justify-center overflow-hidden rounded-xl border border-line bg-white p-2 select-none focus-visible:ring-2 focus-visible:ring-mint-600 focus-visible:outline-none sm:h-[500px] ${
              dragging ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            <div
              className={`mermaid-figure flex h-full w-full items-center justify-center [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-h-full [&_svg]:max-w-full ${
                dragging ? "" : "transition-transform duration-75 ease-out"
              }`}
              style={{
                transform: `translate3d(${viewerState.panX}px, ${viewerState.panY}px, 0) scale(${viewerState.zoom})`,
                transformOrigin: "center center",
              }}
              // The chart is authored in this repository and rendered with securityLevel "strict".
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        </>
      ) : error ? (
        <div className="rounded-xl border border-clay-500/40 bg-clay-50 p-3">
          <p className="text-[12px] font-semibold text-clay-800">This diagram could not be drawn in this browser.</p>
          <p className="mt-1 font-mono text-[11px] break-words text-clay-800/80">{error}</p>
          <p className="mt-1 text-[11px] text-ink-2">The Mermaid source below still describes the logic.</p>
        </div>
      ) : (
        <div className="grid h-40 place-items-center rounded-xl border border-dashed border-line-2 text-[12px] text-ink-3" role="status">
          Drawing the diagram…
        </div>
      )}

      {showSource && (
        <pre className="mt-2 max-h-72 overflow-auto rounded-xl bg-ink p-3 font-mono text-[11px] leading-relaxed text-mint-100">
          <code>{chart}</code>
        </pre>
      )}
    </figure>
  );
}
