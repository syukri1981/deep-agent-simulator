"use client";

import { useState } from "react";
import OfficeLayoutEditor from "@/components/agents/OfficeLayoutEditor";
import FloorplanPreview from "@/components/agents/FloorplanPreview";
import { PageHeader } from "@/components/ui";
import type { OfficeLayoutConfig } from "@/lib/office-layout";
import type { AgentDTO } from "@/lib/types";

/**
 * Floor-plan page: the top-down editor on the left, a live 3D preview on the right.
 * Edits flow to the preview as they are made; saving writes them to the database.
 */
export default function FloorplanView({
  initialLayout,
  agents,
  dressCodeLabel,
  dressCodeStyle,
}: {
  initialLayout: OfficeLayoutConfig;
  agents: AgentDTO[];
  dressCodeLabel?: string;
  dressCodeStyle?: string;
}) {
  const [layout, setLayout] = useState(initialLayout);

  return (
    <div className="mx-auto w-full max-w-[1500px] px-4 py-8 sm:px-8 lg:py-10">
      <PageHeader eyebrow="Workspace" title="3D office floor plan">
        Arrange the office itself: drag rooms, resize them, add or remove rooms, and give any wall a window or glass
        finish. The preview on the right shows the walkable 3D office exactly as the bots will see it.
      </PageHeader>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(320px,520px)] xl:items-start">
        <div className="min-w-0 space-y-0">
          <OfficeLayoutEditor initialLayout={initialLayout} agents={agents} onLayoutChange={setLayout} />
        </div>
        <div className="xl:sticky xl:top-6">
          <section className="card overflow-hidden" aria-labelledby="floorplan-preview-title">
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <div>
                <h2 id="floorplan-preview-title" className="font-display text-lg font-bold">
                  3D preview
                </h2>
                <p className="text-[12px] text-ink-3">
                  Live view of your edits{dressCodeLabel ? ` · today: ${dressCodeLabel}` : ""}
                </p>
              </div>
            </div>
            <div className="relative h-[320px] sm:h-[420px] xl:h-[560px]">
              <FloorplanPreview layout={layout} agents={agents} dressCodeStyle={dressCodeStyle} />
            </div>
          </section>
          <p className="mt-2 px-1 text-[11px] leading-relaxed text-ink-3">
            The preview does not save anything. Use “Save floor plan” to write the layout to the workspace.
          </p>
        </div>
      </div>
    </div>
  );
}
