"use client";

import { Check, Languages, Mic, Send, Square, X, Bot } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import type { TourAgentDTO, ChatMessageDTO } from "@/lib/types";
import { BotAvatar } from "@/components/ui";
import {
  DEFAULT_VOICE_PREFS,
  MAX_MESSAGE_CHARS,
  canSpeak,
  capForSpeech,
  getSpeechRecognitionCtor,
  joinTranscript,
  loadVoicePrefs,
  parseConfirmAnswer,
  resolveSttLang,
  saveVoicePrefs,
  stripSpeechMarkers,
  sttLangLabel,
  type SpeechRecognitionEvent,
  type SpeechRecognitionErrorEvent,
  type SpeechRecognitionInstance,
  type VoicePhase,
  type VoicePrefs,
} from "@/components/employee/voice";

const STORAGE_KEY = "kirin.employee-chat.v1";
const SESSION_HEADER = "emp-";
const SESSION_ID_PATTERN = /^emp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * localStorage-backed session id exposed through useSyncExternalStore so the server
 * snapshot (null) is used during hydration and the real id resolves on the client —
 * no setState inside an effect and no hydration mismatch.
 */
const sessionStore = { cached: null as string | null };
const subscribeNoop = () => () => {};

function readOrCreateSessionId(): string {
  if (sessionStore.cached) return sessionStore.cached;
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Private browsing or storage disabled — fall back to a fresh thread.
  }
  const id = saved && SESSION_ID_PATTERN.test(saved) ? saved : `${SESSION_HEADER}${crypto.randomUUID()}`;
  sessionStore.cached = id;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Persistence is best-effort; chat still works for this tab.
  }
  return id;
}
const getClientSnapshot = () => readOrCreateSessionId();
const getServerSnapshot = () => null;
const getSttSnapshot = () => Boolean(getSpeechRecognitionCtor());
const getSttServerSnapshot = () => false;
const getBrowserLangSnapshot = () =>
  typeof navigator !== "undefined" && navigator.language ? navigator.language : "browser language";
const getBrowserLangServerSnapshot = () => "browser language";

/**
 * localStorage-backed voice prefs behind useSyncExternalStore (same pattern as the
 * session id): the server snapshot is the default, the real prefs resolve on the
 * client, and updates write through to storage + listeners in one step.
 */
const prefsStore = { cached: null as VoicePrefs | null, listeners: new Set<() => void>() };

function readVoicePrefs(): VoicePrefs {
  if (!prefsStore.cached) prefsStore.cached = loadVoicePrefs();
  return prefsStore.cached;
}

function updateVoicePrefs(next: VoicePrefs): void {
  prefsStore.cached = next;
  saveVoicePrefs(next);
  prefsStore.listeners.forEach((listener) => listener());
}

function subscribeVoicePrefs(listener: () => void): () => void {
  prefsStore.listeners.add(listener);
  return () => {
    prefsStore.listeners.delete(listener);
  };
}

const SUGGESTIONS = [
  "What am I working on right now?",
  "Summarize my open tasks",
  "What should I focus on today?",
];

/** Employee chat: a deliberately small panel — no tools, no deep links, no approvals, plain text only. Voice turns use the browser Web Speech API; audio never reaches our servers. */
export default function EmployeeChatPanel({
  bot,
  onClose,
  onVoicePhaseChange,
}: {
  bot: TourAgentDTO;
  onClose: () => void;
  /** Reports the voice state so the workstation HUD can show a "voice active" pill. */
  onVoicePhaseChange?: (phase: VoicePhase) => void;
}) {
  const sessionId = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot);
  const sttSupported = useSyncExternalStore(subscribeNoop, getSttSnapshot, getSttServerSnapshot);
  const browserLang = useSyncExternalStore(subscribeNoop, getBrowserLangSnapshot, getBrowserLangServerSnapshot);
  const prefs = useSyncExternalStore(subscribeVoicePrefs, readVoicePrefs, () => DEFAULT_VOICE_PREFS);
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Voice state machine: idle → listening → (interim|final) → confirm? → sending → speaking → idle.
  const [voicePhase, setVoicePhase] = useState<VoicePhase>("idle");
  const [interim, setInterim] = useState("");
  const [confirmListening, setConfirmListening] = useState(false);
  const [confirmNote, setConfirmNote] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const confirmRecognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const interimRef = useRef("");
  const finalRef = useRef("");
  const listeningBaseRef = useRef("");
  const cancelListeningRef = useRef(false);
  const pendingSendRef = useRef("");
  const confirmRetryRef = useRef(0);
  const phaseRef = useRef<VoicePhase>(voicePhase);
  const prefsRef = useRef(prefs);

  useEffect(() => {
    phaseRef.current = voicePhase;
    onVoicePhaseChange?.(voicePhase);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report the phase, not the callback identity
  }, [voicePhase]);
  useEffect(() => () => onVoicePhaseChange?.("idle"), [onVoicePhaseChange]);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    fetch(`/api/employee/chat?sessionId=${encodeURIComponent(sessionId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return { messages: [] as ChatMessageDTO[] };
        return (await res.json()) as { messages?: ChatMessageDTO[] };
      })
      .then((data) => {
        if (!cancelled) setMessages(data.messages ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("Your conversation could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages.length, pending]);

  // Leaving the panel: stop recognition, yes/no listening and any read-aloud.
  useEffect(
    () => () => {
      cancelListeningRef.current = true;
      recognitionRef.current?.abort();
      confirmRecognitionRef.current?.abort();
      if (canSpeak()) window.speechSynthesis.cancel();
    },
    [],
  );

  function stopSpeaking() {
    if (canSpeak()) window.speechSynthesis.cancel();
  }

  function speakReply(text: string) {
    if (!canSpeak()) return;
    stopSpeaking();
    const spoken = capForSpeech(text);
    if (!spoken) return;
    setVoicePhase("speaking");
    setAnnouncement("Reading the reply aloud.");
    const utterance = new SpeechSynthesisUtterance(spoken);
    const done = () => setVoicePhase((phase) => (phase === "speaking" ? "idle" : phase));
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  }

  function speakConfirmReadback(text: string, after: (() => void) | null) {
    if (!canSpeak()) {
      after?.();
      return;
    }
    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(capForSpeech(stripSpeechMarkers(text), 220));
    const done = () => {
      if (after) after();
    };
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  }

  async function send(raw: string): Promise<string | null> {
    const message = raw.trim();
    if (!message || pending || !sessionId) return null;
    stopSpeaking(); // a new user turn cancels any read-aloud
    if (phaseRef.current === "speaking") setVoicePhase("idle");
    setDraft("");
    setPending(true);
    setError(null);
    setNotice(null);
    // Optimistic user bubble; the authoritative row replaces it on response.
    setMessages((prev) => [...prev, { id: -Date.now(), role: "user", content: message, source: "user", sourceLabel: "", createdAt: new Date().toISOString() }]);
    try {
      const res = await fetch("/api/employee/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, message }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        messages?: ChatMessageDTO[];
        notice?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "The message could not be sent. Please try again.");
        setMessages((prev) => prev.filter((m) => m.id > 0));
        return null;
      }
      const saved = data.messages ?? [];
      setMessages((prev) => [...prev.filter((m) => m.id > 0), ...saved]);
      setNotice(data.notice ?? null);
      const reply = [...saved].reverse().find((m) => m.role === "assistant");
      return reply?.content ?? null;
    } catch {
      setError("You appear to be offline. Your message was not sent.");
      setMessages((prev) => prev.filter((m) => m.id > 0));
      return null;
    } finally {
      setPending(false);
    }
  }

  /** Speak + post a just-finished message when the spoken-replies toggle is on. */
  function finishVoiceTurn(reply: string | null) {
    if (reply && prefsRef.current.spokenReplies) speakReply(reply);
  }

  function startListening() {
    if (!sttSupported || pending) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return; // fail closed — the disabled button already explains why
    stopSpeaking();
    cancelListeningRef.current = false;
    confirmRecognitionRef.current?.abort();
    setConfirmListening(false);
    listeningBaseRef.current = draft.trim();
    finalRef.current = "";
    interimRef.current = "";
    setInterim("");
    setError(null);
    setNotice(null);

    const recognition = new Ctor();
    recognition.lang = resolveSttLang(prefsRef.current.langOverride);
    recognition.interimResults = true;
    recognition.continuous = false; // one voice turn per tap; the browser ends after silence
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let interimText = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      if (finalText.trim()) finalRef.current = joinTranscript(finalRef.current, finalText);
      interimRef.current = interimText.trim();
      setInterim(interimRef.current);
    };
    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      const code = event.error;
      if (code === "aborted") return; // intentional (Esc / panel close)
      if (code === "no-speech") return; // onend finalizes whatever we have (usually nothing)
      if (code === "not-allowed" || code === "service-not-allowed") {
        setError("Voice input needs microphone access. Allow the mic in the browser, or keep typing.");
      } else if (code === "audio-capture") {
        setError("No microphone was found on this device. You can keep typing.");
      } else if (code === "network") {
        setError("The voice service is unavailable right now — you can keep typing.");
      } else {
        setError("Voice input had a problem. You can keep typing.");
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (cancelListeningRef.current) {
        cancelListeningRef.current = false;
        return; // Esc already handled: interim kept as a draft, phase set to idle
      }
      const finalText = finalRef.current.trim();
      finalRef.current = "";
      interimRef.current = "";
      setInterim("");
      if (!finalText) {
        setVoicePhase("idle");
        setAnnouncement("Stopped listening.");
        return;
      }
      const message = joinTranscript(listeningBaseRef.current, finalText);
      listeningBaseRef.current = "";
      if (message.length > MAX_MESSAGE_CHARS) {
        setDraft(message);
        setVoicePhase("idle");
        setError(`That voice message is longer than ${MAX_MESSAGE_CHARS.toLocaleString()} characters — trim it, then send.`);
        return;
      }
      if (prefsRef.current.confirmSend) {
        beginConfirm(message);
      } else {
        setVoicePhase("idle");
        setAnnouncement("Message sent.");
        void send(message).then(finishVoiceTurn);
      }
    };

    recognitionRef.current = recognition;
    setVoicePhase("listening");
    setAnnouncement("Listening…");
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setVoicePhase("idle");
      setError("Voice input could not start. You can keep typing.");
    }
  }

  function stopListening() {
    recognitionRef.current?.stop(); // onend finalizes and auto-sends / enters confirm
  }

  function beginConfirm(message: string) {
    pendingSendRef.current = message;
    confirmRetryRef.current = 0;
    setDraft(message); // visible and editable — the buttons and Esc all honour edits
    setConfirmNote(null);
    setVoicePhase("confirming");
    setAnnouncement("Confirm send. Say yes or no, or use the buttons.");
    speakConfirmReadback(`You said: ${message.slice(0, 140)}. Send?`, () => startConfirmListening());
  }

  function startConfirmListening() {
    // Esc / "No, discard" / a tap on Yes clears pendingSendRef before the browser fires
    // utterance.onend — never (re)arm the microphone after the confirm ended.
    if (!pendingSendRef.current) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setConfirmListening(false);
      return; // tap fallback stays available
    }
    const recognition = new Ctor();
    recognition.lang = resolveSttLang(prefsRef.current.langOverride);
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let heard = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        heard += ` ${event.results[i][0]?.transcript ?? ""}`;
      }
      if (confirmRecognitionRef.current === recognition) confirmRecognitionRef.current = null;
      setConfirmListening(false);
      const answer = parseConfirmAnswer(heard);
      if (answer === "yes") {
        void confirmSendNow();
        return;
      }
      if (answer === "no") {
        discardPendingSend("Not sent.");
        return;
      }
      confirmRetryRef.current += 1;
      if (confirmRetryRef.current <= 1) {
        setConfirmNote("Sorry, I didn't catch that — say yes or no.");
        setAnnouncement("Please say yes or no.");
        speakConfirmReadback("Sorry — was that a yes or a no?", () => startConfirmListening());
      } else {
        setConfirmNote("I couldn't catch that. Tap Yes or No.");
        setAnnouncement("Voice confirm not understood. Use the buttons.");
      }
    };
    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (event.error === "aborted") return;
      if (confirmRecognitionRef.current === recognition) confirmRecognitionRef.current = null;
      setConfirmListening(false);
      setConfirmNote("I couldn't hear you — tap Yes or No.");
    };
    recognition.onend = () => {
      if (confirmRecognitionRef.current === recognition) {
        confirmRecognitionRef.current = null;
        setConfirmListening(false);
      }
    };

    confirmRecognitionRef.current = recognition;
    setConfirmListening(true);
    try {
      recognition.start();
    } catch {
      confirmRecognitionRef.current = null;
      setConfirmListening(false);
      setConfirmNote("I couldn't listen for a reply — tap Yes or No.");
    }
  }

  async function confirmSendNow() {
    const message = pendingSendRef.current;
    if (!message) return;
    pendingSendRef.current = "";
    setConfirmNote(null);
    setVoicePhase("idle");
    confirmRecognitionRef.current?.abort();
    setConfirmListening(false);
    setAnnouncement("Message sent.");
    const reply = await send(message);
    finishVoiceTurn(reply);
  }

  function discardPendingSend(note: string) {
    pendingSendRef.current = "";
    confirmRetryRef.current = 0;
    setConfirmNote(null);
    setVoicePhase("idle");
    confirmRecognitionRef.current?.abort();
    setConfirmListening(false);
    stopSpeaking();
    setNotice(note);
    setAnnouncement(note);
  }

  function onMicClick() {
    if (voicePhase === "listening") {
      stopListening();
      return;
    }
    if (voicePhase === "confirming") {
      discardPendingSend("Not sent — the message stays in the box so you can edit or send it.");
      return;
    }
    if (voicePhase === "speaking") {
      stopSpeaking();
      setVoicePhase("idle");
      setAnnouncement("Stopped reading aloud.");
      return;
    }
    startListening();
  }

  // Esc: cancel listening (keeping interim text as a draft), leave confirm, stop TTS.
  // Captured before the workstation's own Esc handler so chat is not closed mid-voice-turn.
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      const phase = phaseRef.current;
      if (phase === "idle") return; // let the workstation close the panel
      event.preventDefault();
      event.stopPropagation();
      stopSpeaking();
      if (phase === "listening") {
        cancelListeningRef.current = true;
        const merged = joinTranscript(listeningBaseRef.current, interimRef.current);
        listeningBaseRef.current = "";
        interimRef.current = "";
        setInterim("");
        setDraft(merged);
        recognitionRef.current?.abort();
        setVoicePhase("idle");
        setAnnouncement("Listening cancelled. What you said is kept in the message box.");
      } else if (phase === "confirming") {
        discardPendingSend("Not sent — the message stays in the box so you can edit or send it.");
      } else if (phase === "speaking") {
        setVoicePhase("idle");
        setAnnouncement("Stopped reading aloud.");
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- helpers are stable enough; reads live refs
  }, []);

  function onDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send(draft);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  const listening = voicePhase === "listening";
  const confirming = voicePhase === "confirming";
  const visibleDraft = interim ? joinTranscript(draft, interim) : draft;
  const draftTooLong = visibleDraft.trim().length > MAX_MESSAGE_CHARS;
  const activeLang = sttLangLabel(prefs.langOverride);
  const micDisabled = !sttSupported || pending;
  const micLabel = listening ? "Stop voice input" : confirming ? "Cancel voice confirm" : "Start voice input";

  return (
    <aside
      aria-label={`Chat with ${bot.name}`}
      className="absolute right-0 top-0 z-20 flex h-full w-full flex-col border-l border-line bg-surface/95 backdrop-blur-xl sm:w-[400px]"
    >
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <BotAvatar agent={bot} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-ink">{bot.name}</p>
          <p className="truncate text-[12px] text-ink-2">{bot.title} · your AI assistant</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="grid size-10 place-items-center rounded-xl text-ink-2 hover:bg-paper hover:text-ink"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !pending ? (
          <div className="rounded-2xl border border-line bg-paper p-4">
            <p className="text-[15px] leading-relaxed text-ink">
              Hi! I&apos;m {bot.name}. Ask me about your work, your tasks, the projects you&apos;re on or anything in the office.
            </p>
            <ul className="mt-3 flex flex-col items-start gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <li key={suggestion}>
                  <button
                    type="button"
                    onClick={() => void send(suggestion)}
                    className="rounded-full border border-line-2 bg-surface px-3.5 py-2 text-left text-[13px] font-medium text-ink hover:border-mint-600 hover:bg-mint-50"
                  >
                    {suggestion}
                  </button>
                </li>
              ))}
            </ul>
            {sttSupported ? (
              <p className="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-2">
                Prefer speaking? Tap the mic in the composer — your words appear as you talk, and {bot.name} answers out loud.
              </p>
            ) : (
              <p className="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-3">
                Voice input needs Chrome or Edge. Your browser doesn&apos;t offer the Web Speech API, so you can type here instead.
              </p>
            )}
          </div>
        ) : null}
        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <p className="max-w-[86%] break-words whitespace-pre-wrap rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[15px] leading-relaxed text-on-ink">
                {m.content}
              </p>
            </div>
          ) : (
            <div key={m.id} className="flex justify-start">
              <div className="max-w-[86%] rounded-2xl rounded-tl-md border border-line bg-paper px-4 py-2.5">
                <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{m.content}</p>
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-ink-3">
                  <Bot size={11} aria-hidden="true" />
                  {m.sourceLabel || "Assistant"}
                </p>
              </div>
            </div>
          ),
        )}
        {pending ? (
          <div className="flex w-fit items-center gap-1.5 rounded-2xl rounded-tl-md border border-line bg-paper px-4 py-3" aria-label="Assistant is typing">
            {[0, 1, 2].map((i) => (
              <span key={i} className="typing-dot size-1.5 rounded-full bg-ink-3" style={{ animationDelay: `${i * 0.16}s` }} />
            ))}
          </div>
        ) : null}
      </div>

      <form onSubmit={onSubmit} className="border-t border-line p-3">
        {notice ? <p className="mb-2 rounded-lg bg-sun-100 px-3 py-2 text-[13px] font-medium text-sun-800">{notice}</p> : null}
        {error ? <p role="alert" className="mb-2 rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">{error}</p> : null}
        {draftTooLong ? (
          <p role="alert" className="mb-2 rounded-lg bg-clay-100 px-3 py-2 text-[13px] font-medium text-clay-800">
            Keep it under {MAX_MESSAGE_CHARS.toLocaleString()} characters (voice transcript included).
          </p>
        ) : null}

        {confirming ? (
          <div className="mb-2 rounded-xl border border-mint-200 bg-mint-50 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-bold text-mint-900">Send this message?</p>
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void confirmSendNow()}>
                  <Check size={14} aria-hidden="true" />
                  Yes, send
                </button>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => discardPendingSend("Not sent.")}>
                  No, discard
                </button>
              </div>
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-mint-800" aria-live="polite">
              {confirmListening ? (
                <>
                  <span className="relative inline-flex size-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-mint-500 opacity-75" />
                    <span className="relative inline-flex size-2 rounded-full bg-mint-600" />
                  </span>
                  Listening for “yes” or “no”…
                </>
              ) : (
                (confirmNote ?? "Tap a button — or press Esc to keep editing.")
              )}
            </p>
          </div>
        ) : null}

        <div className="flex items-end gap-2">
          <label htmlFor="employee-chat-input" className="sr-only">Message your assistant</label>
          <textarea
            id="employee-chat-input"
            className="field max-h-40 min-h-[48px] flex-1 resize-none py-3"
            rows={1}
            value={visibleDraft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onDraftKeyDown}
            placeholder="Ask your assistant…"
            maxLength={MAX_MESSAGE_CHARS}
            disabled={pending || !sessionId}
            readOnly={listening}
            aria-readonly={listening}
          />
          <button
            type="button"
            onClick={onMicClick}
            disabled={micDisabled}
            aria-pressed={listening}
            aria-label={sttSupported ? micLabel : "Voice input unavailable"}
            title={sttSupported ? micLabel : "Voice input needs Chrome or Edge"}
            className={`btn grid size-12 shrink-0 place-items-center p-0 ${
              listening
                ? "border border-mint-600 bg-mint-100 text-mint-800"
                : "btn-outline"
            }`}
          >
            {listening ? <Square size={16} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
          <button type="submit" aria-label="Send message" className="btn btn-primary grid size-12 shrink-0 place-items-center p-0" disabled={pending || !visibleDraft.trim() || !sessionId || draftTooLong}>
            <Send size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-2">
            <Languages size={13} aria-hidden="true" />
            <span className="hidden min-[380px]:inline">Language</span>
            <select
              className="field h-8 min-h-8 w-auto rounded-lg px-2 py-0 text-[11px] font-semibold"
              value={prefs.langOverride}
              onChange={(event) => updateVoicePrefs({ ...prefs, langOverride: event.target.value as VoicePrefs["langOverride"] })}
              aria-label="Voice language"
            >
              <option value="auto">Auto ({browserLang})</option>
              <option value="en">English</option>
              <option value="id">Bahasa Indonesia</option>
            </select>
          </label>
          <VoiceSwitch
            label="Confirm before send"
            checked={prefs.confirmSend}
            onChange={(checked) => updateVoicePrefs({ ...prefs, confirmSend: checked })}
          />
          <VoiceSwitch
            label="Speak replies"
            checked={prefs.spokenReplies}
            onChange={(checked) => {
              updateVoicePrefs({ ...prefs, spokenReplies: checked });
              if (!checked) {
                stopSpeaking();
                setVoicePhase((phase) => (phase === "speaking" ? "idle" : phase));
              }
            }}
          />
          {listening ? (
            <span className="flex items-center gap-1.5 rounded-full border border-mint-600 bg-mint-100 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-mint-800">
              <span className="size-1.5 animate-pulse rounded-full bg-mint-600" aria-hidden="true" />
              Listening · {activeLang}
            </span>
          ) : null}
        </div>

        {!sttSupported ? (
          <p className="mt-2 text-[11px] leading-snug text-ink-3">
            Voice input needs Chrome or Edge — this browser doesn&apos;t offer the Web Speech API, so the mic is unavailable.
          </p>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      </form>
    </aside>
  );
}

function VoiceSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-[11px] font-semibold text-ink-2 transition-colors hover:text-ink"
    >
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? "bg-mint-500" : "bg-line-2"}`}
      >
        <span
          className={`inline-block size-4 transform rounded-full bg-white shadow transition-transform ${checked ? "translate-x-[18px]" : "translate-x-[2px]"}`}
        />
      </span>
      {label}
    </button>
  );
}
