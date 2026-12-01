import { isSafeSmartDisplayUrl } from "@/lib/employee/workstation-preferences";

const ALLOWED_TAGS = new Set([
  "main", "section", "article", "header", "footer", "nav", "aside", "div", "span", "p",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd",
  "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td",
  "strong", "b", "em", "i", "u", "s", "small", "sub", "sup", "mark", "del", "ins", "a",
  "address", "data", "meter", "progress", "code", "pre", "blockquote", "q", "abbr", "time",
  "figure", "figcaption", "details", "summary", "br", "hr", "wbr", "img",
  "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan",
  "defs", "lineargradient", "radialgradient", "stop", "clippath", "mask", "marker", "symbol", "use", "title", "desc", "style",
]);
const DROP_CONTENT_TAGS = new Set(["script", "iframe", "object", "embed", "form", "link", "meta", "base", "video", "audio", "source", "track", "template", "noscript", "foreignobject"]);
const VOID_TAGS = new Set(["br", "hr", "wbr", "img", "col"]);
const SAFE_ATTRIBUTES = new Set([
  "class", "id", "title", "alt", "width", "height", "colspan", "rowspan", "scope", "role", "dir", "lang",
  "aria-label", "aria-hidden", "viewbox", "preserveaspectratio", "xmlns", "d", "fill", "fill-rule", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "fill-opacity", "stop-color", "stop-opacity", "opacity",
  "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "x2", "y1", "y2", "points", "transform", "gradientunits", "gradienttransform",
  "offset", "font-family", "font-size", "text-anchor", "dominant-baseline", "vector-effect", "markerwidth", "markerheight", "refx", "refy", "orient", "markerunits",
]);
const ATTRIBUTE_CASE: Record<string, string> = {
  viewbox: "viewBox", preserveaspectratio: "preserveAspectRatio", gradientunits: "gradientUnits", gradienttransform: "gradientTransform",
  markerwidth: "markerWidth", markerheight: "markerHeight", refx: "refX", refy: "refY", markerunits: "markerUnits",
};
const SVG_PAINT_ATTRIBUTES = new Set(["fill", "stroke", "stop-color", "marker-start", "marker-mid", "marker-end", "clip-path", "mask"]);
const SAFE_SVG_PAINT = /^(?:none|currentcolor|#[0-9a-f]{3,8}|[a-z]{1,20}|rgba?\([0-9\s.,%]+\)|url\(#[a-z_][\w:.-]*\))$/i;

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function sanitizeCss(value: string): string {
  return value
    .replace(/@import\b[^;]*(?:;|$)/gi, "")
    .replace(/url\s*\(\s*([^)]*)\)/gi, (_match, raw: string) => /^['"]?#[-\w:.]+['"]?$/.test(raw.trim()) ? `url(${raw.trim().replaceAll("'", "").replaceAll("\"", "")})` : "none")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/(?:behavior|-moz-binding)\s*:[^;}]+;?/gi, "");
}

/** Allow-listed, script-free fragment sanitizer for sandboxed widget documents. */
export function sanitizeModWorkspaceMarkup(markup: string): string {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  const serialize = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent ?? "");
    if (!(node instanceof Element)) return "";
    const tag = node.tagName.toLowerCase();
    if (DROP_CONTENT_TAGS.has(tag) || !ALLOWED_TAGS.has(tag)) return "";
    if (tag === "style") return `<style>${sanitizeCss(node.textContent ?? "").replace(/<\/style/gi, "<\\/style")}</style>`;
    const attributes: string[] = [];
    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim();
      const outputName = ATTRIBUTE_CASE[name] ?? name;
      if (name === "style" && !/(?:url\s*\(\s*(?!['"]?#)|@import|expression\s*\(|behavior\s*:|-moz-binding)/i.test(value)) {
        attributes.push(`style="${escapeAttribute(sanitizeCss(value))}"`);
      } else if ((tag === "a" && name === "href") || (tag === "use" && name === "href")) {
        if (/^#[A-Za-z_][\w:.-]{0,127}$/.test(value)) attributes.push(`href="${escapeAttribute(value)}"`);
      } else if (name === "xmlns") {
        if (value === "http://www.w3.org/2000/svg") attributes.push(`xmlns="${value}"`);
      } else if (SVG_PAINT_ATTRIBUTES.has(name)) {
        if (SAFE_SVG_PAINT.test(value)) attributes.push(`${outputName}="${escapeAttribute(value)}"`);
      } else if (SAFE_ATTRIBUTES.has(name)) {
        attributes.push(`${outputName}="${escapeAttribute(value)}"`);
      } else if (name.startsWith("aria-") || name.startsWith("data-")) {
        attributes.push(`${name}="${escapeAttribute(value)}"`);
      } else if (tag === "img" && name === "src" && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value)) {
        attributes.push(`src="${escapeAttribute(value)}"`);
      }
    }
    const outputTag = ATTRIBUTE_CASE[tag] ?? tag;
    const opening = `<${outputTag}${attributes.length ? ` ${attributes.join(" ")}` : ""}>`;
    if (VOID_TAGS.has(tag)) return opening;
    return `${opening}${Array.from(node.childNodes, serialize).join("")}</${outputTag}>`;
  };
  const styles = Array.from(parsed.head.querySelectorAll("style"), serialize).join("");
  return `${styles}${Array.from(parsed.body.childNodes, serialize).join("")}`;
}

export function restrictedModWorkspaceDocument(markup: string, theme?: { background: string; text: string }): string {
  const policy = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src 'none'; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'";
  const background = theme?.background ?? "#0b1120";
  const text = theme?.text ?? "#e7f6ff";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{box-sizing:border-box;margin:0;width:100%;min-height:100%;overflow:auto;background:${background}!important;background-color:${background}!important;color:${text};font:14px system-ui,sans-serif}*,*:before,*:after{box-sizing:inherit}body{padding:12px}img,svg{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}.mermaid-host{display:grid;place-items:center;min-height:calc(100vh - 24px);padding:12px}.mermaid-host svg{display:block;width:100%;height:100%;max-height:calc(100vh - 48px)}</style></head><body>${markup}</body></html>`;
}

export function displayErrorDocument(message: string, theme?: { background: string; text: string }): string {
  return restrictedModWorkspaceDocument(`<main style="min-height:80vh;display:grid;place-items:center;text-align:center"><p>${escapeText(message)}</p></main>`, theme);
}

export function isSafeModWorkspaceUrl(value: string): boolean {
  return isSafeSmartDisplayUrl(value);
}
