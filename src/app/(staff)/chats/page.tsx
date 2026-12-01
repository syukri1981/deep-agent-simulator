import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Info, Lock } from "lucide-react";
import ChatsConsole from "@/components/chats/ChatsConsole";
import ChatFeedbackPanel from "@/components/chats/ChatFeedbackPanel";
import { PageHeader } from "@/components/ui";
import { getOwnerId, listChatSessions } from "@/lib/chat-sessions";
import { getChatFeedbackSummary } from "@/lib/chat-feedback";
import { resolveCeo } from "@/lib/auth/ceo";
import { getWorkspace } from "@/lib/data";
import { DIRECTIVE_MAX, PROMPT_LAYERS, STEER_MAX } from "@/lib/prompt-layers";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Conversations" };

/**
 * The durable conversation list. Reads the sessions the CEO owns, with each conversation's bot,
 * title, last activity and message count; opening one resumes it in the office chat panel.
 */
export default async function ChatsPage() {
  const ownerId = await getOwnerId();
  const sessions = await listChatSessions(ownerId);
  // The aggregate is owner-CEO only: a CEO-ranked non-owner never sees it.
  const ceo = resolveCeo((await getWorkspace()).agents);
  const feedbackSummary = ceo && ceo.id === ownerId ? await getChatFeedbackSummary(ownerId) : null;

  return (
    <div className="mx-auto w-full max-w-[960px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="Conversations" title="Office chat">
        Every conversation you have had with a bot, kept across reloads. Resume one, rename it, or archive it — archiving
        hides it from the active list and keeps every message.
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link href="/?panel=chat" className="btn btn-sm btn-primary">
          Open the office chat
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
        <Link href="/guide#chat" className="btn btn-sm btn-outline">
          How chat and steering work
        </Link>
      </div>

      <ChatsConsole sessions={sessions} />
      {feedbackSummary && <ChatFeedbackPanel summary={feedbackSummary} />}

      <section aria-label="Steering and precedence" className="mt-8 grid gap-3 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="font-display text-lg font-bold">Precedence, top wins</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            The prompt is assembled in one order, and the last two layers are the ones you can edit. They are wrapped as
            data, capped, and validated on the server — a steer can shape tone, scope and format, never identity or safety.
          </p>
          <ol className="mt-3 space-y-2">
            {PROMPT_LAYERS.map((layer, index) => (
              <li key={layer.key} className="flex gap-2 text-[13px] leading-snug">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-paper font-mono text-[11px] font-bold text-ink-2">
                  {index + 1}
                </span>
                <span>
                  <span className="font-semibold text-ink">{layer.label}</span>
                  {layer.adjustable && <span className="ml-1 text-[11px] font-semibold text-mint-800">editable</span>}
                  <span className="block text-[12px] text-ink-2">{layer.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="card p-5">
          <h2 className="font-display text-lg font-bold">Two bounded layers</h2>
          <ul className="mt-2 space-y-3 text-[13px] leading-relaxed text-ink-2">
            <li>
              <span className="font-semibold text-ink">Conversation steer</span> — set from the chat panel, saved on the
              conversation. It is read fresh on every message, so clearing it changes the next reply. {STEER_MAX} characters.
            </li>
            <li>
              <span className="font-semibold text-ink">Bot standing directive</span> — set on the bot in{" "}
              <Link href="/agents" className="font-semibold text-ink underline underline-offset-2">
                the agents console
              </Link>
              , saved in assistant settings, and applied to every conversation with that bot. {DIRECTIVE_MAX} characters.
            </li>
          </ul>
          <p className="mt-3 flex gap-2 rounded-xl bg-paper p-3 text-[12px] leading-relaxed text-ink-2">
            <Lock size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            Both are refused if they try to rewrite the bot&apos;s instructions, identity, guardrails or prompt, and neither is
            ever sent as a second system message.
          </p>
          <p className="mt-2 flex gap-2 text-[12px] leading-relaxed text-ink-3">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            Compaction keeps long conversations inside the prompt budget: the newest turns are sent verbatim and older ones
            roll into a bounded memory note.
          </p>
        </div>
      </section>
    </div>
  );
}
