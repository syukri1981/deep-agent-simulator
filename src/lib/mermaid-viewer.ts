export const MERMAID_VIEWER_MIN_ZOOM = 0.25;
export const MERMAID_VIEWER_MAX_ZOOM = 4;
export const MERMAID_VIEWER_DEFAULT_ZOOM = 1;
export const MERMAID_VIEWER_ZOOM_STEP = 0.25;
export const MERMAID_VIEWER_PAN_STEP = 64;
export const MERMAID_VIEWER_MAX_PAN = 2000;

export interface MermaidViewerState {
  zoom: number;
  panX: number;
  panY: number;
}

export function createMermaidViewerState(): MermaidViewerState {
  return {
    zoom: MERMAID_VIEWER_DEFAULT_ZOOM,
    panX: 0,
    panY: 0,
  };
}

export function clampMermaidZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MERMAID_VIEWER_DEFAULT_ZOOM;
  const clamped = Math.min(MERMAID_VIEWER_MAX_ZOOM, Math.max(MERMAID_VIEWER_MIN_ZOOM, zoom));
  return Math.round(clamped * 100) / 100;
}

export function clampMermaidPan(offset: number): number {
  if (!Number.isFinite(offset)) return 0;
  const clamped = Math.min(MERMAID_VIEWER_MAX_PAN, Math.max(-MERMAID_VIEWER_MAX_PAN, offset));
  return Math.round(clamped * 10) / 10;
}

export function zoomMermaidViewer(state: MermaidViewerState, delta: number): MermaidViewerState {
  if (!Number.isFinite(delta)) return state;
  const nextZoom = clampMermaidZoom(state.zoom + delta);
  if (nextZoom === state.zoom) return state;
  return {
    ...state,
    zoom: nextZoom,
  };
}

export function zoomMermaidViewerIn(state: MermaidViewerState): MermaidViewerState {
  return zoomMermaidViewer(state, MERMAID_VIEWER_ZOOM_STEP);
}

export function zoomMermaidViewerOut(state: MermaidViewerState): MermaidViewerState {
  return zoomMermaidViewer(state, -MERMAID_VIEWER_ZOOM_STEP);
}

export function panMermaidViewer(state: MermaidViewerState, dx: number, dy: number): MermaidViewerState {
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  const panX = clampMermaidPan(state.panX + safeDx);
  const panY = clampMermaidPan(state.panY + safeDy);
  if (panX === state.panX && panY === state.panY) return state;
  return {
    ...state,
    panX,
    panY,
  };
}

export function formatMermaidZoomPercent(zoom: number): string {
  return `${Math.round(clampMermaidZoom(zoom) * 100)}%`;
}

export function isMermaidViewerDefault(state: MermaidViewerState): boolean {
  return (
    clampMermaidZoom(state.zoom) === MERMAID_VIEWER_DEFAULT_ZOOM &&
    clampMermaidPan(state.panX) === 0 &&
    clampMermaidPan(state.panY) === 0
  );
}
