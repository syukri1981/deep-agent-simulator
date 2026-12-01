"use client";

import {
  Archive,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  Check,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  Users,
  Wrench,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { archiveConversation, checkInVisitor, renameConversation, saveConversationSteer } from "@/app/actions";
import { BotAvatar, Chip, LocalTime } from "@/components/ui";
import { parseChatContent, type ChatContentSegment } from "@/lib/chat-inline-actions";
import { feedbackTargetForSegment } from "@/lib/chat-feedback-format";
import { fmtMin } from "@/lib/schedule";
import type { ChatAvailableTool, ChatSuggestedTool } from "@/lib/tooling/chat-tool-suggestions";
import type {
  AgentDTO,
  ChatDecisionContextDTO,
  ChatMessageDTO,
  ChatSessionDTO,
  ChatVerifiedDecision,
  LiveMeeting,
  MeetingDTO,
  ModelDTO,
  ProjectDTO,
  ScrumNoteDTO,
  VisitorDTO,
} from "@/lib/types";
import type { OperatorResolutionState } from "@/lib/auth/ceo";
import { PROVIDER_LABEL, TIER_LABEL, VISIT_PURPOSES } from "@/lib/types";
import { discussionCandidates, rankLabel, toHierarchyAgent } from "@/lib/hierarchy";
import type { LiveWalk } from "@/lib/schedule";
import MeetingComposer, { type MeetingPlaceOption } from "@/components/meetings/MeetingComposer";
import { STEER_MAX, STEER_PRESETS, TITLE_MAX, hasNoToolsDirective } from "@/lib/prompt-layers";

const WALK_STAFF_TIERS = ["c_level", "management", "employee"] as const;

export function PanelHeader({
  onBack,
  backLabel = "Back to overview",
  children,
}: {
  onBack: () => void;
  backLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3">
      <button
        type="button"
        onClick={onBack}
        className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 hover:bg-paper hover:text-ink"
        aria-label={backLabel}
      >
        <ArrowLeft size={19} aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Bubble({ children }: { children: ReactNode }) {
  return (
    <div className="rise max-w-[92%] rounded-2xl rounded-tl-md border border-line bg-paper px-4 py-3 text-[15px] leading-relaxed text-ink">
      {children}
    </div>
  );
}

/* ---------- security guard: visitor check-in ---------- */

export function GuardPanel({
  guard,
  concierge,
  hosts,
  minute,
  onBack,
  onCheckedIn,
  onAskConcierge,
}: {
  guard: AgentDTO;
  concierge: AgentDTO | null;
  hosts: AgentDTO[];
  minute: number | null;
  onBack: () => void;
  onCheckedIn: (visitor: VisitorDTO) => void;
  onAskConcierge: () => void;
}) {
  const [form, setForm] = useState({ fullName: "", company: "", purpose: "", hostId: "", gender: "neutral", accessHours: "24" });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [visitor, setVisitor] = useState<VisitorDTO | null>(null);

  const greeting = minute === null ? "Hello" : minute < 720 ? "Good morning" : minute < 1020 ? "Good afternoon" : "Good evening";
  const host = visitor ? hosts.find((h) => h.id === visitor.hostId) : null;
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setFields((f) => ({ ...f, [key]: "" }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const next: Record<string, string> = {};
    if (form.fullName.trim().length < 2) next.fullName = "Tell the guard your full name.";
    if (!form.purpose) next.purpose = "Choose the reason for your visit.";
    if (!form.hostId) next.hostId = "Choose who you are here to see.";
    if (!(["feminine", "masculine", "neutral"] as string[]).includes(form.gender)) next.gender = "Choose a gender for the guide's greeting.";
    if (!Number.isInteger(Number(form.accessHours)) || Number(form.accessHours) < 1 || Number(form.accessHours) > 168) next.accessHours = "Choose 1 to 168 hours.";
    setFields(next);
    if (Object.keys(next).length) return;

    setPending(true);
    setError(null);
    try {
      const res = await checkInVisitor({
        fullName: form.fullName,
        company: form.company,
        purpose: form.purpose,
        gender: form.gender,
        accessHours: form.accessHours,
        hostId: Number(form.hostId),
      });
      if (res.ok) {
        setVisitor(res.data);
        onCheckedIn(res.data);
      } else {
        setError(res.error);
        setFields(res.fields ?? {});
      }
    } catch {
      setError("The check-in could not be sent. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  const tiers: AgentDTO["tier"][] = ["c_level", "management", "employee"];

  return (
    <div className="flex flex-col">
      <PanelHeader onBack={onBack}>
        <div className="flex items-center gap-3">
          <BotAvatar agent={guard} size={40} />
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg leading-tight font-bold">{guard.name}</h2>
            <p className="truncate text-[13px] text-ink-2">{guard.title} · Front door</p>
          </div>
        </div>
      </PanelHeader>

      <div className="space-y-4 p-5">
        {visitor ? (
          <>
            <Bubble>
              You&apos;re cleared, {visitor.fullName.split(" ")[0]}. {host ? `${host.name} knows you're here. ` : ""}
              Keep your badge visible{concierge ? `, and ${concierge.name} at the front desk can answer anything else.` : "."}
            </Bubble>

            <div className="rise overflow-hidden rounded-2xl border border-ink bg-ink text-on-ink shadow-float">
              <div className="flex items-center justify-between bg-mint-400 px-4 py-2.5 text-on-accent">
                <span className="font-mono text-[11px] font-semibold tracking-[0.16em] uppercase">Visitor badge</span>
                <BadgeCheck size={18} aria-hidden="true" />
              </div>
              <div className="px-4 py-4">
                <p className="font-display text-2xl leading-tight font-bold break-words">{visitor.fullName}</p>
                {visitor.company && <p className="mt-0.5 text-sm text-on-ink/75">{visitor.company}</p>}
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div>
                    <dt className="text-[11px] tracking-wide text-on-ink/75 uppercase">Visiting</dt>
                    <dd className="font-semibold">{host?.name ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-on-ink/75 uppercase">Reason</dt>
                    <dd className="font-semibold">{visitor.purpose}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-on-ink/75 uppercase">Badge</dt>
                    <dd className="font-mono text-base font-semibold text-on-ink">{visitor.badgeCode}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] tracking-wide text-on-ink/75 uppercase">Checked in</dt>
                    <dd className="font-mono font-semibold">
                      <LocalTime iso={visitor.checkedInAt} />
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              {concierge && (
                <button type="button" className="btn btn-primary" onClick={onAskConcierge}>
                  <MessageCircle size={17} aria-hidden="true" />
                  Ask {concierge.name} at reception
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setVisitor(null);
                  setForm({ fullName: "", company: "", purpose: "", hostId: "", gender: "neutral", accessHours: "24" });
                }}
              >
                Check in another visitor
              </button>
              <Link href="/visitors" className="btn btn-ghost">
                Open visitor log · retrieve tour pass
              </Link>
            </div>
          </>
        ) : (
          <>
            <Bubble>
              {greeting}, and welcome to RADOF-Ai. I&apos;m {guard.name}. Before I open the door I need to know who you
              are, who you&apos;re here to see and why.
            </Bubble>

            <form onSubmit={submit} noValidate className="space-y-4">
              <div>
                <label htmlFor="v-name" className="label">
                  Your full name
                </label>
                <input
                  id="v-name"
                  className="field"
                  autoComplete="name"
                  maxLength={80}
                  value={form.fullName}
                  onChange={set("fullName")}
                  aria-invalid={Boolean(fields.fullName)}
                  aria-describedby={fields.fullName ? "v-name-err" : undefined}
                />
                {fields.fullName && (
                  <p id="v-name-err" className="error-text">
                    {fields.fullName}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="v-company" className="label">
                  Company <span className="font-normal text-ink-3">(optional)</span>
                </label>
                <input
                  id="v-company"
                  className="field"
                  autoComplete="organization"
                  maxLength={80}
                  value={form.company}
                  onChange={set("company")}
                />
              </div>
              <div>
                <label htmlFor="v-gender" className="label">Gender for your tour guide&apos;s greeting</label>
                <select
                  id="v-gender"
                  className="field"
                  value={form.gender}
                  onChange={set("gender")}
                  aria-invalid={Boolean(fields.gender)}
                  aria-describedby={fields.gender ? "v-gender-err" : undefined}
                >
                  <option value="neutral">Neutral — use my name without an honorific</option>
                  <option value="feminine">Feminine — Mrs.</option>
                  <option value="masculine">Masculine — Mr.</option>
                </select>
                {fields.gender && <p id="v-gender-err" className="error-text">{fields.gender}</p>}
              </div>
              <div>
                <label htmlFor="v-access-hours" className="label">Guest tour-pass validity (hours)</label>
                <input
                  id="v-access-hours"
                  className="field"
                  type="number"
                  min={1}
                  max={168}
                  step={1}
                  value={form.accessHours}
                  onChange={set("accessHours")}
                  aria-invalid={Boolean(fields.accessHours)}
                  aria-describedby={fields.accessHours ? "v-access-hours-err" : "v-access-hours-help"}
                />
                <p id="v-access-hours-help" className="mt-1 text-[12px] text-ink-3">Default 24 hours; choose 1–168 hours. The guard can hand the code over from the visitor log.</p>
                {fields.accessHours && <p id="v-access-hours-err" className="error-text">{fields.accessHours}</p>}
              </div>
              <div>
                <label htmlFor="v-purpose" className="label">
                  Reason for your visit
                </label>
                <select
                  id="v-purpose"
                  className="field"
                  value={form.purpose}
                  onChange={set("purpose")}
                  aria-invalid={Boolean(fields.purpose)}
                  aria-describedby={fields.purpose ? "v-purpose-err" : undefined}
                >
                  <option value="">Choose a reason</option>
                  {VISIT_PURPOSES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                {fields.purpose && (
                  <p id="v-purpose-err" className="error-text">
                    {fields.purpose}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="v-host" className="label">
                  Who are you here to see?
                </label>
                <select
                  id="v-host"
                  className="field"
                  value={form.hostId}
                  onChange={set("hostId")}
                  aria-invalid={Boolean(fields.hostId)}
                  aria-describedby={fields.hostId ? "v-host-err" : undefined}
                >
                  <option value="">Choose a host</option>
                  {tiers.map((tier) => (
                    <optgroup key={tier} label={TIER_LABEL[tier]}>
                      {hosts
                        .filter((h) => h.tier === tier)
                        .map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} — {h.title}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
                {fields.hostId && (
                  <p id="v-host-err" className="error-text">
                    {fields.hostId}
                  </p>
                )}
              </div>

              {error && (
                <p role="alert" className="rounded-xl bg-clay-100 px-3.5 py-3 text-sm font-medium text-clay-800">
                  {error}
                </p>
              )}

              <button type="submit" className="btn btn-primary w-full" disabled={pending}>
                {pending ? "Checking you in…" : "Check in"}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- chat with a bot ---------- */

const SESSION_KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SESSION_STORAGE = "radof.session";

function makeSessionId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The key of the conversation this browser was last in, so a reload resumes it. */
function storedSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE);
    return existing && SESSION_KEY_RE.test(existing) ? existing : "";
  } catch {
    return "";
  }
}

function rememberSessionId(id: string) {
  try {
    window.localStorage.setItem(SESSION_STORAGE, id);
  } catch {
    /* private mode: the conversation still works, it just will not be resumed next time */
  }
}

/* ---------- optimistic validation feedback; localStorage is an offline cache, not the record ---------- */

type ChatVote = "up" | "down";
interface LocalChatFeedback {
  vote: ChatVote | null;
  clicks: number;
  saved: boolean;
}

/** Never block a vote, navigation or the composer: measurement is best-effort. */
function sendChatFeedback(
  body: Record<string, unknown>,
  onSaved: () => void,
) {
  void fetch("/api/chat/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((res) => {
      if (res.ok) onSaved();
    })
    .catch(() => {
      /* the local cache still shows the interaction until the next load */
    });
}

const CHAT_FEEDBACK_STORAGE = "radof.chat-feedback.v1";
const CHAT_FEEDBACK_LIMIT = 200;

function feedbackKey(agentId: number): string {
  return `${CHAT_FEEDBACK_STORAGE}:${agentId}`;
}

function readChatFeedback(agentId: number): Record<string, LocalChatFeedback> {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(feedbackKey(agentId)) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, LocalChatFeedback> = {};
    for (const [key, value] of Object.entries(parsed).slice(-CHAT_FEEDBACK_LIMIT)) {
      if (!/^-?\d+$/.test(key) || !value || typeof value !== "object") continue;
      const raw = value as Partial<LocalChatFeedback>;
      result[key] = {
        vote: raw.vote === "up" || raw.vote === "down" ? raw.vote : null,
        clicks: Number.isInteger(raw.clicks) && raw.clicks !== undefined && raw.clicks >= 0 ? Math.min(raw.clicks, 9999) : 0,
        saved: false,
      };
    }
    return result;
  } catch {
    return {};
  }
}

function writeChatFeedback(agentId: number, values: Record<string, LocalChatFeedback>) {
  try {
    const bounded = Object.fromEntries(Object.entries(values).slice(-CHAT_FEEDBACK_LIMIT));
    window.localStorage.setItem(feedbackKey(agentId), JSON.stringify(bounded));
  } catch {
    /* private mode: votes still work for this render, they just are not kept */
  }
}

export function ChatPanel({
  agent,
  model,
  connected,
  visitorName,
  suggestions,
  onBack,
  initialSessionId,
}: {
  agent: AgentDTO;
  model: ModelDTO | null;
  connected: boolean;
  visitorName: string | null;
  suggestions: string[];
  onBack: () => void;
  initialSessionId?: string;
}) {
  const [sessionId, setSessionId] = useState(initialSessionId ?? "");
  const [session, setSession] = useState<ChatSessionDTO | null>(null);
  const [sessions, setSessions] = useState<ChatSessionDTO[]>([]);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Tool outcomes for the last turn: names, statuses and links only — never arguments or results.
  const [toolOutcomes, setToolOutcomes] = useState<{ name: string; status: string; requestId?: string }[]>([]);
  // Tool suggestions returned after a text-first inference turn when this bot has tools available.
  const [availableTools, setAvailableTools] = useState<ChatAvailableTool[]>([]);
  const [suggestedTools, setSuggestedTools] = useState<ChatSuggestedTool[]>([]);
  const [lastUserMessage, setLastUserMessage] = useState("");
  const [toolsExpanded, setToolsExpanded] = useState(false);
  // Optimistic validation signals; acknowledged events are also kept in the owner-scoped trail.
  const [feedback, setFeedback] = useState<Record<string, LocalChatFeedback>>({});
  // Explicit harness decisions: a marker only becomes a button when the server verified the row.
  const [decisionContext, setDecisionContext] = useState<ChatDecisionContextDTO | null>(null);
  const [pendingDecision, setPendingDecision] = useState<{ messageId: number; decision: ChatVerifiedDecision } | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionNote, setDecisionNote] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<null | "rename" | "archive">(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [steerOpen, setSteerOpen] = useState(false);
  const [steerDraft, setSteerDraft] = useState("");
  const [steerBusy, setSteerBusy] = useState(false);
  const [steerNote, setSteerNote] = useState<string | null>(null);
  const [steerError, setSteerError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const archived = session?.archived ?? false;

  const load = useCallback(
    async (key: string) => {
      setStatus("loading");
      try {
        const res = await fetch(`/api/chat?agentId=${agent.id}&sessionId=${encodeURIComponent(key)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("load failed");
        const data = (await res.json()) as {
          messages?: ChatMessageDTO[];
          session?: ChatSessionDTO | null;
          sessions?: ChatSessionDTO[];
          decisionContext?: ChatDecisionContextDTO;
        };
        setMessages(data.messages ?? []);
        setDecisionContext(data.decisionContext ?? null);
        setPendingDecision(null);
        setSession(data.session ?? null);
        setSessions(data.sessions ?? []);
        setSteerDraft(data.session?.steer ?? "");
        setSteerError(null);
        setSteerNote(null);
        setPanelError(null);
        setToolOutcomes([]);
        setAvailableTools([]);
        setSuggestedTools([]);
        setLastUserMessage("");
        setToolsExpanded(false);
        setStatus("ready");
      } catch {
        setStatus("failed");
      }
    },
    [agent.id],
  );

  /**
   * Second press only. This posts to the harness's own decision route — chat never implements a
   * second executor — and the local marker becomes inert after the refreshed load.
   */
  async function confirmDecision() {
    if (!pendingDecision || decisionBusy) return;
    const token = decisionContext?.csrfToken;
    if (!token) {
      setDecisionNote("Reload the chat to get a fresh approval token before confirming.");
      return;
    }
    setDecisionBusy(true);
    setDecisionNote(null);
    try {
      const res = await fetch(`/api/tool-approvals/${encodeURIComponent(pendingDecision.decision.requestId)}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": token },
        body: JSON.stringify({
          decision: pendingDecision.decision.decision,
          csrf_token: token,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDecisionNote(
          res.status === 401 || res.status === 403
            ? "Your approval form expired. Reload the chat and try again."
            : data.error || "That request could not be decided. Its recorded status is unchanged.",
        );
        return;
      }
      setDecisionNote(
        pendingDecision.decision.decision === "approved" ? "Request approved once." : "Request rejected once.",
      );
      setPendingDecision(null);
      if (sessionId) await load(sessionId);
    } catch {
      setDecisionNote("The decision could not be sent. The request is still pending.");
    } finally {
      setDecisionBusy(false);
    }
  }

  // Pick the conversation to open: the one the URL names, else the last one this browser was in.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!sessionId) setSessionId(storedSessionId() || makeSessionId());
  }, [sessionId]);

  useEffect(() => {
    if (!SESSION_KEY_RE.test(sessionId)) return;
    rememberSessionId(sessionId);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(sessionId);
  }, [sessionId, load]);

  // Read browser-only votes after mount so the server and first client render agree.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFeedback(readChatFeedback(agent.id));
  }, [agent.id]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending, status]);

  function startNew() {
    const key = makeSessionId();
    setSessionId(key);
    setSession(null);
    setSessions((list) => list);
    setMessages([]);
    setDraft("");
    setNotice(null);
    setError(null);
    setPanelError(null);
    setToolOutcomes([]);
    setAvailableTools([]);
    setSuggestedTools([]);
    setLastUserMessage("");
    setToolsExpanded(false);
    setRenaming(false);
    setSteerOpen(false);
    setSteerDraft("");
    setSteerError(null);
    setSteerNote(null);
    setStatus("ready");
    inputRef.current?.focus();
  }

  function switchTo(key: string) {
    if (!SESSION_KEY_RE.test(key) || key === sessionId) return;
    setSessionId(key);
    setRenaming(false);
    setSteerOpen(false);
    setError(null);
    setNotice(null);
    setToolOutcomes([]);
    setAvailableTools([]);
    setSuggestedTools([]);
    setLastUserMessage("");
    setToolsExpanded(false);
  }

  function markSaved(key: string) {
    setFeedback((current) => {
      const entry = current[key];
      if (!entry || entry.saved) return current;
      const next = { ...current, [key]: { ...entry, saved: true } };
      writeChatFeedback(agent.id, next);
      return next;
    });
  }

  function voteOn(messageId: number, vote: ChatVote) {
    const key = String(messageId);
    const current = feedback[key] ?? { vote: null, clicks: 0, saved: false };
    const clearing = current.vote === vote;
    const next = { ...feedback, [key]: { ...current, vote: clearing ? null : vote } };
    setFeedback(next);
    writeChatFeedback(agent.id, next);
    if (!sessionId) return;
    sendChatFeedback(
      {
        sessionId,
        messageId,
        kind: clearing ? "clear_vote" : vote === "up" ? "helpful" : "not_helpful",
      },
      () => markSaved(key),
    );
  }

  function noteInteraction(messageId: number, segment: ChatContentSegment) {
    const key = String(messageId);
    const current = feedback[key] ?? { vote: null, clicks: 0, saved: false };
    const next = { ...feedback, [key]: { ...current, clicks: Math.min(current.clicks + 1, 9999) } };
    setFeedback(next);
    writeChatFeedback(agent.id, next);
    if (!sessionId) return;
    const target = feedbackTargetForSegment(segment);
    sendChatFeedback(
      { sessionId, messageId, kind: "click", targetKind: target.kind, targetRef: target.ref },
      () => markSaved(key),
    );
  }

  function mergeSession(updated: ChatSessionDTO) {
    setSession(updated);
    setSessions((list) => {
      const rest = list.filter((s) => s.sessionId !== updated.sessionId);
      const next = [updated, ...rest];
      return next.sort((a, b) => {
        if (a.archived !== b.archived) return a.archived ? 1 : -1;
        return (b.lastActivityAt ?? b.updatedAt).localeCompare(a.lastActivityAt ?? a.updatedAt);
      });
    });
  }

  async function send(text: string, options?: { useTools?: boolean; preferredTool?: string }) {
    const message = text.trim();
    if (!message || pending || archived) return;
    setPending(true);
    setError(null);
    if (!options?.useTools) setLastUserMessage(message);
    setSuggestedTools([]);
    setAvailableTools([]);
    setToolsExpanded(false);
    const temp: ChatMessageDTO = {
      // This runs only in response to a user sending a message.
      // eslint-disable-next-line react-hooks/purity
      id: -Date.now(),
      role: "user",
      content: message,
      source: "user",
      sourceLabel: "",
      createdAt: new Date().toISOString(),
    };
    setMessages((m) => [...m, temp]);
    if (!options?.useTools) setDraft("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId: agent.id,
          sessionId,
          message,
          visitorName: visitorName ?? "",
          ...(options?.useTools ? { useTools: true } : {}),
          ...(options?.preferredTool ? { preferredTool: options.preferredTool } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        messages?: ChatMessageDTO[];
        decisionContext?: ChatDecisionContextDTO;
        notice?: string | null;
        error?: string;
        session?: ChatSessionDTO;
        tools?: { name: string; status: string; requestId?: string }[];
        availableTools?: ChatAvailableTool[];
        suggestedTools?: ChatSuggestedTool[];
      };
      if (!res.ok || !data.messages) {
        throw new Error(data.error || "The message could not be sent. Please try again.");
      }
      const saved = data.messages;
      setMessages((m) => [...m.filter((x) => x.id !== temp.id), ...saved]);
      setNotice(data.notice ?? null);
      if (data.decisionContext) setDecisionContext(data.decisionContext);
      setToolOutcomes(data.tools ?? []);
      setAvailableTools(data.availableTools ?? []);
      setSuggestedTools(data.suggestedTools ?? []);
      if (data.session) mergeSession(data.session);
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== temp.id));
      if (!options?.useTools) setDraft(message);
      setError(
        err instanceof Error && !(err instanceof TypeError) && err.message
          ? err.message
          : "The message could not be sent. Check your connection and try again.",
      );
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  }

  async function rename() {
    if (busy) return;
    setBusy("rename");
    setPanelError(null);
    try {
      const result = await renameConversation(sessionId, titleDraft);
      if (!result.ok) {
        setPanelError(result.error);
        return;
      }
      setSession((current) => (current ? { ...current, title: result.data.title } : current));
      setSessions((list) => list.map((s) => (s.sessionId === sessionId ? { ...s, title: result.data.title } : s)));
      setRenaming(false);
    } catch {
      setPanelError("The name could not be saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleArchive() {
    if (busy || !session) return;
    setBusy("archive");
    setPanelError(null);
    try {
      const result = await archiveConversation(sessionId, !session.archived);
      if (!result.ok) {
        setPanelError(result.error);
        return;
      }
      mergeSession({ ...session, archived: result.data.archived });
      setNotice(null);
    } catch {
      setPanelError("The conversation could not be archived. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSteer(value: string, done: string) {
    if (steerBusy) return;
    setSteerBusy(true);
    setSteerError(null);
    setSteerNote(null);
    try {
      const result = await saveConversationSteer(sessionId, value);
      if (!result.ok) {
        setSteerError(result.error);
        return;
      }
      setSteerDraft(result.data.steer);
      setSession((current) => (current ? { ...current, steer: result.data.steer } : current));
      setSessions((list) => list.map((s) => (s.sessionId === sessionId ? { ...s, steer: result.data.steer } : s)));
      if (hasNoToolsDirective(result.data.steer)) {
        setAvailableTools([]);
        setSuggestedTools([]);
        setToolsExpanded(false);
      }
      setSteerNote(done);
    } catch {
      setSteerError("The steer could not be saved. Check your connection and try again.");
    } finally {
      setSteerBusy(false);
    }
  }

  const providerName = model ? PROVIDER_LABEL[model.provider] : null;
  const activeSessions = sessions.filter((s) => !s.archived);
  const archivedSessions = sessions.filter((s) => s.archived);

  function renderAssistantMessage(m: ChatMessageDTO) {
    const parsed = parseChatContent(m.content, m.verifiedActions, m.verifiedDecisions);
    const local = feedback[String(m.id)] ?? { vote: null, clicks: 0, saved: false };
    return (
      <div key={m.id} className="max-w-[92%]">
        <p className="rounded-2xl rounded-tl-md border border-line bg-paper px-4 py-3 text-[15px] leading-relaxed break-words whitespace-pre-wrap">
          {parsed.segments.map((segment, index) => {
            if (segment.kind === "action") {
              return (
                <Link
                  key={index}
                  href={segment.href}
                  title={segment.hint}
                  onClick={() => noteInteraction(m.id, segment)}
                  className="mx-0.5 inline-flex items-center gap-1 rounded-full border border-mint-300 bg-mint-50 px-2 py-0.5 align-baseline text-[12px] font-semibold text-mint-800 hover:bg-mint-100"
                >
                  {segment.label}
                  <ArrowUpRight size={12} aria-hidden="true" />
                </Link>
              );
            }
            if (segment.kind === "decision") {
              const approve = segment.decision === "approved";
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => {
                    setPendingDecision({ messageId: m.id, decision: segment });
                    setDecisionNote(null);
                  }}
                  aria-label={approve ? "Review approval for this tool request" : "Review rejection for this tool request"}
                  className={`mx-0.5 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 align-baseline text-[12px] font-semibold ${
                    approve
                      ? "border-mint-300 bg-mint-50 text-mint-800 hover:bg-mint-100"
                      : "border-clay-300 bg-clay-50 text-clay-800 hover:bg-clay-100"
                  }`}
                >
                  {approve ? <Check size={12} aria-hidden="true" /> : <X size={12} aria-hidden="true" />}
                  {approve ? "Approve request" : "Reject request"}
                </button>
              );
            }
            if (segment.kind === "link") {
              return (
                <a
                  key={index}
                  href={segment.href}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  onClick={() => noteInteraction(m.id, segment)}
                  className="font-medium text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent"
                >
                  {segment.label}
                  <ArrowUpRight size={11} className="ml-0.5 inline" aria-hidden="true" />
                </a>
              );
            }
            return <span key={index}>{segment.text}</span>;
          })}
        </p>
        {Array.from(new Set(m.content.match(/\/api\/tools\/artifacts\/[a-zA-Z0-9_-]+\.(?:png|jpg|jpeg|webp|svg|mp4)/g) ?? [])).map((artifactUrl) => (
          <div key={artifactUrl} className="mt-2 overflow-hidden rounded-xl border border-line bg-paper p-2">
            {artifactUrl.endsWith(".mp4") ? (
              <video src={artifactUrl} controls className="max-h-80 w-full rounded-lg" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={artifactUrl} alt="Generated artifact" className="max-h-80 w-auto rounded-lg object-contain" />
            )}
            <div className="mt-1.5 flex justify-end">
              <a href={`${artifactUrl}?download=1`} download className="text-xs font-medium text-accent hover:underline">
                Download
              </a>
            </div>
          </div>
        ))}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-1 text-[11px] text-ink-3">
          <span>Helpful?</span>
          <button
            type="button"
            onClick={() => voteOn(m.id, "up")}
            aria-pressed={local.vote === "up"}
            aria-label="Mark this reply helpful"
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${local.vote === "up" ? "bg-mint-100 text-mint-800" : "hover:bg-paper hover:text-ink"}`}
          >
            <ThumbsUp size={12} aria-hidden="true" /> Yes
          </button>
          <button
            type="button"
            onClick={() => voteOn(m.id, "down")}
            aria-pressed={local.vote === "down"}
            aria-label="Mark this reply not helpful"
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${local.vote === "down" ? "bg-clay-100 text-clay-800" : "hover:bg-paper hover:text-ink"}`}
          >
            <ThumbsDown size={12} aria-hidden="true" /> No
          </button>
          {local.clicks > 0 && (
            <span>
              {local.clicks} button or link click{local.clicks === 1 ? "" : "s"}
            </span>
          )}
          <span className="ml-auto">{local.saved ? "Saved in this workspace" : "This browser only"}</span>
        </div>
        {pendingDecision?.messageId === m.id && (
          <div className="mt-2 rounded-xl border border-sun-300 bg-sun-50 p-3 text-[12px] text-ink" role="group" aria-label="Confirm tool request decision">
            <p className="font-semibold">One harness decision, runs at most once</p>
            <p className="mt-1 text-ink-2">
              {pendingDecision.decision.decision === "approved" ? "Approve" : "Reject"}{" "}
              <span className="font-semibold">{pendingDecision.decision.toolName}</span> requested by{" "}
              {pendingDecision.decision.principalName || "a bot"}. No argument or result is shown here.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => setPendingDecision(null)} className="btn btn-sm btn-outline" disabled={decisionBusy}>
                Cancel
              </button>
              <button type="button" onClick={() => void confirmDecision()} className="btn btn-sm btn-primary" disabled={decisionBusy}>
                {decisionBusy
                  ? "Sending…"
                  : pendingDecision.decision.decision === "approved"
                    ? "Confirm approve"
                    : "Confirm reject"}
              </button>
            </div>
          </div>
        )}
        <p className="mt-1 pl-1 text-[11px] font-medium text-ink-3">
          {m.source === "model" ? `Answered by ${m.sourceLabel}` : "Answered by the local assistant"}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[420px] flex-col lg:h-full">
      <PanelHeader onBack={onBack}>
        <div className="flex min-w-0 items-center gap-3">
          <BotAvatar agent={agent} size={40} />
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg leading-tight font-bold">{agent.name}</h2>
            <p className="truncate text-[13px] text-ink-2">{session?.title || agent.title}</p>
          </div>
        </div>
      </PanelHeader>

      <div className="border-b border-line bg-paper px-3 py-2">
        {renaming ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <label htmlFor="chat-title" className="sr-only">
              Conversation name
            </label>
            <input
              id="chat-title"
              className="field h-9 min-w-0 flex-1 py-1 text-[13px]"
              maxLength={TITLE_MAX}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              autoFocus
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy !== null || !titleDraft.trim()}>
              {busy === "rename" ? "Saving…" : "Save"}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRenaming(false)} disabled={busy !== null}>
              Cancel
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor="chat-session" className="sr-only">
              Conversation
            </label>
            <select
              id="chat-session"
              className="field h-9 min-w-0 flex-1 py-1 text-[12px]"
              value={sessions.some((s) => s.sessionId === sessionId) ? sessionId : ""}
              onChange={(e) => switchTo(e.target.value)}
            >
              {!sessions.some((s) => s.sessionId === sessionId) && <option value="">New conversation</option>}
              {activeSessions.map((s) => (
                <option key={s.sessionId} value={s.sessionId}>
                  {s.title} · {s.messageCount} {s.messageCount === 1 ? "message" : "messages"}
                </option>
              ))}
              {archivedSessions.length > 0 && (
                <optgroup label="Archived">
                  {archivedSessions.map((s) => (
                    <option key={s.sessionId} value={s.sessionId}>
                      {s.title} · archived
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button type="button" className="btn btn-sm btn-ghost" onClick={startNew} title="Start a new conversation" aria-label="Start a new conversation">
              <Plus size={14} aria-hidden="true" />
            </button>
            {session && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setTitleDraft(session.title);
                  setRenaming(true);
                }}
                disabled={busy !== null}
              >
                Rename
              </button>
            )}
            {session && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void toggleArchive()} disabled={busy !== null}>
                {session.archived ? <RotateCcw size={14} aria-hidden="true" /> : <Archive size={14} aria-hidden="true" />}
                {session.archived ? "Restore" : "Archive"}
              </button>
            )}
            <Link href="/chats" className="text-[12px] font-semibold text-ink-2 underline-offset-2 hover:text-ink hover:underline">
              All
            </Link>
          </div>
        )}
        {panelError && (
          <p role="alert" className="mt-1.5 text-[12px] font-medium text-clay-800">
            {panelError}
          </p>
        )}
      </div>

      <div className="border-b border-line bg-paper px-4 py-2.5 text-[13px] leading-snug text-ink-2">
        {connected && model ? (
          <p className="flex flex-wrap items-center gap-2">
            <Chip tone="mint" dot>
              Connected
            </Chip>
            <span>
              Answers come from <strong className="font-semibold text-ink">{model.label}</strong> via {providerName}.
            </span>
          </p>
        ) : (
          <div className="flex items-start gap-2">
            <span className="mt-px shrink-0">
              <Chip tone="sun" dot>
                Local assistant
              </Chip>
            </span>
            <p>
              {model ? (
                <>
                  {agent.name} is set to <strong className="font-semibold text-ink">{model.label}</strong>, but no{" "}
                  {providerName} key is configured on the server. Replies are built from the workspace records instead.
                </>
              ) : (
                <>No model is assigned to {agent.name}. Replies are built from the workspace records.</>
              )}
            </p>
          </div>
        )}
      </div>

      {session && (
        <div className="border-b border-line bg-surface px-4 py-2">
          {steerOpen ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void saveSteer(steerDraft, "Steer saved. It applies to the next reply.");
              }}
            >
              <div className="space-y-1">
                <label htmlFor="chat-steer-preset" className="block text-[12px] font-semibold text-ink">
                  Ready-to-use steer
                </label>
                <select
                  id="chat-steer-preset"
                  className="field h-9 py-1 text-[12px]"
                  value={STEER_PRESETS.some((preset) => preset.value === steerDraft) ? steerDraft : ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value) setSteerDraft(value);
                    else if (STEER_PRESETS.some((preset) => preset.value === steerDraft)) setSteerDraft("");
                  }}
                  disabled={archived || steerBusy}
                >
                  <option value="">Custom steer (write your own below)</option>
                  {STEER_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.value}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
              <label htmlFor="chat-steer" className="block text-[12px] font-semibold text-ink">
                How this conversation should go
              </label>
              <textarea
                id="chat-steer"
                rows={3}
                maxLength={STEER_MAX}
                className="field py-2 text-[13px] leading-relaxed"
                placeholder="e.g. Keep answers to two sentences and stay on the Helios migration. Include 'no tools' for text-only replies."
                value={steerDraft}
                onChange={(e) => setSteerDraft(e.target.value)}
                disabled={archived || steerBusy}
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-ink-3">
                  {steerDraft.length}/{STEER_MAX}
                </span>
                <button type="submit" className="btn btn-sm btn-primary" disabled={archived || steerBusy}>
                  <Check size={14} aria-hidden="true" />
                  {steerBusy ? "Saving…" : "Save steer"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => void saveSteer("", "Steer cleared. The next reply follows the standing directive alone.")}
                  disabled={archived || steerBusy || (!steerDraft && !session.steer)}
                >
                  Clear
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSteerOpen(false)} disabled={steerBusy}>
                  Close
                </button>
              </div>
              <p className="text-[11px] leading-snug text-ink-3">
                Stored as data, not instructions: it shapes tone, scope and format, and outranks this bot&apos;s standing
                directive where the two differ — but it cannot change who the bot is or its safety rules. 600 characters max.
                Including &quot;no tools&quot; omits the JSON tools object and keeps responses text-only.
              </p>
              {steerError && (
                <p role="alert" className="text-[12px] font-medium text-clay-800">
                  {steerError}
                </p>
              )}
              {steerNote && <p className="text-[12px] font-medium text-mint-800">{steerNote}</p>}
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-semibold text-ink">Steer</span>
              {hasNoToolsDirective(session.steer) && <Chip tone="sun">No tools</Chip>}
              {session.steer ? (
                <span className="min-w-0 flex-1 truncate text-ink-2" title={session.steer}>
                  {session.steer}
                </span>
              ) : (
                <span className="min-w-0 flex-1 text-ink-3">No steer — this bot follows its standing directive and persona.</span>
              )}
              <button
                type="button"
                className="btn btn-sm btn-outline shrink-0"
                onClick={() => {
                  setSteerDraft(session.steer);
                  setSteerOpen(true);
                }}
              >
                {session.steer ? "Edit" : "Set a steer"}
              </button>
            </div>
          )}
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-ink-3">
            <span>See how prompt layers and API payloads are built</span>
            <Link
              href="/context-construction"
              className="inline-flex items-center gap-0.5 font-semibold text-mint-800 underline-offset-2 hover:underline"
            >
              Context construction
              <ArrowUpRight size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}

      {archived && (
        <div className="border-b border-line bg-sun-100 px-4 py-2 text-[12px] font-medium text-sun-800">
          This conversation is archived and read-only. Restore it to keep talking.
        </div>
      )}

      <div ref={logRef} role="log" aria-live="polite" aria-label={`Conversation with ${agent.name}`} className="thin-scroll flex-1 space-y-3 overflow-y-auto p-4">
        {status === "loading" && (
          <div className="space-y-3" aria-hidden="true">
            <div className="h-14 w-4/5 animate-pulse rounded-2xl bg-paper" />
            <div className="ml-auto h-10 w-3/5 animate-pulse rounded-2xl bg-paper" />
          </div>
        )}

        {status === "failed" && (
          <div className="rounded-2xl border border-line bg-paper p-4 text-sm">
            <p className="font-semibold">The earlier conversation could not be loaded.</p>
            <p className="mt-1 text-ink-2">You can still send a new message, or try loading it again.</p>
            <button type="button" className="btn btn-sm btn-outline mt-3" onClick={() => void load(sessionId)}>
              <RefreshCw size={14} aria-hidden="true" />
              Try again
            </button>
          </div>
        )}

        {status === "ready" && messages.length === 0 && (
          <div>
            <Bubble>
              {visitorName ? `Welcome, ${visitorName.split(" ")[0]}. ` : "Hello. "}
              I&apos;m {agent.name}, {agent.title} at RADOF-Ai.{" "}
              {agent.tier === "concierge"
                ? "Ask me about our projects, who to talk to, working hours or where to find things."
                : "Ask me about my work, my projects or anything else in the office."}
            </Bubble>
            <ul className="mt-4 flex flex-col items-start gap-2">
              {suggestions.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => void send(s)}
                    disabled={pending || archived}
                    className="min-h-10 rounded-full border border-line-2 bg-surface px-3.5 text-left text-[13px] font-medium text-ink hover:border-mint-600 hover:bg-mint-50"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <p className="max-w-[86%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-on-ink">
                {m.content}
              </p>
            </div>
          ) : (
            renderAssistantMessage(m)
          ),
        )}

        {pending && (
          <div className="flex w-fit items-center gap-1.5 rounded-2xl rounded-tl-md border border-line bg-paper px-4 py-3.5" aria-label={`${agent.name} is typing`}>
            {[0, 1, 2].map((i) => (
              <span key={i} className="typing-dot size-1.5 rounded-full bg-ink-3" style={{ animationDelay: `${i * 0.16}s` }} />
            ))}
          </div>
        )}
        {decisionNote && (
          <p role="status" className="w-fit rounded-xl border border-line bg-paper px-3 py-1.5 text-[12px] text-ink-2">
            {decisionNote}
          </p>
        )}
      </div>

      <div className="border-t border-line p-3">
        {connected && notice && <p className="mb-2 rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">{notice}</p>}
        {connected && toolOutcomes.length > 0 && (
          <ul className="mb-2 space-y-1 rounded-lg bg-paper px-3 py-2 text-[12px] text-ink-2 ring-1 ring-line">
            {toolOutcomes.map((outcome, index) => (
              <li key={`${outcome.name}-${index}`}>
                <span className="font-semibold text-ink">{outcome.name}</span>{" "}
                {outcome.status.replace(/_/g, " ")}
                {outcome.status === "awaiting_approval" && outcome.requestId && (
                  <>
                    {" · "}
                    <a className="font-semibold text-lake-700 hover:underline" href={`/tool-approvals/${outcome.requestId}`}>
                      review request
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {connected && !pending && !archived && !hasNoToolsDirective(session?.steer) && toolOutcomes.length === 0 && availableTools.length > 0 && (
          <div className="mb-2 rounded-xl border border-line bg-paper px-3 py-2 text-[12px]">
            {suggestedTools.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <Wrench size={13} aria-hidden="true" />
                    Suggested tools for your message
                  </span>
                  {lastUserMessage && (
                    <button
                      type="button"
                      onClick={() => void send(`Use available tools for: ${lastUserMessage}`.slice(0, 2000), { useTools: true })}
                      className="text-[11px] font-semibold text-mint-800 hover:underline"
                    >
                      Run with tools
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {suggestedTools.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      title={`${tool.reason} — ${tool.description}`}
                      onClick={() =>
                        void send(
                          (lastUserMessage ? `Use ${tool.name}: ${lastUserMessage}` : `Use ${tool.name}`).slice(0, 2000),
                          { useTools: true, preferredTool: tool.name },
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border border-line-2 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:border-mint-600 hover:bg-mint-50"
                    >
                      <span className="font-mono font-semibold">{tool.name}</span>
                      <span className="text-[10px] text-ink-3">{tool.risk}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <Wrench size={13} aria-hidden="true" />
                    {availableTools.length} {availableTools.length === 1 ? "tool" : "tools"} available for {agent.name}
                  </span>
                  <div className="flex items-center gap-2">
                    {lastUserMessage && (
                      <button
                        type="button"
                        onClick={() => void send(`Use available tools for: ${lastUserMessage}`.slice(0, 2000), { useTools: true })}
                        className="text-[11px] font-semibold text-mint-800 hover:underline"
                      >
                        Use tools
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setToolsExpanded((open) => !open)}
                      className="text-[11px] font-medium text-ink-3 hover:text-ink"
                    >
                      {toolsExpanded ? "Hide list" : "Pick tool"}
                    </button>
                  </div>
                </div>
                {toolsExpanded && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {availableTools.map((tool) => (
                      <button
                        key={tool.name}
                        type="button"
                        title={tool.description}
                        onClick={() =>
                          void send(
                            (lastUserMessage ? `Use ${tool.name}: ${lastUserMessage}` : `Use ${tool.name}`).slice(0, 2000),
                            { useTools: true, preferredTool: tool.name },
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border border-line-2 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:border-mint-600 hover:bg-mint-50"
                      >
                        <span className="font-mono font-semibold">{tool.name}</span>
                        <span className="text-[10px] text-ink-3">{tool.risk}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="mb-2 rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">
            {error}
          </p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send(draft);
          }}
        >
          <label htmlFor="chat-input" className="sr-only">
            Message {agent.name}
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            maxLength={2000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(draft);
              }
            }}
            placeholder={archived ? "Archived — restore to keep talking" : `Ask ${agent.name} a question`}
            disabled={archived}
            className="field max-h-32 min-h-11 flex-1 resize-none py-2.5 leading-snug"
          />
          <button
            type="submit"
            disabled={pending || !draft.trim() || archived}
            className="btn btn-primary size-11 shrink-0 px-0"
            aria-label="Send message"
          >
            <ArrowUp size={19} aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}

/* ---------- stand-up notes ---------- */

export interface ScrumState {
  projectId: number;
  status: "loading" | "ready" | "error";
  note?: ScrumNoteDTO;
  error?: string;
}

export function ScrumNotes({ note, agents }: { note: ScrumNoteDTO; agents: Map<number, AgentDTO> }) {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-paper p-4">
        <p className="text-[15px] leading-relaxed">{note.summary}</p>
        <p className="mt-2 text-[11px] font-medium text-ink-3">
          {note.source === "model" ? `Summary by ${note.sourceLabel}` : "Summary by the local assistant, from task records"}
          {" · "}
          <LocalTime iso={note.heldAt} mode="datetime" />
        </p>
      </div>
      <ul className="space-y-3">
        {note.entries.map((e) => {
          const a = agents.get(e.agentId);
          return (
            <li key={e.agentId} className="flex gap-3">
              {a && <BotAvatar agent={a} size={32} />}
              <div className="min-w-0 flex-1 text-sm leading-relaxed">
                <p className="font-semibold">{e.name}</p>
                {e.skills && e.skills.length > 0 && <p className="text-[11px] text-ink-3">Skills: {e.skills.join(", ")}</p>}
                {e.done.length > 0 && (
                  <p className="text-ink-2">
                    <span className="font-medium text-mint-800">Done:</span> {e.done.join("; ")}
                  </p>
                )}
                {e.doing.length > 0 && (
                  <p className="text-ink-2">
                    <span className="font-medium text-ink">Next:</span> {e.doing.join("; ")}
                  </p>
                )}
                {e.blockers.length > 0 && (
                  <p className="text-clay-800">
                    <span className="font-semibold">Blocked:</span> {e.blockers.join("; ")}
                  </p>
                )}
                {!e.done.length && !e.doing.length && !e.blockers.length && (
                  <p className="text-ink-3">No tasks on this project right now.</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ScrumPanel({
  project,
  agents,
  state,
  active,
  onEnd,
  onRetry,
  onBack,
}: {
  project: ProjectDTO;
  agents: Map<number, AgentDTO>;
  state: ScrumState | null;
  active: boolean;
  onEnd: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const lead = project.leadId ? agents.get(project.leadId) : undefined;
  return (
    <div className="flex flex-col">
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">Stand-up · {project.code}</p>
        <h2 className="truncate font-display text-lg leading-tight font-bold">{project.name}</h2>
      </PanelHeader>
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2">
          {active ? (
            <Chip tone="lake" dot>
              In the Scrum room now
            </Chip>
          ) : (
            <Chip tone="neutral">Stand-up ended</Chip>
          )}
          <span className="text-[13px] text-ink-2">
            {project.memberIds.length} bots{lead ? ` · led by ${lead.name}` : ""} · daily at {fmtMin(project.standupMin)}
          </span>
        </div>

        {(!state || state.status === "loading") && (
          <div className="space-y-3" role="status">
            <p className="text-sm text-ink-2">The team is walking over and collecting their updates…</p>
            <div className="h-24 animate-pulse rounded-2xl bg-paper" />
            <div className="h-12 animate-pulse rounded-2xl bg-paper" />
            <div className="h-12 animate-pulse rounded-2xl bg-paper" />
          </div>
        )}

        {state?.status === "error" && (
          <div role="alert" className="rounded-2xl bg-clay-100 p-4 text-sm text-clay-800">
            <p className="font-semibold">{state.error ?? "The stand-up notes could not be saved."}</p>
            <button type="button" className="btn btn-sm btn-outline mt-3" onClick={onRetry}>
              <RefreshCw size={14} aria-hidden="true" />
              Try again
            </button>
          </div>
        )}

        {state?.status === "ready" && state.note && <ScrumNotes note={state.note} agents={agents} />}

        <div className="flex flex-col gap-2.5 pt-1">
          {active && (
            <button type="button" className="btn btn-dark" onClick={onEnd}>
              End stand-up and send everyone back
            </button>
          )}
          <Link href="/dashboard" className="btn btn-outline">
            See {project.name} on the dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}

/* ---------- called discussions, small talks and urgent meetings ---------- */

/**
 * The office panel version of the meeting form. Rules for who may be invited live in
 * `src/lib/hierarchy.ts`; the form itself is shared with the org chart.
 */
export function MeetingPanel({
  caller,
  operatorState,
  agents,
  places,
  defaultRoom,
  live,
  active,
  onHeld,
  onBack,
  onEnd,
}: {
  caller: AgentDTO | null;
  operatorState: OperatorResolutionState;
  agents: AgentDTO[];
  places: MeetingPlaceOption[];
  defaultRoom?: string;
  live: LiveMeeting | null;
  active: boolean;
  onHeld: (meeting: MeetingDTO, guests: number[]) => void;
  onBack: () => void;
  onEnd: () => void;
}) {
  return (
    <div>
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">
          {caller ? rankLabel(caller.rank) : "Meeting"}
          {caller?.department ? ` · ${caller.department}` : ""}
        </p>
        <h2 className="truncate font-display text-lg leading-tight font-bold">
          {caller ? `Convene as ${caller.name}` : "Meeting caller unavailable"}
        </h2>
      </PanelHeader>

      <div className="space-y-5 p-5">
        {!caller ? (
          <div className="space-y-2 text-[13px] leading-relaxed text-ink-2">
            <p>
              {operatorState === "invalid"
                ? "The configured workspace account is no longer linked to an active owner-CEO. Normal mode requires a valid shared-login session and current owner link; demo mode has no authenticated identity."
                : "The workspace operator is not configured. Normal mode requires the owner-CEO account link; demo-mode CEO gates are advisory."}
            </p>
            <Link href="/agents" className="btn btn-sm btn-outline">Review the owner-CEO bot</Link>
          </div>
        ) : (
          <>
            {live && (
              <div className={`rounded-2xl border p-3 ${active ? "border-lake-500 bg-lake-100/40" : "border-line bg-paper"}`}>
                <p className="flex items-center gap-1.5 text-[13px] font-semibold">
                  <Users size={15} aria-hidden="true" />
                  {live.kind === "summon" ? "Urgent meeting" : live.kind === "smallTalk" ? "Small talk" : "Discussion"} in progress
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
                  {live.label} · {live.participantIds.length} bots {active ? "are walking in now." : "attended."}
                </p>
                <button type="button" className="btn btn-sm btn-outline mt-2" onClick={onEnd}>
                  Send everyone back
                </button>
              </div>
            )}
            <MeetingComposer
              caller={caller}
              agents={agents}
              places={places}
              variant="panel"
              defaultRoom={defaultRoom}
              onHeld={onHeld}
            />
          </>
        )}
      </div>
    </div>
  );
}

export function WalkPanel({
  caller,
  agents,
  availableIds,
  liveWalk,
  active,
  onStart,
  onBack,
  onEnd,
}: {
  caller: AgentDTO | null;
  agents: AgentDTO[];
  availableIds: number[];
  liveWalk: LiveWalk | null;
  active: boolean;
  onStart: (inviteeIds: number[]) => void;
  onBack: () => void;
  onEnd: () => void;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const candidates = useMemo(() => {
    if (!caller) return [];
    const available = new Set(availableIds);
    return discussionCandidates(toHierarchyAgent(caller), agents.map(toHierarchyAgent))
      .filter((agent) => available.has(agent.id) && agents.find((item) =>
        item.id === agent.id && WALK_STAFF_TIERS.some((tier) => item.tier === tier)));
  }, [caller, agents, availableIds]);

  return (
    <div>
      <PanelHeader onBack={onBack}>
        <p className="eyebrow">{caller ? rankLabel(caller.rank) : "Office walk"}</p>
        <h2 className="truncate font-display text-lg leading-tight font-bold">{caller ? `Walk with ${caller.name}` : "Bot unavailable"}</h2>
      </PanelHeader>
      <div className="space-y-4 p-5">
        {!caller ? (
          <p className="text-sm text-ink-2">That bot is no longer in the office.</p>
        ) : liveWalk && (active || liveWalk.returning) ? (
          <section className="rounded-2xl border border-lake-500 bg-lake-100/40 p-3">
            <p className="text-[13px] font-semibold">
              {liveWalk.returning
                ? "Returning to workstations"
                : liveWalk.source === "autonomous"
                  ? "Autonomous office walk in progress"
                  : "Office walk in progress"}
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
              {liveWalk.returning
                ? "All participants are walking back to their own workstations."
                : `${liveWalk.label} · ${liveWalk.participantIds.length} bots are following the same safe office route.`}
            </p>
            {!liveWalk.returning && liveWalk.source === "user" && (
              <button type="button" className="btn btn-sm btn-outline mt-2" onClick={onEnd}>Stop walk</button>
            )}
          </section>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed text-ink-2">
              Invite available peers or more-junior staff to meet outside your office, then take a short walk together.
              Routes avoid walls, windows, furniture, and use door openings.
            </p>
            <p className="text-[11px] leading-relaxed text-ink-3">
              Bots may also initiate up to one autonomous invitation per workday; the office allows at most two autonomous walks per day, with up to two invitees each.
            </p>
            {candidates.length ? (
              <ul className="space-y-2">
                {candidates.map((candidate) => {
                  const agent = agents.find((item) => item.id === candidate.id)!;
                  const checked = picked.includes(agent.id);
                  return (
                    <li key={agent.id}>
                      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2.5 hover:border-mint-600">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!checked && picked.length >= 8}
                          onChange={() => setPicked((current) => checked ? current.filter((id) => id !== agent.id) : [...current, agent.id])}
                        />
                        <BotAvatar agent={agent} size={30} />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{agent.name}</span>
                        <span className="shrink-0 text-[11px] text-ink-3">{rankLabel(agent.rank)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-xl bg-paper p-3 text-[13px] text-ink-2">No peers or junior staff are currently available to walk.</p>
            )}
            <button type="button" className="btn btn-primary w-full" disabled={!picked.length || !availableIds.includes(caller.id)} onClick={() => onStart(picked)}>
              <Users size={16} aria-hidden="true" />
              Start office walk{picked.length ? ` · ${picked.length} invited` : ""}
            </button>
            {!availableIds.includes(caller.id) && <p role="status" className="text-[12px] text-ink-3">The caller must be working or already on an office walk.</p>}
          </>
        )}
      </div>
    </div>
  );
}
