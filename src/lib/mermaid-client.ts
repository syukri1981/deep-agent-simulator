"use client";

import { buildMermaidConfig, type MermaidVariant } from "@/lib/mermaid-config";

let mermaidModulePromise: Promise<typeof import("mermaid")> | null = null;
let activeVariant: MermaidVariant | null = null;
let renderQueue: Promise<void> = Promise.resolve();

async function waitForDocumentFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise<void>((resolve) => setTimeout(resolve, 1000)),
    ]);
  } catch {
    // Ignore font readiness errors; fallback font metrics remain usable.
  }
}

/**
 * Serializes Mermaid initialization and rendering so concurrent charts on the
 * same page cannot mutate global Mermaid config mid-render.
 */
export function renderMermaidSvg(id: string, chart: string, variant: MermaidVariant): Promise<string> {
  const run = renderQueue.then(async () => {
    const mermaid = (await (mermaidModulePromise ??= import("mermaid"))).default;
    await waitForDocumentFonts();
    if (activeVariant !== variant) {
      mermaid.initialize(buildMermaidConfig(variant));
      activeVariant = variant;
    }
    try {
      const { svg } = await mermaid.render(id, chart);
      return svg;
    } finally {
      if (typeof document !== "undefined") {
        document.getElementById(`d${id}`)?.remove();
      }
    }
  });
  renderQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
