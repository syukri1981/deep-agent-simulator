/**
 * Client-side voice helpers for the employee workstation chat (Web Speech API).
 *
 * Voice turns never touch our servers for audio: the browser vendor processes the
 * microphone, and only the final transcript is posted as a normal chat message to
 * `/api/employee/chat` (existing validation, caps, rate limiter and principal checks).
 *
 * The module is DOM-aware but dependency-free; it is only imported by client components.
 */

export type VoicePhase = "idle" | "listening" | "confirming" | "speaking";

/** Voice language preference: follow the browser (`auto`) or force a language. */
export type LanguageOverride = "auto" | "en" | "id";

export interface VoicePrefs {
  /** When on, the bot reads the transcript back and waits for a spoken/typed yes/no before sending. */
  confirmSend: boolean;
  /** When on, the assistant's reply is read aloud (browser `speechSynthesis`). */
  spokenReplies: boolean;
  langOverride: LanguageOverride;
}

/** Owner decision 2026-11-27: confirm-before-send ships ON, spoken replies ship ON. */
export const DEFAULT_VOICE_PREFS: VoicePrefs = {
  confirmSend: true,
  spokenReplies: true,
  langOverride: "auto",
};

export const VOICE_STORAGE_KEY = "kirin.employee-chat.voice.v1";

/** Replies longer than this are not read aloud (the on-screen text is always complete). */
export const SPEECH_REPLY_MAX_CHARS = 600;

/** Server-side cap mirrored so an over-long transcript never reaches the API. */
export const MAX_MESSAGE_CHARS = 2000;

/* ------------------------------------------------------------------ *
 * Web Speech API structural types (not in TypeScript's DOM lib).
 * ------------------------------------------------------------------ */

export interface SpeechRecognitionAlternative {
  transcript: string;
}

export interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternative;
}

export interface SpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResult;
}

export interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

export interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
}

export interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

/** SSR-safe availability probe; a missing constructor means "render the disabled mic". */
export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/* ------------------------------------------------------------------ *
 * Language resolution (STT only — TTS uses the browser default voice).
 * ------------------------------------------------------------------ */

const LANGUAGE_CHOICES: Record<"en" | "id", string> = {
  en: "en-US",
  id: "id-ID",
};

export function resolveSttLang(override: LanguageOverride): string {
  if (override === "en" || override === "id") return LANGUAGE_CHOICES[override];
  if (typeof navigator !== "undefined" && navigator.language?.trim()) return navigator.language;
  return "en-US";
}

/** Short chip label shown while listening, e.g. "id-ID" or "en-US". */
export function sttLangLabel(override: LanguageOverride): string {
  return resolveSttLang(override);
}

/* ------------------------------------------------------------------ *
 * Confirm-before-send word lists (small, fixed — owner approved).
 * Tap buttons are the universal fallback.
 * ------------------------------------------------------------------ */

export const CONFIRM_YES_WORDS = ["yes", "yeah", "ya", "iya", "iyaa"] as const;
export const CONFIRM_NO_WORDS = ["no", "nope", "tidak", "enggak", "nggak"] as const;

export type ConfirmAnswer = "yes" | "no" | null;

/**
 * Interprets a spoken confirmation. Returns null for anything ambiguous —
 * the caller re-asks once, then falls back to the tap buttons.
 */
export function parseConfirmAnswer(heard: string): ConfirmAnswer {
  const words = heard
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const saidYes = words.some((word) => (CONFIRM_YES_WORDS as readonly string[]).includes(word));
  const saidNo = words.some((word) => (CONFIRM_NO_WORDS as readonly string[]).includes(word));
  if (saidYes && !saidNo) return "yes";
  if (saidNo && !saidYes) return "no";
  return null;
}

/* ------------------------------------------------------------------ *
 * Transcript / speech text handling.
 * ------------------------------------------------------------------ */

/** Belt-and-braces marker strip for TTS (employees already receive marker-stripped text). */
export function stripSpeechMarkers(text: string): string {
  return text
    .replace(/\[\[[^\]\n]{0,200}\]\]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Trims text for read-aloud at a word boundary. The on-screen text is always complete. */
export function capForSpeech(text: string, max = SPEECH_REPLY_MAX_CHARS): string {
  const clean = stripSpeechMarkers(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  // Avoid gutting the sentence when the cap lands near the beginning of a long word.
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/** Joins the pre-voice draft with the dictated transcript. */
export function joinTranscript(base: string, spoken: string): string {
  const a = base.trim();
  const b = spoken.trim();
  if (a && b) return `${a} ${b}`;
  return a || b;
}

/* ------------------------------------------------------------------ *
 * Persisted preferences (local, per browser). Best-effort only.
 * ------------------------------------------------------------------ */

export function loadVoicePrefs(): VoicePrefs {
  if (typeof window === "undefined") return { ...DEFAULT_VOICE_PREFS };
  try {
    const raw = window.localStorage.getItem(VOICE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    const parsed = JSON.parse(raw) as Partial<VoicePrefs>;
    return {
      confirmSend: typeof parsed.confirmSend === "boolean" ? parsed.confirmSend : DEFAULT_VOICE_PREFS.confirmSend,
      spokenReplies: typeof parsed.spokenReplies === "boolean" ? parsed.spokenReplies : DEFAULT_VOICE_PREFS.spokenReplies,
      langOverride:
        parsed.langOverride === "en" || parsed.langOverride === "id" || parsed.langOverride === "auto"
          ? parsed.langOverride
          : DEFAULT_VOICE_PREFS.langOverride,
    };
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

export function saveVoicePrefs(prefs: VoicePrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing / storage disabled — prefs just don't persist.
  }
}
