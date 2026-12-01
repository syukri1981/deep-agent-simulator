"use client";

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS3DObject, CSS3DRenderer } from "three/examples/jsm/renderers/CSS3DRenderer.js";
import { Activity, ArrowLeft, BrainCircuit, ChevronRight, CircleHelp, ExternalLink, Globe2, Layers3, LogOut, MapPinned, Plus, RefreshCw, ScanLine, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { employeeSignOutAction } from "@/app/employee/actions";
import { MOD_WORKSPACE_WORKFLOWS, type ModWorkspaceTelemetrySnapshot, type ModWorkspaceWorkflowId } from "@/lib/employee/mod-workspace-format";
import { createDefaultModWorkspacePlan, MAX_MOD_WORKSPACE_WIDGETS, MAX_MOD_WORKSPACE_WIDGET_CONTENT, parseModWorkspacePlan, type ModWorkspaceWidget, type ModWorkspaceWidgetKind, type ModWorkspaceWidgetRenderMode } from "@/lib/employee/mod-workspace-widget-plan";
import { displayErrorDocument, isSafeModWorkspaceUrl, restrictedModWorkspaceDocument, sanitizeModWorkspaceMarkup } from "@/lib/employee/mod-workspace-display";
import { ThemeSwitcher } from "@/components/ThemeSwitcher";
import { renderMermaidSvg } from "@/lib/mermaid-client";
import { colorHue, DEFAULT_THEME, readTheme, type ThemeSettings } from "@/lib/theme";

interface Props {
  botId: number;
  botName: string;
  botTitle: string;
  employeeName: string;
  department: string;
  workspaceLabel: string;
  initialTelemetry: ModWorkspaceTelemetrySnapshot;
}

const WORKFLOW_BY_ID = new Map(MOD_WORKSPACE_WORKFLOWS.map((workflow) => [workflow.id, workflow]));
const INITIAL_MAP = { latitude: -6.2088, longitude: 106.8456, label: "Jakarta · illustrative map center" };
const FLOW_STAGES: Record<ModWorkspaceWorkflowId, string[]> = {
  employee_chat: ["Request", "Policy", "Context", "Assistant", "Reply"],
  chat: ["Message", "Context", "Assistant", "Response"],
  scrum: ["Tasks", "Stand-up", "Summary", "Follow-up"],
  meeting: ["Notes", "Agenda", "Brief", "Summary"],
  sdlc_report: ["Signals", "Context", "Report", "Review"],
  tools: ["Request", "Policy", "Tool", "Validate", "Audit"],
};

interface SceneActions {
  openWidget: (widgetId: string) => void;
  hoverWidget: (widgetId: string | null) => void;
}
interface WidgetSurface {
  widget: ModWorkspaceWidget;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  group: THREE.Group;
  frameMesh: THREE.Mesh;
  faceMesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  displayFrame?: HTMLIFrameElement;
  displayOverlay?: HTMLDivElement;
  displayOverlayObject?: CSS3DObject;
  clickMask?: THREE.Mesh;
}
interface WidgetRenderState {
  telemetry: ModWorkspaceTelemetrySnapshot;
  botName: string;
  botTitle: string;
  report: string;
  coordinates: MapCoordinates;
  activeWidgetId: string | null;
  hoveredWidgetId: string | null;
  tick: number;
  palette: WorkspacePalette;
}
interface SceneHandles {
  widgets: Map<string, WidgetSurface>;
  setActiveWidget: (id: string | null) => void;
  updateWidgets: (state: WidgetRenderState) => void;
  updateTheme: (theme: ThemeSettings) => void;
}
interface MapCoordinates {
  latitude: number;
  longitude: number;
  label: string;
}
interface WorkspacePalette {
  hue: number;
  light: boolean;
  contrast: boolean;
  accent: string;
  accentSecondary: string;
  background: string;
  fog: string;
  floor: string;
  tableBase: string;
  tableTop: string;
  grid: string;
  text: string;
  body: string;
  muted: string;
  cardTop: string;
  cardBottom: string;
  node: string;
  nodeBorder: string;
  nodeText: string;
}

function getWorkspacePalette(settings: ThemeSettings): WorkspacePalette {
  const hue = settings.theme === "custom" ? colorHue(settings.customColor) : settings.theme === "contrast" ? settings.randomHue : 260;
  const light = settings.theme === "light" || settings.theme === "custom";
  const contrast = settings.theme === "contrast";
  const accent = `hsl(${hue} ${contrast ? 100 : 82}% ${light ? 38 : contrast ? 65 : 74}%)`;
  const secondaryHue = (hue + 72) % 360;
  const accentSecondary = `hsl(${secondaryHue} ${contrast ? 100 : 82}% ${light ? 40 : contrast ? 70 : 76}%)`;
  return {
    hue, light, contrast, accent, accentSecondary,
    background: `hsl(${hue} ${light ? 35 : 25}% ${light ? 92 : 16}%)`,
    fog: `hsl(${hue} ${light ? 35 : 25}% ${light ? 92 : 16}%)`,
    floor: `hsl(${hue} ${light ? 25 : 20}% ${light ? 85 : 22}%)`,
    tableBase: `hsl(${hue} ${light ? 24 : 24}% ${light ? 72 : 19}%)`,
    tableTop: `hsl(${hue} ${light ? 28 : 26}% ${light ? 83 : 24}%)`,
    grid: contrast ? "rgba(255,255,255,.22)" : light ? `hsla(${hue} 78% 35% / .20)` : `hsla(${hue} 90% 78% / .2)`,
    text: light ? "#172033" : "#f6f7ff",
    body: light ? "#29364d" : "#dbe5f5",
    muted: light ? "#4b5b74" : "#bdc9da",
    cardTop: contrast ? "#090a0e" : light ? "#ffffff" : `hsl(${hue} 43% 15%)`,
    cardBottom: contrast ? "#030407" : light ? `hsl(${hue} 36% 95%)` : `hsl(${hue} 40% 9%)`,
    node: light ? "rgba(255,255,255,.96)" : contrast ? "rgba(0,0,0,.98)" : "rgba(8,13,27,.97)",
    nodeBorder: contrast ? "rgba(255,255,255,.8)" : `${accent}`,
    nodeText: light ? "#1b2940" : "#f5f7ff",
  };
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string, weight = 500, align: CanvasTextAlign = "left", maxWidth = 560) {
  ctx.font = `${weight} ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(value, x, y, maxWidth);
}

function wrappedText(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number, size: number, color: string, weight = 600) {
  ctx.font = `${weight} ${size}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const words = value.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  let truncated = false;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      if (lines.length >= maxLines) { truncated = true; break; }
      line = word;
    } else line = candidate;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (truncated && lines.length) {
    let last = lines.length - 1;
    let end = lines[last].trimEnd();
    while (end && ctx.measureText(`${end}…`).width > maxWidth) end = end.slice(0, -1);
    lines[last] = `${end}…`;
  }
  lines.forEach((item, index) => ctx.fillText(item, x, y + index * lineHeight, maxWidth));
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Every WebGL texture is sourced from a same-origin canvas drawn with Canvas2D only. */
function makeTexture(canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

function widgetAccent(widget: ModWorkspaceWidget, palette: WorkspacePalette): string {
  const hue = (palette.hue + (widget.kind === "map" ? 150 : widget.kind === "report" ? 70 : widget.kind === "agent" ? 35 : 0)) % 360;
  const saturation = palette.contrast ? 100 : 78;
  const lightness = palette.light ? 38 : palette.contrast ? 66 : 72;
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}

function drawProcessFlow(ctx: CanvasRenderingContext2D, workflowId: ModWorkspaceWorkflowId, y: number, accent: string, active: boolean, palette: WorkspacePalette) {
  const stages = FLOW_STAGES[workflowId];
  const nodeWidth = stages.length > 4 ? 88 : 102;
  const gap = stages.length > 4 ? 23 : 17;
  const totalWidth = stages.length * nodeWidth + (stages.length - 1) * gap;
  const startX = (620 - totalWidth) / 2;
  const nodeHeight = active ? 42 : 35;
  ctx.lineWidth = 2;
  stages.forEach((stage, index) => {
    const x = startX + index * (nodeWidth + gap);
    if (index > 0) {
      const arrowStart = x - gap + 2;
      const arrowEnd = x - 3;
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(arrowStart, y + nodeHeight / 2); ctx.lineTo(arrowEnd, y + nodeHeight / 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(arrowEnd - 6, y + nodeHeight / 2 - 5); ctx.lineTo(arrowEnd, y + nodeHeight / 2); ctx.lineTo(arrowEnd - 6, y + nodeHeight / 2 + 5); ctx.stroke();
    }
      ctx.fillStyle = palette.node;
      ctx.strokeStyle = palette.nodeBorder;
      ctx.lineWidth = 1.5;
      roundedRect(ctx, x, y, nodeWidth, nodeHeight, 8);
      ctx.fill(); ctx.stroke();
      text(ctx, stage, x + nodeWidth / 2, y + nodeHeight / 2 + 5, active ? 15 : 13, palette.nodeText, 750, "center", nodeWidth - 8);
  });
}

let mermaidSequence = 0;

function setCustomWidgetDocument(frame: HTMLIFrameElement, widget: ModWorkspaceWidget, displayTheme?: { background: string; text: string }) {
  frame.title = `${widget.title} widget display`;
  if (widget.renderMode === "url") {
    frame.removeAttribute("srcdoc");
    if (isSafeModWorkspaceUrl(widget.content)) frame.src = widget.content;
    else frame.srcdoc = displayErrorDocument("Enter a valid absolute HTTP(S) URL in the widget plan.", displayTheme);
    return;
  }
  frame.removeAttribute("src");
  if (widget.renderMode === "html") {
    frame.srcdoc = restrictedModWorkspaceDocument(sanitizeModWorkspaceMarkup(widget.content), displayTheme);
    return;
  }
  if (widget.renderMode === "svg") {
    const parsed = new DOMParser().parseFromString(widget.content, "image/svg+xml");
    const root = parsed.documentElement;
    if (parsed.querySelector("parsererror") || root.localName.toLowerCase() !== "svg") {
      frame.srcdoc = displayErrorDocument("Invalid SVG. Paste a complete SVG document and try again.", displayTheme);
      return;
    }
    root.setAttribute("width", "100%");
    root.setAttribute("height", "100%");
    root.setAttribute("preserveAspectRatio", "xMidYMid meet");
    frame.srcdoc = restrictedModWorkspaceDocument(`<div style="height:calc(100vh - 24px);display:grid;place-items:center">${sanitizeModWorkspaceMarkup(new XMLSerializer().serializeToString(root))}</div>`, displayTheme);
    return;
  }
  if (widget.renderMode === "mermaid") {
    frame.dataset.renderSource = widget.content;
    const renderToken = String(Number(frame.dataset.renderToken ?? "0") + 1);
    frame.dataset.renderToken = renderToken;
    frame.srcdoc = restrictedModWorkspaceDocument("<p style='padding:1rem;text-align:center'>Rendering Mermaid diagram…</p>", displayTheme);
    const source = widget.content;
    void (async () => {
      try {
        const renderedSvg = await renderMermaidSvg(`mod-workspace-diagram-${++mermaidSequence}`, source, "workspace-dark");
        if (!frame.isConnected || frame.dataset.renderSource !== source || frame.dataset.renderToken !== renderToken) return;
        const parsed = new DOMParser().parseFromString(renderedSvg, "image/svg+xml");
        const svg = parsed.documentElement;
        if (parsed.querySelector("parsererror") || svg.localName.toLowerCase() !== "svg") throw new Error("Invalid generated SVG");
        const viewBox = svg.getAttribute("viewBox");
        if (!viewBox) {
          const width = Number.parseFloat(svg.getAttribute("width") ?? "");
          const height = Number.parseFloat(svg.getAttribute("height") ?? "");
          if (!(width > 0 && height > 0)) throw new Error("Missing diagram dimensions");
          svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        }
        svg.removeAttribute("style");
        svg.setAttribute("width", "100%");
        svg.setAttribute("height", "100%");
        svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
        frame.srcdoc = restrictedModWorkspaceDocument(`<div class="mermaid-host">${sanitizeModWorkspaceMarkup(new XMLSerializer().serializeToString(svg))}</div>`, displayTheme);
      } catch {
        if (frame.isConnected) frame.srcdoc = displayErrorDocument("Diagram syntax could not be rendered. Check the Mermaid source and try again.", displayTheme);
      }
    })();
  }
}

function drawWidgetCanvas(
  canvas: HTMLCanvasElement,
  widget: ModWorkspaceWidget,
  telemetry: ModWorkspaceTelemetrySnapshot,
  botName: string,
  botTitle: string,
  report: string,
  coordinates: MapCoordinates,
  active: boolean,
  hovered: boolean,
  tick: number,
  palette: WorkspacePalette,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width: w, height: h } = canvas;
  const accent = widgetAccent(widget, palette);
  const metrics = telemetry.workflows.find((entry) => entry.workflow === widget.workflow);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = palette.cardBottom;
  ctx.fillRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, palette.cardTop);
  bg.addColorStop(1, palette.cardBottom);
  ctx.fillStyle = bg;
  ctx.shadowColor = accent;
  ctx.shadowBlur = active || hovered ? 24 : 8;
  roundedRect(ctx, 8, 8, w - 16, h - 16, 22);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = active ? 0.96 : hovered ? 0.78 : 0.52;
  ctx.lineWidth = active ? 4 : 2;
  roundedRect(ctx, 8, 8, w - 16, h - 16, 22);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.save();
  roundedRect(ctx, 20, 20, w - 40, h - 40, 14);
  ctx.clip();
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  const scanY = 30 + ((tick * 9) % (h - 60));
  const scan = ctx.createLinearGradient(0, scanY - 15, 0, scanY + 15);
  scan.addColorStop(0, "rgba(85,233,255,0)"); scan.addColorStop(0.5, palette.light ? "rgba(80,96,160,.035)" : "rgba(85,233,255,.09)"); scan.addColorStop(1, "rgba(85,233,255,0)");
  ctx.fillStyle = scan; ctx.fillRect(0, scanY - 15, w, 30);
  ctx.restore();

  text(ctx, `${widget.kind.toUpperCase()} WIDGET`, 30, 44, 14, accent, 800);
  text(ctx, widget.agent === "linked" ? `MANAGER · ${botName.toUpperCase().slice(0, 24)}` : "MANAGER · UNASSIGNED", w - 30, 44, 12, palette.muted, 700, "right", 330);
  text(ctx, widget.title.toUpperCase(), 30, 84, active ? 29 : 26, palette.text, 800, "left", w - 60);
  wrappedText(ctx, widget.content || "No widget note configured.", 30, 116, w - 60, 18, 2, 15, palette.body, 600);

  if (widget.kind === "process") {
    text(ctx, `${metrics?.calls24h ?? 0}`, 32, 166, 46, palette.text, 800);
    text(ctx, "RECORDED CALLS · 24H", 34, 188, 12, palette.muted, 700);
    text(ctx, `${metrics?.averageLatencyMs ?? 0} ms`, w - 30, 166, 27, accent, 800, "right");
    text(ctx, "MEAN LATENCY", w - 30, 188, 12, palette.muted, 700, "right");
    drawProcessFlow(ctx, widget.workflow, 212, accent, active, palette);
    text(ctx, `${metrics?.state.toUpperCase() ?? "IDLE"} · ${WORKFLOW_BY_ID.get(widget.workflow)?.label.toUpperCase() ?? "PROCESS"}`, 30, 282, 11, palette.body, 700);
  } else if (widget.kind === "agent") {
    text(ctx, botName, 32, 168, 32, palette.text, 800, "left", w - 64);
    text(ctx, botTitle || "Linked employee assistant", 32, 198, 16, palette.body, 600, "left", w - 64);
    text(ctx, `${telemetry.calls24h} calls · ${telemetry.failures} non-success · ${telemetry.averageLatencyMs} ms mean`, 32, 238, 14, accent, 700, "left", w - 64);
    text(ctx, "SCOPED TO THE SIGNED-IN EMPLOYEE", 32, 276, 11, palette.muted, 700);
  } else if (widget.kind === "report") {
    const reportText = report.trim() || `Awaiting a read-only report from ${botName}.`;
    wrappedText(ctx, reportText, 32, 170, w - 64, 24, 4, 18, palette.body, 650);
    text(ctx, `OBSERVED · ${telemetry.calls24h} CALLS / 24H · ${telemetry.openTasks} OPEN TASKS`, 32, 276, 11, palette.muted, 700);
  } else if (widget.kind === "map") {
    text(ctx, `${coordinates.latitude.toFixed(4)}, ${coordinates.longitude.toFixed(4)}`, 32, 166, 27, palette.text, 800);
    text(ctx, coordinates.label.toUpperCase(), 32, 194, 13, palette.body, 700, "left", w - 64);
    ctx.strokeStyle = palette.grid;
    for (let x = 34; x < w - 30; x += 27) { ctx.beginPath(); ctx.moveTo(x, 220); ctx.lineTo(x, 260); ctx.stroke(); }
    for (let y = 222; y < 264; y += 14) { ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(w - 32, y); ctx.stroke(); }
    ctx.fillStyle = accent; ctx.shadowColor = accent; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(w / 2, 240, 5 + Math.sin(tick * 0.08) * 1.5, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
    text(ctx, "OPENSTREETMAP · LOCATION IS USER-SET", 32, 282, 11, palette.muted, 700);
  } else {
    text(ctx, `RENDER MODE · ${widget.renderMode.toUpperCase()}`, 32, 170, 20, palette.text, 800, "left", w - 64);
    text(ctx, "RAISE THIS WIDGET TO VIEW ITS CUSTOM DISPLAY", 32, 204, 13, accent, 700, "left", w - 64);
    text(ctx, "HTML, URL, SVG, AND MERMAID CONTENT RUN IN A SANDBOXED FRAME.", 32, 239, 12, palette.body, 600, "left", w - 64);
    text(ctx, widget.agent === "linked" ? `MANAGED BY ${botName.toUpperCase()}` : "MANAGER · UNASSIGNED", 32, 278, 11, palette.muted, 700, "left", w - 64);
  }
  if (active) text(ctx, "CLICK OR PRESS ESC TO LOWER WIDGET", w - 30, h - 18, 11, accent, 700, "right");
}

function createWidgetSurface(scene: THREE.Scene, widget: ModWorkspaceWidget, index: number, count: number, data: Props, telemetry: ModWorkspaceTelemetrySnapshot, report: string, coordinates: MapCoordinates, tick: number, palette: WorkspacePalette) {
  const canvas = makeCanvas(620, 300);
  drawWidgetCanvas(canvas, widget, telemetry, data.botName, data.botTitle, report, coordinates, false, false, tick, palette);
  const texture = makeTexture(canvas);
  const depth = 0.09;
  const group = new THREE.Group();
  const width = 2.85;
  const height = 1.4;
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(width + 0.14, height + 0.14, depth),
    new THREE.MeshPhysicalMaterial({ color: palette.light ? "#edf0f7" : palette.contrast ? "#07080a" : "#061825", metalness: palette.light ? 0.18 : 0.74, roughness: palette.light ? 0.42 : 0.2, clearcoat: 1, clearcoatRoughness: 0.12, transparent: false, opacity: 1 }),
  );
  group.add(frame);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, toneMapped: false, depthWrite: true }),
  );
  plane.position.z = depth / 2 + 0.004;
  group.add(plane);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.3, height + 0.3),
    new THREE.MeshBasicMaterial({ color: widgetAccent(widget, palette), transparent: true, opacity: palette.light ? 0.045 : 0.1, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  glow.position.z = -depth / 2 - 0.01;
  group.add(glow);
  const angle = (Math.PI * 2 * index) / Math.max(count, 1) - Math.PI / 2;
  const radius = count <= 4 ? 3.25 : 4.05;
  const restPosition = new THREE.Vector3(Math.cos(angle) * radius, 0.34, Math.sin(angle) * radius);
  group.position.copy(restPosition);
  group.rotation.x = -Math.PI / 2;
  group.userData.widgetId = widget.id;
  group.userData.restPosition = restPosition;
  group.userData.popupPosition = new THREE.Vector3(0, 2.45, 0.8);
  group.userData.openProgress = 0;
  group.userData.active = false;
  group.userData.isWidget = true;
  let displayFrame: HTMLIFrameElement | undefined;
  let displayOverlay: HTMLDivElement | undefined;
  let displayOverlayObject: CSS3DObject | undefined;
  let clickMask: THREE.Mesh | undefined;
  if (widget.kind === "custom") {
    displayFrame = document.createElement("iframe");
    displayFrame.setAttribute("sandbox", "");
    displayFrame.setAttribute("referrerpolicy", "no-referrer");
    displayFrame.setAttribute("aria-hidden", "true");
    displayFrame.tabIndex = -1;
    displayFrame.style.cssText = `display:block;width:620px;height:300px;border:0;overflow:hidden;background:${palette.light ? palette.cardTop : palette.cardBottom};background-color:${palette.light ? palette.cardTop : palette.cardBottom};opacity:1;pointer-events:none`;
    const display = new CSS3DObject(displayFrame);
    display.position.set(0, 0, depth / 2 + 0.009);
    display.scale.set(width / 620, height / 300, 1);
    display.visible = true;
    display.userData.widgetId = widget.id;
    group.add(display);
    group.userData.displayObject = display;
    clickMask = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ color: "#ffffff", colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    clickMask.position.set(0, 0, depth / 2 + 0.016);
    clickMask.userData.widgetId = widget.id;
    clickMask.userData.widgetClickMask = true;
    group.add(clickMask);
    group.userData.clickMask = clickMask;
    setCustomWidgetDocument(displayFrame, widget, { background: palette.light ? palette.cardTop : palette.cardBottom, text: palette.text });
  } else {
    displayOverlay = document.createElement("div");
    displayOverlay.setAttribute("aria-hidden", "true");
    displayOverlay.style.cssText = `width:620px;height:300px;pointer-events:none;opacity:1;background-color:${palette.light ? palette.cardTop : palette.cardBottom};background-image:url(\"${canvas.toDataURL()}\");background-size:100% 100%;background-repeat:no-repeat`;
    displayOverlayObject = new CSS3DObject(displayOverlay);
    displayOverlayObject.position.set(0, 0, depth / 2 + 0.009);
    displayOverlayObject.scale.set(width / 620, height / 300, 1);
    displayOverlayObject.visible = false;
    displayOverlayObject.userData.widgetId = widget.id;
    group.add(displayOverlayObject);
    group.userData.displayOverlayObject = displayOverlayObject;
  }
  for (const child of group.children) child.userData.widgetId = widget.id;
  scene.add(group);
  return { widget, canvas, texture, group, frameMesh: frame, faceMesh: plane, glowMesh: glow, displayFrame, displayOverlay, displayOverlayObject, clickMask } satisfies WidgetSurface;
}

function createScene(host: HTMLDivElement, data: Props, widgets: ModWorkspaceWidget[], telemetry: ModWorkspaceTelemetrySnapshot, report: string, coordinates: MapCoordinates, theme: ThemeSettings, actions: React.MutableRefObject<SceneActions>, handlesRef: React.MutableRefObject<SceneHandles | null>) {
  let palette = getWorkspacePalette(theme);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.background);
  scene.fog = new THREE.FogExp2(palette.fog, palette.light ? 0.012 : 0.027);
  const camera = new THREE.PerspectiveCamera(39, (host.clientWidth || innerWidth) / (host.clientHeight || innerHeight), 0.1, 90);
  camera.position.set(0, 10.8, 17.4);
  camera.lookAt(0, 1.8, 0);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.setSize(host.clientWidth || innerWidth, host.clientHeight || innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
  host.appendChild(renderer.domElement);
  const cssRenderer = new CSS3DRenderer();
  cssRenderer.setSize(host.clientWidth || innerWidth, host.clientHeight || innerHeight);
  cssRenderer.domElement.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1";
  host.appendChild(cssRenderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.7, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.minDistance = 8;
  controls.maxDistance = 27;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.update();

  const hemisphere = new THREE.HemisphereLight(palette.light ? 0xffffff : palette.accent, palette.light ? 0x77839b : 0x10202a, palette.light ? 1.7 : 1.55);
  scene.add(hemisphere);
  const key = new THREE.DirectionalLight(palette.light ? 0xffffff : 0xe0f8ff, palette.light ? 2.5 : 3.1);
  key.position.set(-4.5, 12, 8);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);
  const cyanLight = new THREE.PointLight(palette.accent, palette.light ? 1.5 : 3.4, 13);
  cyanLight.position.set(-3, 3.6, 1.5);
  scene.add(cyanLight);
  const violetLight = new THREE.PointLight(palette.accentSecondary, palette.light ? 1.1 : 2.2, 12);
  violetLight.position.set(3.5, 4, -2.5);
  scene.add(violetLight);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 96), new THREE.MeshStandardMaterial({ color: palette.floor, metalness: palette.light ? 0.18 : 0.62, roughness: palette.light ? 0.68 : 0.42 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.34;
  floor.receiveShadow = true;
  scene.add(floor);
  const tableBase = new THREE.Mesh(new THREE.CylinderGeometry(7.05, 7.25, 0.42, 96), new THREE.MeshStandardMaterial({ color: palette.tableBase, metalness: palette.light ? 0.24 : 0.94, roughness: palette.light ? 0.45 : 0.24, emissive: palette.light ? "#ffffff" : palette.accent, emissiveIntensity: palette.light ? 0.03 : 0.09 }));
  tableBase.position.y = -0.06;
  tableBase.castShadow = true;
  tableBase.receiveShadow = true;
  scene.add(tableBase);
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(6.95, 7.05, 0.075, 96), new THREE.MeshPhysicalMaterial({ color: palette.tableTop, metalness: palette.light ? 0.18 : 0.52, roughness: palette.light ? 0.42 : 0.12, transparent: true, opacity: palette.light ? 0.96 : 0.88, clearcoat: 1, clearcoatRoughness: 0.09 }));
  tableTop.position.y = 0.18;
  tableTop.receiveShadow = true;
  scene.add(tableTop);
  const gridCanvas = makeCanvas(1024, 1024);
  const gridCtx = gridCanvas.getContext("2d");
  if (gridCtx) {
    gridCtx.fillStyle = palette.tableTop; gridCtx.fillRect(0, 0, 1024, 1024);
    gridCtx.strokeStyle = palette.grid; gridCtx.lineWidth = 2;
    for (let x = 0; x <= 1024; x += 64) { gridCtx.beginPath(); gridCtx.moveTo(x, 0); gridCtx.lineTo(x, 1024); gridCtx.stroke(); }
    for (let y = 0; y <= 1024; y += 64) { gridCtx.beginPath(); gridCtx.moveTo(0, y); gridCtx.lineTo(1024, y); gridCtx.stroke(); }
    gridCtx.strokeStyle = palette.accentSecondary; gridCtx.globalAlpha = 0.38; gridCtx.lineWidth = 2;
    gridCtx.beginPath(); gridCtx.arc(512, 512, 450, 0, Math.PI * 2); gridCtx.stroke();
  }
  const gridTexture = makeTexture(gridCanvas);
  const tableGrid = new THREE.Mesh(new THREE.PlaneGeometry(13.8, 13.8), new THREE.MeshBasicMaterial({ map: gridTexture, transparent: true, opacity: palette.light ? 0.28 : 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  tableGrid.rotation.x = -Math.PI / 2;
  tableGrid.position.y = 0.223;
  scene.add(tableGrid);
  const energyRings = new THREE.Group();
  energyRings.position.y = 0.24;
  scene.add(energyRings);
  [6.25, 5.15, 3.9, 2.6].forEach((radius, index) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, index === 0 ? 0.035 : 0.012, 8, 120), new THREE.MeshBasicMaterial({ color: index === 2 ? palette.accentSecondary : palette.accent, transparent: true, opacity: palette.light ? (index === 0 ? 0.4 : 0.2) : (index === 0 ? 0.58 : 0.34), toneMapped: false }));
    ring.rotation.x = Math.PI / 2;
    energyRings.add(ring);
  });
  const core = new THREE.Group();
  core.position.set(0, 1.1, 0.2);
  scene.add(core);
  const coreOuter = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), new THREE.MeshBasicMaterial({ color: palette.accentSecondary, wireframe: true, transparent: true, opacity: 0.78, toneMapped: false }));
  const coreInner = new THREE.Mesh(new THREE.OctahedronGeometry(0.31, 0), new THREE.MeshBasicMaterial({ color: palette.accent, transparent: true, opacity: 0.52, toneMapped: false }));
  core.add(coreOuter, coreInner);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.36, 1.6, 24, 1, true), new THREE.MeshBasicMaterial({ color: palette.accent, transparent: true, opacity: 0.075, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  beam.position.y = -0.92;
  core.add(beam);
  core.add(new THREE.PointLight(palette.accentSecondary, 2.2, 5));

  const particles = new Float32Array(360 * 3);
  for (let index = 0; index < 360; index++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.sqrt(Math.random()) * 6.6;
    particles[index * 3] = Math.cos(angle) * radius;
    particles[index * 3 + 1] = 0.35 + Math.random() * 4.2;
    particles[index * 3 + 2] = Math.sin(angle) * radius;
  }
  const particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute("position", new THREE.BufferAttribute(particles, 3));
  const particleMaterial = new THREE.PointsMaterial({ color: palette.accent, size: 0.035, transparent: true, opacity: palette.light ? 0.24 : 0.68, sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const particleField = new THREE.Points(particleGeometry, particleMaterial);
  scene.add(particleField);

  const widgetSurfaces = new Map<string, WidgetSurface>();
  widgets.forEach((widget, index) => widgetSurfaces.set(widget.id, createWidgetSurface(scene, widget, index, widgets.length, data, telemetry, report, coordinates, 0, palette)));
  const updateSceneTheme = (themeSettings: ThemeSettings) => {
    palette = getWorkspacePalette(themeSettings);
    scene.background = new THREE.Color(palette.background);
    (scene.fog as THREE.FogExp2).color.set(palette.fog);
    (floor.material as THREE.MeshStandardMaterial).color.set(palette.floor);
    const baseMaterial = tableBase.material as THREE.MeshStandardMaterial;
    baseMaterial.color.set(palette.tableBase);
    baseMaterial.emissive.set(palette.light ? "#ffffff" : palette.accent);
    baseMaterial.metalness = palette.light ? 0.24 : 0.94;
    baseMaterial.roughness = palette.light ? 0.45 : 0.24;
    const topMaterial = tableTop.material as THREE.MeshPhysicalMaterial;
    topMaterial.color.set(palette.tableTop);
    topMaterial.metalness = palette.light ? 0.18 : 0.52;
    topMaterial.roughness = palette.light ? 0.42 : 0.12;
    hemisphere.color.set(palette.light ? "#ffffff" : palette.accent);
    hemisphere.groundColor.set(palette.light ? "#77839b" : palette.floor);
    hemisphere.intensity = palette.light ? 1.7 : 1.55;
    key.color.set(palette.light ? "#ffffff" : "#e0f8ff");
    key.intensity = palette.light ? 2.5 : 3.1;
    cyanLight.color.set(palette.accent);
    cyanLight.intensity = palette.light ? 1.5 : 3.4;
    violetLight.color.set(palette.accentSecondary);
    violetLight.intensity = palette.light ? 1.1 : 2.2;
    if (gridCtx) {
      gridCtx.globalAlpha = 1;
      gridCtx.fillStyle = palette.tableTop;
      gridCtx.fillRect(0, 0, 1024, 1024);
      gridCtx.strokeStyle = palette.grid;
      gridCtx.lineWidth = 2;
      for (let x = 0; x <= 1024; x += 64) { gridCtx.beginPath(); gridCtx.moveTo(x, 0); gridCtx.lineTo(x, 1024); gridCtx.stroke(); }
      for (let y = 0; y <= 1024; y += 64) { gridCtx.beginPath(); gridCtx.moveTo(0, y); gridCtx.lineTo(1024, y); gridCtx.stroke(); }
      gridCtx.strokeStyle = palette.accentSecondary;
      gridCtx.globalAlpha = 0.38;
      gridCtx.beginPath(); gridCtx.arc(512, 512, 450, 0, Math.PI * 2); gridCtx.stroke();
      gridCtx.globalAlpha = 1;
      gridTexture.needsUpdate = true;
    }
    (tableGrid.material as THREE.MeshBasicMaterial).opacity = palette.light ? 0.28 : 0.7;
    energyRings.children.forEach((ring, index) => ((ring as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(index === 2 ? palette.accentSecondary : palette.accent));
    (coreOuter.material as THREE.MeshBasicMaterial).color.set(palette.accentSecondary);
    (coreInner.material as THREE.MeshBasicMaterial).color.set(palette.accent);
    (beam.material as THREE.MeshBasicMaterial).color.set(palette.accent);
    const coreLight = core.children.find((child) => child instanceof THREE.PointLight);
    if (coreLight instanceof THREE.PointLight) coreLight.color.set(palette.accentSecondary);
    particleMaterial.color.set(palette.accent);
    particleMaterial.opacity = palette.light ? 0.24 : 0.68;
    for (const surface of widgetSurfaces.values()) {
      const frameMaterial = surface.frameMesh.material as THREE.MeshPhysicalMaterial;
      frameMaterial.color.set(palette.light ? "#edf0f7" : palette.contrast ? "#07080a" : "#061825");
      frameMaterial.metalness = palette.light ? 0.18 : 0.74;
      frameMaterial.roughness = palette.light ? 0.42 : 0.2;
      (surface.glowMesh.material as THREE.MeshBasicMaterial).color.set(widgetAccent(surface.widget, palette));
      drawWidgetCanvas(surface.canvas, surface.widget, telemetry, data.botName, data.botTitle, report, coordinates, surface.group.userData.active as boolean, false, 0, palette);
      surface.texture.needsUpdate = true;
      if (surface.displayOverlay) {
        surface.displayOverlay.style.backgroundColor = palette.light ? palette.cardTop : palette.cardBottom;
        surface.displayOverlay.style.backgroundImage = `url(\"${surface.canvas.toDataURL()}\")`;
      }
      if (surface.displayFrame) {
        surface.displayFrame.style.background = palette.light ? palette.cardTop : palette.cardBottom;
        surface.displayFrame.style.backgroundColor = palette.light ? palette.cardTop : palette.cardBottom;
        surface.displayFrame.style.opacity = "1";
        if (surface.widget.renderMode !== "url") setCustomWidgetDocument(surface.displayFrame, surface.widget, { background: palette.light ? palette.cardTop : palette.cardBottom, text: palette.text });
      }
    }
  };

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDown: { x: number; y: number } | null = null;
  let hoveredId: string | null = null;
  const findWidget = (event: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(scene.children, true).find((entry) => typeof entry.object.userData.widgetId === "string");
    return hit?.object.userData.widgetId as string | undefined ?? null;
  };
  const onPointerDown = (event: PointerEvent) => { pointerDown = { x: event.clientX, y: event.clientY }; };
  const onPointerMove = (event: PointerEvent) => {
    const id = findWidget(event);
    renderer.domElement.style.cursor = id ? "pointer" : "grab";
    if (id === hoveredId) return;
    hoveredId = id;
    actions.current.hoverWidget(id);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!pointerDown || Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) > 7) { pointerDown = null; return; }
    pointerDown = null;
    const id = findWidget(event);
    if (id) actions.current.openWidget(id);
  };
  const onPointerLeave = () => { hoveredId = null; actions.current.hoverWidget(null); };
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerUp);
  renderer.domElement.addEventListener("pointerleave", onPointerLeave);

  const resize = new ResizeObserver(() => {
    const width = host.clientWidth || innerWidth;
    const height = host.clientHeight || innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    cssRenderer.setSize(width, height);
  });
  resize.observe(host);
  let animationFrame = 0;
  let disposed = false;
  const clock = new THREE.Clock();
  const animate = () => {
    if (disposed) return;
    animationFrame = requestAnimationFrame(animate);
    const delta = clock.getDelta();
    const elapsed = clock.elapsedTime;
    coreOuter.rotation.y += 0.004;
    coreOuter.rotation.x += 0.0014;
    coreInner.rotation.y -= 0.006;
    coreInner.scale.setScalar(0.82 + Math.sin(elapsed * 2.2) * 0.07);
    energyRings.rotation.y += 0.0009;
    particleField.rotation.y += 0.00012;
    const raisedSurface = Array.from(widgetSurfaces.values()).find((surface) => surface.group.userData.active);
    const raisedCustomWidget = raisedSurface?.widget.kind === "custom";
    for (const { group } of widgetSurfaces.values()) {
      const progress = THREE.MathUtils.damp(group.userData.openProgress as number, group.userData.active ? 1 : 0, 5.5, delta);
      group.userData.openProgress = progress;
      const restPosition = group.userData.restPosition as THREE.Vector3;
      const popupPosition = group.userData.popupPosition as THREE.Vector3;
      group.position.lerpVectors(restPosition, popupPosition, progress);
      const facingYaw = Math.atan2(camera.position.x - popupPosition.x, camera.position.z - popupPosition.z);
      group.rotation.x = -Math.PI / 2 + progress * Math.PI / 2;
      group.rotation.y = facingYaw * progress;
      group.scale.setScalar(1 + progress * 0.32);
      const displayObject = group.userData.displayObject as CSS3DObject | undefined;
      if (displayObject) displayObject.visible = true;
      const displayOverlayObject = group.userData.displayOverlayObject as CSS3DObject | undefined;
      if (displayOverlayObject) displayOverlayObject.visible = group.userData.active;
      const clickMask = group.userData.clickMask as THREE.Mesh | undefined;
      if (clickMask) clickMask.visible = !group.userData.active;
    }
    controls.update();
    renderer.render(scene, camera);
    cssRenderer.render(scene, camera);
    const raisedDisplay = raisedCustomWidget ? raisedSurface?.displayFrame : raisedSurface?.displayOverlay;
    if (raisedDisplay?.parentElement && raisedDisplay.parentElement.lastElementChild !== raisedDisplay) raisedDisplay.parentElement.appendChild(raisedDisplay);
  };
  animate();
  handlesRef.current = {
    widgets: widgetSurfaces,
    setActiveWidget: (id) => {
      for (const [widgetId, surface] of widgetSurfaces) {
        const active = widgetId === id;
        surface.group.userData.active = active;
        for (const mesh of [surface.frameMesh, surface.faceMesh, surface.glowMesh]) {
          mesh.renderOrder = active ? 100 : 0;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const material of materials) {
            material.depthTest = true;
            material.depthWrite = mesh !== surface.glowMesh;
            material.transparent = mesh === surface.glowMesh;
            material.needsUpdate = true;
          }
        }
      }
    },
    updateWidgets: (state) => {
      for (const [id, surface] of widgetSurfaces) {
        const active = state.activeWidgetId === id;
        drawWidgetCanvas(surface.canvas, surface.widget, state.telemetry, state.botName, state.botTitle, state.report, state.coordinates, active, state.hoveredWidgetId === id, state.tick, state.palette);
        surface.texture.needsUpdate = true;
        if (surface.displayOverlay) surface.displayOverlay.style.backgroundImage = `url(\"${surface.canvas.toDataURL()}\")`;
      }
    },
    updateTheme: updateSceneTheme,
  };

  return () => {
    disposed = true;
    cancelAnimationFrame(animationFrame);
    resize.disconnect();
    controls.dispose();
    renderer.domElement.removeEventListener("pointerdown", onPointerDown);
    renderer.domElement.removeEventListener("pointermove", onPointerMove);
    renderer.domElement.removeEventListener("pointerup", onPointerUp);
    renderer.domElement.removeEventListener("pointercancel", onPointerUp);
    renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
    for (const surface of widgetSurfaces.values()) {
      if (surface.displayFrame) { surface.displayFrame.src = "about:blank"; surface.displayFrame.srcdoc = ""; }
    }
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
      object.geometry.dispose();
      const material = object.material;
      for (const entry of Array.isArray(material) ? material : [material]) {
        if ("map" in entry && entry.map instanceof THREE.Texture) entry.map.dispose();
        entry.dispose();
      }
    });
    gridTexture.dispose();
    particleGeometry.dispose();
    particleMaterial.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    cssRenderer.domElement.remove();
    handlesRef.current = null;
  };
}

export default function ModWorkspaceConsole({ botId, botName, botTitle, employeeName, department, workspaceLabel, initialTelemetry }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const actionsRef = useRef<SceneActions>({ openWidget: () => {}, hoverWidget: () => {} });
  const activeWidgetIdRef = useRef<string | null>(null);
  const sceneCleanupRef = useRef<(() => void) | null>(null);
  const reportSessionRef = useRef<string | null>(null);
  const [telemetry, setTelemetry] = useState(initialTelemetry);
  const [workspaceTheme, setWorkspaceTheme] = useState<ThemeSettings>(DEFAULT_THEME);
  const themeRef = useRef<ThemeSettings>(DEFAULT_THEME);
  const workspacePalette = useMemo(() => getWorkspacePalette(workspaceTheme), [workspaceTheme]);
  const [widgetPlan, setWidgetPlan] = useState<ModWorkspaceWidget[]>(createDefaultModWorkspacePlan);
  const [planReady, setPlanReady] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [selectedWidgetId, setSelectedWidgetId] = useState("widget-employee_chat");
  const [activeWidgetId, setActiveWidgetId] = useState<string | null>(null);
  const [hoveredWidgetId, setHoveredWidgetId] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [reportExpanded, setReportExpanded] = useState(false);
  const [report, setReport] = useState("");
  const [reportSource, setReportSource] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState("");
  const [mapCoordinates, setMapCoordinates] = useState<MapCoordinates>(INITIAL_MAP);
  const [mapDraft, setMapDraft] = useState({ latitude: String(INITIAL_MAP.latitude), longitude: String(INITIAL_MAP.longitude) });
  const [mapCoordsError, setMapCoordsError] = useState("");
  const selectedWidget = widgetPlan.find((widget) => widget.id === selectedWidgetId) ?? widgetPlan[0];
  const selectedWorkflow = WORKFLOW_BY_ID.get(selectedWidget.workflow) ?? MOD_WORKSPACE_WORKFLOWS[0];
  const selectedTelemetry = telemetry.workflows.find((workflow) => workflow.workflow === selectedWidget.workflow);
  const storageKey = `mod-workspace-widget-plan-v1-${botId}`;
  const mapBox = `${mapCoordinates.longitude - 0.06},${mapCoordinates.latitude - 0.04},${mapCoordinates.longitude + 0.06},${mapCoordinates.latitude + 0.04}`;
  const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(mapBox)}&layer=mapnik&marker=${mapCoordinates.latitude},${mapCoordinates.longitude}`;
  const successRate = telemetry.calls24h ? Math.round(telemetry.successes / telemetry.calls24h * 100) : null;
  const reportWidgetCount = widgetPlan.filter((widget) => widget.kind === "report").length;

  const setActiveWidget = useCallback((id: string | null) => {
    activeWidgetIdRef.current = id;
    handlesRef.current?.setActiveWidget(id);
    setActiveWidgetId(id);
  }, []);
  const toggleActiveWidget = useCallback((id: string) => {
    setActiveWidget(activeWidgetIdRef.current === id ? null : id);
  }, [setActiveWidget]);

  useEffect(() => {
    const syncTheme = (event?: Event) => {
      const next = event instanceof CustomEvent ? event.detail as ThemeSettings : readTheme();
      themeRef.current = next;
      setWorkspaceTheme(next);
      handlesRef.current?.updateTheme(next);
    };
    syncTheme();
    const themeObserver = new MutationObserver(() => syncTheme());
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style"] });
    window.addEventListener("radof-theme", syncTheme);
    window.addEventListener("storage", syncTheme);
    return () => {
      themeObserver.disconnect();
      window.removeEventListener("radof-theme", syncTheme);
      window.removeEventListener("storage", syncTheme);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored) {
          const parsed = parseModWorkspacePlan(JSON.parse(stored) as unknown);
          if (parsed) {
            setWidgetPlan(parsed);
            setSelectedWidgetId(parsed[0].id);
          }
        }
      } catch {
        // Ignore malformed or unavailable browser storage and use the safe default plan.
      }
      setPlanReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [storageKey]);

  useEffect(() => {
    if (!planReady) return;
    try { localStorage.setItem(storageKey, JSON.stringify(widgetPlan)); }
    catch { /* The current plan remains usable until the page is closed. */ }
  }, [planReady, storageKey, widgetPlan]);

  useEffect(() => {
    actionsRef.current = {
      openWidget: (id) => {
        const widget = widgetPlan.find((entry) => entry.id === id);
        if (!widget) return;
        setSelectedWidgetId(id);
        toggleActiveWidget(id);
      },
      hoverWidget: setHoveredWidgetId,
    };
  }, [widgetPlan, toggleActiveWidget]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      sceneCleanupRef.current?.();
      sceneCleanupRef.current = null;
      const host = hostRef.current;
      if (!host) return;
      try {
        sceneCleanupRef.current = createScene(host, { botId, botName, botTitle, employeeName, department, workspaceLabel, initialTelemetry }, widgetPlan, telemetry, report, mapCoordinates, themeRef.current, actionsRef, handlesRef);
        handlesRef.current?.setActiveWidget(activeWidgetIdRef.current);
      } catch (error) {
        console.error("MOD workspace holographic table could not start", error);
        setWebglFailed(true);
      }
    }, 180);
    return () => window.clearTimeout(timer);
    // Rebuild after edits settle; telemetry is painted into existing textures below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetPlan]);

  useEffect(() => () => { sceneCleanupRef.current?.(); }, []);

  useEffect(() => {
    handlesRef.current?.updateWidgets({ telemetry, botName, botTitle, report, coordinates: mapCoordinates, activeWidgetId, hoveredWidgetId, tick, palette: workspacePalette });
  }, [widgetPlan, telemetry, botName, botTitle, report, mapCoordinates, activeWidgetId, hoveredWidgetId, tick, workspacePalette]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 1100);
    const refreshTimer = window.setInterval(async () => {
      setRefreshing(true);
      try {
        const response = await fetch("/api/employee/mod-workspace/telemetry", { credentials: "same-origin", cache: "no-store" });
        if (response.ok) {
          const body = await response.json() as { telemetry?: ModWorkspaceTelemetrySnapshot };
          if (body.telemetry) setTelemetry(body.telemetry);
        }
      } catch {
        // Keep the last authorized server snapshot visible through transient network errors.
      } finally { setRefreshing(false); }
    }, 20_000);
    return () => { window.clearInterval(timer); window.clearInterval(refreshTimer); };
  }, []);

  useEffect(() => {
    if (!mapOpen && !reportExpanded && !planOpen && !activeWidgetId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMapOpen(false); setReportExpanded(false); setPlanOpen(false); setActiveWidget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mapOpen, reportExpanded, planOpen, activeWidgetId, setActiveWidget]);

  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/employee/mod-workspace/telemetry", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("Telemetry refresh failed.");
      const body = await response.json() as { telemetry?: ModWorkspaceTelemetrySnapshot };
      if (body.telemetry) setTelemetry(body.telemetry);
    } catch {
      setReportError("Could not refresh telemetry; showing the most recent server snapshot.");
      window.setTimeout(() => setReportError(""), 3500);
    } finally { setRefreshing(false); }
  }, []);

  function updateWidget(id: string, changes: Partial<Omit<ModWorkspaceWidget, "id">>) {
    setWidgetPlan((current) => current.map((widget) => widget.id === id ? { ...widget, ...changes } : widget));
  }

  function addWidget() {
    if (widgetPlan.length >= MAX_MOD_WORKSPACE_WIDGETS) return;
    const id = `widget-${crypto.randomUUID()}`;
    const item: ModWorkspaceWidget = { id, kind: "process", renderMode: "plain", workflow: "employee_chat", title: `Process ${widgetPlan.length + 1}`, content: "Recorded process telemetry · edit this note.", agent: "linked" };
    setWidgetPlan((current) => [...current, item]);
    setSelectedWidgetId(id);
  }

  function removeWidget(id: string) {
    if (widgetPlan.length <= 1) return;
    const next = widgetPlan.filter((widget) => widget.id !== id);
    setWidgetPlan(next);
    if (selectedWidgetId === id) setSelectedWidgetId(next[0].id);
    if (activeWidgetId === id) setActiveWidget(null);
  }

  function resetPlan() {
    const plan = createDefaultModWorkspacePlan();
    setWidgetPlan(plan);
    setSelectedWidgetId(plan[0].id);
    setActiveWidget(null);
  }

  async function runOrchestration() {
    if (reportBusy) return;
    setReportBusy(true);
    setReportError("");
    setReportExpanded(true);
    const sessionId = reportSessionRef.current ?? `emp-${crypto.randomUUID()}`;
    reportSessionRef.current = sessionId;
    const compact = telemetry.workflows.map((workflow) => ({
      workflow: WORKFLOW_BY_ID.get(workflow.workflow)?.label ?? workflow.workflow,
      calls24h: workflow.calls24h,
      callsLastHour: workflow.callsLastHour,
      successes: workflow.successes,
      failures: workflow.failures,
      averageLatencyMs: workflow.averageLatencyMs,
      providerReportedTokens: workflow.reportedTokens,
      state: workflow.state,
    }));
    const configuredWidgets = widgetPlan.map(({ kind, workflow, title, content, agent }) => ({
      kind, workflow: WORKFLOW_BY_ID.get(workflow)?.label ?? workflow, title, content, manager: agent === "linked" ? botName : "unassigned",
    }));
    const prompt = `Create a concise read-only operations report for this employee's MOD workspace. Use only the supplied observed telemetry and widget plan. State clearly when a workflow has no recorded runs; do not infer trends from aggregates, invent causes, or claim you changed anything. Summarize total calls, failures, latency hotspots, open-task count, and up to three recommendations.\nOBSERVED WINDOW: 24 hours; snapshot at ${telemetry.generatedAt}; truncated=${telemetry.truncated}.\nWORKFLOWS: ${JSON.stringify(compact)}\nWIDGET PLAN: ${JSON.stringify(configuredWidgets)}\nOPEN TASK COUNT: ${telemetry.openTasks}.`;
    try {
      const response = await fetch("/api/employee/chat", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, message: prompt }),
      });
      const body = await response.json() as { messages?: { role: string; content: string; source: string; sourceLabel: string }[]; notice?: string; error?: string };
      if (!response.ok) throw new Error(body.error || "The orchestrator could not prepare a report.");
      const answer = body.messages?.findLast((message) => message.role === "assistant");
      if (!answer?.content) throw new Error("The assistant returned an empty report.");
      setReport(answer.content);
      setReportSource(answer.source === "model" ? answer.sourceLabel || botName : "Local workspace fallback");
      if (body.notice) setReportError(body.notice);
    } catch (error) {
      setReportError(error instanceof Error ? error.message : "The orchestrator could not prepare a report.");
    } finally { setReportBusy(false); }
  }

  function applyMapCoordinates() {
    const latitude = Number(mapDraft.latitude);
    const longitude = Number(mapDraft.longitude);
    if (!Number.isFinite(latitude) || latitude < -85 || latitude > 85 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      setMapCoordsError("Enter a valid latitude (−85 to 85) and longitude (−180 to 180).");
      return;
    }
    setMapCoordsError("");
    setMapCoordinates({ latitude, longitude, label: "User-entered coordinates · OSM" });
  }

  const openWidget = (widget: ModWorkspaceWidget) => {
    setSelectedWidgetId(widget.id);
    toggleActiveWidget(widget.id);
    setPlanOpen(false);
  };

  return (
    <main className="relative h-dvh w-full overflow-hidden font-mono selection:bg-cyan-300/30" style={{ backgroundColor: workspacePalette.background, color: workspacePalette.text }}>
      <div ref={hostRef} className="absolute inset-0 z-0 touch-none" aria-label="Interactive 3D widget-plan table; widgets lie flat until selected" />
      <div className="pointer-events-none absolute inset-0 z-[1]" style={{ backgroundImage: workspacePalette.light ? "radial-gradient(ellipse at center, transparent 28%, rgba(90,100,140,.05) 78%, rgba(50,55,85,.17) 100%)" : "radial-gradient(ellipse at center, transparent 20%, rgba(1,7,14,.24) 78%, rgba(1,5,11,.7) 100%)" }} />
      <div className="pointer-events-none absolute inset-0 z-[1] opacity-[.12]" style={{ backgroundImage: `linear-gradient(${workspacePalette.grid} 1px, transparent 1px)`, backgroundSize: "100% 5px" }} />

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 px-3 py-3 sm:px-6 sm:py-4 lg:px-8">
        <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-cyan-200/15 bg-[#061520]/85 px-2.5 py-2 shadow-[0_12px_50px_rgba(0,0,0,.3)] backdrop-blur-xl sm:gap-3 sm:px-4 sm:py-2.5">
          <div className="relative grid size-9 place-items-center rounded-xl border border-cyan-200/30 bg-cyan-300/10 text-cyan-100 shadow-[0_0_26px_rgba(80,230,255,.16)] sm:size-10"><Layers3 size={19} /><span className="absolute -right-1 -top-1 size-2 animate-pulse rounded-full bg-emerald-300 shadow-[0_0_10px_#57f5cc]" /></div>
          <div><p className="font-display text-xs font-extrabold tracking-[.15em] text-white sm:text-base sm:tracking-[.18em]">MOD<span className="text-cyan-300">{"//"}</span>WORKSPACE</p><p className="mt-0.5 hidden text-[9px] tracking-[.17em] text-cyan-100/50 sm:block">HOLOGRAPHIC WIDGET PLAN</p></div>
        </div>
        <div className="pointer-events-auto hidden items-center gap-2 lg:flex">
          <div className="flex items-center gap-2 rounded-lg border border-emerald-300/20 bg-[#061520]/75 px-3 py-2 text-[10px] tracking-wider text-emerald-100"><Activity size={13} className="text-emerald-300" /> OBSERVED · 24H{telemetry.truncated ? " · LATEST 500" : ""}</div>
          <div className="flex items-center gap-2 rounded-lg border border-violet-300/20 bg-[#061520]/75 px-3 py-2 text-[10px] tracking-wider text-violet-100"><BrainCircuit size={13} className="text-violet-300" /> MANAGER · {botName.toUpperCase().slice(0, 16)}</div>
        </div>
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
          <ThemeSwitcher placement="header" />
          <button type="button" onClick={() => setPlanOpen(true)} className="flex h-9 items-center gap-1.5 rounded-lg border border-violet-200/25 bg-[#061520]/85 px-2.5 text-[9px] font-bold text-violet-50 hover:border-violet-200/50 sm:px-3 sm:text-[10px]"><Layers3 size={13} /><span>Widget plan</span></button>
          <Link href="/smart-workstation" className="hidden rounded-lg border border-cyan-200/15 bg-[#061520]/80 px-3 py-2 text-[10px] font-bold text-cyan-50 hover:border-cyan-200/40 sm:inline-flex"><ArrowLeft size={13} className="mr-1" /> Workstation</Link>
          <form action={employeeSignOutAction}><input type="hidden" name="returnTo" value="mod-workspace" /><button type="submit" className="flex h-9 items-center gap-2 rounded-lg border border-cyan-200/15 bg-[#061520]/80 px-2.5 text-[10px] font-bold text-cyan-50 hover:border-cyan-200/40 sm:px-3" aria-label="Sign out of MOD Workspace"><LogOut size={14} /><span className="hidden sm:inline">Sign out</span></button></form>
        </div>
      </header>

      <aside className="pointer-events-auto absolute bottom-24 left-4 top-24 z-10 hidden w-[230px] flex-col gap-2 xl:flex">
        <section className="rounded-2xl border border-cyan-200/15 bg-[#04131e]/78 p-3 shadow-[0_20px_60px_rgba(0,0,0,.34)] backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-cyan-200/10 px-1 pb-2"><span className="text-[9px] font-bold tracking-[.2em] text-cyan-100/55">WIDGET PLAN</span><button type="button" onClick={() => setPlanOpen(true)} className="text-[9px] text-cyan-100/60 hover:text-cyan-50">EDIT</button></div>
          <div className="mt-2 space-y-1.5">
            {widgetPlan.map((widget, index) => {
              const active = selectedWidgetId === widget.id;
              const workflow = WORKFLOW_BY_ID.get(widget.workflow);
              return <button key={widget.id} type="button" onClick={() => openWidget(widget)} className={`group flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition ${active ? "border-cyan-200/35 bg-cyan-300/[.09]" : "border-transparent hover:border-cyan-200/15 hover:bg-white/[.035]"}`}>
                <span className="grid size-7 shrink-0 place-items-center rounded-lg border text-[9px] font-black" style={{ color: widgetAccent(widget, workspacePalette), borderColor: `color-mix(in srgb, ${widgetAccent(widget, workspacePalette)} 55%, transparent)`, background: `color-mix(in srgb, ${widgetAccent(widget, workspacePalette)} 12%, transparent)` }}>{String(index + 1).padStart(2, "0")}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[10px] font-bold text-cyan-50">{widget.title}</span><span className="mt-0.5 block text-[9px] text-cyan-100/45">{widget.kind} · {widget.agent === "linked" ? botName : "unassigned"}{widget.kind === "process" ? ` · ${telemetry.workflows.find((entry) => entry.workflow === widget.workflow)?.calls24h ?? 0} calls` : ""}</span></span>
                <ChevronRight size={13} className={active ? "text-cyan-200" : "text-cyan-100/25"} />
              </button>;
            })}
          </div>
        </section>
        <section className="rounded-2xl border border-cyan-200/12 bg-[#04131e]/72 p-3 text-[9px] leading-relaxed text-cyan-100/55 backdrop-blur-xl"><div className="mb-1 flex items-center gap-2 text-cyan-100/75"><ShieldCheck size={12} /> PRIVATE EMPLOYEE SCOPE</div>{workspaceLabel}: only this account&apos;s linked bot telemetry is queried. Prompt/reply bodies and provider credentials are not shown.</section>
      </aside>

      <aside className="pointer-events-auto absolute bottom-24 right-4 top-24 z-10 hidden w-[min(300px,24vw)] flex-col gap-3 xl:flex">
        <section className="rounded-2xl border border-violet-300/20 bg-[#071323]/82 p-4 shadow-[0_20px_60px_rgba(0,0,0,.38)] backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-[9px] font-extrabold tracking-[.15em] text-violet-200"><BrainCircuit size={14} /> AI WIDGET MANAGER</div><span className="rounded-full border border-violet-200/20 px-2 py-0.5 text-[8px] text-violet-100/65">{selectedWidget.agent === "linked" ? "ASSIGNED" : "UNASSIGNED"}</span></div>
          <h2 className="mt-3 font-display text-xl font-bold text-white">{selectedWidget.agent === "linked" ? botName : "No agent assigned"}</h2><p className="mt-1 text-[10px] leading-relaxed text-cyan-100/55">{selectedWidget.agent === "linked" ? `${botTitle || "Employee-linked assistant"} · ${employeeName}${department ? ` · ${department}` : ""}` : "This widget has no managing agent."}</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-cyan-200/10 bg-cyan-200/[.035] p-2.5"><p className="text-[8px] tracking-wider text-cyan-100/45">OBSERVED CALLS</p><p className="mt-1 font-display text-xl font-bold text-cyan-50">{selectedTelemetry?.calls24h ?? telemetry.calls24h}</p></div>
            <div className="rounded-xl border border-emerald-200/10 bg-emerald-200/[.035] p-2.5"><p className="text-[8px] tracking-wider text-emerald-100/45">SUCCESS RATE</p><p className="mt-1 font-display text-xl font-bold text-emerald-100">{successRate === null ? "—" : `${successRate}%`}</p></div>
          </div>
          <div className="mt-3 space-y-2 border-y border-cyan-200/10 py-3 text-[10px]">
            <div className="flex justify-between"><span className="text-cyan-100/45">AVG LATENCY</span><span className="text-cyan-50">{selectedTelemetry?.averageLatencyMs ?? telemetry.averageLatencyMs} ms</span></div>
            <div className="flex justify-between"><span className="text-cyan-100/45">OPEN TASKS</span><span className="text-cyan-50">{telemetry.openTasks}</span></div>
            <div className="flex justify-between"><span className="text-cyan-100/45">PROVIDER TOKENS</span><span className="text-cyan-50">{telemetry.tokenReportedCalls ? telemetry.reportedTokens.toLocaleString() : "—"}</span></div>
            <p className="-mt-1 text-[8px] text-cyan-100/35">Reported in {telemetry.tokenReportedCalls} of {telemetry.calls24h} calls; missing usage is not estimated.</p>
          </div>
          <button type="button" onClick={() => void runOrchestration()} disabled={reportBusy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-violet-200/30 bg-violet-300/10 px-3 py-2.5 text-[10px] font-extrabold tracking-[.1em] text-violet-50 transition hover:bg-violet-300/[.17] disabled:cursor-wait disabled:opacity-55"><Sparkles size={14} className={reportBusy ? "animate-pulse" : ""} />{reportBusy ? "ANALYZING OBSERVED DATA…" : "GENERATE REPORT"}</button>
          <p className="mt-2 text-[8px] leading-relaxed text-cyan-100/40">Read-only analysis via the linked employee assistant. It cannot dispatch tasks or change workflow state.</p>
          {reportError ? <p role="status" className="mt-2 text-[9px] leading-relaxed text-amber-200">{reportError}</p> : null}
        </section>
        <section className="rounded-2xl border border-emerald-200/15 bg-[#04131e]/78 p-3 backdrop-blur-xl">
          <div className="flex items-center justify-between text-[9px]"><span className="flex items-center gap-2 font-bold tracking-wider text-emerald-100/80"><Globe2 size={13} /> GEO WIDGET · OSM</span><button type="button" onClick={() => setMapOpen(true)} className="rounded-md border border-emerald-200/20 px-2 py-1 text-[8px] text-emerald-100/75 hover:bg-emerald-200/10">OPEN MAP</button></div>
          <p className="mt-2 text-[9px] leading-relaxed text-cyan-100/45">Location is editable and illustrative; current AI telemetry contains no geographic fields.</p>
        </section>
        {reportWidgetCount ? <button type="button" onClick={() => setReportExpanded(true)} className="flex items-center justify-between rounded-xl border border-violet-200/15 bg-[#061520]/75 px-3 py-2 text-[9px] text-violet-100/80 hover:bg-violet-200/[.06]"><span className="flex items-center gap-2"><ScanLine size={13} /> VIEW REPORT CARD</span><ChevronRight size={13} /></button> : null}
      </aside>

      <div className="pointer-events-auto absolute bottom-4 left-1/2 z-10 flex w-[min(760px,calc(100vw-1.25rem))] -translate-x-1/2 items-center justify-between gap-2 rounded-2xl border border-cyan-200/15 bg-[#04131e]/85 px-3 py-2.5 shadow-[0_20px_60px_rgba(0,0,0,.42)] backdrop-blur-xl sm:gap-3 sm:px-4 sm:py-3">
        <div className="min-w-0"><div className="flex items-center gap-2"><span className="size-1.5 shrink-0 animate-pulse rounded-full" style={{ background: widgetAccent(selectedWidget, workspacePalette), boxShadow: `0 0 9px ${widgetAccent(selectedWidget, workspacePalette)}` }} /><p className="truncate text-[9px] font-extrabold tracking-[.1em] text-white sm:text-[10px] sm:tracking-[.14em]">{selectedWidget.title.toUpperCase()}</p><span className="hidden rounded border border-cyan-100/15 px-1.5 py-0.5 text-[8px] text-cyan-100/50 md:inline">{activeWidgetId ? "RAISED · CLICK TO LOWER" : "FLAT · CLICK TO RAISE"}</span></div><p className="mt-1 truncate text-[8px] text-cyan-100/50 sm:text-[9px]">{selectedWorkflow.label} · {selectedWidget.agent === "linked" ? botName : "unassigned"} · {selectedTelemetry?.calls24h ?? 0} calls / 24h</p></div>
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {activeWidgetId ? <button type="button" onClick={() => setActiveWidget(null)} className="rounded-lg border border-cyan-200/15 px-2 py-2 text-[8px] text-cyan-100/75 hover:bg-cyan-200/10 sm:text-[9px]">LOWER</button> : null}
          <button type="button" onClick={() => void refreshNow()} disabled={refreshing} aria-label="Refresh telemetry" className="grid size-8 place-items-center rounded-lg border border-cyan-200/15 text-cyan-100/75 hover:bg-cyan-200/10 disabled:opacity-50 sm:size-9"><RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /></button>
          <button type="button" onClick={() => setMapOpen(true)} className="grid size-8 place-items-center rounded-lg border border-emerald-200/20 text-emerald-100/85 hover:bg-emerald-200/10 sm:size-9" aria-label="Open OpenStreetMap widget"><MapPinned size={15} /></button>
          <button type="button" onClick={() => setPlanOpen(true)} className="grid size-8 place-items-center rounded-lg border border-violet-200/25 text-violet-100/85 hover:bg-violet-200/10 sm:size-9" aria-label="Edit 3D widget plan"><Layers3 size={15} /></button>
          <button type="button" onClick={() => void runOrchestration()} disabled={reportBusy} className="grid size-8 place-items-center rounded-lg border border-violet-200/25 text-violet-100/85 hover:bg-violet-200/10 disabled:opacity-50 sm:size-9" aria-label="Generate orchestrator report"><Sparkles size={15} className={reportBusy ? "animate-pulse" : ""} /></button>
          <span className="hidden text-right text-[8px] text-cyan-100/40 lg:block">DRAG TO ORBIT<br />SCROLL TO ZOOM</span>
        </div>
      </div>

      {webglFailed ? <div className="pointer-events-none absolute inset-x-0 bottom-24 top-20 z-[2] flex items-center justify-center px-4"><div className="rounded-xl border border-amber-200/20 bg-[#071323]/90 px-4 py-3 text-center text-[10px] text-amber-100/80 backdrop-blur-xl">WebGL is unavailable; your widget plan and live telemetry controls remain available.</div></div> : null}

      {planOpen ? <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#01070d]/82 p-3 backdrop-blur-md sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPlanOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="widget-plan-title" className="relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-cyan-200/25 bg-[#061520]/97 shadow-[0_0_70px_rgba(72,226,255,.13)]">
          <header className="flex items-start justify-between gap-3 border-b border-cyan-100/10 px-4 py-4 sm:px-6"><div><p className="text-[9px] font-bold tracking-[.2em] text-cyan-200/65">PERSONAL HOLOGRAM CONFIGURATION</p><h2 id="widget-plan-title" className="mt-1 font-display text-2xl font-bold text-white">Widget plan</h2><p className="mt-1 max-w-xl text-[10px] leading-relaxed text-cyan-100/50">Choose which cards appear on the 3D table, set their display content, and assign the linked AI manager. Changes save in this browser for this employee&apos;s bot.</p></div><button type="button" onClick={() => setPlanOpen(false)} className="grid size-9 shrink-0 place-items-center rounded-lg border border-cyan-200/20 text-cyan-100/70 hover:bg-cyan-200/10" aria-label="Close widget plan"><X size={16} /></button></header>
          <div className="flex items-center justify-between gap-3 border-b border-cyan-100/10 px-4 py-3 sm:px-6"><p className="text-[9px] text-cyan-100/50">{widgetPlan.length} / {MAX_MOD_WORKSPACE_WIDGETS} widgets · items start flat; click a 3D card to raise it.</p><div className="flex gap-2"><button type="button" onClick={resetPlan} className="rounded-lg border border-cyan-100/15 px-2.5 py-2 text-[9px] text-cyan-100/70 hover:bg-white/5">RESET</button><button type="button" onClick={addWidget} disabled={widgetPlan.length >= MAX_MOD_WORKSPACE_WIDGETS} className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200/30 bg-cyan-200/[.08] px-2.5 py-2 text-[9px] font-bold text-cyan-50 hover:bg-cyan-200/[.14] disabled:opacity-40"><Plus size={12} /> ADD WIDGET</button></div></div>
          <div className="overflow-y-auto p-3 sm:p-5"><div className="space-y-3">
            {widgetPlan.map((widget, index) => <article key={widget.id} className="rounded-xl border border-cyan-100/12 bg-[#030e17]/75 p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-3"><p className="text-[9px] font-bold tracking-[.13em] text-cyan-100/55">WIDGET {String(index + 1).padStart(2, "0")}</p><div className="flex items-center gap-2"><button type="button" onClick={() => openWidget(widget)} className="rounded-md border border-cyan-100/15 px-2 py-1 text-[8px] text-cyan-100/70 hover:bg-cyan-100/5">PREVIEW</button><button type="button" onClick={() => removeWidget(widget.id)} disabled={widgetPlan.length <= 1} className="grid size-7 place-items-center rounded-md border border-rose-200/15 text-rose-200/75 hover:bg-rose-200/10 disabled:opacity-30" aria-label={`Remove ${widget.title}`}><Trash2 size={12} /></button></div></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-[9px] text-cyan-100/55">WIDGET TYPE<select value={widget.kind} onChange={(event) => { const kind = event.target.value as ModWorkspaceWidgetKind; updateWidget(widget.id, { kind, renderMode: kind === "custom" ? "html" : "plain", content: kind === "custom" ? "<section><h1>Widget content</h1><p>Replace this with HTML, SVG, Mermaid, or a URL.</p></section>" : widget.content.slice(0, 180) }); }} className="mt-1 w-full rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 text-[10px] text-white"><option value="process">Process telemetry</option><option value="agent">AI agent status</option><option value="report">Orchestrator report</option><option value="map">OpenStreetMap location</option><option value="custom">Custom display</option></select></label>
                <label className="text-[9px] text-cyan-100/55">WIDGET TITLE<input value={widget.title} maxLength={48} onChange={(event) => updateWidget(widget.id, { title: event.target.value.slice(0, 48) })} className="mt-1 w-full rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 text-[10px] text-white" /></label>
                {widget.kind === "custom" ? <label className="text-[9px] text-cyan-100/55">CUSTOM RENDER MODE<select value={widget.renderMode} onChange={(event) => updateWidget(widget.id, { renderMode: event.target.value as ModWorkspaceWidgetRenderMode, content: event.target.value === "url" ? "https://example.com" : event.target.value === "mermaid" ? "flowchart LR\n  A[Request] --> B[Agent]\n  B --> C[Response]" : event.target.value === "svg" ? "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 180\"><rect width=\"320\" height=\"180\" rx=\"18\" fill=\"#102c3b\"/><circle cx=\"160\" cy=\"90\" r=\"52\" fill=\"none\" stroke=\"#5bf6d6\" stroke-width=\"8\"/><text x=\"160\" y=\"98\" text-anchor=\"middle\" fill=\"#e7f6ff\" font-size=\"18\">SVG</text></svg>" : "<section><h1>Widget content</h1><p>Replace this with your safe HTML.</p></section>" })} className="mt-1 w-full rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 text-[10px] text-white"><option value="html">HTML code</option><option value="url">HTML from URL</option><option value="svg">SVG markup</option><option value="mermaid">Mermaid diagram</option></select></label> : null}
                {(widget.kind === "process" || widget.kind === "report") ? <label className="text-[9px] text-cyan-100/55">PROCESS / TELEMETRY SOURCE<select value={widget.workflow} onChange={(event) => updateWidget(widget.id, { workflow: event.target.value as ModWorkspaceWorkflowId })} className="mt-1 w-full rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 text-[10px] text-white">{MOD_WORKSPACE_WORKFLOWS.map((workflow) => <option key={workflow.id} value={workflow.id}>{workflow.label}</option>)}</select></label> : null}
                <label className="text-[9px] text-cyan-100/55">MANAGING AI AGENT<select value={widget.agent} onChange={(event) => updateWidget(widget.id, { agent: event.target.value as ModWorkspaceWidget["agent"] })} className="mt-1 w-full rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 text-[10px] text-white"><option value="linked">{botName} · linked employee agent</option><option value="unassigned">Unassigned · no manager</option></select></label>
                <label className="text-[9px] text-cyan-100/55 sm:col-span-2">{widget.kind === "custom" ? widget.renderMode === "url" ? "HTML SOURCE URL (HTTP OR HTTPS)" : `${widget.renderMode.toUpperCase()} SOURCE` : "DISPLAY CONTENT / NOTE"}<textarea value={widget.content} maxLength={widget.kind === "custom" ? MAX_MOD_WORKSPACE_WIDGET_CONTENT : 180} rows={widget.kind === "custom" ? 8 : 2} spellCheck={widget.kind === "custom" && widget.renderMode === "mermaid" ? false : undefined} onChange={(event) => updateWidget(widget.id, { content: widget.kind === "custom" ? event.target.value.slice(0, MAX_MOD_WORKSPACE_WIDGET_CONTENT) : event.target.value.replace(/[\r\n\t]+/g, " ").slice(0, 180) })} placeholder={widget.kind === "custom" ? widget.renderMode === "url" ? "https://example.com" : widget.renderMode === "mermaid" ? "flowchart LR\n  A --> B" : "Paste safe markup here" : "What should this widget show?"} className="mt-1 w-full resize-y rounded-lg border border-cyan-100/15 bg-[#020b13] px-2.5 py-2 font-mono text-[10px] leading-relaxed text-white placeholder:text-cyan-100/25" /><span className="mt-1 block text-right text-[8px] text-cyan-100/30">{widget.content.length}/{widget.kind === "custom" ? MAX_MOD_WORKSPACE_WIDGET_CONTENT : 180}</span>{widget.kind === "custom" && widget.renderMode === "url" && !isSafeModWorkspaceUrl(widget.content) ? <span className="mt-1 block text-amber-200">Enter an absolute HTTP(S) URL. Remote sites may block embedding.</span> : null}</label>
              </div>
            </article>)}
          </div><p className="mt-3 flex items-start gap-2 text-[9px] leading-relaxed text-cyan-100/40"><CircleHelp size={12} className="mt-0.5 shrink-0" />For privacy, widgets can only use the signed-in employee&apos;s linked assistant or stay unassigned. HTML and SVG are sanitized, and custom displays run in sandboxed frames; remote pages may prevent embedding.</p></div>
          <footer className="flex justify-end border-t border-cyan-100/10 px-4 py-3 sm:px-6"><button type="button" onClick={() => setPlanOpen(false)} className="rounded-lg border border-cyan-200/25 bg-cyan-200/[.08] px-4 py-2 text-[10px] font-bold text-cyan-50 hover:bg-cyan-200/[.14]">DONE</button></footer>
        </section>
      </div> : null}

      {reportExpanded ? <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#01070d]/78 p-4 backdrop-blur-md" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportExpanded(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="orchestrator-report-title" className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-violet-200/25 bg-[#061321]/95 p-5 shadow-[0_0_70px_rgba(151,123,255,.15)]">
          <div className="pointer-events-none absolute inset-0 opacity-[.08]" style={{ backgroundImage: "linear-gradient(rgba(157,137,255,.35) 1px, transparent 1px)", backgroundSize: "100% 6px" }} />
          <div className="relative flex items-start justify-between gap-4"><div><p className="text-[9px] font-bold tracking-[.2em] text-violet-200/65">HOLOGRAPHIC REPORT CARD · READ ONLY</p><h2 id="orchestrator-report-title" className="mt-1 font-display text-2xl font-bold text-white">Orchestrator analysis</h2><p className="mt-1 text-[10px] text-cyan-100/50">{reportSource || botName} · telemetry window 24h · {new Date(telemetry.generatedAt).toLocaleString()}</p></div><button type="button" onClick={() => setReportExpanded(false)} className="grid size-9 place-items-center rounded-lg border border-violet-200/20 text-violet-100/70 hover:bg-violet-200/10" aria-label="Close report"><X size={16} /></button></div>
          <div className="relative mt-4 max-h-[55dvh] overflow-auto whitespace-pre-wrap rounded-xl border border-violet-200/15 bg-[#030b14]/75 p-4 text-[12px] leading-relaxed text-cyan-50">{reportBusy ? "The linked assistant is reviewing the measured 24-hour telemetry snapshot…" : report || "No report has been generated yet. Run the orchestrator to request a read-only analysis of observed telemetry and your widget plan."}</div>
          <p className="relative mt-3 flex items-start gap-2 text-[9px] leading-relaxed text-cyan-100/45"><CircleHelp size={12} className="mt-0.5 shrink-0" />The assistant can fall back to a local workspace answer if no provider is configured. This page does not execute actions.</p>
        </section>
      </div> : null}

      {mapOpen ? <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#01070d]/82 p-3 backdrop-blur-md sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMapOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="osm-heading" className="relative w-full max-w-5xl overflow-hidden rounded-2xl border border-emerald-200/30 bg-[#04131b]/95 shadow-[0_0_80px_rgba(78,245,207,.17)]">
          <div className="flex items-center justify-between gap-4 border-b border-emerald-200/15 px-4 py-3 sm:px-6"><div><p className="flex items-center gap-2 text-[9px] font-bold tracking-[.19em] text-emerald-100/70"><MapPinned size={13} /> HOLOGRAPHIC MAP WIDGET · OPENSTREETMAP</p><h2 id="osm-heading" className="mt-1 font-display text-xl font-bold text-white">Location-linked workflow view</h2></div><button type="button" onClick={() => setMapOpen(false)} className="grid size-9 place-items-center rounded-lg border border-emerald-200/20 text-emerald-100/80 hover:bg-emerald-200/10" aria-label="Close map"><X size={16} /></button></div>
          <div className="grid md:grid-cols-[minmax(0,1fr)_260px]">
            <div className="relative min-h-[300px] border-b border-emerald-200/10 bg-[#03101a] md:min-h-[480px] md:border-b-0 md:border-r"><iframe key={mapUrl} src={mapUrl} title="OpenStreetMap coordinate map" referrerPolicy="no-referrer" loading="lazy" className="absolute inset-0 h-full w-full border-0 opacity-90" /><div className="pointer-events-none absolute inset-0 border-[10px] border-emerald-200/10 shadow-[inset_0_0_40px_rgba(60,255,218,.12)]" /><div className="pointer-events-none absolute left-4 top-4 rounded-lg border border-emerald-100/25 bg-[#03131c]/85 px-3 py-2 text-[9px] tracking-wider text-emerald-100/80 backdrop-blur">COORDINATE PIN · {mapCoordinates.latitude.toFixed(4)}, {mapCoordinates.longitude.toFixed(4)}</div></div>
            <div className="p-4 sm:p-5"><p className="text-[9px] tracking-[.18em] text-emerald-100/55">MAP LOCATION</p><p className="mt-2 text-[12px] font-bold text-white">{mapCoordinates.label}</p><p className="mt-2 text-[9px] leading-relaxed text-cyan-100/45">Current AI telemetry has no location fields. These coordinates are illustrative or manually entered, not inferred from process data.</p>
              <div className="mt-4 grid grid-cols-2 gap-2"><label className="text-[9px] text-cyan-100/55">LATITUDE<input type="number" step="0.0001" value={mapDraft.latitude} onChange={(event) => setMapDraft((current) => ({ ...current, latitude: event.target.value }))} className="mt-1 w-full rounded-lg border border-emerald-100/15 bg-[#020b13] px-2 py-2 text-[10px] text-white" /></label><label className="text-[9px] text-cyan-100/55">LONGITUDE<input type="number" step="0.0001" value={mapDraft.longitude} onChange={(event) => setMapDraft((current) => ({ ...current, longitude: event.target.value }))} className="mt-1 w-full rounded-lg border border-emerald-100/15 bg-[#020b13] px-2 py-2 text-[10px] text-white" /></label></div>
              {mapCoordsError ? <p role="alert" className="mt-2 text-[9px] text-amber-200">{mapCoordsError}</p> : null}<button type="button" onClick={applyMapCoordinates} className="mt-3 w-full rounded-lg border border-emerald-200/25 bg-emerald-200/[.07] px-3 py-2 text-[9px] font-bold tracking-wider text-emerald-50 hover:bg-emerald-200/[.13]">PROJECT COORDINATES</button>
              <a href={`https://www.openstreetmap.org/?mlat=${mapCoordinates.latitude}&mlon=${mapCoordinates.longitude}#map=12/${mapCoordinates.latitude}/${mapCoordinates.longitude}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[9px] text-cyan-100/55 hover:text-cyan-50">Open full map <ExternalLink size={11} /></a><p className="mt-4 text-[8px] leading-relaxed text-cyan-100/35">Map data © OpenStreetMap contributors · tiles load directly in the browser.</p>
            </div>
          </div>
        </section>
      </div> : null}
    </main>
  );
}
