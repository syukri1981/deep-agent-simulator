"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookMarked, Check, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { deleteSkill, saveSkill } from "@/app/actions";
import { Chip, PageHeader } from "@/components/ui";
import { MAX_SKILL_CATEGORY, MAX_SKILL_DEFINITION, MAX_SKILL_NAME } from "@/lib/skills";
import type { AgentDTO, SkillDTO, Workspace } from "@/lib/types";

interface Draft {
  name: string;
  category: string;
  definition: string;
}

const emptyDraft: Draft = { name: "", category: "General", definition: "" };

function SkillForm({
  draft,
  setDraft,
  onSubmit,
  onCancel,
  busy,
  fields,
  submitLabel,
  idPrefix,
}: {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  busy: boolean;
  fields: Record<string, string>;
  submitLabel: string;
  idPrefix: string;
}) {
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-name`} className="label">
            Skill name
          </label>
          <input
            id={`${idPrefix}-name`}
            className="field"
            maxLength={MAX_SKILL_NAME}
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            aria-invalid={Boolean(fields.name)}
            aria-describedby={fields.name ? `${idPrefix}-name-err` : undefined}
            placeholder="Contract review"
          />
          {fields.name && (
            <p id={`${idPrefix}-name-err`} className="error-text">
              {fields.name}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${idPrefix}-category`} className="label">
            Category
          </label>
          <input
            id={`${idPrefix}-category`}
            className="field"
            maxLength={MAX_SKILL_CATEGORY}
            value={draft.category}
            onChange={(event) => setDraft({ ...draft, category: event.target.value })}
            placeholder="Legal"
          />
        </div>
      </div>
      <div>
        <label htmlFor={`${idPrefix}-definition`} className="label">
          Definition <span className="font-normal text-ink-3">· what the bot does with it</span>
        </label>
        <textarea
          id={`${idPrefix}-definition`}
          className="field min-h-24"
          maxLength={MAX_SKILL_DEFINITION}
          value={draft.definition}
          onChange={(event) => setDraft({ ...draft, definition: event.target.value })}
          aria-invalid={Boolean(fields.definition)}
          aria-describedby={fields.definition ? `${idPrefix}-definition-err` : `${idPrefix}-definition-hint`}
          placeholder="Read the clause against the template, flag anything that shifts liability, and quote the clause number in the finding."
        />
        {fields.definition ? (
          <p id={`${idPrefix}-definition-err`} className="error-text">
            {fields.definition}
          </p>
        ) : (
          <p id={`${idPrefix}-definition-hint`} className="mt-1 text-[11px] text-ink-3">
            {draft.definition.length}/{MAX_SKILL_DEFINITION} characters. The definition is sent with every prompt that
            mentions this skill.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Check size={15} aria-hidden="true" />
          {busy ? "Saving…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            <X size={15} aria-hidden="true" />
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * The CEO's skill library: one place to write the definition of each AI skill and see
 * which bots carry it. Definitions are what the bot is told to do with a skill, so they
 * are edited here rather than on each bot, and every prompt picks the change up.
 */
export function SkillsConsole({ workspace }: { workspace: Workspace }) {
  const router = useRouter();
  const { skills, agents } = workspace;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [creating, setCreating] = useState(false);
  const [createDraft, setCreateDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const categories = useMemo(() => [...new Set(skills.map((skill) => skill.category))].sort(), [skills]);
  const carriers = useMemo(() => {
    const map = new Map<number, AgentDTO[]>();
    for (const skill of skills) map.set(skill.id, agents.filter((agent) => agent.skillIds.includes(skill.id)));
    return map;
  }, [skills, agents]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return skills.filter((skill) => {
      if (category !== "all" && skill.category !== category) return false;
      if (!term) return true;
      return `${skill.name} ${skill.category} ${skill.definition}`.toLowerCase().includes(term);
    });
  }, [skills, query, category]);

  const assignments = skills.reduce((sum, skill) => sum + skill.agentCount, 0);
  const defined = skills.filter((skill) => skill.definition.trim()).length;

  function startEdit(skill: SkillDTO) {
    setEditingId(skill.id);
    setEditDraft({ name: skill.name, category: skill.category, definition: skill.definition });
    setFields({});
    if (category !== "all" && category !== skill.category) setCategory("all");
  }

  async function submitCreate() {
    if (busy) return;
    setBusy(true);
    setFields({});
    setMessage(null);
    try {
      const result = await saveSkill(createDraft);
      if (result.ok) {
        setCreating(false);
        setCreateDraft(emptyDraft);
        setMessage({ tone: "ok", text: `${result.data.name} is now available to assign to a bot.` });
        router.refresh();
      } else {
        setFields(result.fields ?? {});
        setMessage({ tone: "error", text: result.error });
      }
    } catch {
      setMessage({ tone: "error", text: "The skill could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function submitEdit(id: number) {
    if (busy) return;
    setBusy(true);
    setFields({});
    setMessage(null);
    try {
      const result = await saveSkill({ ...editDraft, id });
      if (result.ok) {
        setEditingId(null);
        setMessage({ tone: "ok", text: `${result.data.name} is updated for all ${result.data.agentCount} bots carrying it.` });
        router.refresh();
      } else {
        setFields(result.fields ?? {});
        setMessage({ tone: "error", text: result.error });
      }
    } catch {
      setMessage({ tone: "error", text: "The skill could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function remove(skill: SkillDTO) {
    if (busy) return;
    const count = skill.agentCount;
    const prompt =
      count > 0
        ? `Remove ${skill.name}? It is assigned to ${count} ${count === 1 ? "bot" : "bots"}; their other skills stay.`
        : `Remove ${skill.name}?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await deleteSkill(skill.id);
      if (result.ok) {
        if (editingId === skill.id) setEditingId(null);
        setMessage({ tone: "ok", text: `${skill.name} is removed.` });
        router.refresh();
      } else {
        setMessage({ tone: "error", text: result.error });
      }
    } catch {
      setMessage({ tone: "error", text: "The skill could not be removed. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 py-8 sm:px-8 lg:py-12">
      <PageHeader eyebrow="CEO console · Skills" title="AI skills and their definitions">
        A skill is what a bot knows how to do. Its definition is the instruction the bot receives whenever that skill is
        in play, so it is written once here and applied everywhere: chat, stand-ups, meetings and SDLC reports.
      </PageHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
        <Chip tone="mint" dot>
          {skills.length} skills · {defined} defined
        </Chip>
        <Chip tone="lake">{assignments} assignments</Chip>
        <Chip tone="neutral">{categories.length} categories</Chip>
        <Link href="/agents" className="ml-auto inline-flex items-center gap-1 font-semibold text-mint-800 hover:underline">
          Assign skills to a bot
        </Link>
      </div>

      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={`mt-4 rounded-xl border px-3 py-2 text-[12px] leading-relaxed ${
            message.tone === "error" ? "border-clay-300 bg-clay-100 text-clay-800" : "border-mint-300 bg-mint-50 text-mint-800"
          }`}
        >
          {message.text}
        </p>
      )}

      <section className="card mt-5 p-4 sm:p-5" aria-labelledby="skill-create">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="skill-create" className="font-display text-lg font-bold">
              New skill
            </h2>
            <p className="text-[12px] text-ink-2">Add a specialism the CEO can assign from the bot editor.</p>
          </div>
          <button type="button" className="btn btn-outline" onClick={() => setCreating((value) => !value)} aria-expanded={creating}>
            {creating ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
            {creating ? "Close" : "Add skill"}
          </button>
        </div>
        {creating && (
          <div className="mt-3 border-t border-line pt-3">
            <SkillForm
              idPrefix="skill-new"
              draft={createDraft}
              setDraft={setCreateDraft}
              onSubmit={() => void submitCreate()}
              onCancel={() => {
                setCreating(false);
                setCreateDraft(emptyDraft);
                setFields({});
              }}
              busy={busy}
              fields={fields}
              submitLabel="Create skill"
            />
          </div>
        )}
      </section>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <input
          className="field min-h-9 w-full sm:w-64"
          placeholder="Search name, category or definition"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search skills"
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className={`rounded-full border px-2.5 py-1 text-[12px] font-medium ${category === "all" ? "border-ink bg-ink text-on-ink" : "border-line-2 bg-surface text-ink-2 hover:text-ink"}`}
            aria-pressed={category === "all"}
            onClick={() => setCategory("all")}
          >
            All
          </button>
          {categories.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`rounded-full border px-2.5 py-1 text-[12px] font-medium ${category === entry ? "border-ink bg-ink text-on-ink" : "border-line-2 bg-surface text-ink-2 hover:text-ink"}`}
              aria-pressed={category === entry}
              onClick={() => setCategory(entry)}
            >
              {entry}
            </button>
          ))}
        </div>
      </div>

      <section aria-label="Skill library" className="mt-3 grid gap-3 sm:grid-cols-2">
        {visible.map((skill) => {
          const people = carriers.get(skill.id) ?? [];
          const editing = editingId === skill.id;
          return (
            <article key={skill.id} className="card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate font-display text-[15px] font-bold">{skill.name}</h3>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-3">
                    <Chip tone="neutral">{skill.category}</Chip>
                    <span className="inline-flex items-center gap-1">
                      <Users size={11} aria-hidden="true" /> {skill.agentCount} {skill.agentCount === 1 ? "bot" : "bots"}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => (editing ? setEditingId(null) : startEdit(skill))}
                    aria-expanded={editing}
                    aria-label={`Edit ${skill.name}`}
                  >
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => void remove(skill)}
                    aria-label={`Remove ${skill.name}`}
                    disabled={busy}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {editing ? (
                <div className="mt-3 border-t border-line pt-3">
                  <SkillForm
                    idPrefix={`skill-${skill.id}`}
                    draft={editDraft}
                    setDraft={setEditDraft}
                    onSubmit={() => void submitEdit(skill.id)}
                    onCancel={() => setEditingId(null)}
                    busy={busy}
                    fields={fields}
                    submitLabel="Save definition"
                  />
                </div>
              ) : (
                <>
                  <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
                    {skill.definition.trim() || (
                      <span className="text-ink-3">
                        No definition yet. A bot carrying this skill uses the name only — write how it should apply it.
                      </span>
                    )}
                  </p>
                  <p className="mt-2 flex items-start gap-1.5 border-t border-line pt-2 text-[11px] leading-snug text-ink-3">
                    <BookMarked size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {people.length ? people.map((agent) => agent.name).join(", ") : "Not assigned to any bot yet."}
                  </p>
                </>
              )}
            </article>
          );
        })}
        {visible.length === 0 && (
          <p className="card p-4 text-[13px] text-ink-3">No skill matches that search. Clear the filter or add the skill above.</p>
        )}
      </section>
    </div>
  );
}
