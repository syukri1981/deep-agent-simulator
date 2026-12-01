import type { Metadata } from "next";
import FloorplanView from "@/components/agents/FloorplanView";
import { getWorkspace } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Office floor plan" };

export default async function FloorplanPage() {
  const workspace = await getWorkspace();
  return (
    <FloorplanView
      initialLayout={workspace.officeLayout}
      agents={workspace.agents}
      dressCodeLabel={workspace.dressCode?.label}
      dressCodeStyle={workspace.dressCode?.style}
    />
  );
}
