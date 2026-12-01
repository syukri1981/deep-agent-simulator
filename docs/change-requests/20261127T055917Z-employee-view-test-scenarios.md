# Test Scenarios — Employee View (`/employee`)

Version: 20261127T055917Z · Status: approved — issued against branch `arena/17afcb97-ratih` (Employee Voice Chat) · Supersedes: 20261126T095719Z-employee-view-test-scenarios.md · Type: CR verification artifact

- **Spec (scope, binding):** [`docs/prompts/20261126T091708Z-employee-view.md`](../prompts/20261126T091708Z-employee-view.md) — overlaid by [`docs/prompts/20261127T055916Z-employee-voice-chat.md`](../prompts/20261127T055916Z-employee-voice-chat.md) (voice revision, Employee Voice Chat)
- **Plan (how):** [`docs/change-requests/20261126T091708Z-cr-employee-view.md`](20261126T091708Z-cr-employee-view.md) — this document verifies it, phase by phase, plus the `Voice-*` section for the Employee Voice Chat CR
- **Implementation under test:** PR #3 (commits `837aa9f`…`e27bfc7`, merge `6ce2673`); Employee Voice Chat on `arena/17afcb97-ratih`
- **Naming/versioning:** [`docs/document-versioning.md`](../document-versioning.md) · **Process:** [`docs/agentic-change-request-workflow.md`](../agentic-change-request-workflow.md)

---

## 0. How to use this document

Every scenario below maps to a real change made by the Employee View CR. For each scenario: **preconditions → steps → expected result**. A scenario is *pass* only when the expected result is observed exactly; "fails closed" means a refusal, never a 500 and never data.

Test IDs are grouped by area:

| Range | Area | Plan phase |
| --- | --- | --- |
| `MIG-*` | Schema + migration | Phase 1 |
| `FLAG-*` | `EMPLOYEE_VIEW_ENABLED` fail-closed behaviour | Phase 3 / 6 |
| `WSID-*` | Workspace id (`getWorkspaceId`) | Phase 2 / 5 |
| `REG-*` | Employee registration (admin) | Phase 2 / 5 |
| `GATE-*` | Sign-in gate | Phase 2 / 3 |
| `SES-*` | Employee sessions, TTL, revocation | Phase 2 |
| `PWD-*` | Forced first password change | Phase 3 |
| `VIEW-*` | Workstation page + 3D scene | Phase 4 |
| `CHAT-*` | Employee chat API + memory + tasks block | Phase 2 / 3 / 4 |
| `ISO-*` | Employee ↔ staff isolation | Phase 2 / 3 |
| `ADM-*` | Admin surfaces (`/account`, `/agents`) | Phase 5 |
| `EVT-*` | `employee_account_events` audit trail | Phase 2 / 5 |
| `TLM-*` | `ai_calls` telemetry (`employee_chat`) | Phase 2 |
| `DOCS-*` | Docs, env reference, guide, versioning | Phase 6 |
| `Voice-*` | Employee chat voice turns (STT/TTS/confirm) | Employee Voice Chat |
| `REG-*` regression | Staff-side regression | Phase 6 |
| `RB-*` | Rollback drill | Phase 6 |

**Environment matrix.** Unless a scenario pins otherwise, run each scenario in these configurations:

| Config | Purpose |
| --- | --- |
| `FLAG=off` — `EMPLOYEE_VIEW_ENABLED` unset or `0` | Fail-closed contract |
| `FLAG=on` — `EMPLOYEE_VIEW_ENABLED=1` | Happy path + guards |
| `FLAG=on, TTL=1` — `EMPLOYEE_SESSION_TTL_DAYS=1` | TTL honored |
| `FLAG=on, TTL=invalid` — `=0`, `=31`, `=abc`, empty | Fallback to 7d |

**Test doubles & fixtures.**

- Scratch database per run: `DATABASE_URL=file:/tmp/ts-emp-<run>.db` — never a real workspace.
- A registered employee with a **known** initial password (see `FIX-1`).
- DB inspection helper for assertions that matter (session expiry, event rows, `ai_calls` rows). With the `tests/` harness absent, use the repo's module loader, e.g.:

  ```bash
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --conditions=react-server \
    --loader ./scripts/radof-mcp-loader.mjs scratch-check.mts
  ```

- Provider keys are **absent** by default (local-assistant path). Exactly one scenario (`CHAT-07`) requires a real `OPENAI_API_KEY` (or the provider you use) set on the **scratch** server only.
- Redirect assertions: employee pages throw `redirect()` inside a streamed response, so HTTP clients see **HTTP 200 + `<meta http-equiv="refresh" content="1;url=…">` + a hidden `NEXT_REDIRECT` marker**. Assert on the marker/URL, or follow meta refresh; a bare `curl -I` showing 200 is expected and not a failure.
- WebGL scenarios are **manual** (browser). Voice scenarios (`Voice-*`) are likewise **manual** — the Web Speech API only exists in a real browser. Everything else is curl + DB inspection.
- Voice scenarios require Chrome or Edge (Safari-ish is accepted where noted) over HTTPS or localhost; Firefox is expected to show the disabled-mic explainer. Run them on a workstation with a working microphone, and record the browser + version in the execution record.

**Fixtures.**

- **FIX-1** — Flag `on`; one unretired `employee`-tier bot `Pixel #<n>`; employee account created via the `/agents` card (never hand-seeded) with full name `Smoke Test Employee`, password noted from the one-time banner: `EMP_INITIAL_PW`. `employee_id` recorded as `EMP_ID` (uuid v4, lowercase).
- **FIX-2** — A scratch chat thread for FIX-1 (one POST as the employee).
- **FIX-3** — A bot bound to a **second** employee (to prove cross-employee refusal), and a bot bound to a **deactivated** employee.
- **FIX-4** — A task in `todo`/`in_progress` assigned to FIX-1's bot, plus one assigned to a *different* bot, plus one with status `done` for FIX-1's bot.
- **FIX-5** — A staff-owned `chat_sessions` row whose `session_id` is a valid `emp-<uuid>` in the employee namespace (simulates namespace squatting / migration edge).

**Common preconditions for "signed-in" scenarios:** employee signed in at `/employee`; cookie `radof-employee-session=<opaque43>` stored by the browser (or passed with `curl -H "Cookie: …"`).

---

## 1. Phase 1 — Schema + migration (`MIG-*`)

### MIG-01 — Clean scratch migrate succeeds
**Pre:** empty scratch DB. **Steps:** `DATABASE_URL=file:/tmp/ts-mig1.db npm run db:migrate`. **Expected:** exits 0; `employee_accounts`, `employee_sessions`, `employee_account_events` exist; `chat_sessions.employee_account_id` column exists (FK, nullable, `on delete set null`); indexes `employee_accounts_employee_id_unique`-style uniques (unique `lower(employee_id)`, unique `agent_id`), `employee_sessions_account_idx`, `employee_events_account_idx`, `chat_session_employee_idx` exist.

### MIG-02 — Migration is additive-only
**Steps:** inspect `drizzle/20261126092557_employee_view/migration.sql`. **Expected:** only `CREATE TABLE` for the three new tables + `ALTER TABLE chat_sessions ADD employee_account_id` (+ index); **no** `DROP`, no `UPDATE`, no `NOT NULL` added to existing tables, no constraint changes on existing tables. Seed data untouched.

### MIG-03 — Re-migrate / existing DB roll-forward
**Pre:** scratch DB migrated at the parent commit (`40274fd`), seeded. **Steps:** apply the PR #3 migration. **Expected:** exits 0; existing rows untouched; new nullable column present; downgrade not supported but roll-forward safe.

### MIG-04 — Schema matches `src/db/schema.ts`
**Steps:** `npm run db:generate` on a pristine checkout of the merge. **Expected:** "No schema changes, nothing to migrate" (snapshot in sync).

### MIG-05 — Cascade / set-null semantics
**Pre:** FIX-1 + FIX-3. **Steps:** (a) delete the FIX-3 *bot* row in a throwaway copy → account cascade-deletes with it (or action refused elsewhere — see ADM-09); (b) delete an `employee_accounts` row in a throwaway copy → its `chat_sessions.employee_account_id` becomes `NULL`, messages remain. **Expected:** (a) account gone (FK cascade), (b) sessions/messages preserved, `employee_account_id` nulled. **Note:** (a) is belt-and-braces; ADM-09 already refuses the delete while an employee is active.

---

## 2. Phase 3/6 — Flag fail-closed (`FLAG-*`)

### FLAG-01 — Flag off: gate page inert
**Pre:** `FLAG=off`. **Steps:** `GET /employee`. **Expected:** 200; body contains `Employee view is not enabled`; **no** form fields (no workspace/employee/password inputs); no data fetched (no employee/account queries).

### FLAG-02 — Flag off: workstation inert even with a valid cookie
**Pre:** `FLAG=off`; valid FIX-1 session cookie (issued while flag was on). **Steps:** `GET /employee/<EMP_ID>/workstation`. **Expected:** `Employee view is not enabled` page; **never** the workstation; no data leak.

### FLAG-03 — Flag off: password page inert
**Steps:** `GET /employee/<EMP_ID>/password` with valid cookie. **Expected:** disabled notice; password cannot be changed.

### FLAG-04 — Flag off: sign-in action refuses
**Steps:** POST the gate action with correct credentials. **Expected:** refusal with the disabled message (`EMPLOYEE_VIEW_DISABLED_MESSAGE`); no session created; no scrypt beyond the flag check (fail fast).

### FLAG-05 — Flag off: employee API 404
**Steps:** `GET/POST /api/employee/chat` with valid cookie. **Expected:** `404 {"error":"Not found."}` in both cases.

### FLAG-06 — Flag off: staff app unaffected
**Steps:** `/login`, `/` (staff shell), `/agents`, `/api/health`. **Expected:** behave exactly as before the CR; only the employee routes know about the flag.

### FLAG-07 — Flag value parsing
**Pre:** `FLAG=1` only enables; `=true`, `=yes`, `=ON` do **not**. **Steps:** set each; restart; `GET /employee`. **Expected:** only `1` shows the gate; all others show the disabled notice.

---

## 3. Phase 2/5 — Workspace id (`WSID-*`)

### WSID-01 — Created once, then stable
**Pre:** scratch DB, flag on. **Steps:** hit any employee/admin surface twice (or `getWorkspaceId()` twice). **Expected:** first call creates `assistant_settings[workspace_id]`; subsequent calls return the same value; format `^RWS-[A-Z2-7]{8}$`.

### WSID-02 — Format & charset
**Steps:** read the stored value. **Expected:** exactly `RWS-` + 8 chars from `A–Z2–7` (RFC4648 base32 alphabet); uppercase; never derived from secrets.

### WSID-03 — Shown on `/account` (staff, signed-in)
**Steps:** staff sign-in → `/account`. **Expected:** "Employee workspace" section shows the same id, a copy button (copies to clipboard), active/total employee counts, and a link to `/agents`.

### WSID-04 — Workspace id is not a secret
**Steps:** possess the workspace id **without** credentials; attempt sign-in with a wrong password and with a wrong employee id. **Expected:** identical refusal; workspace-id knowledge grants nothing (documented non-secret on `.env.example`, README, `/account` copy).

### WSID-05 — Reset semantics (create-if-absent only)
**Steps:** delete the `assistant_settings[workspace_id]` row in a throwaway copy; reload. **Expected:** a **new** id is minted once and stored; no rotation of issued sessions (rotation is out of scope; sessions are not tied to the id).

---

## 4. Phase 2/5 — Registration (`REG-*`)

### REG-01 — Happy path (owner-CEO)
**Pre:** FIX-1 setup. **Steps:** as owner-CEO on `/agents`, open an unbound bot's **Employee access** card → Register with name, gender, department, title → submit. **Expected:** success banner with **employee id** (uuid v4, lowercase, regex `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`) and **one-time initial password** (`XXXX-XXXX-XXXX` shape); card flips to the bound state; banner is the only place the password appears.

### REG-02 — Password stored as scrypt only
**Steps:** inspect `employee_accounts` row. **Expected:** `password_hash` = 128 hex chars, `password_salt` = 32 hex chars; **no** plaintext anywhere (`grep` the DB dump for the initial password finds nothing); `must_change_password = 1`; `is_active = 1`; `created_by_id` = owner-CEO bot id.

### REG-03 — Employee id never editable / unique
**Steps:** attempt two registrations; inspect ids. **Expected:** distinct ids; unique index on `lower(employee_id)`; no UI field edits them; column has no update path in any action.

### REG-04 — One-time display discipline
**Steps:** register; navigate away; return to `/agents`. **Expected:** password is gone from the UI (component state only, no refetch, not in `localStorage`, not in server-rendered HTML on reload); only reset can re-mint one.

### REG-05 — Unbound bot required (1:1)
**Steps:** register FIX-1 against bot B; attempt to register a second employee against the same bot. **Expected:** refusal naming the bot as already bound.

### REG-06 — Retired bot refused
**Pre:** retire bot B (no bound employee). **Steps:** attempt registration. **Expected:** refusal ("retired … cannot be assigned").

### REG-07 — Owner-CEO only (fail closed)
**Pre:** three sessions: (a) owner-CEO, (b) staff without owner-CEO link, (c) demo mode (`AUTH_DISABLED=1`). **Steps:** each attempts registration via the card. **Expected:** (a) succeeds; (b) card renders **read-only** with "Only the linked owner-CEO may issue or manage employee credentials." and the server action returns the refusal even if invoked directly; (c) inputs disabled; action refuses.

### REG-08 — Input validation
**Steps:** name `<2 chars`, `>120 chars`, embedded control characters (`\n`, `\x00`); invalid gender; overlong department/title. **Expected:** each rejected with a specific message; nothing persisted; events not written.

### REG-09 — Event written
**Steps:** after REG-01, inspect `employee_account_events`. **Expected:** one row: `actor='ceo'`, `action='registered'`, `detail` names the bot and CEO, **no credential material**; `created_at` ≈ now.

### REG-10 — Reset password (one-time, sessions revoked)
**Pre:** FIX-1 signed in (FIX-2). **Steps:** owner-CEO → card → **Reset password** → confirm dialog → observe new one-time password. **Expected:** new `XXXX-XXXX-XXXX` shown once; `must_change_password = 1`; **all** live FIX-1 sessions revoked in the same transaction (`employee_sessions.revoked_at` set); old cookie now 401s; event `password_reset` appended; new password signs in.

### REG-11 — Deactivate / reactivate
**Pre:** FIX-1 signed in. **Steps:** Deactivate → confirm → try the cookie; then Reactivate → sign in again. **Expected:** deactivate sets `is_active = 0` and revokes all live sessions atomically (same transaction); cookie immediately refused (`/employee` redirect / API 401); sign-in refused while deactivated; event `deactivated`; after reactivate (`is_active = 1`, event `reactivated`), fresh sign-in works — old sessions stay revoked.

### REG-12 — Initial password shown exactly once per mint
**Steps:** compare REG-01 banner vs REG-10 banner. **Expected:** different passwords; neither is retrievable later; both force `mustChangePassword` on next sign-in.

---

## 5. Phase 2/3 — Sign-in gate (`GATE-*`)

### GATE-01 — Happy path, first sign-in
**Steps:** `/employee` → enter workspace id, FIX-1 employee id, `EMP_INITIAL_PW`. **Expected:** session cookie set (`radof-employee-session`; `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production, `expires` = now + TTL); redirect to `/employee/<EMP_ID>/password` (mustChangePassword path); gate fields cleared; event `signed_in` appended; `last_sign_in_at` updated.

### GATE-02 — Identical refusal for every mismatch
**Pre:** FIX-1. **Steps:** try, in any combination: wrong workspace id, wrong employee id (valid-shape uuid), wrong password, empty fields, malformed uuid. **Expected:** byte-identical refusal copy — `Those credentials do not match this workspace.` — HTTP 200 re-render (or the stated uniform error), no hint which field failed; always exactly one scrypt verification performed (no short-circuit before hashing); events not written.

### GATE-03 — Non-uuid / wrong-case employee id refused uniformly
**Steps:** submit uppercase uuid, uuid-with-spaces, `emp-<uuid>`, 35/37-char strings, uuid v1/v3/v5 shapes. **Expected:** same refusal as GATE-02 (lookup never happens or fails uniformly); workspace never reveals id shape errors.

### GATE-04 — Workspace id comparison is constant-time & case-normalized
**Steps:** submit lowercase workspace id. **Expected:** accepted (input uppercased server-side before compare); timing not observably different for prefix-matching ids (code uses `constantTimeTextEqual`).

### GATE-05 — Rate limit: 12 attempts / 15 min / IP
**Steps:** from one IP, submit 12 wrong credential sets, then a correct one. **Expected:** attempts 1–12 → refusal; 13th (even correct) → refusal while within the 15-minute window; bucket map is bounded (buckets evicted); after a fresh window, correct sign-in works.

### GATE-06 — Deactivated account refused at sign-in
**Pre:** FIX-3 (deactivated). **Steps:** correct credentials for FIX-3's pair. **Expected:** identical refusal; no session created.

### GATE-07 — Linked bot retired ⇒ sign-in refused
**Pre:** bot linked to FIX-1 gets retired forcibly in a throwaway copy (bypassing ADM-09, simulating operator drift). **Steps:** sign in as FIX-1. **Expected:** identical refusal (account valid but bot unusable).

### GATE-08 — Session cookie attributes
**Steps:** browser devtools → cookie. **Expected:** name `radof-employee-session`; value `^[A-Za-z0-9_-]{43}$`; `HttpOnly`; `SameSite=Lax`; `Path=/`; `Secure` iff production; `Expires` ≈ creation + `EMPLOYEE_SESSION_TTL_DAYS` days.

### GATE-09 — Sign-out revokes and clears
**Pre:** signed in. **Steps:** Sign out (workstation chrome) → back. **Expected:** `radof-employee-session` revoked (`revoked_at` set for that row only) and cleared browser-side; `/employee` shows gate; other employee sessions of the same account (another browser) remain valid — sign-out is per-session.

### GATE-10 — Sign-in page lists nothing sensitive
**Steps:** view source of `/employee` (flag on). **Expected:** no employee ids, no hashes, no workspace secrets; only the generic sign-in copy and form.

---

## 6. Phase 2 — Sessions, TTL, revocation (`SES-*`)

### SES-01 — TTL default is 7 days
**Pre:** `EMPLOYEE_SESSION_TTL_DAYS` unset. **Steps:** sign in; read the session row (`expires_at − created_at`). **Expected:** ≈ 604 800 000 ms (7 days).

### SES-02 — `EMPLOYEE_SESSION_TTL_DAYS=1` honored
**Pre:** `TTL=1`, restart. **Steps:** sign in; read row. **Expected:** ≈ 86 400 000 ms.

### SES-03 — Invalid TTLs fall back to 7
**Pre:** for each of `=0`, `=31`, `=abc`, `=1.5`, `=-1`, empty, `= 7` (space): restart; sign in. **Expected:** expiry ≈ 7 days every time.

### SES-04 — TTL applied at creation, not retroactively
**Pre:** issue a session with `TTL=30`. **Steps:** restart with `TTL=1`. **Expected:** the existing session row keeps its original `expires_at`; only newly created sessions use 1 day.

### SES-05 — Expiry enforced at read
**Pre:** session with `expires_at` in the past (hand-set in a throwaway copy, or `TTL=1` + clock skew simulation). **Steps:** any authenticated request. **Expected:** treated as signed-out → redirect/401; row remains for audit.

### SES-06 — Live re-read (no cached authz)
**Pre:** signed in. **Steps:** in throwaway copy set `is_active = 0` (or `revoked_at = now`) mid-session; retry. **Expected:** immediate refusal — the next request re-reads the account/session from SQLite.

### SES-07 — Tampered/garbage cookie shapes
**Steps:** send `radof-employee-session=` with (a) empty, (b) 42/44 chars, (c) illegal chars (`+`, `/`, `=`), (d) valid shape but unknown. **Expected:** all treated as anonymous; no oracle difference; no DB error.

### SES-08 — Cookie of a revoked-then-reset session never works again
**Pre:** FIX-1 signed in twice (two browsers) → reset password. **Steps:** both browsers act. **Expected:** both refused; neither session revived by reactivation.

### SES-09 — `employee_sessions` independent of `auth_sessions`
**Steps:** inspect both tables after the flows above. **Expected:** staff sessions untouched by employee revocation; employee sessions untouched by staff sign-out; no shared rows; UA hash stored (`user_agent_hash` 64 hex), never the raw UA.

### SES-10 — Revoke-all on deactivate is atomic
**Pre:** FIX-1 with 2 live sessions. **Steps:** Deactivate; immediately read rows. **Expected:** both have `revoked_at` set in one transaction with the `is_active=0` update; no intermediate state where account is inactive but sessions live.

---

## 7. Phase 3 — Forced password change (`PWD-*`)

### PWD-01 — First sign-in forces change; workstation/chat blocked before it
**Pre:** FIX-1 (`must_change_password = 1`), fresh session. **Steps:** try `/employee/<EMP_ID>/workstation`, `GET/POST /api/employee/chat`, `GET /employee/<EMP_ID>/password`. **Expected:** workstation redirects to `/password`; chat POST → `403 {"error":"Set your permanent password first."}` (GET also gated at session level on flag on); password page renders (`Set your permanent password`).

### PWD-02 — Change succeeds; gate opens
**Steps:** enter current password + new password (≥12 chars, different from current) twice. **Expected:** `must_change_password = 0`; redirect to `/employee/<EMP_ID>/workstation`; event `password_changed`; new password signs in; old password fails the same refusal.

### PWD-03 — New password too short
**Steps:** new password `<12` chars. **Expected:** refusal `Use a password of at least 12 characters.`; nothing changes; `must_change_password` still 1.

### PWD-04 — Confirmation mismatch
**Steps:** new ≠ confirm. **Expected:** refusal `The two new passwords do not match.`

### PWD-05 — Same as current password
**Steps:** new == current. **Expected:** refusal `Pick a new password that is different from your current one.`

### PWD-06 — Wrong current password
**Steps:** change form with a wrong "current". **Expected:** refusal `Your current password is not correct.`; scrypt still runs; no state change.

### PWD-07 — Password change also reachable after a CEO reset
**Pre:** REG-10 performed; employee signs in with the new one-time password. **Expected:** lands on `/password`; chat/workstation blocked until changed; PWD-02 flow then applies.

### PWD-08 — `mustChangePassword` cannot be cleared out of band
**Steps:** review every write path to the column. **Expected:** only `employeePasswordChangeAction` sets it false (and CEO reset sets it true); no admin UI checkbox clears it.

---

## 8. Phase 4 — Workstation page + 3D scene (`VIEW-*`)

### VIEW-01 — URL ⇔ principal enforced
**Pre:** signed in as FIX-1. **Steps:** visit (a) `/employee/<EMP_ID>/workstation` (own), (b) another valid uuid's workstation path, (c) `/employee/not-a-uuid/workstation`. **Expected:** (a) renders; (b) and (c) redirect to `/employee` (meta refresh + `NEXT_REDIRECT` marker); never a 404 leak; never another employee's data.

### VIEW-02 — Renders the reduced projection only
**Steps:** view page source / RSC payload. **Expected:** contains employee name/title/department, workspace label (`RWS-…`), bot name/title/room/deskIndex, layout JSON (with the desk override), bot DTO fields — and **no** model id/label, persona, skills, finance data, other agents, projects, or `ai_calls` data. (Field ceiling = `TourAgentDTO`.)

### VIEW-03 — 3D scene mounts (manual, browser)
**Steps:** load workstation; observe canvas. **Expected:** office renders with exactly one bot (the assigned one) visible in the employee's area; employee's voxel avatar at the desk facing the monitor; camera behind/above shoulder (~1.9 m high, ~2.3–2.4 m back); desk centred in view; no staff HUD, no navigation rail.

### VIEW-04 — Camera bounds (manual)
**Steps:** drag/scroll in the scene. **Expected:** distance clamps ≈ 1.2–5.5 m; polar clamp ≈ 0.4–1.35 rad; azimuth limited to ±~1.25 rad around the desk's back; panning disabled; "Reset view" (if exposed) returns to the workstation framing.

### VIEW-05 — Bot placement beside the desk (manual)
**Steps:** inspect the bot's position relative to the desk. **Expected:** bot stands at the adjacent standing spot (within ~1.2 m of the desk) or the deterministic offset (−90° rotation, 0.9 m); faces the employee/desk; never inside the desk geometry.

### VIEW-06 — Only the assigned bot is pickable (manual)
**Steps:** click the bot; click walls/other props; click empty space. **Expected:** bot click opens the chat panel; other clicks do nothing; selection ring only ever appears on the assigned bot.

### VIEW-07 — Chat panel behaviour (manual)
**Steps:** click bot → panel opens; type a message → Enter; close with Esc/✕/backdrop; reload. **Expected:** panel slides in per design; Enter-to-send; plain text bubbles; no links to `/`, `/agents`, `/chats`; `localStorage` key `radof.employee-chat.v1` holds the `emp-<uuid>` id; reload resumes the same thread; Esc closes.

### VIEW-08 — XSS resistance in panel and overlays
**Pre:** set the employee's full name (via re-register) to `<img src=x onerror=…>`-style payload… **(Do this only on a scratch workspace.)** **Steps:** load workstation; post the same payload in chat. **Expected:** inert text everywhere (React escaping); no script execution; attribute injection impossible via the name field (control chars already rejected server-side).

### VIEW-09 — WebGL failure fallback (manual)
**Steps:** disable WebGL (or emulate GPU blocklist). **Expected:** the same graceful fallback card pattern as the staff office; no crash; chrome (sign-out, workspace label) still usable.

### VIEW-10 — Reduced motion (manual)
**Steps:** emulate `prefers-reduced-motion: reduce`; load and reset view. **Expected:** camera easing/flight skipped; scene still fully usable (jump cuts).

### VIEW-11 — Sign-out control
**Steps:** click Sign out in the workstation chrome. **Expected:** server action revokes the session, clears the cookie, lands on `/employee`; employee-only chrome never shows staff navigation.

### VIEW-12 — Workstation blocked until password changed
**Pre:** FIX-1 fresh (`must_change_password = 1`). **Steps:** navigate directly to workstation URL. **Expected:** redirect to `/password` (verified as part of PWD-01; re-check with a warm cache).

---

## 9. Phase 2/3/4 — Employee chat (`CHAT-*`)

### CHAT-01 — GET creates and returns a bound thread
**Pre:** signed in; fresh `emp-<uuid>` session id. **Steps:** `GET /api/employee/chat?sessionId=emp-<uuid>`. **Expected:** `200 {"messages":[]}`; a `chat_sessions` row created with `employee_account_id = FIX-1.id`, `owner_id = NULL`, `agent_id` = FIX-1's bot; title defaults server-side.

### CHAT-02 — POST round trip (no provider keys)
**Pre:** no AI keys in scratch env. **Steps:** POST `{"sessionId":"emp-<uuid>","message":"Summarize my open tasks"}`. **Expected:** `200`; two messages persisted (user + assistant); assistant `source = "local"`, `sourceLabel = "Local assistant"`; response includes a `notice` naming the missing key; reply text grounded in recorded facts; `ai_calls` gains one row `workflow = 'employee_chat'` (via `recordNoKeyAiCall`).

### CHAT-03 — POST round trip (provider key, manual/scratch)
**Pre:** `OPENAI_API_KEY` set on the **scratch** server only. **Steps:** same POST. **Expected:** assistant `source = "model"`, `sourceLabel` = model label; one `ai_calls` row `workflow = 'employee_chat'`; headers redacted in the telemetry row; no prompt body beyond the approved capture policy.

### CHAT-04 — Markers stripped from output
**Pre:** message that induces `[[…]]` output (e.g. scrum-like prompting), or unit-level check of the strip. **Steps:** send; inspect bubble + stored row. **Expected:** no `[[…]]` fragments anywhere; no double blank walls of whitespace.

### CHAT-05 — Read-only own-tasks block in the system prompt
**Pre:** FIX-4 (task A: FIX-1's bot, `todo`; task B: FIX-1's bot, `in_progress`; task C: FIX-1's bot, `done`; task D: *other* bot, `todo`). **Steps:** ask "What are my open tasks?"; then inspect the prompt components row (or DB `ai_calls` promptComponents / prompt inspection on scratch). **Expected:** block lists **A and B only** — C excluded (status), D excluded (assignee ≠ linked bot); `updated_at DESC`; ≤ 10 rows; only `title`, `status`, `points`, project code; labelled READ-ONLY; no descriptions; never another bot's assignments; the model cannot *change* tasks (any such request gets the "a workspace operator or manager must do it" answer).

### CHAT-06 — Session binding: staff thread in the `emp-` namespace refused
**Pre:** FIX-5. **Steps:** `GET /api/employee/chat?sessionId=<FIX-5 id>`. **Expected:** `404 {"error":"That conversation does not exist."}`; the staff thread is neither read nor adopted; staff `/chats` still lists it normally.

### CHAT-07 — Cross-employee refusal
**Pre:** two employees with threads. **Steps:** FIX-1's cookie, FIX-2-employee's thread sessionId. **Expected:** `404` (binding mismatch: `employee_account_id ≠ caller account`); nothing leaked; refusal identical to CHAT-06.

### CHAT-08 — Session id shape validation
**Steps:** GET/POST with `sessionId` = (a) staff-format id, (b) `emp-` + non-uuid, (c) `emp-` + uuid-v5 shape ok? — accepted (pattern only asserts uuid shape), (d) empty. **Expected:** (a) 400 `Invalid request.`; (b) 400; (c) 200/201 (created & bound); (d) 400.

### CHAT-09 — Rate limit 20/min/session
**Steps:** fire 21 POSTs in <60 s from one `emp-<uuid>`. **Expected:** first 20 processed; 21st → `429`; limiter is per session id; other sessions unaffected.

### CHAT-10 — Body & field limits
**Steps:** (a) body > 16 384 bytes; (b) invalid JSON; (c) `message` empty/whitespace; (d) `message` = 2 001 chars; (e) `sessionId` missing. **Expected:** (a) 413; (b) 400; (c) 400 `Type a question first.`; (d) 400 naming the 2 000 cap; (e) 400.

### CHAT-11 — Memory isolation per (account, bot)
**Steps:** converse in FIX-1's thread; ask something only answerable from the memory window (e.g. "what did I ask first?"). **Expected:** coherent recall inside the window; no bleed from staff threads or other bots; rolling memory row keyed to this session only.

### CHAT-12 — Employee threads invisible to staff `/chats`
**Pre:** FIX-2. **Steps:** staff `/chats` and any staff chat listing. **Expected:** FIX-2 thread absent (`owner_id` is NULL); thread discoverable only via the employee's own session; `/chats` audit shows normal staff threads only.

### CHAT-13 — `employee_chat` telemetry attribution
**Steps:** CHAT-02/03 executed; query `ai_calls`. **Expected:** one row per attempt; `workflow = 'employee_chat'`; `actor_id` = the bot's id; `actor_name` = bot name; header capture redacted to the allowlist; prompt component counters present (systemChars/contextChars/historyChars/userTurnChars/totalChars).

### CHAT-14 — `/ai-calls` console handles the new workflow
**Steps:** staff → `/ai-calls`; filter workflow = `employee_chat`. **Expected:** rows listed; tone chip renders (added to `WORKFLOW_TONE`); filter does not 500; counts update.

### CHAT-15 — Chat cannot reach tools / staff actions
**Steps:** ask the employee chat to call a tool, list `/tools`, approve something, or link to a staff page. **Expected:** no tool loop exists in the route; no deep links are emitted; any such phrasing answered as plain text; `/api/employee/chat` imports no tool-harness modules (code review sign-off).

---

## 10. Phase 2/3 — Employee ↔ staff isolation (`ISO-*`)

### ISO-01 — Employee cookie on staff routes → refused
**Steps:** with FIX-1's employee cookie (no staff cookie): `/`, `/dashboard`, `/agents`, `/account`, `/chats`, `/management`, `/finance`, `/tool-approvals`, `/api/chat` (POST), `/api/tools`, `/api/meetings` (POST), `/api/scrum`. **Expected:** every one redirects to `/login` (pages) or `401/403` (APIs) — identical to being unauthenticated; zero employee-specific leakage.

### ISO-02 — Staff cookie on employee routes → refused as employee
**Steps:** with a staff cookie (no employee cookie): `/api/employee/chat` GET/POST; `POST` gate with empty fields. **Expected:** 401 from the API ("Sign in to the employee view."); employee pages redirect to the gate; staff principal is not honoured there.

### ISO-03 — Both cookies present — principals stay separate
**Steps:** carry both cookies. **Expected:** staff routes behave as staff; employee routes behave as employee; neither cookie widens the other; sign-out on one side leaves the other intact.

### ISO-04 — Employee cookie cannot satisfy `requireStaffAccess`
**Steps:** server-action invocation attempts (or code audit). **Expected:** staff actions import only staff guards; nothing reads `radof-employee-session` outside `lib/employee/*`; grep confirms.

### ISO-05 — CSRF posture
**Steps:** cross-origin POST to `/api/employee/chat` and to the gate action. **Expected:** cookie is `SameSite=Lax` (not sent cross-site on POST); JSON content-type enforced by the route; action endpoints refuse cross-site form posts per Next's defaults; no employee action accepts GET as a mutation.

### ISO-06 — Header hygiene on employee routes
**Steps:** inspect responses. **Expected:** `X-Powered-By` present (Next default) but no stack traces; errors are generic JSON; security headers as elsewhere in the app; no `Set-Cookie` leaks on redirects beyond the employee cookie.

---

## 11. Phase 5 — Admin surfaces (`ADM-*`)

### ADM-01 — `/account` Employee workspace card
**Pre:** staff owner-CEO. **Steps:** `/account` → card. **Expected:** workspace id displayed (`RWS-…`) with working Copy button; counts: active vs total employees; link to `/agents`; absent entirely when flag off; hidden in demo mode? — **no**: in demo mode it renders disabled with the demo notice (fail closed), exactly like the agents card API refuses.

### ADM-02 — `/agents` card: unbound bot
**Steps:** open a fresh bot's editor → Employee access card. **Expected:** "Unassigned" chip; registration form (full name required, gender neutral/female/male, department, title); submit disabled until name ≥ 2 chars; one-time credentials panel with copy buttons; 1:1 explainer text.

### ADM-03 — `/agents` card: bound bot (active)
**Pre:** FIX-1. **Steps:** open the card. **Expected:** Active chip; full name + title/department; masked employee id with Copy; `N live sessions`; `Password change pending` chip iff `must_change_password`; last sign-in (or "Never signed in"); Reset / Deactivate buttons; no re-registration path.

### ADM-04 — `/agents` card: bound bot (deactivated)
**Pre:** FIX-3. **Expected:** Deactivated chip; same summary; **Reactivate** button; sign-in refused while deactivated (GATE-06).

### ADM-05 — Reset flow from the card (confirm + once)
**Steps:** Reset password → confirm. **Expected:** `window.confirm` first; new one-time password banner; sessions revoked (SES-10 style); event `password_reset`; banner disappears on next action; never re-shown.

### ADM-06 — Deactivate flow from the card
**Steps:** Deactivate → confirm. **Expected:** confirm dialog names the employee; sessions revoked atomically; event `deactivated`; UI flips to Deactivated; all live sessions of that account die instantly (SES-06).

### ADM-07 — Demo mode (`AUTH_DISABLED=1`) fail closed
**Steps:** demo workspace; open `/agents` card and `/account` card. **Expected:** card inputs disabled; note that employee registration is unavailable; actions refuse server-side (no CEO identity); account page card shows the disabled state or omits management controls; nothing writable.

### ADM-08 — Non-owner-CEO staff fail closed
**Pre:** staff session without the owner-CEO link. **Steps:** open card; attempt reset/deactivate via direct action call. **Expected:** read-only rendering; server actions return the owner-CEO refusal; nothing changes; no oracle about who is CEO beyond the existing staff chrome.

### ADM-09 — Bound-active bot cannot be removed from roster
**Pre:** FIX-1 active. **Steps:** owner-CEO → remove/retire that bot. **Expected:** refusal naming the employee ("…Deactivate the employee account…before removing the bot."); roster unchanged; event not written (no attempt at deletion); after deactivation, removal proceeds (deactivated rows no longer block).

### ADM-10 — Card state survives reload; credentials never reload-visible
**Steps:** register → reload `/agents`. **Expected:** bound view; banner gone; employee id copy still available; password unrecoverable (only hash at rest).

### ADM-11 — Events visible/auditable
**Steps:** after REG/RESET/DEACT sequence, query `employee_account_events`. **Expected:** rows `registered`, `password_reset`, `deactivated`/`reactivated`, `signed_in`, `password_changed` — actors `ceo|employee`; details short human sentences; zero credential material (`grep -i` the detail column for the known initial password finds nothing).

---

## 12. Phase 2/5 — Events & audit (`EVT-*`)

### EVT-01 — Event coverage per action
**Steps:** drive each flow once. **Expected:** `registered` (actor `ceo`), `signed_in` (`employee`), `password_changed` (`employee`), `password_reset` (`ceo`), `deactivated` (`ceo`), `reactivated` (`ceo`) — all six actions representable; `system` reserved (unused by current code paths — assert absence or document).

### EVT-02 — Append-only
**Steps:** code audit + DB write check. **Expected:** no UPDATE/DELETE against `employee_account_events` anywhere; corrections are new rows; index `(employee_account_id, created_at)` present for per-account history.

### EVT-03 — Cascade hygiene
**Steps:** throwaway copy: delete an employee account (never done in prod flows). **Expected:** its events cascade-delete with the account (FK `onDelete: cascade`) — acceptable because account deletion is itself a break-glass action; in all normal flows events are retained.

### EVT-04 — Actor attribution correctness
**Steps:** compare each event's actor against the driving principal. **Expected:** employee-driven (sign-in, change) → `employee`; CEO console actions → `ceo`; never misattributed.

---

## 13. Phase 2 — Telemetry (`TLM-*`)

### TLM-01 — Workflow union extended
**Steps:** `grep -r "employee_chat" src/lib/ai-call-format.ts src/components/ai-calls/AiCallsConsole.tsx` (+ any union/`Record` sites). **Expected:** `employee_chat` present in `AI_CALL_WORKFLOWS`, the label map, and `WORKFLOW_TONE`; typecheck enforces completeness (missing = compile error).

### TLM-02 — `ai_calls` row on keyless attempt
**Steps:** CHAT-02; inspect `ai_calls`. **Expected:** row with `workflow='employee_chat'`, `provider`/`model_id` of the bot's assigned model, `actor_id` = bot id, status/error category per `recordNoKeyAiCall` semantics; **no** prompt body captured by default.

### TLM-03 — `ai_calls` row on keyed attempt
**Steps:** CHAT-03; inspect row. **Expected:** full telemetry (usage if reported), redacted headers (allowlist), prompt component counters, `workflow='employee_chat'`.

### TLM-04 — Console surfacing
**Steps:** `/ai-calls`. **Expected:** filter + rows + tone for `employee_chat`; CSV export includes them; no 500s.

---

## 14. Phase 6 — Docs, versioning, config (`DOCS-*`)

### DOCS-01 — `.env.example` block
**Steps:** read the file. **Expected:** `EMPLOYEE_VIEW_ENABLED=0` documented default-off with the fail-closed explanation; `EMPLOYEE_SESSION_TTL_DAYS=7` documented (integer 1–30, unset/invalid → 7); style mirrors `TOOL_HARNESS_ENABLED` block; no other new secrets introduced.

### DOCS-02 — README truthfulness
**Steps:** compare README claims vs reality at `main` @ merge. **Expected:** feature-map row for Employee view; public-route table lists `/employee` + `/api/employee/*`; security-model table lists employee sessions; counts updated (27 migration folders; 26 pages; 15 API routes); verification section carries this branch's evidence; employee-view setup section links the spec/plan.

### DOCS-03 — In-app guide section
**Steps:** `/guide` → Employee view. **Expected:** section present and accurate (gate, one-time credentials, forced change, workstation, scoped chat, fail-closed flag, deactivation semantics); TOC entry renders; no contradictions with spec.

### DOCS-04 — Document versioning honoured
**Steps:** `ls docs/change-requests docs/prompts`; header blocks. **Expected:** new CR artifacts match `<YYYYMMDDTHHMMSSZ>-<slug>.md`; header carries `Version / Status / Supersedes`; nothing renamed; this file included.

### DOCS-05 — Plan/spec at-merge status
**Steps:** read header blocks of the cr plan + spec. **Expected:** Status lines note implementation in #3 (or an approved follow-up edit); no meaning edits outside a new stamped revision.

---

## 15. Regression — staff side intact (`REGRESSION-*`)

### REGRESSION-01 — Staff golden path
**Steps:** fresh boot; `/api/health` → 200; staff sign-in; `/` loads office; `/agents` console loads; chat with a bot works; `/tour` loads (public). **Expected:** all succeed, byte-compatible behaviour vs pre-CR where applicable; no employee code on any staff render path (RSC payload audit optional).

### REGRESSION-02 — Build contract
**Steps:** clean checkout at merge → `npm ci --ignore-scripts && npm run typecheck && npm run lint && npm run build`. **Expected:** all green; route table shows 3 employee pages + `/api/employee/chat`; `ƒ Proxy` middleware listed.

### REGRESSION-03 — Migration on the prod-like copy
**Pre:** copy of the production-like scratch DB. **Steps:** `npm run db:migrate`. **Expected:** additive apply, no locks, seconds-fast, data intact.

### REGRESSION-04 — `/tour` unaffected
**Steps:** visitor gate + tour walk. **Expected:** unchanged; guest pass flow intact; no employee artifacts (no workspace id, no employee routes) exposed.

### REGRESSION-05 — MCP / notifications / tools unchanged
**Steps:** `npm run mcp:token -- --help` (or tool listing) still works; `/api/mcp` auth unchanged; `/api/notify/*` self-authenticate as before. **Expected:** employee work causes zero drift there.

---

## 16. Rollback drill (`RB-*`)

### RB-01 — Flag flip (instant, no redeploy)
**Pre:** FLAG=on with FIX-1 live session. **Steps:** set `EMPLOYEE_VIEW_ENABLED=0`; restart. **Expected:** `/employee` → disabled page (FLAG-01..05); live session unusable; staff app untouched; re-enable restores access with previously issued sessions (unless expired/revoked).

### RB-02 — Full revert
**Steps:** revert merge `6ce2673` in a throwaway clone; boot. **Expected:** app builds; employee routes gone; DB carries additive objects (three tables + nullable column) which nothing references; no data loss; staff unaffected. Re-apply is forward-only.

### RB-03 — Disabled-by-default rollout order
**Steps:** document the rollout: merge → deploy flag off → migrate → flag on for one internal employee → verify §9–12 → general availability. **Expected:** checklist attached to the release note; one internal test employee named.

---

## 17. Requirements traceability

| Plan §6 / spec §7 item | Verifies via | Risk register (plan §7) | Verifies via |
| --- | --- | --- | --- |
| Plan #1 Flag off ⇒ disabled page/actions refuse | FLAG-01…07 | R1 creds/cookie bleed into staff | ISO-01…04, TLM-* |
| Plan #2 CEO registers employee | REG-01…10, EVT-01 | R2 projection leaks roster/finance | VIEW-02, REG-02 |
| Plan #3 Identical refusal + rate limit | GATE-02, GATE-05 | R3 provider cost/abuse | CHAT-02/03, CHAT-09, CHAT-13 |
| Plan #4 First sign-in forced change | PWD-01…08 | R4 deactivation not immediate | REG-11, SES-06, SES-10 |
| Plan #5 Workstation 3D render/bounds | VIEW-01…12 | R5 migration on prod | MIG-01…04, REGRESSION-03 |
| Plan #6 Chat no-key local + own-tasks block | CHAT-02, CHAT-05, CHAT-13 | R6 workspace_id misused as secret | WSID-04, REG-02 |
| Plan #7 Chat with key + redacted row | CHAT-03, CHAT-13 | R7 bound bot removal orphan | ADM-09 |
| Plan #8 Employee↔staff isolation, /chats | ISO-01…06, CHAT-12 | R8 scene regresses staff office | REGRESSION-01/02/04, VIEW-09 |
| Plan #9 TTL=1 → +86400s; default 7 | SES-01…04 | R9 own-tasks scope creep | CHAT-05, VIEW-02 |
| Plan #10 Deactivate ⇒ immediate loss | REG-11, SES-06/10, FLAG n/a | — | — |
| Plan #11 URL/session mismatch redirect | VIEW-01, GATE-03 | — | — |
| Spec §7 rollback | RB-01…03 | — | — |
| Spec §7 own-tasks only bot's open tasks | CHAT-05 | — | — |
| Spec §7 lowercase uuid v4 URL shape | GATE-03, VIEW-01 | — | — |
| Spec §7 events on deactivate + reset | EVT-01, REG-10/11 | — | — |
| Voice spec — mic unavailable ⇒ disabled + explainer | Voice-01 | R1 creds/cookie bleed into staff | ISO-01…04 |
| Voice spec — flag off ⇒ voice absent/inert | Voice-02, FLAG-05 | R3 provider cost/abuse (voice counts as turns) | Voice-07, CHAT-09 |
| Voice spec — interim/final, auto-send, 2000-char/empty rules | Voice-03 | R6 workspace_id misused as secret | WSID-04 |
| Voice spec — confirm-before-send (default on, id+en words, tap fallback) | Voice-04 | R8 scene regresses staff office | REGRESSION-01/02/04 |
| Voice spec — spoken replies (default on, ~600-char cap, markers stripped, Esc) | Voice-05 | — | — |
| Voice spec — language auto/override, id-ID + en-US | Voice-06 | — | — |
| Voice spec — HUD "voice active" pill (owner Q4: yes) | Voice-09 | — | — |

Phase coverage: P1→MIG-* · P2→WSID/REG/GATE/SES/PWD/CHAT(domain)/TLM/EVT · P3→FLAG/PWD/GATE/CHAT · P4→VIEW/CHAT-* · P5→ADM · P6→DOCS/REGRESSION/RB · Voice CR→Voice-*.

---

## 18. Employee Voice Chat (`Voice-*`)

Manual, browser-driven scenarios for the Web Speech API voice turns, added by the Employee Voice Chat CR (spec `docs/prompts/20261127T055916Z-employee-voice-chat.md`). **Pre:** FIX-1 signed in at `/employee/<EMP_ID>/workstation` with the chat panel open (`Voice-02` excepted). Run on Chrome or Edge unless a scenario says otherwise; record browser + OS in the execution record. Voice turns post the same message shape to `/api/employee/chat` — there is no new API surface to test, only the browser behaviour around it.

### Voice-01 — Mic disabled when `SpeechRecognition` is unavailable
**Pre:** Firefox (no `SpeechRecognition` / `webkitSpeechRecognition`). **Steps:** open the workstation → open the chat panel → inspect the mic in the composer. **Expected:** the mic renders **disabled** (disabled attribute) with an explanatory line ("Voice input needs Chrome or Edge…"); it cannot be activated; `aria-pressed` is false; no exception is thrown; typing still works end-to-end; no console errors attributable to the voice path.

### Voice-02 — Flag off: voice is absent with the panel
**Pre:** `FLAG=off`. **Steps:** `GET /employee/<EMP_ID>/workstation` with a valid session cookie. **Expected:** the disabled notice is all that renders — no workstation, no panel, no mic; `/api/employee/chat` 404s as before (FLAG-05). Voice-01's explainer is also absent (nothing renders at all; fail closed).

### Voice-03 — Interim transcript in the input; silence auto-sends (confirm OFF)
**Pre:** **Confirm before send = OFF** (toggle persisted for this browser); microphone permission granted. **Steps:** (1) tap the mic; (2) speak a sentence, then pause. **Expected:** the interim transcript appears live in the textarea while speaking; the textarea is read-only while listening; on end-of-speech/silence the final transcript **auto-sends** — a POST hits `/api/employee/chat` with the exact same message shape as a typed turn (verify network tab / DB: `chat_messages` row with `role='user'`, `source='user'`). (b) **Empty input:** with an empty composer, Send stays disabled; a forced POST of `""` still returns the existing 400 (`Type a question first.`). (c) **2,000-char cap:** a 2,001-char value disables Send with the inline warning; a forced POST returns the existing 400. A spoken transcript that pushes the combined draft past 2,000 chars is refused client-side with the trim-it error and is **not** sent.

### Voice-04 — Confirm before send (default ON): readback, yes/no, re-ask, tap fallback
**Pre:** **Confirm before send = ON** (ships default on); mic permission granted. **Steps:** tap the mic; speak a question; wait for end-of-speech. **Expected:**
1. The panel enters `confirming`: the bar reads "Send this message?" with **Yes, send** / **No, discard** tap buttons; the draft contains the final transcript (editable); TTS reads back "You said: … Send?"; STT listens for a yes/no.
2. Say **"yes"** → the message sends. With the panel language Auto (browser id-ID) or Overridden to Bahasa Indonesia, **"ya"** and **"iya"** send the same.
3. Say **"no"** (or **"tidak"** / **"enggak"**) → nothing is sent; the notice "Not sent." appears; the text remains in the box.
4. Say garbage ("banana") → the bot re-asks **once** ("Sorry — was that a yes or a no?"); garbage again → the re-ask stops and the panel instructs to tap a button; **Yes, send** / **No, discard** both work from this state.
5. **Esc** cancels the confirm; the message stays in the box; the chat panel stays open (workstation HUD unchanged); any read-aloud stops.
6. The toggle persists across reloads (`localStorage["radof.employee-chat.voice.v1"]`).

### Voice-05 — Spoken replies (default ON): read once, Esc stops, markers never spoken
**Pre:** **Speak replies = ON** (ships default on); local-assistant path (no provider key) is sufficient. **Steps:** complete a turn (voice or typed); listen. **Expected:** the assistant's reply is read **exactly once**, capped at ~600 chars at a word boundary; no `[[…]]` markers are ever read aloud (belt-and-braces on top of the server-side employee strip); the HUD pill shows "Voice active · Assistant speaking" during read-aloud. (b) **Esc** stops the speech immediately. (c) Turning **Speak replies** off mid-speech stops the current read-aloud and prevents the next one. (d) Tapping the mic starts a new turn and cancels any in-flight read-aloud. (e) Typed turns are read aloud too (documented: the toggle is global to this panel, not voice-only).

### Voice-06 — Language: auto follows `navigator.language`; override switches STT lang
**Pre:** one pass with the browser UI in Indonesian, one in English. **Steps:** (1) select **Auto**, speak Indonesian; (2) switch the select to **English**, speak English; (3) switch to **Bahasa Indonesia**, speak Indonesian; (4) reload the page. **Expected:** in Auto, STT `lang` = `navigator.language`; with an override, STT `lang` = `en-US` / `id-ID` (the yes/no confirm listener uses the same lang); the select shows the override; while listening, the chip renders the active language ("Listening · id-ID" / "Listening · en-US"); the choice persists across reloads; **TTS keeps the browser default voice** — the override is STT-only.

### Voice-07 — Rate limit still applies to voice turns
**Pre:** FIX-1 signed in; limiter window fresh. **Steps:** complete 20 voice turns within one minute (Confirm OFF makes this fastest); attempt a 21st. **Expected:** the 21st request returns the existing 429 friendly message ("You're sending messages very quickly…"); the optimistic bubble is rolled back; the panel surfaces the error; no voice-specific limiter or path exists.

### Voice-08 — Employee ↔ staff isolation intact; `ai_calls` carry no audio
**Pre:** FIX-1 and FIX-3. **Steps:** (1) as FIX-1, complete a voice turn; (2) sign in as staff and check `/chats` + `/ai-calls`; (3) inspect the thread and the `ai_calls` rows for `workflow='employee_chat'`. **Expected:** the thread is invisible to staff and to FIX-3; `chat_sessions.employee_account_id` still binds it to FIX-1; `ai_calls` holds only the normal redacted telemetry row (prompt-component counters, no prompt body) — **no audio, transcript metadata or voice identifiers are stored anywhere**; the only voice artefact anywhere is the transcript as an ordinary user message.

### Voice-09 — "Voice active" pill in the 3D workstation HUD
**Pre:** chat panel open in the workstation. **Steps:** (1) run a voice turn end-to-end; (2) start a turn and press Esc; (3) close the panel mid-speak. **Expected:** while `listening`, `confirming` and `speaking`, a pill renders top-center of the HUD — "Voice active · Listening" / "Voice active · Confirm send" / "Voice active · Assistant speaking"; it disappears at `idle`; it never intercepts clicks (`pointer-events-none`); closing the chat panel (or Esc) removes it immediately; it complements the in-panel indicators and remains legible with the 3D scene behind it.

---

## 19. Known gaps & follow-ups

1. **No automated harness yet** (`tests/` absent): every `CHAT-*`/`SES-*` needs either the scratch-DB loader pattern (§0) or manual repetition; the QA scripts in `package.json` remain broken by the missing `tests/support/register-app-loader.mjs`. Restoring `tests/` turns §5–9, §11–13 into `node --test` suites without changing any expectation.
2. **Provider-keyed chat (CHAT-03)** can only be executed where a real key exists; on CI-less machines it stays manual. Telemetry redaction assertions depend on the current allowlist — re-check on any `ai-calls` change.
3. **Scene scenarios (VIEW-*) and voice scenarios (Voice-*)** are manual and environment-dependent (GPU; microphone + Web Speech API); capture screenshots/video as PR evidence when executing before release. Voice scenarios must be executed in Chrome or Edge — Firefox is the expected negative control (Voice-01). Voice audio is processed by the browser vendor (Chrome's cloud speech service by default); accepted knowingly per the voice spec, and documented on the README/guide — not a defect.
4. **`EVT-01` system actor** is defined but unused; decide in a future CR whether to emit `system` events (e.g. session sweeper) or drop the value.
5. **Sign-out per-session only** (GATE-09): "sign out everywhere" is not in scope; CEO reset/deactivate is the multi-session kill switch.
6. **Rotation of `workspace_id`** is out of scope (WSID-05); add when a customer asks.
7. **Streaming chat** does not exist for employee chat (same as staff chat) — not a defect. Spoken replies therefore start once the full reply arrives, not incrementally.
8. **Voice prefs are per-browser** (`localStorage`), not synced to the employee account; toggling on one workstation does not change another. Acceptable for shared floors; revisit if employees ask.
9. **Voice is Chrome/Edge/Safari-ish only** — the spec's fail-closed decision stands: Firefox gets the disabled-mic explainer, never a broken experience.
10. This document supersedes `20261126T095719Z-employee-view-test-scenarios.md`. If implementation files change, update this file in a new stamped revision with `Supersedes:` rather than editing expectations silently.

## 20. Execution record

| Field | Value |
| --- | --- |
| Executor | _(fill on run)_ |
| Date | _(fill on run)_ |
| Environment | _(scratch DB path, Node version, browser for manual items)_ |
| Result | _(pass/fail count; link failing scenario IDs)_ |
| Evidence | _(logs, screenshots, `ai_calls`/`employee_*` query dumps)_ |

---

*Version owner: PT Radius Data Solusi · Governs: PR #3 (`main` @ `6ce2673`, Employee View) and the Employee Voice Chat CR (branch `arena/17afcb97-ratih`) · Supersedes: 20261126T095719Z-employee-view-test-scenarios.md · Companion to specs `20261126T091708Z-employee-view.md` and `20261127T055916Z-employee-voice-chat.md`.*
