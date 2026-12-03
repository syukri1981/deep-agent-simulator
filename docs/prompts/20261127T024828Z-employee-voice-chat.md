# Employee Voice Chat — Speech-to-Text for `/employee` Workstation

Version: 20261127T024828Z · Status: superseded by 20261127T055916Z-employee-voice-chat.md · Supersedes: none · Type: feature seed / spec outline

Issued against `main` @ `c6c8761` (PR #5 merge). Companion to `20261126T091708Z-employee-view.md` and the plan `20261126T091708Z-cr-employee-view.md`. **Implement on a fresh branch configured in Arena, not on `arena/208baa71-kirin`.** Document-versioning rules apply when this becomes a binding spec (new stamped revision, `Supersedes:`).

## Approved decisions (2026-11-27, owner)

1. **Branch**: new Arena session with its own branch, starting from `main` @ `c6c8761`.
2. **Engine**: browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`). No server round-trip for STT, no per-minute cost, on-device latency. Audio is processed by the browser vendor — accepted knowingly.
3. **Interaction mode**: full voice turns — tap the mic, speak, and on end-of-speech the final transcript auto-sends. Optional **confirm-before-send**: the bot (TTS) asks "You said: … Send?" and the employee answers **yes/no by voice** before anything is processed. The bot's reply is read aloud (browser `speechSynthesis`, same pattern as `/tour`).
4. **Languages**: both — browser language (`navigator.language`; id-ID or en-US honoured), with an optional override in the panel (Auto / English / Bahasa Indonesia).

## Scope

- **In scope**: `EmployeeChatPanel` on `/employee/<employeeId>/workstation` only. Mic button in the composer; interim transcript rendered live into the input; silence/final → auto-send; optional voice confirm (toggle); optional spoken replies (toggle, TTS); language chip/select.
- **Out of scope**: staff chat, meeting voice capture, Whisper/server STT, TTS voice selection, barge-in, wake words, push-to-talk streaming to the server. No new API routes — auto-send posts the same message shape to `/api/employee/chat`, so rate limits and isolation rules are unchanged.

## Design notes

- **Availability detection**: `(window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition`; on absence, the mic button renders disabled with an explainer ("Voice input needs Chrome or Edge"). Fail closed — never crash, never silently no-op on tap.
- **State machine**: `idle → listening → (interim|final) → confirm? → sending → speaking → idle`. Esc cancels listening (and keeps any interim text as a draft). Esc / toggle stops TTS.
- **Confirm-before-send**: when enabled, after the final transcript the panel enters a `confirming` state; TTS reads back a short confirmation and STT listens for a yes/no (id + en words: yes/ya/iyaa/ya betul? kept simple — yes/iya/ya vs no/tidak/enggak + tap fallback buttons). Anything else → re-ask once, then fall back to tap. Disable toggle ships default **off**? — default **on** for safety on shared floors? (Open question — see below.)
- **TTS reply**: speak the assistant's reply once it finishes streaming in; strip `[[markers]]` (already stripped server-side for employees); cap at ~600 chars; cancel on new user turn or Esc.
- **Language**: `lang` = override ?? `navigator.language`; affects STT only (TTS uses default voice). Chip shows the active language while listening.
- **Security/privacy**: voice data never hits our servers; STT result is just a chat message (existing validation, caps, rate limiter, and employee-principal checks apply). The `EMPLOYEE_VIEW_ENABLED` fail-closed contract is unchanged. No new secrets in `.env.example`.
- **Browsers**: Chrome/Edge/Safari-ish; Firefox shows the disabled-mic explainer. `getUserMedia` not needed (Web Speech API handles capture); HTTPS or localhost required — call out in README/guide.
- **Accessibility**: mic is a real button, `aria-pressed`, `aria-label`; live region announces listening/sending; keyboard can always fall back to typing.

## Open questions for the owner

1. Default for confirm-before-send: on or off?
2. Default for spoken replies: on or off?
3. Confirm word lists for Bahasa Indonesia — is a small fixed list (ya/iya/tidak/enggak) acceptable, with tap as the universal fallback?
4. Does the employee need a visible "voice active" indicator in the 3D scene HUD, or is the panel indicator enough?

## Verification sketch (to become `Voice-*` scenarios)

- `Voice-01` mic hidden/disabled when `SpeechRecognition` is unavailable (Firefox).
- `Voice-02` flag off ⇒ panel and mic absent/inert as before (fail closed).
- `Voice-03` interim transcript appears in the input; final transcript auto-sends on silence; message hits `/api/employee/chat` unchanged; 2 000-char and empty-input rules still enforced.
- `Voice-04` confirm toggle on: readback spoken, "yes" in id and en sends, "no" discards, garbage re-asks once then tap fallback.
- `Voice-05` TTS toggle on: reply is read once, Esc cancels, markers are never spoken.
- `Voice-06` language: id-ID browser transcribes Indonesian; override chip switches lang; UI shows active language.
- `Voice-07` rate limit still applies (voice turns count against the 20/min employee limiter).
- `Voice-08` employee ↔ staff isolation intact; no voice data in `ai_calls` beyond the normal redacted row.

## Suggested first steps (new branch)

1. Read `src/components/employee/EmployeeChatPanel.tsx`, `src/app/(staff)/employee-admin-actions.ts`, `src/app/api/employee/chat/route.ts`, `src/components/tour/TourView.tsx` (TTS pattern).
2. Stand up STT availability + the listening state machine with interim results; auto-send without confirm first.
3. Add confirm-before-send (toggle) and TTS reply (toggle), then the language override.
4. Update README + `/guide` employee section; add `Voice-*` section to the test-scenario catalog as a new stamped revision; run typecheck/lint/build and a two-browser walkthrough.
