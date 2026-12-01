"use client";

import * as THREE from "three";
import { CSS3DObject, CSS3DRenderer } from "three/examples/jsm/renderers/CSS3DRenderer.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { EmployeeWorkstationProjection } from "@/lib/employee/projection";
import type { SmartDisplayContent, SmartRoomItem, SmartRoomItemType, SmartWorkstationPreferences } from "@/lib/employee/workstation-preferences";
import { clampSmartRoomItem, DEFAULT_DISPLAY_CONTENT, isSafeSmartDisplayUrl, MAX_SMART_DISPLAY_CONTENT_LENGTH, MAX_SMART_ROOM_DISPLAYS, moveSmartRoomItem, SMART_ROOM_ITEM_TYPES, smartRoomItemPlanRotation } from "@/lib/employee/workstation-preferences";
import { buildHumanAvatar, type AvatarAgent } from "@/components/office/avatar-mesh";
import { renderMermaidSvg } from "@/lib/mermaid-client";
import type { TourAgentDTO } from "@/lib/types";

const THEMES = {
  mint: { wall: 0xe0eee8, floor: 0xc3d5ca, trim: 0x6dbb9d, desk: 0x845f49, rug: 0xa6d6c0, screen: 0x43b99b },
  sky: { wall: 0xdceaf3, floor: 0xb9cedd, trim: 0x70aaca, desk: 0x715c50, rug: 0x9bc8e1, screen: 0x4c9ed2 },
  lilac: { wall: 0xe9e1f2, floor: 0xcfc4dd, trim: 0xa387c6, desk: 0x785e4c, rug: 0xc4a7e1, screen: 0x9b72ce },
  sunset: { wall: 0xf1e4d9, floor: 0xdcc9b8, trim: 0xd59368, desk: 0x765340, rug: 0xe8b28b, screen: 0xe38b58 },
} as const;

const FAIRIES = [
  { name: "Moss", color: 0x53d6a6, wing: 0x9cf4db },
  { name: "Luma", color: 0xa985f5, wing: 0xd5b9ff },
  { name: "Pip", color: 0xffc45f, wing: 0xffe1a4 },
  { name: "Nix", color: 0x60c7ed, wing: 0xb0eaff },
  { name: "Bramble", color: 0xff8caf, wing: 0xffc5d4 },
  { name: "Glim", color: 0x8fda69, wing: 0xcaffaa },
] as const;

const ITEM_LABELS: Record<SmartRoomItemType, string> = {
  desk: "Desk", monitor: "Monitor", tv: "Large TV", chair: "Chair", rug: "Rug",
  plant: "Potted plant", shelf: "Bookcase", desktop: "Desktop tower", speaker: "Speaker",
  keyboard: "Keyboard", mouse: "Mouse", lamp: "Floor lamp", book: "Book", vase: "Vase",
};
interface Props {
  employee: EmployeeWorkstationProjection["employee"];
  orchestrator: TourAgentDTO;
  preferences: SmartWorkstationPreferences;
  onPreferencesChange(preferences: SmartWorkstationPreferences): Promise<boolean>;
  editorMode?: boolean;
}

interface SceneCallbacks {
  onItemClick(id: string, clientX: number, clientY: number): void;
  onFloorClick(x: number, z: number): void;
}
interface ContextMenuState { item: SmartRoomItem; x: number; y: number }
interface FloorplanDrag {
  id: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startZ: number;
  rect: { left: number; top: number; width: number; height: number };
}
const ITEM_FOOTPRINTS: Record<SmartRoomItemType, { width: number; depth: number }> = {
  desk: { width: 3.25, depth: 1.15 }, monitor: { width: 1.85, depth: 0.24 }, tv: { width: 2.45, depth: 0.5 },
  chair: { width: 0.9, depth: 1.05 }, rug: { width: 3.8, depth: 2.05 }, plant: { width: 0.52, depth: 0.52 },
  shelf: { width: 1.4, depth: 0.4 }, desktop: { width: 0.55, depth: 0.6 }, speaker: { width: 0.22, depth: 0.24 },
  keyboard: { width: 0.8, depth: 0.3 }, mouse: { width: 0.17, depth: 0.22 }, lamp: { width: 0.48, depth: 0.48 },
  book: { width: 0.3, depth: 0.22 }, vase: { width: 0.24, depth: 0.24 },
};
function normalizeFloorRotation(degrees: number): number {
  const wrapped = ((degrees % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

const ITEM_MARKS: Record<SmartRoomItemType, string> = {
  desk: "DESK", monitor: "MON", tv: "TV", chair: "CHAIR", rug: "RUG", plant: "PLANT", shelf: "SHELF",
  desktop: "PC", speaker: "SPKR", keyboard: "KEYS", mouse: "MOUSE", lamp: "LAMP", book: "BOOK", vase: "VASE",
};

function createLabel(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "rgba(18, 36, 32, 0.88)";
    context.beginPath();
    context.roundRect(10, 10, 492, 108, 28);
    context.fill();
    context.fillStyle = color;
    context.font = "bold 48px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text.slice(0, 24), 256, 65);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.2, 0.3, 1);
  return sprite;
}

function addBox(
  parent: THREE.Object3D,
  materials: Map<number, THREE.MeshStandardMaterial>,
  width: number,
  height: number,
  depth: number,
  color: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  let material = materials.get(color);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.04 });
    materials.set(color, material);
  }
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addPlant(parent: THREE.Object3D, materials: Map<number, THREE.MeshStandardMaterial>) {
  addBox(parent, materials, 0.48, 0.38, 0.48, 0x997052, 0, 0.2, 0);
  addBox(parent, materials, 0.12, 0.84, 0.12, 0x4f9467, 0, 0.78, 0);
  addBox(parent, materials, 0.48, 0.13, 0.13, 0x5ca574, -0.17, 0.91, 0);
  addBox(parent, materials, 0.13, 0.14, 0.48, 0x72b982, 0.13, 0.66, 0);
  addBox(parent, materials, 0.44, 0.12, 0.12, 0x71ae70, 0.12, 1.11, 0);
}

function makeFairy(
  parent: THREE.Object3D,
  materials: Map<number, THREE.MeshStandardMaterial>,
  index: number,
  name: string,
  bodyColor: number,
  wingColor: number,
): { root: THREE.Group; leftWing: THREE.Group; rightWing: THREE.Group; phase: number; baseY: number } {
  const root = new THREE.Group();
  parent.add(root);
  const body = new THREE.Group();
  root.add(body);
  addBox(body, materials, 0.26, 0.34, 0.22, bodyColor, 0, 0, 0);
  addBox(body, materials, 0.16, 0.22, 0.25, 0xf5d0aa, 0, 0.25, 0.01);
  addBox(body, materials, 0.2, 0.11, 0.27, bodyColor, 0, -0.19, 0);
  addBox(body, materials, 0.3, 0.24, 0.28, 0xf0c9a5, 0, 0.44, 0.02);
  addBox(body, materials, 0.33, 0.1, 0.32, bodyColor, 0, 0.57, -0.01);
  addBox(body, materials, 0.36, 0.08, 0.32, bodyColor, 0, 0.47, -0.07);
  for (const side of [-1, 1]) {
    addBox(body, materials, 0.045, 0.05, 0.025, 0x302b36, side * 0.075, 0.46, 0.16);
    addBox(body, materials, 0.1, 0.08, 0.12, bodyColor, side * 0.2, 0.04, 0);
    addBox(body, materials, 0.08, 0.18, 0.09, 0xf0c9a5, side * 0.2, -0.18, 0);
  }
  const wingMaterial = new THREE.MeshStandardMaterial({ color: wingColor, roughness: 0.3, metalness: 0.08, transparent: true, opacity: 0.82, emissive: wingColor, emissiveIntensity: 0.16 });
  const leftWing = new THREE.Group();
  const rightWing = new THREE.Group();
  leftWing.position.set(-0.12, 0.16, -0.12);
  rightWing.position.set(0.12, 0.16, -0.12);
  body.add(leftWing, rightWing);
  for (const wing of [leftWing, rightWing]) {
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.36, 0.055), wingMaterial);
    upper.position.set(0, 0.13, 0);
    upper.rotation.z = wing === leftWing ? -0.25 : 0.25;
    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 0.05), wingMaterial);
    lower.position.set(0, -0.13, 0.01);
    lower.rotation.z = wing === leftWing ? 0.18 : -0.18;
    wing.add(upper, lower);
  }
  const halo = new THREE.Mesh(new THREE.OctahedronGeometry(0.08, 0), new THREE.MeshBasicMaterial({ color: wingColor }));
  halo.position.set(0, 0.8, 0);
  root.add(halo);
  const label = createLabel(name, `#${new THREE.Color(bodyColor).getHexString()}`);
  label.position.set(0, 1.08, 0);
  root.add(label);
  return { root, leftWing, rightWing, phase: index * 2.1, baseY: 0 };
}

const HTML_DISPLAY_TAGS = new Set([
  "main", "section", "article", "header", "footer", "nav", "aside", "div", "span", "p",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td",
  "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "mark", "del", "ins", "a", "address", "data", "meter", "progress", "button", "input", "select", "option", "textarea",
  "code", "pre", "blockquote", "q", "abbr", "time", "figure", "figcaption", "details", "summary",
  "br", "hr", "wbr", "img", "picture", "svg", "g", "path", "rect", "circle", "ellipse", "line",
  "polyline", "polygon", "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "title", "desc", "style",
]);
const HTML_DROP_CONTENT_TAGS = new Set(["script", "iframe", "object", "embed", "form", "link", "meta", "base", "video", "audio", "source", "track", "template", "noscript"]);
const HTML_VOID_TAGS = new Set(["br", "hr", "wbr", "img", "col", "input"]);
const HTML_SAFE_ATTRIBUTES = new Set([
  "class", "id", "title", "alt", "width", "height", "colspan", "rowspan", "scope", "role", "dir", "lang", "type", "value", "placeholder", "checked", "selected", "min", "max", "step", "multiple", "readonly",
  "aria-label", "aria-hidden", "viewbox", "preserveaspectratio", "xmlns", "d", "fill", "fill-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "fill-opacity", "stop-color", "stop-opacity", "opacity",
  "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "x2", "y1", "y2", "points", "transform", "gradientunits", "gradienttransform",
  "offset", "font-family", "font-size", "text-anchor", "dominant-baseline", "vector-effect",
]);
const SVG_ATTRIBUTE_CASE: Record<string, string> = { viewbox: "viewBox", preserveaspectratio: "preserveAspectRatio", gradientunits: "gradientUnits", gradienttransform: "gradientTransform" };
const SVG_PAINT_ATTRIBUTES = new Set(["fill", "stroke", "stop-color"]);
const SAFE_SVG_PAINT = /^(?:none|currentcolor|#[0-9a-f]{3,8}|[a-z]{1,20}|rgba?\([0-9\s.,%]+\)|url\(#[a-z_][\w:.-]*\))$/i;

function escapeHtmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function sanitizeCssText(value: string): string {
  return value
    .replace(/@import\b[^;]*(?:;|$)/gi, "")
    .replace(/url\s*\([^)]*\)/gi, "none")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/(?:behavior|-moz-binding)\s*:[^;}]+;?/gi, "");
}

function escapeHtmlAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function sanitizeHtmlFragment(markup: string): string {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  const serialize = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtmlText(node.textContent ?? "");
    if (!(node instanceof Element)) return "";
    const tag = node.tagName.toLowerCase();
    if (HTML_DROP_CONTENT_TAGS.has(tag) || !HTML_DISPLAY_TAGS.has(tag)) return "";
    if (tag === "style") {
      const css = sanitizeCssText(node.textContent ?? "").replace(/<\/style/gi, "<\\/style");
      return `<style>${css}</style>`;
    }
    const attributes: string[] = [];
    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      const outputName = SVG_ATTRIBUTE_CASE[name] ?? name;
      if (tag === "a" && name === "href" && /^#[A-Za-z_][\w:.-]{0,127}$/.test(value)) {
        attributes.push(`href="${escapeHtmlAttribute(value)}"`);
      } else if (SVG_PAINT_ATTRIBUTES.has(name) && SAFE_SVG_PAINT.test(value.trim())) {
        attributes.push(`${outputName}="${escapeHtmlAttribute(value)}"`);
      } else if (HTML_SAFE_ATTRIBUTES.has(name) || name.startsWith("data-")) {
        if (name === "xmlns" && value !== "http://www.w3.org/2000/svg") continue;
        attributes.push(`${outputName}="${escapeHtmlAttribute(value)}"`);
      } else if (name === "style" && !/(?:url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding)/i.test(value)) {
        attributes.push(`style="${escapeHtmlAttribute(value)}"`);
      } else if (tag === "img" && name === "src" && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value)) {
        attributes.push(`src="${escapeHtmlAttribute(value)}"`);
      }
    }
    if (["button", "input", "select", "option", "textarea"].includes(tag)) attributes.push("disabled=\"\"");
    const outputTag = tag === "lineargradient" ? "linearGradient" : tag === "radialgradient" ? "radialGradient" : tag === "clippath" ? "clipPath" : tag;
    const open = `<${outputTag}${attributes.length ? ` ${attributes.join(" ")}` : ""}>`;
    if (HTML_VOID_TAGS.has(tag)) return open;
    return `${open}${Array.from(node.childNodes, serialize).join("")}</${outputTag}>`;
  };
  const headStyles = Array.from(parsed.head.querySelectorAll("style"), serialize).join("");
  return `${headStyles}${Array.from(parsed.body.childNodes, serialize).join("")}`;
}

function restrictedDocument(body: string): string {
  const policy = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src data:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#102c29;color:#f0fff8;font:16px system-ui,sans-serif}body>*{box-sizing:border-box}.mermaid-view{width:100%;height:100%;padding:0;display:grid;place-items:center}.mermaid-view svg{display:block;width:100%;height:100%;max-width:100%;max-height:100%}</style></head><body>${body}</body></html>`;
}

let diagramSequence = 0;
async function setDisplayDocument(frame: HTMLIFrameElement, content: SmartDisplayContent) {
  if (content.kind === "url") {
    if (!isSafeSmartDisplayUrl(content.content)) {
      frame.srcdoc = restrictedDocument("<main style='height:100%;display:grid;place-items:center;padding:1rem;text-align:center;color:#ffc5bf'><p>Only absolute HTTP or HTTPS display URLs are allowed.</p></main>");
      return;
    }
    // Explicit URL mode can run remote page scripts, but stays in a unique opaque origin
    // without same-origin access, forms, popups, downloads, or top-level navigation.
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = content.content;
    return;
  }
  frame.setAttribute("sandbox", "");
  if (content.kind === "html") {
    frame.removeAttribute("src");
    frame.srcdoc = restrictedDocument(sanitizeHtmlFragment(content.content));
    return;
  }
  try {
    const renderedSvg = await renderMermaidSvg(`smart-room-diagram-${++diagramSequence}`, content.content, "workspace-dark");
    const svgDocument = new DOMParser().parseFromString(renderedSvg, "image/svg+xml");
    const svg = svgDocument.documentElement;
    if (svg.localName.toLowerCase() !== "svg" || svgDocument.querySelector("parsererror")) throw new Error("Mermaid returned invalid SVG");
    const viewBox = svg.getAttribute("viewBox");
    if (!viewBox) {
      const width = Number.parseFloat(svg.getAttribute("width") ?? "");
      const height = Number.parseFloat(svg.getAttribute("height") ?? "");
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error("Mermaid SVG has no viewBox");
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }
    svg.removeAttribute("style");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const fittedSvg = new XMLSerializer().serializeToString(svg);
    frame.srcdoc = restrictedDocument(`<main class="mermaid-view">${fittedSvg}</main>`);
  } catch {
    frame.srcdoc = restrictedDocument("<main style='height:100%;display:grid;place-items:center;padding:1rem;text-align:center;color:#ffc5bf'><p>Diagram syntax could not be rendered. Edit the Mermaid source and try again.</p></main>");
  }
}

function addDisplay(
  group: THREE.Group,
  materials: Map<number, THREE.MeshStandardMaterial>,
  title: string,
  dimensions: { width: number; height: number; x: number; y: number; z: number; cssWidth: number; cssHeight: number },
  content: SmartDisplayContent,
  frames: HTMLIFrameElement[],
) {
  addBox(group, materials, dimensions.width, dimensions.height, 0.11, 0x1c282d, 0, dimensions.y, dimensions.z);
  const screen = document.createElement("iframe");
  screen.title = `${title} room display`;
  screen.setAttribute("sandbox", "");
  screen.setAttribute("referrerpolicy", "no-referrer");
  screen.setAttribute("aria-hidden", "true");
  screen.tabIndex = -1;
  screen.style.cssText = `display:block;width:${dimensions.cssWidth}px;height:${dimensions.cssHeight}px;border:0;overflow:hidden;background:#102c29;pointer-events:none`;
  const object = new CSS3DObject(screen);
  object.position.set(dimensions.x, dimensions.y, dimensions.z + 0.061);
  object.scale.set(dimensions.width / dimensions.cssWidth, (dimensions.height - 0.04) / dimensions.cssHeight, 1);
  group.add(object);
  frames.push(screen);
  void setDisplayDocument(screen, content);
}

function createFurniture(
  item: SmartRoomItem,
  materials: Map<number, THREE.MeshStandardMaterial>,
  rugColor: number,
  frames: HTMLIFrameElement[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = `room-item:${item.id}`;
  const oak = 0x845f49;
  switch (item.type) {
    case "desk":
      addBox(group, materials, 3.25, 0.13, 1.15, oak, 0, 0.96, 0);
      for (const x of [-1.43, 1.43]) for (const z of [-0.43, 0.43]) addBox(group, materials, 0.12, 0.92, 0.12, 0x5a4639, x, 0.46, z);
      break;
    case "monitor":
      addBox(group, materials, 0.11, 0.38, 0.11, 0x43515a, 0, 1.05, 0.12);
      addBox(group, materials, 0.58, 0.07, 0.27, 0x34434a, 0, 1.055, 0.18);
      addDisplay(group, materials, "Monitor", { width: 1.85, height: 0.92, x: 0, y: 1.56, z: 0, cssWidth: 900, cssHeight: 420 }, item.displayContent ?? DEFAULT_DISPLAY_CONTENT, frames);
      break;
    case "tv":
      addBox(group, materials, 0.16, 0.56, 0.16, 0x35434a, 0, 0.54, 0);
      addBox(group, materials, 0.78, 0.08, 0.42, 0x34434a, 0, 0.12, 0);
      addDisplay(group, materials, "Large TV", { width: 2.45, height: 1.42, x: 0, y: 1.68, z: 0, cssWidth: 980, cssHeight: 568 }, item.displayContent ?? DEFAULT_DISPLAY_CONTENT, frames);
      break;
    case "chair":
      addBox(group, materials, 0.9, 0.14, 0.82, 0x394b50, 0, 0.63, 0);
      addBox(group, materials, 0.82, 0.92, 0.14, 0x46595e, 0, 1.12, 0.38);
      addBox(group, materials, 0.13, 0.62, 0.13, 0x394b50, 0, 0.31, 0);
      addBox(group, materials, 0.75, 0.08, 0.75, 0x394b50, 0, 0.07, 0);
      break;
    case "rug":
      addBox(group, materials, 3.8, 0.025, 2.05, rugColor, 0, 0.015, 0);
      break;
    case "plant":
      addPlant(group, materials);
      break;
    case "shelf":
      addBox(group, materials, 1.35, 0.12, 0.34, oak, 0, 0.08, 0);
      addBox(group, materials, 1.35, 0.12, 0.34, oak, 0, 0.62, 0);
      addBox(group, materials, 1.35, 0.12, 0.34, oak, 0, 1.16, 0);
      addBox(group, materials, 1.35, 0.12, 0.34, oak, 0, 1.7, 0);
      addBox(group, materials, 0.1, 1.8, 0.34, oak, -0.62, 0.9, 0);
      addBox(group, materials, 0.1, 1.8, 0.34, oak, 0.62, 0.9, 0);
      break;
    case "desktop":
      addBox(group, materials, 0.48, 0.8, 0.55, 0x39474b, 0, 0.42, 0);
      addBox(group, materials, 0.31, 0.11, 0.04, 0x43b99b, 0, 0.63, 0.305);
      addBox(group, materials, 0.025, 0.11, 0.025, 0x65e3b5, -0.12, 0.6, 0.305);
      break;
    case "speaker":
      addBox(group, materials, 0.18, 0.32, 0.2, 0x303a42, 0, 1.12, 0);
      addBox(group, materials, 0.06, 0.06, 0.025, 0xbdd2cb, 0, 1.14, 0.105);
      break;
    case "keyboard":
      addBox(group, materials, 0.78, 0.075, 0.28, 0xe8e7de, 0, 1.0, 0);
      addBox(group, materials, 0.68, 0.012, 0.018, 0x58615e, 0, 1.041, 0);
      break;
    case "mouse":
      addBox(group, materials, 0.12, 0.06, 0.19, 0x3b454b, 0, 1.0, 0);
      break;
    case "lamp":
      addBox(group, materials, 0.42, 0.08, 0.42, 0x58483d, 0, 0.04, 0);
      addBox(group, materials, 0.07, 1.3, 0.07, 0xb8a17d, 0, 0.73, 0);
      addBox(group, materials, 0.48, 0.28, 0.48, 0xf2d991, 0, 1.48, 0);
      break;
    case "book":
      addBox(group, materials, 0.28, 0.08, 0.2, 0x567e72, 0, 0.04, 0);
      addBox(group, materials, 0.26, 0.07, 0.19, 0xc27d53, 0.01, 0.115, 0);
      break;
    case "vase":
      addBox(group, materials, 0.2, 0.22, 0.2, 0x9bd8bc, 0, 0.11, 0);
      addBox(group, materials, 0.12, 0.1, 0.12, 0x82ba9e, 0, 0.27, 0);
      break;
  }
  group.position.set(item.x, item.y, item.z);
  group.rotation.set(item.rotationX * Math.PI / 180, item.rotationY * Math.PI / 180, item.rotationZ * Math.PI / 180);
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) object.userData.smartRoomItemId = item.id;
  });
  return group;
}

function createRoom(
  host: HTMLDivElement,
  employee: EmployeeWorkstationProjection["employee"],
  orchestrator: TourAgentDTO,
  preferences: Pick<SmartWorkstationPreferences, "roomSizeMeters" | "fairyCount" | "roomTheme" | "roomItems">,
  callbacks: React.MutableRefObject<SceneCallbacks>,
  addTypeRef: React.MutableRefObject<SmartRoomItemType | null>,
  moveIdRef: React.MutableRefObject<string | null>,
  roomItemGroupsRef: React.MutableRefObject<Map<string, THREE.Group>>,
): () => void {
  const palette = THEMES[preferences.roomTheme] ?? THEMES.mint;
  const materials = new Map<number, THREE.MeshStandardMaterial>();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.wall);
  scene.fog = new THREE.Fog(palette.wall, 9, 22);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.domElement.style.position = "absolute";
  renderer.domElement.style.inset = "0";
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  host.appendChild(renderer.domElement);

  const cssRenderer = new CSS3DRenderer();
  cssRenderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
  cssRenderer.domElement.style.position = "absolute";
  cssRenderer.domElement.style.inset = "0";
  cssRenderer.domElement.style.pointerEvents = "none";
  cssRenderer.domElement.style.overflow = "hidden";
  host.appendChild(cssRenderer.domElement);

  const camera = new THREE.PerspectiveCamera(42, (host.clientWidth || window.innerWidth) / (host.clientHeight || window.innerHeight), 0.1, 80);
  const half = preferences.roomSizeMeters / 2;
  camera.position.set(preferences.roomSizeMeters * 0.92, preferences.roomSizeMeters * 0.75, preferences.roomSizeMeters * 1.02);
  camera.lookAt(0, 1.15, 0);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.1, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = preferences.roomSizeMeters * 0.9;
  controls.maxDistance = preferences.roomSizeMeters * 2.55;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xeaf7ff, 0x7a6455, 2.15));
  const sun = new THREE.DirectionalLight(0xfff0d7, 2.6);
  sun.position.set(-3.5, 7, 4.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -half - 1;
  sun.shadow.camera.right = half + 1;
  sun.shadow.camera.top = half + 1;
  sun.shadow.camera.bottom = -half - 1;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  // Independent square room shell; furniture groups are editable, shell geometry is structural.
  addBox(scene, materials, preferences.roomSizeMeters, 0.16, preferences.roomSizeMeters, palette.floor, 0, -0.08, 0);
  addBox(scene, materials, preferences.roomSizeMeters, 3.25, 0.18, palette.trim, 0, 1.62, -half);
  addBox(scene, materials, 0.18, 3.25, preferences.roomSizeMeters, palette.wall, -half, 1.62, 0);
  addBox(scene, materials, 0.18, 3.25, preferences.roomSizeMeters, palette.wall, half, 1.62, 0);
  addBox(scene, materials, preferences.roomSizeMeters, 0.11, 0.12, palette.trim, 0, 3.24, half);
  addBox(scene, materials, 0.12, 0.11, preferences.roomSizeMeters, palette.trim, -half, 3.24, 0);
  addBox(scene, materials, 0.12, 0.11, preferences.roomSizeMeters, palette.trim, half, 3.24, 0);
  addBox(scene, materials, preferences.roomSizeMeters, 0.11, 0.12, palette.trim, 0, 3.24, -half);
  const grid = new THREE.GridHelper(preferences.roomSizeMeters, preferences.roomSizeMeters * 2, 0xffffff, 0xffffff);
  grid.position.y = 0.006;
  const gridMaterial = grid.material as THREE.Material;
  if ("opacity" in gridMaterial) {
    (gridMaterial as THREE.LineBasicMaterial).transparent = true;
    (gridMaterial as THREE.LineBasicMaterial).opacity = 0.19;
  }
  scene.add(grid);

  // Fixed architectural window; all loose accessories are represented by editable room items.
  const glassMaterial = new THREE.MeshStandardMaterial({ color: 0x9bd6ec, emissive: 0x5aa5c5, emissiveIntensity: 0.22, roughness: 0.25, metalness: 0.05 });
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.12, 1.8), glassMaterial);
  glass.position.set(-half + 0.12, 2.02, 0.22);
  scene.add(glass);
  for (const z of [-0.72, 0.22, 1.12]) addBox(scene, materials, 0.09, 1.24, 0.08, 0xf4f0e5, -half + 0.08, 2.02, z);
  for (const y of [1.43, 2.61]) addBox(scene, materials, 0.09, 0.08, 1.88, 0xf4f0e5, -half + 0.08, y, 0.22);

  const frames: HTMLIFrameElement[] = [];
  const items = preferences.roomItems.map((item) => clampSmartRoomItem(item, preferences.roomSizeMeters));
  roomItemGroupsRef.current.clear();
  for (const item of items) {
    const group = createFurniture(item, materials, palette.rug, frames);
    roomItemGroupsRef.current.set(item.id, group);
    scene.add(group);
  }

  // Signed-in employee and RATIH orchestrator identity remain visible and independent from fairy visuals.
  const humanGroup = new THREE.Group();
  scene.add(humanGroup);
  const humanAppearance: AvatarAgent = {
    id: orchestrator.id,
    gender: employee.gender === "female" ? "feminine" : employee.gender === "male" ? "masculine" : employee.gender,
    avatar: "",
    accent: employee.accent,
    isOwner: false,
    tier: "employee",
    shirtColor: employee.shirtColor,
    hairColor: employee.hairColor,
  };
  buildHumanAvatar(humanGroup, humanAppearance, undefined, (parent, w, h, d, color, x, y, z) => addBox(parent, materials, w, h, d, color, x, y, z));
  humanGroup.scale.setScalar(0.88);
  humanGroup.position.set(-0.86, 0, -0.27);
  humanGroup.rotation.y = Math.PI;
  const humanLabel = createLabel(employee.fullName.split(" ")[0] ?? "You", "#ffffff");
  humanLabel.position.set(-0.86, 2.42, -0.27);
  scene.add(humanLabel);

  const orchestratorGroup = new THREE.Group();
  scene.add(orchestratorGroup);
  buildHumanAvatar(orchestratorGroup, orchestrator, undefined, (parent, w, h, d, color, x, y, z) => addBox(parent, materials, w, h, d, color, x, y, z));
  orchestratorGroup.scale.setScalar(0.68);
  orchestratorGroup.position.set(1.85, 0, -0.15);
  orchestratorGroup.rotation.y = Math.PI;
  const orchestratorLabel = createLabel(`${orchestrator.name.split(" ")[0]} · RATIH`, "#ffffff");
  orchestratorLabel.position.set(1.85, 1.68, -0.15);
  scene.add(orchestratorLabel);

  const fairies: ReturnType<typeof makeFairy>[] = [];
  const placements = [[-1.65, 1.72, -0.08], [1.55, 1.9, 0.2], [0.12, 2.25, 0.65], [-1.92, 1.42, 1.05], [1.9, 1.6, 1.22], [0.7, 2.35, 1.7]];
  for (let i = 0; i < Math.min(6, Math.max(1, preferences.fairyCount)); i++) {
    const style = FAIRIES[i];
    const fairy = makeFairy(scene, materials, i, style.name, style.color, style.wing);
    const position = placements[i];
    fairy.root.position.set(position[0], position[1], position[2]);
    fairy.baseY = position[1];
    fairies.push(fairy);
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let pointerStart: { x: number; y: number } | null = null;
  const onPointerDown = (event: PointerEvent) => { pointerStart = { x: event.clientX, y: event.clientY }; };
  const onClick = (event: MouseEvent) => {
    if (pointerStart && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 7) return;
    pointerStart = null;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const addType = addTypeRef.current;
    const moveId = moveIdRef.current;
    if (addType || moveId) {
      const point = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(floor, point)) callbacks.current.onFloorClick(point.x, point.z);
      return;
    }
    const hit = raycaster.intersectObjects(scene.children, true).find((entry) => typeof entry.object.userData.smartRoomItemId === "string");
    if (hit) callbacks.current.onItemClick(hit.object.userData.smartRoomItemId as string, event.clientX, event.clientY);
  };
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("click", onClick);

  const resizeObserver = new ResizeObserver(() => {
    const width = host.clientWidth || window.innerWidth;
    const height = host.clientHeight || window.innerHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    cssRenderer.setSize(width, height);
  });
  resizeObserver.observe(host);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clock = new THREE.Clock();
  let frame = 0;
  let disposed = false;
  const animate = () => {
    if (disposed) return;
    frame = window.requestAnimationFrame(animate);
    const elapsed = clock.getElapsedTime();
    if (!reducedMotion) {
      for (const fairy of fairies) {
        fairy.root.position.y = fairy.baseY + Math.sin(elapsed * 1.7 + fairy.phase) * 0.07;
        fairy.root.rotation.y = Math.sin(elapsed * 0.75 + fairy.phase) * 0.12;
        fairy.leftWing.rotation.z = Math.sin(elapsed * 11 + fairy.phase) * 0.52 - 0.18;
        fairy.rightWing.rotation.z = -Math.sin(elapsed * 11 + fairy.phase) * 0.52 + 0.18;
      }
    }
    controls.update();
    renderer.render(scene, camera);
    cssRenderer.render(scene, camera);
  };
  animate();

  return () => {
    disposed = true;
    roomItemGroupsRef.current.clear();
    window.cancelAnimationFrame(frame);
    renderer.domElement.removeEventListener("pointerdown", onPointerDown);
    renderer.domElement.removeEventListener("click", onClick);
    resizeObserver.disconnect();
    controls.dispose();
    for (const iframe of frames) {
      iframe.srcdoc = "";
      iframe.remove();
    }
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Sprite || object instanceof THREE.Line)) return;
      object.geometry?.dispose();
      const material = object.material;
      for (const item of Array.isArray(material) ? material : [material]) {
        if ("map" in item && item.map instanceof THREE.Texture) item.map.dispose();
        item.dispose();
      }
    });
    for (const material of materials.values()) material.dispose();
    glassMaterial.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    cssRenderer.domElement.remove();
  };
}

export default function SmartVirtualOfficeScene({ employee, orchestrator, preferences, onPreferencesChange, editorMode = false }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const roomItemGroupsRef = useRef(new Map<string, THREE.Group>());
  const addTypeRef = useRef<SmartRoomItemType | null>(null);
  const moveIdRef = useRef<string | null>(null);
  const preferencesRef = useRef(preferences);
  const saveRef = useRef(onPreferencesChange);
  const floorplanRef = useRef<HTMLDivElement>(null);
  const floorplanDragRef = useRef<FloorplanDrag | null>(null);
  const suppressFloorplanClickRef = useRef(false);
  const [floorplanView, setFloorplanView] = useState<"2d" | "3d">(editorMode ? "2d" : "3d");
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [dragPreview, setDragPreview] = useState<{ id: string; x: number; z: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [adding, setAdding] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [placementType, setPlacementType] = useState<SmartRoomItemType | "move" | null>(null);
  const [screenItem, setScreenItem] = useState<SmartRoomItem | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transformDraft, setTransformDraft] = useState<SmartRoomItem | null>(null);
  const [draft, setDraft] = useState<SmartDisplayContent>(DEFAULT_DISPLAY_CONTENT);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const callbacksRef = useRef<SceneCallbacks>({ onItemClick: () => {}, onFloorClick: () => {} });

  const persist = useCallback(async (next: SmartWorkstationPreferences) => {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      if (!await saveRef.current(next)) throw new Error("Could not save this room change.");
      setMessage("Room saved");
      return true;
    } catch {
      setError("Could not save this room change. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [setSaving, setError, setMessage]);

  const placeAt = useCallback((x: number, z: number) => {
    const current = preferencesRef.current;
    const roomSize = current.roomSizeMeters;
    const half = roomSize / 2;
    const moveId = moveIdRef.current;
    let roomItems: SmartRoomItem[];
    if (moveId) {
      roomItems = current.roomItems.map((item) => item.id === moveId ? clampSmartRoomItem({ ...item, x, z }, roomSize) : item);
      moveIdRef.current = null;
      setMovingId(null);
      setPlacementType(null);
    } else {
      const type = addTypeRef.current;
      if (!type || current.roomItems.length >= 30) return;
      const id = `it-${crypto.randomUUID()}`;
      const item: SmartRoomItem = { id, type, x: Math.max(-half, Math.min(half, x)), y: 0, z: Math.max(-half, Math.min(half, z)), rotationX: 0, rotationY: 0, rotationZ: 0, ...((type === "monitor" || type === "tv") ? { displayContent: DEFAULT_DISPLAY_CONTENT } : {}) };
      roomItems = [...current.roomItems, clampSmartRoomItem(item, roomSize)];
      addTypeRef.current = null;
      setAdding(false);
      setPlacementType(null);
    }
    setContextMenu(null);
    const changedItem = roomItems.find((item) => item.id === moveId);
    if (changedItem) {
      setSelectedId(changedItem.id);
      setTransformDraft({ ...changedItem });
    }
    setMessage("Saving room…");
    void persist({ ...current, roomItems });
  }, [persist, setMovingId, setPlacementType, setAdding, setContextMenu, setSelectedId, setTransformDraft, setMessage]);

  function startTopDownDrag(event: ReactPointerEvent<HTMLButtonElement>, item: SmartRoomItem) {
    if (addTypeRef.current || moveIdRef.current || saving) return;
    const board = floorplanRef.current;
    const rect = board?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    floorplanDragRef.current = {
      id: item.id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: item.x,
      startZ: item.z,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    };
    setSelectedId(item.id);
    setTransformDraft({ ...item });
    setContextMenu(null);
  }

  function moveTopDownDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = floorplanDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const roomSize = preferencesRef.current.roomSizeMeters;
    const original = preferencesRef.current.roomItems.find((item) => item.id === drag.id);
    if (!original) {
      floorplanDragRef.current = null;
      setDragPreview(null);
      return;
    }
    const moved = moveSmartRoomItem(
      { ...original, x: drag.startX, z: drag.startZ },
      (event.clientX - drag.startClientX) * roomSize / drag.rect.width,
      (event.clientY - drag.startClientY) * roomSize / drag.rect.height,
      roomSize,
    );
    if (!moved) return;
    setDragPreview({ id: drag.id, x: moved.x, z: moved.z });
  }

  async function finishTopDownDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = floorplanDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    floorplanDragRef.current = null;
    setDragPreview(null);
    if (Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < 4) return;
    suppressFloorplanClickRef.current = true;
    window.setTimeout(() => { suppressFloorplanClickRef.current = false; }, 0);
    const current = preferencesRef.current;
    const original = current.roomItems.find((item) => item.id === drag.id);
    if (!original) return;
    const roomSize = current.roomSizeMeters;
    const movedItem = moveSmartRoomItem(
      { ...original, x: drag.startX, z: drag.startZ },
      (event.clientX - drag.startClientX) * roomSize / drag.rect.width,
      (event.clientY - drag.startClientY) * roomSize / drag.rect.height,
      roomSize,
    );
    if (!movedItem) return;
    const roomItems = current.roomItems.map((item) => item.id === movedItem.id ? movedItem : item);
    setTransformDraft({ ...movedItem });
    if (!await persist({ ...current, roomItems })) setTransformDraft({ ...original });
  }

  function handleFloorplanClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!addTypeRef.current && !moveIdRef.current) return;
    const rect = floorplanRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const roomSize = preferencesRef.current.roomSizeMeters;
    const x = ((event.clientX - rect.left) / rect.width - 0.5) * roomSize;
    const z = ((event.clientY - rect.top) / rect.height - 0.5) * roomSize;
    placeAt(x, z);
  }

  useEffect(() => {
    preferencesRef.current = preferences;
    saveRef.current = onPreferencesChange;
  }, [preferences, onPreferencesChange]);

  useEffect(() => {
    callbacksRef.current = {
      onItemClick: (id, clientX, clientY) => {
        const item = preferencesRef.current.roomItems.find((candidate) => candidate.id === id);
        if (!item) return;
        if (editorMode) {
          setSelectedId(item.id);
          setTransformDraft({ ...item });
          setContextMenu(null);
        } else {
          setContextMenu({ item, x: Math.min(clientX, window.innerWidth - 190), y: Math.min(clientY, window.innerHeight - 160) });
        }
        setMessage("");
        setError("");
      },
      onFloorClick: placeAt,
    };
  }, [placeAt, editorMode, setSelectedId, setTransformDraft, setContextMenu, setMessage, setError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    try {
      return createRoom(host, employee, orchestrator, {
        roomSizeMeters: preferences.roomSizeMeters,
        fairyCount: preferences.fairyCount,
        roomTheme: preferences.roomTheme,
        roomItems: preferences.roomItems,
      }, callbacksRef, addTypeRef, moveIdRef, roomItemGroupsRef);
    } catch (sceneError) {
      console.error("Private smart workstation room could not start", sceneError);
      const failureFrame = window.requestAnimationFrame(() => setFailed(true));
      return () => window.cancelAnimationFrame(failureFrame);
    }
  }, [employee, orchestrator, preferences.roomSizeMeters, preferences.fairyCount, preferences.roomTheme, preferences.roomItems, editorMode]);

  useEffect(() => {
    for (const item of preferences.roomItems) {
      const group = roomItemGroupsRef.current.get(item.id);
      if (!group) continue;
      const draftItem = transformDraft?.id === item.id ? transformDraft : item;
      const previewItem = clampSmartRoomItem(draftItem, preferences.roomSizeMeters);
      const position = dragPreview?.id === item.id ? dragPreview : previewItem;
      group.position.set(position.x, previewItem.y, position.z);
      group.rotation.set(
        previewItem.rotationX * Math.PI / 180,
        previewItem.rotationY * Math.PI / 180,
        previewItem.rotationZ * Math.PI / 180,
      );
    }
  }, [preferences.roomItems, preferences.roomSizeMeters, transformDraft, dragPreview]);

  function beginAdd(type: SmartRoomItemType) {
    addTypeRef.current = type;
    moveIdRef.current = null;
    setPlacementType(type);
    setMovingId(null);
    setContextMenu(null);
    setAdding(true);
    setError("");
    setMessage(`Click a spot in the room to place ${ITEM_LABELS[type].toLowerCase()}.`);
  }

  function beginMove(item: SmartRoomItem) {
    moveIdRef.current = item.id;
    addTypeRef.current = null;
    setPlacementType("move");
    setAdding(false);
    setMovingId(item.id);
    setContextMenu(null);
    setMessage(`Click a destination in the room to move ${ITEM_LABELS[item.type].toLowerCase()}.`);
  }

  async function removeItem(item: SmartRoomItem) {
    setContextMenu(null);
    if (selectedId === item.id) { setSelectedId(null); setTransformDraft(null); }
    const next = { ...preferencesRef.current, roomItems: preferencesRef.current.roomItems.filter((candidate) => candidate.id !== item.id) };
    await persist(next);
  }

  function editDisplay(item: SmartRoomItem) {
    setDraft(item.displayContent ?? DEFAULT_DISPLAY_CONTENT);
    setScreenItem(item);
    setContextMenu(null);
    setError("");
  }

  async function saveDisplay() {
    if (!screenItem || draft.content.length > MAX_SMART_DISPLAY_CONTENT_LENGTH) {
      setError("Display content is too long (maximum 20,000 characters).");
      return;
    }
    if (draft.kind === "url" && !isSafeSmartDisplayUrl(draft.content)) {
      setError("Enter an absolute HTTP or HTTPS URL without embedded credentials (maximum 2,048 characters).");
      return;
    }
    const roomItems = preferencesRef.current.roomItems.map((item) => item.id === screenItem.id ? { ...item, displayContent: draft } : item);
    if (await persist({ ...preferencesRef.current, roomItems })) setScreenItem(null);
  }

  async function saveTransform() {
    if (!transformDraft) return;
    const normalized = {
      ...transformDraft,
      rotationX: Math.max(-180, Math.min(180, transformDraft.rotationX)),
      rotationY: normalizeFloorRotation(transformDraft.rotationY),
      rotationZ: Math.max(-180, Math.min(180, transformDraft.rotationZ)),
    };
    const roomItems = preferencesRef.current.roomItems.map((item) => item.id === normalized.id ? clampSmartRoomItem(normalized, preferencesRef.current.roomSizeMeters) : item);
    const savedItem = roomItems.find((item) => item.id === normalized.id);
    if (savedItem && await persist({ ...preferencesRef.current, roomItems })) {
      setTransformDraft({ ...savedItem });
      setMessage("Item transform saved");
    }
  }

  function resetTransform() {
    setTransformDraft((item) => item ? { ...item, x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0 } : null);
  }

  const displayCount = preferences.roomItems.filter((item) => item.type === "monitor" || item.type === "tv").length;
  const selectedItem = preferences.roomItems.find((item) => item.id === selectedId) ?? null;

  return (
    <div className="absolute inset-0 overflow-hidden bg-[#dfece7]" aria-label="Private smart workstation virtual office">
      <div
        ref={hostRef}
        aria-label={editorMode && floorplanView === "2d" ? "Live 3D preview of the private floorplan" : undefined}
        className={`absolute touch-none ${editorMode && floorplanView === "2d" ? "z-[15] overflow-hidden rounded-2xl border border-line bg-surface shadow-float" : "inset-0 z-0"}`}
        style={editorMode && floorplanView === "2d" ? {
          right: "1rem",
          top: inspectorOpen ? "calc(min(50dvh, 30rem) + 2rem)" : "7rem",
          bottom: "4rem",
          width: "max(9rem, min(38vw, 480px))",
        } : undefined}
      />
      {editorMode && floorplanView === "2d" ? <div className="absolute inset-x-4 bottom-16 top-28 z-10 flex items-center justify-center lg:right-[calc(min(38vw,480px)_+_2rem)]">
        <div
          ref={floorplanRef}
          onClick={handleFloorplanClick}
          className="relative aspect-square max-h-full max-w-full overflow-hidden rounded-2xl border-4 border-[#735a48] bg-[#d7c9ae] shadow-2xl"
          style={{
            width: "min(100%, calc(100dvh - 11rem))",
            backgroundImage: "linear-gradient(to right, rgba(95,75,56,.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(95,75,56,.18) 1px, transparent 1px)",
            backgroundSize: `${100 / preferences.roomSizeMeters}% ${100 / preferences.roomSizeMeters}%`,
            touchAction: "none",
          }}
          aria-label={`${preferences.roomSizeMeters} meter by ${preferences.roomSizeMeters} meter top-down private floorplan`}
        >
          <div className="pointer-events-none absolute inset-0 border border-dashed border-[#735a48]/45" />
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-[#fffaf0]/85 px-2 py-1 text-[10px] font-bold text-[#594733]">TOP-DOWN · {preferences.roomSizeMeters} m</span>
          {preferences.roomItems.map((item, index) => {
            const footprint = ITEM_FOOTPRINTS[item.type];
            const selected = selectedId === item.id;
            const draftItem = selected && transformDraft?.id === item.id ? clampSmartRoomItem(transformDraft, preferences.roomSizeMeters) : item;
            const position = dragPreview?.id === item.id ? dragPreview : draftItem;
            const rotationY = draftItem.rotationY;
            const moving = movingId === item.id;
            return <button
              key={item.id}
              type="button"
              aria-label={`Drag ${ITEM_LABELS[item.type]} ${item.id}; position X ${position.x.toFixed(2)}, Z ${position.z.toFixed(2)} meters`}
              title={`${ITEM_LABELS[item.type]} · X ${position.x.toFixed(2)} m · Z ${position.z.toFixed(2)} m`}
              onClick={(event) => { event.stopPropagation(); if (suppressFloorplanClickRef.current) { suppressFloorplanClickRef.current = false; return; } setSelectedId(item.id); setTransformDraft({ ...item }); }}
              onPointerDown={(event) => startTopDownDrag(event, item)}
              onPointerMove={moveTopDownDrag}
              onPointerUp={(event) => { void finishTopDownDrag(event); }}
              onPointerCancel={(event) => { void finishTopDownDrag(event); }}
              className={`absolute z-10 grid place-items-center overflow-hidden rounded-lg border-2 px-1 text-[8px] font-extrabold leading-none shadow-md transition-shadow hover:z-20 hover:shadow-xl focus-visible:z-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${selected ? "border-ink ring-2 ring-white" : "border-white/90"} ${moving ? "animate-pulse border-dashed" : "cursor-grab active:cursor-grabbing"}`}
              style={{
                left: `${50 + position.x / preferences.roomSizeMeters * 100}%`,
                top: `${50 + position.z / preferences.roomSizeMeters * 100}%`,
                width: `max(2.8rem, ${footprint.width / preferences.roomSizeMeters * 100}%)`,
                height: `max(2rem, ${footprint.depth / preferences.roomSizeMeters * 100}%)`,
                transform: `translate(-50%, -50%) rotate(${smartRoomItemPlanRotation(rotationY)}deg)`,
                zIndex: selected ? 1000 : Math.max(10, index + 10, Math.round(item.y * 20)),
                backgroundColor: item.type === "rug" ? "#a6d6c0" : item.type === "desk" || item.type === "shelf" ? "#845f49" : item.type === "plant" ? "#5d9c6e" : item.type === "monitor" || item.type === "tv" ? "#34434a" : "#f4eee3",
                color: ["desk", "shelf", "monitor", "tv", "plant"].includes(item.type) ? "#fffaf0" : "#332b24",
                touchAction: "none",
              }}
            >{ITEM_MARKS[item.type]}</button>;
          })}
          {placementType ? <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg bg-ink/85 px-3 py-2 text-center text-xs font-semibold text-white">Click the floor to {placementType === "move" ? "place the selected item" : `add ${ITEM_LABELS[placementType].toLowerCase()}`}</div> : null}
        </div>
      </div> : null}
      {editorMode && floorplanView === "2d" ? <>
        <span className="pointer-events-none absolute right-6 z-20 rounded-md bg-ink/85 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-white" style={{ top: inspectorOpen ? "calc(min(50dvh, 30rem) + 2.5rem)" : "7.5rem" }}>Live 3D preview</span>
        {failed ? <div className="absolute bottom-16 right-4 z-20 grid place-items-center rounded-2xl border border-line bg-paper/95 p-4 text-center shadow-float" style={{ top: inspectorOpen ? "calc(min(50dvh, 30rem) + 2rem)" : "7rem", width: "max(9rem, min(38vw, 480px))" }}><p className="text-xs leading-relaxed text-ink-2">3D preview needs WebGL. The 2D editor is still available.</p></div> : null}
      </> : null}
      {failed && !(editorMode && floorplanView === "2d") ? <div className="absolute inset-0 z-30 grid place-items-center bg-paper/90 p-8 text-center"><div><p className="font-display text-xl font-bold">Your private room needs WebGL</p><p className="mt-2 max-w-sm text-sm text-ink-2">The workstation panels still work; enable WebGL or use a supported browser to view the 3D room.</p></div></div> : null}

      {editorMode ? <a href="/smart-workstation" className="absolute left-4 top-4 z-30 rounded-xl border border-white/70 bg-paper/95 px-3 py-2 text-xs font-bold text-ink shadow-float">← Back to workstation</a> : <a href="/smart-workstation/floorplan" className="absolute left-4 top-20 z-20 rounded-xl border border-white/70 bg-paper/95 px-3 py-2 text-[11px] font-bold text-ink shadow-float">Open floorplan editor ↗</a>}
      <div className={`absolute ${editorMode ? "left-4 top-16" : "left-4 top-32"} z-20 flex max-w-[calc(100vw-2rem)] flex-col gap-2`}>
        {editorMode ? <div className="inline-flex w-fit rounded-xl border border-white/70 bg-paper/95 p-1 shadow-float backdrop-blur-md" aria-label="Floorplan view">
          {(["2d", "3d"] as const).map((view) => <button key={view} type="button" aria-pressed={floorplanView === view} onClick={() => { setFloorplanView(view); setFailed(false); setContextMenu(null); }} className={`rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase ${floorplanView === view ? "bg-ink text-white" : "text-ink-2 hover:bg-surface-2"}`}>{view}</button>)}
        </div> : null}
        <button type="button" disabled={saving || preferences.roomItems.length >= 30} onClick={() => { setAdding((open) => !open); setContextMenu(null); }} className="inline-flex w-fit items-center gap-2 rounded-xl border border-white/70 bg-paper/95 px-3 py-2 text-[11px] font-bold text-ink shadow-float backdrop-blur-md disabled:opacity-50">＋ Add furniture</button>
        {adding ? <div className="grid max-h-48 grid-cols-2 gap-1 overflow-auto rounded-xl border border-white/70 bg-paper/95 p-2 shadow-float backdrop-blur-md">{SMART_ROOM_ITEM_TYPES.map((type) => { const displayLimitReached = (type === "monitor" || type === "tv") && displayCount >= MAX_SMART_ROOM_DISPLAYS; return <button key={type} type="button" disabled={displayLimitReached} onClick={() => beginAdd(type)} className="rounded-lg px-2 py-1.5 text-left text-[10px] font-semibold text-ink-2 hover:bg-mint-100 disabled:cursor-not-allowed disabled:opacity-40">{ITEM_LABELS[type]}</button>; })}</div> : null}
        {movingId || adding ? <button type="button" onClick={() => { addTypeRef.current = null; moveIdRef.current = null; setPlacementType(null); setMovingId(null); setAdding(false); setMessage(""); }} className="w-fit rounded-lg bg-ink/80 px-2.5 py-1.5 text-[10px] font-semibold text-white">Cancel placement</button> : null}
      </div>

      <div className="pointer-events-none absolute bottom-4 left-4 z-10 rounded-xl border border-white/70 bg-paper/90 px-3 py-2 text-[10px] font-semibold text-ink-2 shadow-float backdrop-blur-md">
        Private room · {preferences.roomSizeMeters} m × {preferences.roomSizeMeters} m · {preferences.fairyCount} fairy avatars
        <span className="ml-2 font-normal text-ink-3">{editorMode && floorplanView === "2d" ? "Drag any item to move · select an item for its inspector" : "Click an item to edit · drag to look · scroll to zoom"}</span>
      </div>

      {contextMenu ? <div className="absolute z-30 min-w-40 rounded-xl border border-line bg-paper p-1.5 shadow-float" style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" aria-label={`${ITEM_LABELS[contextMenu.item.type]} actions`}>
        <p className="px-2 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-ink-3">{ITEM_LABELS[contextMenu.item.type]}</p>
        <button type="button" role="menuitem" onClick={() => beginMove(contextMenu.item)} className="block w-full rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold text-ink hover:bg-mint-100">Move</button>
        {contextMenu.item.type === "monitor" || contextMenu.item.type === "tv" ? <button type="button" role="menuitem" onClick={() => editDisplay(contextMenu.item)} className="block w-full rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold text-ink hover:bg-mint-100">Set screen content…</button> : null}
        <button type="button" role="menuitem" disabled={saving} onClick={() => void removeItem(contextMenu.item)} className="block w-full rounded-lg px-2 py-1.5 text-left text-[11px] font-semibold text-clay-800 hover:bg-clay-100 disabled:opacity-50">Delete</button>
        <button type="button" role="menuitem" onClick={() => setContextMenu(null)} className="block w-full rounded-lg px-2 py-1.5 text-left text-[11px] text-ink-3 hover:bg-surface-2">Close</button>
      </div> : null}

      {editorMode && inspectorOpen ? <aside className={`absolute right-4 top-4 z-30 max-h-[calc(100dvh-2rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-paper/95 p-4 shadow-float backdrop-blur-md ${floorplanView === "2d" ? "max-h-[min(50dvh,30rem)]" : ""}`} aria-label="Floorplan item inspector">
        <p className="eyebrow">Private floorplan</p>
        <div className="mt-1 flex items-center justify-between gap-2"><h2 className="font-display text-lg font-bold text-ink">Item inspector</h2><button type="button" onClick={() => setInspectorOpen(false)} className="rounded-md px-2 py-1 text-xs font-semibold text-ink-3 hover:bg-surface-2">Hide</button></div>
        <label className="mt-3 block text-xs font-semibold text-ink-2">Selected item
          <select value={selectedId ?? ""} onChange={(event) => { const id = event.target.value || null; setSelectedId(id); const next = preferences.roomItems.find((item) => item.id === id); setTransformDraft(next ? { ...next } : null); }} className="mt-1 block w-full rounded-lg border border-line bg-surface px-2 py-2 text-sm text-ink">
            <option value="">Choose an item…</option>{preferences.roomItems.map((item) => <option key={item.id} value={item.id}>{ITEM_LABELS[item.type]} · {item.id}</option>)}
          </select>
        </label>
        {selectedItem && transformDraft ? <>
          <div className="mt-3 grid grid-cols-3 gap-2">{(["x", "y", "z"] as const).map((axis) => <label key={axis} className="text-[10px] font-bold uppercase text-ink-3">{axis}
            <input type="number" min={axis === "y" ? 0 : -4} max={axis === "y" ? 3 : 4} step="0.05" value={transformDraft[axis]} onChange={(event) => setTransformDraft({ ...transformDraft, [axis]: Number(event.target.value) })} className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink" />
          </label>)}</div>
          <label className="mt-3 block text-[10px] font-bold uppercase text-ink-3">Facing · {Math.round(((transformDraft.rotationY % 360) + 360) % 360)}°
            <input aria-label={`Rotate ${ITEM_LABELS[selectedItem.type]} around the floor`} type="range" min="0" max="360" step="15" value={((transformDraft.rotationY % 360) + 360) % 360} onChange={(event) => setTransformDraft({ ...transformDraft, rotationY: normalizeFloorRotation(Number(event.target.value)) })} className="mt-1 w-full accent-[#16845e]" />
          </label>
          <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-ink-3">3D rotation · degrees</p>
          <div className="mt-1 grid grid-cols-3 gap-2">{(["rotationX", "rotationY", "rotationZ"] as const).map((axis) => <label key={axis} className="text-[10px] font-bold uppercase text-ink-3">{axis.slice(-1)}
            <input type="number" min={-180} max={180} step="1" value={transformDraft[axis]} onChange={(event) => setTransformDraft({ ...transformDraft, [axis]: Number(event.target.value) })} className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink" />
          </label>)}</div>
          <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={saving} onClick={() => void saveTransform()} className="rounded-lg bg-ink px-3 py-2 text-[11px] font-bold text-white disabled:opacity-50">Save transform</button><button type="button" disabled={saving} onClick={resetTransform} className="rounded-lg border border-line px-3 py-2 text-[11px] font-semibold text-ink-2">Reset</button></div>
          <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3"><button type="button" disabled={saving} onClick={() => beginMove(selectedItem)} className="rounded-lg border border-line px-3 py-2 text-[11px] font-semibold text-ink-2">Move on floor</button>
            {selectedItem.type === "monitor" || selectedItem.type === "tv" ? <button type="button" onClick={() => editDisplay(selectedItem)} className="rounded-lg border border-line px-3 py-2 text-[11px] font-semibold text-ink-2">Edit its display</button> : null}
            <button type="button" disabled={saving} onClick={() => void removeItem(selectedItem)} className="rounded-lg border border-clay-200 px-3 py-2 text-[11px] font-semibold text-clay-800">Delete</button>
          </div>
        </> : <p className="mt-3 text-xs leading-relaxed text-ink-3">Select an item from the list or click it in the room to change position, elevation, and rotation.</p>}
        <p className="mt-3 text-[10px] leading-relaxed text-ink-3">X/Z position stays inside the room, elevation is 0–3 m, and each rotation is limited to −180°…180°.</p>
      </aside> : null}
      {editorMode && !inspectorOpen ? <button type="button" onClick={() => setInspectorOpen(true)} className="absolute right-4 top-4 z-30 rounded-xl border border-white/70 bg-paper/95 px-3 py-2 text-xs font-bold text-ink shadow-float">Show inspector</button> : null}

      {screenItem ? <div className="absolute inset-0 z-40 grid place-items-center bg-ink/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setScreenItem(null); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="room-display-heading" className="w-full max-w-2xl rounded-2xl border border-line bg-paper p-5 shadow-float">
          <div className="flex items-start justify-between gap-4"><div><h2 id="room-display-heading" className="font-display text-lg font-bold text-ink">Set {ITEM_LABELS[screenItem.type]} content</h2><p className="mt-1 text-xs text-ink-3">Use passive HTML/Mermaid or embed an HTTP(S) page in an isolated sandbox. Some sites block embedding or require sign-in.</p></div><button type="button" onClick={() => setScreenItem(null)} className="rounded-lg px-2 py-1 text-sm text-ink-3 hover:bg-surface-2" aria-label="Close display editor">×</button></div>
          <label className="mt-4 block text-xs font-semibold text-ink-2">Content format
            <select value={draft.kind} disabled={saving} onChange={(event) => setDraft({ ...draft, kind: event.target.value as SmartDisplayContent["kind"] })} className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink"><option value="html">HTML page (passive)</option><option value="url">Website URL</option><option value="mermaid">Mermaid diagram</option></select>
          </label>
          {draft.kind === "url" ? <label className="mt-3 block text-xs font-semibold text-ink-2">Page URL
            <input type="url" value={draft.content} disabled={saving} onChange={(event) => setDraft({ ...draft, content: event.target.value })} maxLength={2_048} spellCheck={false} className="mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 font-mono text-xs text-ink" placeholder="https://example.com/dashboard" />
          </label> : <label className="mt-3 block text-xs font-semibold text-ink-2">{draft.kind === "html" ? "HTML document or fragment" : "Mermaid source"}
            <textarea value={draft.content} disabled={saving} onChange={(event) => setDraft({ ...draft, content: event.target.value })} rows={12} maxLength={20_000} spellCheck={false} className="mt-1 block w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 font-mono text-xs text-ink" placeholder={draft.kind === "html" ? "<h1>Welcome</h1>" : "flowchart LR\n  A[Idea] --> B[Outcome]"} />
          </label>}
          <p className="mt-1 text-right text-[10px] text-ink-3">{draft.content.length.toLocaleString()} / {draft.kind === "url" ? "2,048" : "20,000"} characters</p>
          <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-[10px] leading-relaxed text-ink-3">HTML is script-free and network-restricted. URL pages may run scripts only inside an isolated sandbox without same-origin access, forms, popups, or top-level navigation. The destination site controls whether embedding is allowed. Mermaid diagrams render with strict security settings.</p>
          {error ? <p role="alert" className="mt-2 text-xs font-semibold text-clay-800">{error}</p> : null}
          <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={saving} onClick={() => setScreenItem(null)} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold text-ink-2">Cancel</button><button type="button" disabled={saving || draft.content.length > (draft.kind === "url" ? 2_048 : 20_000) || (draft.kind === "url" && !isSafeSmartDisplayUrl(draft.content))} onClick={() => void saveDisplay()} className="rounded-lg bg-ink px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{saving ? "Saving…" : "Save screen"}</button></div>
        </section>
      </div> : null}

      {message || error ? <div className={`absolute bottom-16 left-4 z-20 rounded-lg px-3 py-2 text-[11px] font-semibold shadow-float ${error ? "bg-clay-100 text-clay-800" : "bg-ink/85 text-white"}`} role={error ? "alert" : "status"}>{error || message}</div> : null}
    </div>
  );
}
