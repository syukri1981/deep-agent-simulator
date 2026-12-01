"use client";

import { Archive, ArrowUpRight, MessageCircle, RotateCcw, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { archiveConversation, renameConversation } from "@/app/actions";
import { Chip } from "@/components/ui";
import { TITLE_MAX } from "@/lib/prompt-layers";
import type { ChatSessionDTO } from "@/lib/types";

type Tab = "active" | "archived";

function when(iso: string | null): string {
  if (!iso) return "no messages yet";
  const day = iso.slice(0, 10);
  const clock = iso.slice(11, 16);
  return `${day} ${clock}`;
}

/**
 * The conversation list: every session the owner has with any bot, with the bot, title, last
 * activity and message count. Opening one resumes it in the office chat panel; archiving hides it
 * from the active tab without touching a single message.
 */
export default function ChatsConsole({ sessions }: { sessions: ChatSessionDTO[] }) {
  const router = useRouter();
  const [list, setList] = useState(sessions);
  const [tab, setTab] = useState<Tab>("active");
  const [query, setQuery] = useState("");
  const [bot, setBot] = useState("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const bots = useMemo(() => {
    const seen = new Map<number, string>();
    for (const session of sessions) seen.set(session.agentId, session.agentName);
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [sessions]);

  const visible = list
    .filter((session) => (tab === "active" ? !session.archived : session.archived))
    .filter((session) => (bot === "all" ? true : session.agentId === Number(bot)))
    .filter((session) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return session.title.toLowerCase().includes(q) || session.agentName.toLowerCase().includes(q) || session.steer.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.lastActivityAt ?? b.updatedAt).localeCompare(a.lastActivityAt ?? a.updatedAt));

  const activeCount = list.filter((session) => !session.archived).length;
  const archivedCount = list.length - activeCount;

  async function saveTitle(sessionId: string) {
    if (busy) return;
    setBusy(sessionId);
    setError(null);
    setNote(null);
    try {
      const result = await renameConversation(sessionId, title);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setList((current) => current.map((s) => (s.sessionId === sessionId ? { ...s, title: result.data.title } : s)));
      setEditing(null);
      setNote("Name saved.");
      router.refresh();
    } catch {
      setError("The name could not be saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleArchive(session: ChatSessionDTO) {
    if (busy) return;
    setBusy(session.sessionId);
    setError(null);
    setNote(null);
    try {
      const result = await archiveConversation(session.sessionId, !session.archived);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setList((current) =>
        current.map((s) => (s.sessionId === session.sessionId ? { ...s, archived: result.data.archived } : s)),
      );
      setNote(result.data.archived ? "Archived. Every message is kept." : "Restored to the active list.");
      router.refresh();
    } catch {
      setError("The conversation could not be archived. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Conversation state" className="flex rounded-xl border border-line bg-paper p-1">
          {(["active", "archived"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold ${
                tab === key ? "bg-surface text-ink shadow-sm" : "text-ink-2 hover:text-ink"
              }`}
            >
              {key === "active" ? `Active · ${activeCount}` : `Archived · ${archivedCount}`}
            </button>
          ))}
        </div>

        <label htmlFor="chat-bot" className="sr-only">
          Bot
        </label>
        <select id="chat-bot" className="field h-9 w-auto py-1 text-[12px]" value={bot} onChange={(e) => setBot(e.target.value)}>
          <option value="all">Every bot</option>
          {bots.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>

        <div className="relative min-w-0 flex-1">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
          <label htmlFor="chat-search" className="sr-only">
            Search conversations
          </label>
          <input
            id="chat-search"
            className="field h-9 py-1 pl-8 text-[12px]"
            placeholder="Search titles and steers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">
          {error}
        </p>
      )}
      {note && <p className="mt-3 rounded-lg bg-mint-50 px-3 py-2 text-[13px] font-medium text-mint-800">{note}</p>}

      {visible.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line-2 p-4 text-sm text-ink-2">
          {tab === "active"
            ? "No conversations match. Open a bot in the office and send a message — it will appear here."
            : "Nothing is archived. Archived conversations stay readable and can be restored at any time."}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line">
          {visible.map((session) => (
            <li key={session.sessionId} className="bg-surface p-3.5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  {editing === session.sessionId ? (
                    <form
                      className="flex flex-wrap items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveTitle(session.sessionId);
                      }}
                    >
                      <label htmlFor={`title-${session.sessionId}`} className="sr-only">
                        Conversation name
                      </label>
                      <input
                        id={`title-${session.sessionId}`}
                        className="field h-9 min-w-0 flex-1 py-1 text-[13px]"
                        maxLength={TITLE_MAX}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        autoFocus
                      />
                      <button type="submit" className="btn btn-sm btn-primary" disabled={busy !== null || !title.trim()}>
                        Save
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)} disabled={busy !== null}>
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <>
                      <p className="font-display text-[15px] leading-tight font-bold">{session.title}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-3">
                        <span className="font-semibold text-ink-2">{session.agentName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{session.messageCount} {session.messageCount === 1 ? "message" : "messages"}</span>
                        <span aria-hidden="true">·</span>
                        <span>last activity {when(session.lastActivityAt)}</span>
                        {session.archived && <Chip tone="sun">Archived</Chip>}
                        {session.steer && <Chip tone="plum">Steer set</Chip>}
                      </p>
                      {session.steer && <p className="mt-1.5 line-clamp-2 text-[12px] leading-snug text-ink-2">{session.steer}</p>}
                    </>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Link
                    href={`/?panel=chat&agent=${session.agentId}&chat=${encodeURIComponent(session.sessionId)}`}
                    className="btn btn-sm btn-outline"
                  >
                    <MessageCircle size={14} aria-hidden="true" />
                    Open
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setEditing(session.sessionId);
                      setTitle(session.title);
                      setError(null);
                      setNote(null);
                    }}
                    disabled={busy !== null}
                  >
                    Rename
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void toggleArchive(session)} disabled={busy !== null}>
                    {session.archived ? <RotateCcw size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
                    {session.archived ? "Restore" : "Archive"}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 text-[12px] leading-relaxed text-ink-3">
        Archive never deletes: an archived conversation keeps every message, leaves the active list, and becomes read-only
        until it is restored. Compaction still runs, so a long conversation keeps fitting the prompt budget.
      </p>
    </div>
  );
}
