"use client";

import Link from "next/link";
import { ArrowLeft, ArrowUpRight, BookOpen, Layers, ShieldCheck } from "lucide-react";
import { MermaidDiagram } from "@/components/guide/MermaidDiagram";
import { Chip, PageHeader } from "@/components/ui";
import { DIRECTIVE_MAX, PROMPT_LAYERS, STEER_MAX } from "@/lib/prompt-layers";

const CHAT_REQUEST_FLOW_CHART = `flowchart TD
  U["User sends chat message<br/>POST /api/chat"] --> H["Load recentHistory (last 8 turns)<br/>Roll older turns into chat_memories"]
  H --> S["Assemble systemPrompt in precedence order<br/>Master -> Persona -> Directive -> Steer -> Context & Facts"]
  S --> NT{"Contains 'no tools'<br/>(case-insensitive) in steer,<br/>directive, or message?"}
  NT -->|yes| P1["Plain text inference<br/>callProvider() — NO JSON 'tools' object"]
  P1 --> R1["Text-only chat response<br/>no tool suggestions attached"]
  NT -->|no| OPT{"Explicit useTools=true<br/>or valid challenge token?"}
  OPT -->|no| P2["Text inference first<br/>callProvider() + text-first hint<br/>NO JSON 'tools' object"]
  P2 --> SUG{"Agent has available<br/>authorized tools?"}
  SUG -->|yes| S2["Return text reply +<br/>suggestedTools chips"]
  SUG -->|no| R1
  OPT -->|yes| TL["runChatToolLoop()<br/>callProviderTurn() + buildToolPayload()"]
  TL --> P3["AI API request body includes<br/>provider-shaped JSON 'tools' array"]
  P3 --> R2["Tool execution / approval notice<br/>+ final assistant reply"]`;

const PAYLOAD_ANATOMY_CHART = `flowchart LR
  subgraph L["1. System Prompt Layers (buildSystemPrompt)"]
    L1["1. Master prompt (<= 1,600 chars)"]
    L2["2. Bot persona (<= 500 chars)"]
    L3["3. Standing directive (<= 800 chars, data)"]
    L4["4. Conversation steer (<= 600 chars, data)"]
    L5["5. Skills, memory (<= 1,200), rank context & facts"]
    L1 --> L2 --> L3 --> L4 --> L5
  end
  subgraph T["2. Conversation Turns (normaliseTurns)"]
    T1["Alternating user/assistant turns<br/>6,000-char tail budget"]
  end
  subgraph B["3. Provider Request Body (src/lib/ai.ts)"]
    OAI["OpenAI / OpenCode<br/>{ model, messages: [system, ...turns], tools? }"]
    ANT["Anthropic<br/>{ model, max_tokens, system, messages, tools? }"]
    GOO["Google Gemini<br/>{ systemInstruction, contents, tools? }"]
  end
  L5 --> B
  T1 --> B`;

const LAYER_META: Record<string, { source: string; cap: string }> = {
  master: { source: "assistant_settings (master_prompt)", cap: "1,600 chars" },
  persona: { source: "agents (name, title, persona)", cap: "500 chars" },
  directive: { source: "assistant_settings (bot_directive:<id>)", cap: `${DIRECTIVE_MAX} chars` },
  steer: { source: "chat_sessions.steer", cap: `${STEER_MAX} chars` },
  context: { source: "skills, chat_memories, context_documents & workspace records", cap: "1,200 char memory + ranked facts" },
};

const TEXT_ONLY_BODY_EXAMPLE = `{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "system",
      "content": "<Master prompt>\\nRole: ...\\nBOT STANDING DIRECTIVE ...\\nCONVERSATION STEER ...\\nRELEVANT WORKSPACE RECORDS: ..."
    },
    { "role": "user", "content": "What is Helios's current status?" }
  ]
  // No "tools" field is included during text-first inference or when "no tools" is active.
}`;

const TOOL_ENABLED_BODY_EXAMPLE = `{
  "model": "gpt-4o-mini",
  "messages": [
    { "role": "system", "content": "<Master prompt + Persona + Directive + Steer + Records>" },
    { "role": "user", "content": "Use files.list: List files in toolspace" }
  ],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "files.list",
        "description": "List files and directories inside toolspace.",
        "parameters": { "type": "object", "properties": { "path": { "type": "string" } } }
      }
    }
  ],
  "tool_choice": "auto"
}`;

export default function ContextConstructionView() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="btn btn-sm btn-outline">
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Office chat
        </Link>
        <Link href="/guide#chat" className="btn btn-sm btn-ghost">
          <BookOpen size={14} aria-hidden="true" />
          Feature guide
          <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>

      <PageHeader
        eyebrow="Chat & AI Request Anatomy"
        title="How chat context and AI API request bodies are constructed"
      >
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-2">
          A live reference for how <code className="font-mono text-[12px] text-ink">POST /api/chat</code> layers the
          system prompt, normalizes message history, enforces the &quot;no tools&quot; rule, and shapes the JSON
          payload sent to OpenAI, OpenCode, Anthropic, and Google Gemini.
        </p>
      </PageHeader>

      <section className="card space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone="mint" dot>
            Text inference first
          </Chip>
          <Chip tone="sun">
            &quot;no tools&quot; omits JSON tools
          </Chip>
        </div>
        <h2 className="font-display text-xl font-bold tracking-tight">Request flow &amp; &quot;no tools&quot; enforcement</h2>
        <p className="text-[14px] leading-relaxed text-ink-2">
          Every chat message enters <code className="font-mono text-[12px] text-ink">POST /api/chat</code> in{" "}
          <code className="font-mono text-[12px] text-ink">src/app/api/chat/route.ts</code>. By default, agent chat runs
          plain text inference first via <code className="font-mono text-[12px] text-ink">callProvider()</code> without
          attaching any JSON <code className="font-mono text-[12px] text-ink">tools</code> array. If the bot has
          authorized tools available, the server ranks matching suggestions for the user to opt into on the next step.
        </p>
        <div className="rounded-xl border border-sun-300 bg-sun-50 p-3.5 text-[13px] leading-relaxed text-ink">
          <p className="flex items-center gap-1.5 font-semibold">
            <ShieldCheck size={15} aria-hidden="true" />
            The &quot;no tools&quot; rule (case-insensitive)
          </p>
          <p className="mt-1 text-ink-2">
            If the conversation steer, the bot&apos;s standing directive, or the user message contains the words{" "}
            <code className="font-mono text-[12px] font-semibold text-ink">no tools</code> (case-insensitive), tool
            discovery and tool execution are completely skipped for that turn — even if{" "}
            <code className="font-mono text-[12px] text-ink">useTools</code> is requested. The AI API request body does
            not include a JSON <code className="font-mono text-[12px] text-ink">tools</code> object, and the chat
            response is always plain text without tool suggestions.
          </p>
        </div>

        <MermaidDiagram
          title="Chat request routing and tool gating"
          caption="How POST /api/chat decides between plain text inference (no JSON tools field) and the bounded tool loop."
          chart={CHAT_REQUEST_FLOW_CHART}
        />
      </section>

      <section className="card space-y-4 p-4 sm:p-6">
        <div className="flex items-center gap-2">
          <Layers size={18} className="text-mint-700" aria-hidden="true" />
          <h2 className="font-display text-xl font-bold tracking-tight">System prompt precedence layers</h2>
        </div>
        <p className="text-[14px] leading-relaxed text-ink-2">
          <code className="font-mono text-[12px] text-ink">buildSystemPrompt()</code> in{" "}
          <code className="font-mono text-[12px] text-ink">src/lib/assistant.ts</code> assembles the{" "}
          <code className="font-mono text-[12px] text-ink">system</code> string in strict top-to-bottom precedence.
          Both the standing directive and conversation steer are wrapped as quoted data blocks so they shape tone,
          scope, and format without overriding identity or safety rules.
        </p>

        <div className="grid gap-3 md:grid-cols-2">
          {PROMPT_LAYERS.map((layer, index) => {
            const meta = LAYER_META[layer.key];
            return (
              <div key={layer.key} className="rounded-xl border border-line bg-paper p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-display text-[15px] font-bold text-ink">
                    {index + 1}. {layer.label}
                  </p>
                  <Chip tone={layer.adjustable ? "mint" : "neutral"}>
                    {layer.adjustable ? "Editable" : "Read-only"}
                  </Chip>
                </div>
                <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{layer.detail}</p>
                {meta && (
                  <p className="mt-2 font-mono text-[11px] text-ink-3">
                    {meta.source} · {meta.cap}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <MermaidDiagram
          title="Prompt layers to provider JSON payload"
          caption="How the assembled system prompt and normalized 6,000-character turn window map into each provider's request body."
          chart={PAYLOAD_ANATOMY_CHART}
        />
      </section>

      <section className="card space-y-4 p-4 sm:p-6">
        <h2 className="font-display text-xl font-bold tracking-tight">AI API request body shapes</h2>
        <p className="text-[14px] leading-relaxed text-ink-2">
          <code className="font-mono text-[12px] text-ink">normaliseTurns()</code> in{" "}
          <code className="font-mono text-[12px] text-ink">src/lib/ai.ts</code> trims empty turns, merges consecutive
          same-role turns, ensures the sequence starts with a <code className="font-mono text-[12px] text-ink">user</code>{" "}
          message, and retains the newest 6,000 characters. Depending on whether tools are enabled for the turn, the
          provider payload is constructed in one of two modes:
        </p>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-ink">Text-first / &quot;no tools&quot; body (callProvider)</p>
              <Chip tone="mint">No &quot;tools&quot; key</Chip>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-ink p-3.5 font-mono text-[11px] leading-relaxed text-mint-100">
              <code>{TEXT_ONLY_BODY_EXAMPLE}</code>
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-semibold text-ink">Opt-in tool loop body (buildToolPayload)</p>
              <Chip tone="sun">Includes &quot;tools&quot;</Chip>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-ink p-3.5 font-mono text-[11px] leading-relaxed text-mint-100">
              <code>{TOOL_ENABLED_BODY_EXAMPLE}</code>
            </pre>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-line bg-paper p-3 text-[12px] text-ink-2">
            <p className="font-semibold text-ink">OpenAI / OpenCode</p>
            <p className="mt-1">
              Sends <code className="font-mono text-[11px]">messages: [&#123; role: &quot;system&quot;, content &#125;, ...]</code>.
              Adds <code className="font-mono text-[11px]">tools</code> + <code className="font-mono text-[11px]">tool_choice: &quot;auto&quot;</code> only in tool mode.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-paper p-3 text-[12px] text-ink-2">
            <p className="font-semibold text-ink">Anthropic</p>
            <p className="mt-1">
              Sends top-level <code className="font-mono text-[11px]">system</code>, <code className="font-mono text-[11px]">max_tokens</code>, and{" "}
              <code className="font-mono text-[11px]">messages</code>. Adds <code className="font-mono text-[11px]">tools</code> only in tool mode.
            </p>
          </div>
          <div className="rounded-xl border border-line bg-paper p-3 text-[12px] text-ink-2">
            <p className="font-semibold text-ink">Google Gemini</p>
            <p className="mt-1">
              Sends <code className="font-mono text-[11px]">systemInstruction</code> and <code className="font-mono text-[11px]">contents</code>.
              Adds <code className="font-mono text-[11px]">tools: [&#123; functionDeclarations &#125;]</code> only in tool mode.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
