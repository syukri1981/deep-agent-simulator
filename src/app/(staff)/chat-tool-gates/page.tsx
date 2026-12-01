import type { Metadata } from "next";
import { Chip, PageHeader } from "@/components/ui";
import { ChatToolGatesConsole } from "@/components/chat-tool-gates/ChatToolGatesConsole";
import { requireStaffAccess } from "@/lib/auth/session";
import { resolveCeo } from "@/lib/auth/ceo";
import { getWorkspace } from "@/lib/data";
import { RANK_META, RANK_ORDER } from "@/lib/hierarchy";
import { getChatToolGateConfig } from "@/lib/tooling/chat-tool-gates";
import { listTools } from "@/lib/tooling/registry";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chat tool gates" };

export default async function ChatToolGatesPage() {
  const access = await requireStaffAccess();
  const [workspace, config] = await Promise.all([getWorkspace(), getChatToolGateConfig()]);
  const ceo = resolveCeo(workspace.agents);
  const isCeo = ceo !== null;
  const demoMode = access.mode === "demo";

  const tools = listTools().map((tool) => ({
    name: tool.name,
    capability: tool.capability,
    risk: tool.risk,
    description: tool.description,
  }));
  const ranks = RANK_ORDER.map((rank) => ({ rank, label: RANK_META[rank].label, blurb: RANK_META[rank].blurb }));

  return (
    <div className="pb-10">
      <PageHeader
        eyebrow="AI harness"
        title="Chat tool gates"
        aside={<Chip tone="neutral" dot>{config.grants.length} rank grants</Chip>}
      >
        Configure which ranks can use specific tools in chat with the same challenge-token guardrails as
        operator-direct chat. The owner CEO and CTO already have direct chat access by default.
      </PageHeader>
      <ChatToolGatesConsole
        initialConfig={config}
        tools={tools}
        ranks={ranks}
        isCeo={isCeo}
        demoMode={demoMode}
      />
    </div>
  );
}
