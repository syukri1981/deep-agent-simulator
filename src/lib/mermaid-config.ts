import type { MermaidConfig } from "mermaid";

export type MermaidVariant = "guide-light" | "workspace-dark";

/**
 * Shared Mermaid configuration used across all diagram renderers.
 *
 * Mermaid v12 defaults flowcharts/sequences to `look: "neo"` and `layout: "elk"`
 * with `minNodeWidth: 120` and `wrappingWidth: 120`. Under `look: "neo"`, edge
 * paths receive an extra `stroke-dasharray` margin trim on top of marker offsets,
 * leaving a visible gap between boxes and arrowheads; ELK also skips direct
 * shape-border intersection and pads nodes/subgraphs aggressively.
 *
 * Additionally, Mermaid v12's `labelHelper` checks root-level `config.htmlLabels`
 * (defaulting to `true` when omitted) rather than `flowchart.htmlLabels`. When
 * `htmlLabels` is left unset, `addHtmlSpan` creates an oversized
 * `10 * wrappingWidth` (`2200px`) `<foreignObject>` whose layout box can inflate
 * `node.getBBox()` bounds in `insertMeasuredNode`, blowing up dagre spacing and
 * `intersectRect` margins while visible boxes remain small.
 *
 * Pinning `look: "classic"`, `layout: "dagre"`, and root-level `htmlLabels: false`
 * (alongside `flowchart.htmlLabels: false` for legacy shape readers) keeps labels
 * as native SVG `<text>`/`<tspan>`, arrowheads flush against node borders, and
 * charts compact.
 */
export function buildMermaidConfig(variant: MermaidVariant): MermaidConfig {
  const flowchart = {
    look: "classic" as const,
    layout: "dagre",
    htmlLabels: false,
    curve: "basis" as const,
    padding: 7,
    diagramPadding: 8,
    nodeSpacing: 26,
    rankSpacing: 34,
    minNodeWidth: 0,
    wrappingWidth: 220,
    useMaxWidth: true,
  };

  const sequence = {
    look: "classic" as const,
    actorMargin: 28,
    boxMargin: 6,
    messageMargin: 28,
    width: 120,
    height: 44,
    diagramMarginX: 16,
    diagramMarginY: 8,
    messageAlign: "left" as const,
    mirrorActors: false,
    useMaxWidth: true,
  };

  if (variant === "workspace-dark") {
    return {
      startOnLoad: false,
      securityLevel: "strict",
      theme: "dark",
      look: "classic",
      layout: "dagre",
      htmlLabels: false,
      flowchart,
      sequence,
    };
  }

  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    layout: "dagre",
    htmlLabels: false,
    fontFamily: "Instrument Sans Variable, ui-sans-serif, sans-serif",
    flowchart,
    sequence,
    themeVariables: {
      background: "#ffffff",
      primaryColor: "#d7f5e7",
      primaryTextColor: "#0f1f1a",
      primaryBorderColor: "#2bb583",
      secondaryColor: "#e0ecfa",
      secondaryTextColor: "#0f1f1a",
      tertiaryColor: "#f1f6f3",
      tertiaryTextColor: "#0f1f1a",
      lineColor: "#5a6c63",
      textColor: "#0f1f1a",
      fontSize: "13px",
      actorBkg: "#d7f5e7",
      actorBorder: "#2bb583",
      actorTextColor: "#0f1f1a",
      signalColor: "#3c4f46",
      signalTextColor: "#0f1f1a",
      labelBoxBkgColor: "#f1f6f3",
      labelBoxBorderColor: "#c3d2ca",
    },
  };
}
