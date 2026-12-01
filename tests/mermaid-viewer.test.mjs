import test from "node:test";
import assert from "node:assert/strict";
import {
  clampMermaidPan,
  clampMermaidZoom,
  createMermaidViewerState,
  formatMermaidZoomPercent,
  isMermaidViewerDefault,
  MERMAID_VIEWER_DEFAULT_ZOOM,
  MERMAID_VIEWER_MAX_PAN,
  MERMAID_VIEWER_MAX_ZOOM,
  MERMAID_VIEWER_MIN_ZOOM,
  MERMAID_VIEWER_PAN_STEP,
  MERMAID_VIEWER_ZOOM_STEP,
  panMermaidViewer,
  zoomMermaidViewer,
  zoomMermaidViewerIn,
  zoomMermaidViewerOut,
} from "@/lib/mermaid-viewer";

test("createMermaidViewerState returns centered 100% default viewport", () => {
  const initial = createMermaidViewerState();
  assert.deepEqual(initial, {
    zoom: MERMAID_VIEWER_DEFAULT_ZOOM,
    panX: 0,
    panY: 0,
  });
  assert.equal(isMermaidViewerDefault(initial), true);
  assert.equal(formatMermaidZoomPercent(initial.zoom), "100%");
});

test("zoom helpers step and clamp within configured min/max bounds", () => {
  let state = createMermaidViewerState();

  state = zoomMermaidViewerIn(state);
  assert.equal(state.zoom, 1 + MERMAID_VIEWER_ZOOM_STEP);
  assert.equal(formatMermaidZoomPercent(state.zoom), "125%");
  assert.equal(isMermaidViewerDefault(state), false);

  state = zoomMermaidViewerOut(state);
  assert.equal(state.zoom, MERMAID_VIEWER_DEFAULT_ZOOM);
  assert.equal(isMermaidViewerDefault(state), true);

  // Clamp at upper bound
  const maxed = zoomMermaidViewer(state, 100);
  assert.equal(maxed.zoom, MERMAID_VIEWER_MAX_ZOOM);
  assert.equal(zoomMermaidViewerIn(maxed), maxed);
  assert.equal(formatMermaidZoomPercent(maxed.zoom), "400%");

  // Clamp at lower bound
  const minned = zoomMermaidViewer(state, -100);
  assert.equal(minned.zoom, MERMAID_VIEWER_MIN_ZOOM);
  assert.equal(zoomMermaidViewerOut(minned), minned);
  assert.equal(formatMermaidZoomPercent(minned.zoom), "25%");

  // Non-finite inputs fall back safely
  assert.equal(clampMermaidZoom(Number.NaN), MERMAID_VIEWER_DEFAULT_ZOOM);
  assert.equal(zoomMermaidViewer(state, Number.POSITIVE_INFINITY), state);
});

test("pan helpers move coordinates, preserve zoom, and clamp within bounds", () => {
  const zoomed = zoomMermaidViewerIn(createMermaidViewerState());

  const moved = panMermaidViewer(zoomed, MERMAID_VIEWER_PAN_STEP, -MERMAID_VIEWER_PAN_STEP);
  assert.deepEqual(moved, {
    zoom: zoomed.zoom,
    panX: MERMAID_VIEWER_PAN_STEP,
    panY: -MERMAID_VIEWER_PAN_STEP,
  });
  assert.equal(isMermaidViewerDefault(moved), false);

  const clampedPositive = panMermaidViewer(moved, 99999, 99999);
  assert.equal(clampedPositive.panX, MERMAID_VIEWER_MAX_PAN);
  assert.equal(clampedPositive.panY, MERMAID_VIEWER_MAX_PAN);
  assert.equal(panMermaidViewer(clampedPositive, 100, 100), clampedPositive);

  const clampedNegative = panMermaidViewer(moved, -99999, -99999);
  assert.equal(clampedNegative.panX, -MERMAID_VIEWER_MAX_PAN);
  assert.equal(clampedNegative.panY, -MERMAID_VIEWER_MAX_PAN);

  assert.equal(clampMermaidPan(Number.NaN), 0);
  assert.equal(panMermaidViewer(zoomed, Number.NaN, 12.34).panX, 0);
  assert.equal(panMermaidViewer(zoomed, Number.NaN, 12.34).panY, 12.3);
});
