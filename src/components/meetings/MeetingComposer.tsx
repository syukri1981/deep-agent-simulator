"use client";

import { AlertTriangle, Check, Coffee, MessagesSquare, Siren, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { BotAvatar, Chip } from "@/components/ui";
import {
  checkInvite,
  discussionCandidates,
  isHigherManagement,
  rankLabel,
  sameLevel,
  smallTalkCandidates,
  summonCandidates,
  toHierarchyAgent,
  type DiscussionKind,
} from "@/lib/hierarchy";
import type { AgentDTO, MeetingDTO } from "@/lib/types";

export interface MeetingPlaceOption {
  key: string;
  name: string;
  custom: boolean;
}

type Status = "idle" | "sending" | "ready" | "error";

const KIND_COPY: Record<DiscussionKind, { label: string; hint: string }> = {
  smallTalk: {
    label: "Small talk",
    hint: "Call one or more junior bots over to your spot for a short, informal chat. Only bots below your level can be called.",
  },
  discussion: {
    label: "Discussion",
    hint: "A discussion may invite any bot below this level, or a bot on the same rung — CFO and CTO can call each other. Inviting a more senior bot is not allowed.",
  },
  summon: {
    label: "Urgent meeting",
    hint: "An urgent meeting summons the whole team and is only available to General Manager and above.",
  },
};

/**
 * The one meeting form used by the org chart and the office panel: the caller is
 * the server-resolved operator, while the client chooses invitees and the room.
 * Authority rules stay in `src/lib/hierarchy.ts`; the caller id is never submitted.
 */
export default function MeetingComposer({
  caller,
  agents,
  places,
  variant = "card",
  defaultRoom,
  onHeld,
}: {
  caller: AgentDTO;
  agents: AgentDTO[];
  places: MeetingPlaceOption[];
  variant?: "card" | "panel";
  /** Pre-selects a room (for example the room the office panel is currently showing). */
  defaultRoom?: string;
  /** Lets the caller (the office view) walk everyone to the room as soon as the meeting is held. */
  onHeld?: (meeting: MeetingDTO, guests: number[]) => void;
}) {
  const router = useRouter();
  const roster = useMemo(() => agents.map(toHierarchyAgent), [agents]);
  const self = useMemo(() => toHierarchyAgent(caller), [caller]);
  const byId = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const [kind, setKind] = useState<DiscussionKind>("smallTalk");
  const [picked, setPicked] = useState<number[]>([]);
  const [place, setPlace] = useState<string>(defaultRoom ? `room:${defaultRoom}` : "caller");
  const [agenda, setAgenda] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<MeetingDTO | null>(null);

  const team = useMemo(() => summonCandidates(self, roster, []), [self, roster]);
  const canSummon = isHigherManagement(caller.rank) && team.length > 0;
  const callerRoomName = places.find((option) => option.key === caller.room)?.name ?? "office";

  const options = useMemo(() => {
    const pool =
      kind === "summon" ? team : kind === "smallTalk" ? smallTalkCandidates(self, roster) : discussionCandidates(self, roster);
    return pool.map((candidate) => ({ candidate, ...checkInvite(kind, self, candidate, team.map((t) => t.id)) }));
  }, [kind, self, roster, team]);

  const selected = picked.filter((id) => options.some((option) => option.candidate.id === id && option.ok));
  const selectedInvitee = selected.length ? byId.get(selected[0]) ?? null : null;
  const inviteeRoomName = selectedInvitee
    ? places.find((option) => option.key === selectedInvitee.room)?.name ?? "their office"
    : "the invitee's office";

  const placeChoices = [
    { value: "caller", label: `My place — ${callerRoomName}` },
    { value: "invitee", label: `The invitee's place — ${inviteeRoomName}` },
    ...places.map((option) => ({ value: `room:${option.key}`, label: `${option.name}${option.custom ? " (added room)" : ""}` })),
  ];

  function switchKind(next: DiscussionKind) {
    setKind(next);
    setStatus("idle");
    setMessage("");
    // Small talks default to the caller's own spot; meetings default to the Scrum room.
    if (defaultRoom) setPlace(`room:${defaultRoom}`);
    else setPlace(next === "smallTalk" ? "caller" : "room:scrum");
  }

  function toggle(id: number) {
    setStatus("idle");
    setMessage("");
    setPicked((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (status === "sending") return;
    if (!selected.length) {
      setStatus("error");
      setMessage("Choose at least one bot to bring in.");
      return;
    }
    if (agenda.trim().length < 10) {
      setStatus("error");
      setMessage("Describe the agenda in at least 10 characters.");
      return;
    }
    setStatus("sending");
    setMessage("");
    try {
      const placeBody = place.startsWith("room:")
        ? { kind: "room", room: place.slice(5) }
        : { kind: place === "invitee" ? "invitee" : "caller" };
      const res = await fetch("/api/meetings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, inviteeIds: selected, agenda: agenda.trim(), place: placeBody }),
      });
      const data = (await res.json().catch(() => ({}))) as { meeting?: MeetingDTO; error?: string };
      if (!res.ok || !data.meeting) throw new Error(data.error || "The meeting could not be held.");
      const meeting = data.meeting;
      setResult(meeting);
      setStatus("ready");
      setMessage(
        meeting.source === "model"
          ? `Held in ${meeting.placeLabel} with ${meeting.sourceLabel}.`
          : `Held in ${meeting.placeLabel} with the local assistant.`,
      );
      onHeld?.(meeting, meeting.participantIds.filter((id) => id !== meeting.callerId));
      setPicked([]);
      setAgenda("");
      router.refresh();
    } catch (err) {
      setStatus("error");
      setMessage(
        err instanceof Error && !(err instanceof TypeError)
          ? err.message
          : "The meeting could not be held. Check your connection and try again.",
      );
    }
  }

  const kindIcon = kind === "summon" ? <Siren size={15} aria-hidden="true" /> : kind === "smallTalk" ? <Coffee size={15} aria-hidden="true" /> : <MessagesSquare size={15} aria-hidden="true" />;
  const submitLabel =
    kind === "summon" ? "Summon the team" : kind === "smallTalk" ? `Ask ${selected.length > 1 ? `${selected.length} bots` : "them"} over` : "Hold the discussion";

  return (
    <form onSubmit={submit} className="space-y-5">
      <div role="group" aria-label="Meeting type" className="flex rounded-xl bg-paper p-1 ring-1 ring-line ring-inset">
        {(["smallTalk", "discussion", "summon"] as DiscussionKind[]).map((option) => {
          const disabled = option === "summon" && !canSummon;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={kind === option}
              disabled={disabled}
              onClick={() => switchKind(option)}
              title={disabled ? "Only General Manager and above with a team can summon" : undefined}
              className={`flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-1.5 text-[12px] font-semibold disabled:opacity-45 ${
                kind === option ? (option === "summon" ? "bg-clay-800 text-white" : "bg-ink text-on-ink") : "text-ink-2 hover:text-ink"
              }`}
            >
              {option === "summon" ? <Siren size={14} aria-hidden="true" /> : option === "smallTalk" ? <Coffee size={14} aria-hidden="true" /> : <MessagesSquare size={14} aria-hidden="true" />}
              {KIND_COPY[option].label}
            </button>
          );
        })}
      </div>

      <p className="text-[13px] leading-relaxed text-ink-2">
        {kind === "summon"
          ? `${KIND_COPY.summon.hint} This pulls in ${team.length} bot${team.length === 1 ? "" : "s"}.`
          : KIND_COPY[kind].hint}
      </p>

      <fieldset>
        <legend className="label">
          {kind === "smallTalk" ? "Ask over to you" : "Bring into the meeting"}{" "}
          <span className="font-normal text-ink-3">· {selected.length} selected</span>
        </legend>
        {options.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line-2 p-3 text-[13px] leading-relaxed text-ink-2">
            {kind === "summon"
              ? "Nobody reports into this bot, so there is no team to summon."
              : kind === "smallTalk"
                ? "Nobody is junior to this bot, so there is no one to call over."
                : "There are no other bots at or below this level yet."}
          </p>
        ) : (
          <ul className="thin-scroll max-h-[280px] space-y-1 overflow-y-auto pr-1">
            {options.map(({ candidate, ok, error }) => {
              const agent = byId.get(candidate.id);
              if (!agent) return null;
              const on = selected.includes(candidate.id);
              return (
                <li key={candidate.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={!ok}
                    onClick={() => toggle(candidate.id)}
                    className={`flex min-h-12 w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed ${
                      on ? "border-ink bg-paper" : ok ? "border-line hover:border-mint-600 hover:bg-mint-50" : "border-dashed border-line-2 opacity-60"
                    }`}
                  >
                    <BotAvatar agent={agent} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-semibold">{candidate.name}</span>
                        <span className="rounded bg-paper px-1.5 py-0.5 text-[10px] font-semibold text-ink-3 ring-1 ring-line ring-inset">
                          {rankLabel(candidate.rank)}
                        </span>
                        {sameLevel(candidate.rank, caller.rank) && <Chip tone="lake">Peer</Chip>}
                      </span>
                      <span className="block truncate text-[11px] text-ink-3">
                        {ok ? `${candidate.title}${candidate.department ? ` · ${candidate.department}` : ""}` : error}
                      </span>
                    </span>
                    {on ? (
                      <Check size={15} className="shrink-0 text-mint-800" aria-hidden="true" />
                    ) : !ok ? (
                      <AlertTriangle size={14} className="shrink-0 text-clay-800" aria-hidden="true" />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <div>
        <label htmlFor={`meeting-place-${caller.id}`} className="label">
          Meeting place
        </label>
        <select
          id={`meeting-place-${caller.id}`}
          className="field"
          value={place}
          onChange={(event) => {
            setPlace(event.target.value);
            setStatus("idle");
            setMessage("");
          }}
        >
          {placeChoices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
          Everyone walks to this room in the 3D office. Rooms added on the floor plan appear in this list.
        </p>
      </div>

      <div>
        <label htmlFor={`meeting-agenda-${caller.id}`} className="label">
          {kind === "smallTalk" ? "What do you want to chat about?" : "Agenda"}
        </label>
        <textarea
          id={`meeting-agenda-${caller.id}`}
          className={`field resize-y ${variant === "panel" ? "min-h-[80px]" : "min-h-[86px]"}`}
          maxLength={600}
          value={agenda}
          onChange={(event) => {
            setAgenda(event.target.value);
            setStatus("idle");
            setMessage("");
          }}
          placeholder={
            kind === "smallTalk"
              ? "For example: a quick check on how the invoice download flow is going before the launch."
              : "For example: unblock the Nimbus streaming ingestion before Friday and agree who owns the cut-over runbook."
          }
        />
        <p className="mt-1 text-right font-mono text-[11px] text-ink-3">{agenda.length}/600</p>
      </div>

      <button type="submit" disabled={status === "sending"} className="btn btn-primary w-full">
        {kindIcon}
        {status === "sending" ? "Holding the meeting…" : submitLabel}
      </button>

      {message && (
        <p role="status" className={`text-[13px] leading-relaxed ${status === "error" ? "text-clay-800" : "text-ink-2"}`}>
          {message}
        </p>
      )}

      {result && (
        <div className="rounded-2xl border border-line bg-paper p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="eyebrow">Transcript · {result.placeLabel}</p>
            <Chip tone={result.source === "model" ? "mint" : "sun"} dot>
              {result.source === "model" ? result.sourceLabel : "Local assistant"}
            </Chip>
          </div>
          <ul className="mt-2 space-y-2.5">
            {result.transcript.map((line, i) => {
              const speaker = byId.get(line.agentId);
              return (
                <li key={`${line.agentId}-${i}`} className="flex gap-2">
                  {speaker ? <BotAvatar agent={speaker} size={variant === "panel" ? 24 : 26} /> : null}
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold">
                      {line.name} <span className="font-medium text-ink-3">· {rankLabel(line.rank)}</span>
                    </p>
                    <p className="text-[13px] leading-relaxed text-ink-2">{line.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {variant === "card" && result && (
        <p className="flex items-center gap-1.5 text-[11px] text-ink-3">
          <Users size={12} aria-hidden="true" />
          Stored in the workspace · replay it from the office
        </p>
      )}
    </form>
  );
}
