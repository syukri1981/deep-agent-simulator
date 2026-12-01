"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownToLine, Check, ChevronDown, Copy, Eye, FileText, Globe2, Lock, Pencil, Plus, Trash2, X } from "lucide-react";
import { deleteContext, saveContext, saveSharedContext } from "@/app/actions";
import { Chip, PageHeader } from "@/components/ui";
import {
  AUDIENCE_RANKS,
  composeSharedContext,
  CONTEXT_BODY_MAX,
  CONTEXT_TITLE_MAX,
  contextMarkdown,
  NOTES_MAX,
  visibleContexts,
} from "@/lib/contexts";
import { rankLabel, type Rank } from "@/lib/hierarchy";
import { fmtDay } from "@/lib/projects";
import type { ContextDocumentDTO, MeetingDTO } from "@/lib/types";
import type { Workspace } from "@/lib/types";

interface Draft {
  title: string;
  body: string;
  audience: Rank;
}

const emptyDraft: Draft = { title: "", body: "", audience: "staff" };

function SectionToggle({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 rounded-lg border border-line bg-paper px-2.5 py-2">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 accent-[var(--color-mint-600)]"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-[12px] font-semibold">{label}</span>
        <span className="block text-[11px] leading-snug text-ink-3">{hint}</span>
      </span>
    </label>
  );
}

function MarkdownPreview({ markdown, label }: { markdown: string; label: string }) {
  return (
    <div className="rounded-xl border border-line bg-paper">
      <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold">
          <FileText size={12} aria-hidden="true" /> {label}
        </p>
        <span className="font-mono text-[10px] text-ink-3">{markdown.length.toLocaleString()} chars</span>
      </div>
      <pre className="max-h-72 overflow-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-2">
        {markdown.trim() || "Nothing to show yet."}
      </pre>
    </div>
  );
}

/**
 * Context management, in two halves:
 *  - the one shared Markdown context every bot receives, composed from the CEO's preamble
 *    plus the live sections that are switched on;
 *  - the rank-scoped Markdown documents, where a document's audience is the most junior
 *    rank allowed to read it (senior ranks inherit everything below them).
 */
export function ContextsConsole({ workspace, meetings }: { workspace: Workspace; meetings: MeetingDTO[] }) {
  const router = useRouter();
  const { contexts, projects, agents, organizations, sharedContext } = workspace;

  const [notes, setNotes] = useState(sharedContext.notes);
  const [includeProjects, setIncludeProjects] = useState(sharedContext.includeProjects);
  const [includeActivity, setIncludeActivity] = useState(sharedContext.includeActivity);
  const [includeMeetings, setIncludeMeetings] = useState(sharedContext.includeMeetings);
  const [sharedBusy, setSharedBusy] = useState(false);
  const [sharedMessage, setSharedMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [viewer, setViewer] = useState<Rank>("staff");
  const [showPreview, setShowPreview] = useState(true);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  // Recomposed on every keystroke, from exactly the data the bots would get.
  const preview = useMemo(
    () =>
      composeSharedContext({
        shared: { notes, includeProjects, includeActivity, includeMeetings, updatedAt: sharedContext.updatedAt },
        projects,
        agents,
        organizations,
        meetings,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, includeProjects, includeActivity, includeMeetings, projects, agents, organizations, meetings],
  );

  const visible = useMemo(() => visibleContexts(contexts, viewer), [contexts, viewer]);
  const hidden = contexts.length - visible.length;
  const dirty =
    notes !== sharedContext.notes ||
    includeProjects !== sharedContext.includeProjects ||
    includeActivity !== sharedContext.includeActivity ||
    includeMeetings !== sharedContext.includeMeetings;

  async function saveShared() {
    if (sharedBusy) return;
    setSharedBusy(true);
    setSharedMessage(null);
    try {
      const result = await saveSharedContext({ notes, includeProjects, includeActivity, includeMeetings });
      setSharedMessage(
        result.ok
          ? { tone: "ok", text: "Shared context saved. Every bot picks it up on its next call." }
          : { tone: "error", text: result.error },
      );
      if (result.ok) router.refresh();
    } catch {
      setSharedMessage({ tone: "error", text: "The shared context could not be saved. Check your connection and try again." });
    } finally {
      setSharedBusy(false);
    }
  }

  async function submitDraft() {
    if (busy) return;
    setBusy(true);
    setFields({});
    setMessage(null);
    try {
      const result = await saveContext({ ...draft, id: editingId });
      if (result.ok) {
        setMessage({
          tone: "ok",
          text: editingId ? `${draft.title} is updated.` : `${draft.title} is saved for ${rankLabel(draft.audience)} and above.`,
        });
        setEditingId(null);
        setCreating(false);
        setDraft(emptyDraft);
        router.refresh();
      } else {
        setFields(result.fields ?? {});
        setMessage({ tone: "error", text: result.error });
      }
    } catch {
      setMessage({ tone: "error", text: "The context could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function remove(context: ContextDocumentDTO) {
    if (busy) return;
    if (!window.confirm(`Delete “${context.title}”? Bots will no longer receive it.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await deleteContext(context.id);
      if (result.ok) {
        if (editingId === context.id) setEditingId(null);
        setMessage({ tone: "ok", text: `${context.title} is deleted.` });
        router.refresh();
      } else {
        setMessage({ tone: "error", text: result.error });
      }
    } catch {
      setMessage({ tone: "error", text: "The context could not be deleted. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  function startEdit(context: ContextDocumentDTO) {
    setEditingId(context.id);
    setDraft({ title: context.title, body: context.body, audience: context.audience });
    setCreating(true);
    setFields({});
  }

  async function copy(markdown: string) {
    try {
      await navigator.clipboard.writeText(markdown);
      setSharedMessage({ tone: "ok", text: "Markdown copied to the clipboard." });
    } catch {
      setSharedMessage({ tone: "error", text: "The clipboard is unavailable in this browser." });
    }
  }

  function download(markdown: string) {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "radof-shared-context.md";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="CEO console · Context" title="What the bots know">
        Two kinds of context reach a model call: one shared Markdown document that every bot receives, and rank-scoped
        documents that only the audience written on them — and the ranks above it — may read.
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone="mint" dot>
          {contexts.length} rank-scoped {contexts.length === 1 ? "document" : "documents"}
        </Chip>
        <Chip tone="lake">{sharedContext.updatedAt ? `Shared context saved ${fmtDay(sharedContext.updatedAt.slice(0, 10))}` : "Shared context not saved yet"}</Chip>
        <span className="ml-auto">
          {projects.filter((project) => !project.archivedAt).length} live projects · {agents.length} bots · {meetings.length} recent meetings
        </span>
      </div>

      {/* Shared context */}
      <section className="card mt-5 p-4 sm:p-5" aria-labelledby="shared-context">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h2 id="shared-context" className="flex items-center gap-1.5 font-display text-lg font-bold">
              <Globe2 size={16} className="text-mint-700" aria-hidden="true" /> Shared context
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
              One Markdown document every bot receives, whatever its rank. Your standing notes come first; the sections
              below are generated from live records at request time, so they can never go stale.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <button type="button" className="btn btn-sm btn-outline" onClick={() => void copy(preview)}>
              <Copy size={13} aria-hidden="true" /> Copy
            </button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => download(preview)}>
              <ArrowDownToLine size={13} aria-hidden="true" /> .md
            </button>
            <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showPreview} onClick={() => setShowPreview((value) => !value)}>
              <Eye size={13} aria-hidden="true" /> Preview
            </button>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div>
            <label htmlFor="shared-notes" className="label">
              Standing notes <span className="font-normal text-ink-3">· Markdown</span>
            </label>
            <textarea
              id="shared-notes"
              className="field min-h-64 font-mono text-[12px]"
              maxLength={NOTES_MAX}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={"## How we work\n\n- Report the truth early.\n- Every action has an owner."}
            />
            <p className="mt-1 text-[11px] text-ink-3">
              {notes.length.toLocaleString()}/{NOTES_MAX.toLocaleString()} characters. Headings, tables and lists are
              passed through unchanged.
            </p>

            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              <SectionToggle
                id="shared-projects"
                label="Projects"
                hint="Every live project, its phase, points and lead."
                checked={includeProjects}
                onChange={setIncludeProjects}
              />
              <SectionToggle
                id="shared-activity"
                label="Formal activity"
                hint="The latest 20 board events with who did what."
                checked={includeActivity}
                onChange={setIncludeActivity}
              />
              <SectionToggle
                id="shared-meetings"
                label="Meetings"
                hint="The latest 12 meetings: topic, host and attendees."
                checked={includeMeetings}
                onChange={setIncludeMeetings}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary" onClick={() => void saveShared()} disabled={sharedBusy || !dirty}>
                <Check size={15} aria-hidden="true" />
                {sharedBusy ? "Saving…" : "Save shared context"}
              </button>
              {dirty && <span className="text-[11px] text-ink-3">Unsaved changes</span>}
            </div>
            {sharedMessage && (
              <p
                role={sharedMessage.tone === "error" ? "alert" : "status"}
                className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[12px] ${
                  sharedMessage.tone === "error" ? "border-clay-300 bg-clay-100 text-clay-800" : "border-mint-300 bg-mint-50 text-mint-800"
                }`}
              >
                {sharedMessage.text}
              </p>
            )}
          </div>

          {showPreview && <MarkdownPreview markdown={preview} label="Exactly what every bot receives" />}
        </div>
      </section>

      {/* Rank-scoped contexts */}
      <section className="card mt-5 p-4 sm:p-5" aria-labelledby="rank-context">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h2 id="rank-context" className="flex items-center gap-1.5 font-display text-lg font-bold">
              <Lock size={15} className="text-lake-500" aria-hidden="true" /> Rank-scoped context
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
              Choose the most junior rank that may read a document. Everyone above that rank inherits it; everyone below
              never sees a word — in the prompt, on the page, or in a model call.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline shrink-0"
            aria-expanded={creating}
            onClick={() => {
              setCreating((value) => !value);
              if (creating) {
                setEditingId(null);
                setDraft(emptyDraft);
                setFields({});
              }
            }}
          >
            {creating ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
            {creating ? "Close editor" : "New context"}
          </button>
        </div>

        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`mt-3 rounded-lg border px-2.5 py-1.5 text-[12px] ${
              message.tone === "error" ? "border-clay-300 bg-clay-100 text-clay-800" : "border-mint-300 bg-mint-50 text-mint-800"
            }`}
          >
            {message.text}
          </p>
        )}

        {creating && (
          <div className="mt-3 border-t border-line pt-3">
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitDraft();
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="context-title" className="label">
                    Title
                  </label>
                  <input
                    id="context-title"
                    className="field"
                    maxLength={CONTEXT_TITLE_MAX}
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    aria-invalid={Boolean(fields.title)}
                    aria-describedby={fields.title ? "context-title-err" : undefined}
                    placeholder="Management reporting standard"
                  />
                  {fields.title && (
                    <p id="context-title-err" className="error-text">
                      {fields.title}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="context-audience" className="label">
                    Audience — most junior rank allowed
                  </label>
                  <select
                    id="context-audience"
                    className="field"
                    value={draft.audience}
                    onChange={(event) => setDraft({ ...draft, audience: event.target.value as Rank })}
                  >
                    {AUDIENCE_RANKS.map((rank) => (
                      <option key={rank} value={rank}>
                        {rankLabel(rank)} and above
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="context-body" className="label">
                  Body <span className="font-normal text-ink-3">· Markdown</span>
                </label>
                <textarea
                  id="context-body"
                  className="field min-h-40 font-mono text-[12px]"
                  maxLength={CONTEXT_BODY_MAX}
                  value={draft.body}
                  onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                  aria-invalid={Boolean(fields.body)}
                  aria-describedby={fields.body ? "context-body-err" : "context-body-hint"}
                  placeholder={"Escalate a delivery risk to the project lead first, then the GM.\n\n| Situation | First contact |\n| --- | --- |"}
                />
                {fields.body ? (
                  <p id="context-body-err" className="error-text">
                    {fields.body}
                  </p>
                ) : (
                  <p id="context-body-hint" className="mt-1 text-[11px] text-ink-3">
                    {draft.body.length.toLocaleString()}/{CONTEXT_BODY_MAX.toLocaleString()} characters.
                  </p>
                )}
              </div>
              {fields.audience && (
                <p role="alert" className="error-text">
                  {fields.audience}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  <Check size={15} aria-hidden="true" />
                  {busy ? "Saving…" : editingId ? "Save changes" : "Save context"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setCreating(false);
                    setEditingId(null);
                    setDraft(emptyDraft);
                    setFields({});
                  }}
                  disabled={busy}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <span className="text-[11px] font-semibold tracking-wide uppercase text-ink-3">View as</span>
          <div className="flex flex-wrap gap-1.5">
            {AUDIENCE_RANKS.map((rank) => (
              <button
                key={rank}
                type="button"
                aria-pressed={viewer === rank}
                onClick={() => setViewer(rank)}
                className={`rounded-full border px-2.5 py-1 text-[12px] font-medium ${
                  viewer === rank ? "border-ink bg-ink text-on-ink" : "border-line-2 bg-surface text-ink-2 hover:text-ink"
                }`}
              >
                {rankLabel(rank)}
              </button>
            ))}
          </div>
          <span className="ml-auto text-[11px] text-ink-3">
            {visible.length} readable · {hidden} hidden from {rankLabel(viewer)}
          </span>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div>
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink-2">
              <ChevronDown size={12} aria-hidden="true" /> A {rankLabel(viewer)} bot receives
            </p>
            {visible.length ? (
              <div className="space-y-2">
                {visible.map((context) => (
                  <article key={context.id} className="rounded-xl border border-line bg-surface p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-[13px] font-semibold">{context.title}</h3>
                        <p className="text-[10px] text-ink-3">
                          <Chip tone="neutral">{rankLabel(context.audience)} and above</Chip>{" "}
                          <span className="ml-1">
                            {context.authorName} · updated {fmtDay(context.updatedAt.slice(0, 10))}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`Edit ${context.title}`}
                          onClick={() => startEdit(context)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label={`Delete ${context.title}`}
                          disabled={busy}
                          onClick={() => void remove(context)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed whitespace-pre-wrap text-ink-2">{context.body}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-line bg-paper p-2.5 text-[12px] text-ink-3">
                A {rankLabel(viewer)} bot has no rank-scoped context — only the shared context.
              </p>
            )}
          </div>

          <MarkdownPreview markdown={contextMarkdown(visible)} label={`Markdown a ${rankLabel(viewer)} bot receives`} />
        </div>

        {hidden > 0 && (
          <p className="mt-3 rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-3">
            {hidden} {hidden === 1 ? "document is" : "documents are"} written above {rankLabel(viewer)}. They are never
            included in that rank&apos;s prompt, so a junior bot cannot repeat a C-suite note.
          </p>
        )}
      </section>
    </div>
  );
}
