# Employee Voice Chat — Speech-to-Text for `/employee` Workstation

Version: 20261127T055916Z · Status: approved — owner decisions resolved 2026-11-27; implemented on `arena/17afcb97-kirin` · Supersedes: 20261127T024828Z-employee-voice-chat.md · Type: feature spec

Issued against `main` @ `e4d3c4b` (current branch tip at branch creation). Companion to `20261126T091708Z-employee-view.md` and the plan `20261126T091708Z-cr-employee-view.md`. Verification scenarios live in `docs/change-requests/20261127T055917Z-employee-view-test-scenarios.md` (`Voice-*`).

## Approved decisions (2026-11-27, owner)

1. **Branch**: new Arena session with its own branch (`arena/17afcb97-kirin`).
2. **Engine**: browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`). No server round-trip for STT, no per-minute cost, on-device latency. Audio is processed by the browser vendor — accepted knowingly.
3. **Interaction mode**: full voice turns — tap the mic, speak, and on end-of-speech the final transcript auto-sends. Optional **confirm-before-send**: the bot (TTS) asks "You said: … Send?" and the employee answers **yes/no by voice** before anything is processed. The bot's reply is read aloud (browser `speechSynthesis`, same pattern as `/tour`).
4. **Languages**: both — browser language (`navigator.language`; id-ID or en-US honoured), with an optional override in the panel (Auto / English / Bahasa Indonesia).

## Resolved open questions (owner, 2026-11-27)

| # | Question | Owner's answer |
| --- | --- | --- |
| 1 | Default for confirm-before-send | **On by default** (safe on shared floors) |
| 2 | Default for spoken replies | **On by default** |
| 3 | Confirm word lists for Bahasa Indonesia | **Small fixed list acceptable** — yes: `yes`/`yeah`/`ya`/`iya`/`iyaa`; no: `no`/`nope`/`tidak`/`enggak`/`nggak`; tap buttons are the universal fallback |
| 4 | Visible "voice active" indicator in the 3D scene HUD | **Yes** — a `Voice active · …` pill is shown in the workstation HUD (top chrome) while listening/confirming/speaking, in addition to the in-panel indicators |

## Scope

- **In scope**: `EmployeeChatPanel` on `/employee/<employeeId>/workstation` only. Mic button in the composer; interim transcript rendered live into the input; silence/final → auto-send; optional voice confirm (toggle); optional spoken replies (toggle, TTS); language chip/select; "voice active" HUD pill in `EmployeeWorkstationView`.
- **Out of scope**: staff chat, meeting voice capture, Whisper/server STT, TTS voice selection, barge-in, wake words, push-to-talk streaming to the server. No new API routes — auto-send posts the same message shape to `/api/employee/chat`, so rate limits and isolation rules are unchanged.

## Design notes (as implemented)

- **Availability detection**: `(window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition`; on absence, the mic button renders disabled with an explainer ("Voice input needs Chrome or Edge"). Fail closed — never crash, never silently no-op on tap.
- **State machine**: `idle → listening → (interim|final) → confirm? → sending → speaking → idle`. Esc cancels listening (and keeps any interim text as a draft). Esc / toggle stops TTS. Esc during a confirm cancels the send (message stays in the box). The panel's Esc is captured before the workstation's Esc-to-close handler while voice is active.
- **Confirm-before-send**: when enabled, after the final transcript the panel enters a `confirming` state; TTS reads back a short confirmation and STT listens for a yes/no; anything else re-asks once, then falls back to tap buttons ("Yes, send" / "No, discard"). Over-length spoken transcripts (> 2,000 chars incl. any typed draft) are kept in the box with an error — never auto-sent.
- **TTS reply**: speaks the assistant's reply once it is received (employee chat is not streamed); `[[markers]]` are stripped again before read-aloud (already stripped server-side); capped at ~600 chars at a word boundary; cancelled on a new user turn, on Esc, on panel unmount, on closing the "Speak replies" toggle.
- **Language**: `lang` = override (`id-ID`/`en-US`) ?? `navigator.language`; affects STT only (TTS uses the default voice). Chip shows the active language while listening; the select offers Auto / English / Bahasa Indonesia. STT language also applies to the yes/no confirm listener.
- **Persistence**: the two toggles and the language override persist per browser in `localStorage` (`kirin.employee-chat.voice.v1`); failures are swallowed (private mode) and never block chat.
- **Security/privacy**: voice data never hits our servers; the STT result is just a chat message (existing validation, caps, rate limiter, and employee-principal checks apply). The `EMPLOYEE_VIEW_ENABLED` fail-closed contract is unchanged. No new secrets in `.env.example`.
- **Browsers**: Chrome/Edge; Safari-ish (webkitSpeechRecognition). Firefox shows the disabled-mic explainer. `getUserMedia` not needed (Web Speech API handles capture); HTTPS or localhost required — called out in README/guide.
- **Accessibility**: mic is a real button, `aria-pressed`, `aria-label`; `role="switch"` + `aria-checked` toggles; live regions announce listening/confirm/speaking/sent; the HUD pill is `role="status"`; keyboard can always fall back to typing.

## Implementation map

- `src/components/employee/voice.ts` — pure helpers: availability probe, STT lang resolution, confirm word lists (`parseConfirmAnswer`), speech caps/marker strip, prefs load/save, `VoicePhase` type.
- `src/components/employee/EmployeeChatPanel.tsx` — mic button, interim rendering, auto-send, confirm-before-send, TTS reply, Esc capture, language select, toggles, live region, `onVoicePhaseChange` prop.
- `src/components/employee/EmployeeWorkstationView.tsx` — `Voice active · …` HUD pill (top chrome) driven by `onVoicePhaseChange`.

## Verification

See `Voice-01`…`Voice-09` in `docs/change-requests/20261127T055917Z-employee-view-test-scenarios.md`. Voice-* scenarios are **manual, browser-driven** (Web Speech API does not exist outside a real browser), with curl + DB inspection where applicable — mirroring the `VIEW-*` manual scenarios.
