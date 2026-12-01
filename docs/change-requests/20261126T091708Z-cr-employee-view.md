# Implementation Plan — Employee View (`/employee`)

Version: 20261126T091708Z · Status: draft — approver decisions incorporated (2026-11-26); **awaiting final plan approval (L-size gate)** · Supersedes: 20261126T091258Z-cr-employee-view.md · Type: CR plan / mini-ADR

- **Spec (source of truth for scope):** [`docs/prompts/20261126T091708Z-employee-view.md`](../prompts/20261126T091708Z-employee-view.md) — this plan refines *how*, never *what*; conflicts go back to the spec.
- **Governing process:** [`docs/agentic-change-request-workflow.md`](../agentic-change-request-workflow.md) · **Naming:** [`docs/document-versioning.md`](../document-versioning.md)
- **Branch:** `feat/cr-<n>-employee-view` (after CR is numbered) · **Size:** L · **Risk:** medium · **Domain:** `identity`, `office/experience`, `docs`
- **Definition of done:** workflow §6, including human plan approval before Phase 2 and pasted verification evidence in the PR.

## 1. Problem statement and non-goals

RATIH lets bots run the simulated company, but the real humans who *work* there have no ingress: staff auth is the owner-CEO's console, `/tour` is for visitors. A human employee cannot see their own workstation or get help from their assigned AI assistant. This plan implements the spec in the prompt file: register human employees against a 1:1 bot, sign in at `/employee` with `workspace id + employee id + initial password`, force a first-time password change, land on `/employee/<employeeId>/workstation` with a 3D third-person view (employee avatar at the desk, bot beside it), chat scoped to that bot only.

**Non-goals** (from spec §4, restated): no multi-workspace tenancy (one deployment = one `workspace_id`), no SSO/OIDC, no employee self-registration, no tool calling or approvals for employees, no mobile app, no changes to staff auth semantics.

## 2. Context the implementer inherits (verified against the tree)

| Pattern to reuse | Where | Why |
| --- | --- | --- |
| Public gate + server-side guard | `/tour` + `getGuestVisitor()`, `src/proxy.ts` allow-list | `/employee` must be middleware-public but guard-enforced (self-authenticating page) — same shape, staff shell must not apply |
| Opaque revocable session + UA hash | `lib/auth/session.ts`, tables `auth_sessions` | `employee_sessions` mirrors it exactly; cookie `radof-employee-session`; TTL from `EMPLOYEE_SESSION_TTL_DAYS` (default 7, bounds 1–30) |
| scrypt hash/verify, constant-time compare | `lib/auth/password.ts` | Identical refusal path, dummy-derivation behaviour included |
| Per-IP login rate limit (12/15 min, bucket-capped) | `src/app/auth-actions.ts` | Copy the pattern for employee sign-in |
| Reduced read projection | `lib/tour-data.ts` → `TourAgentDTO` (no model, persona, finance or skill fields) | `getEmployeeDeskProjection` ships exactly this + layout; nothing else leaves the server |
| Additive scene mode | `components/office/scene.ts` (`tour` option) | `workstation` mode is opt-in; default office render path untouched |
| `owner_id NULL` sessions invisible to `/chats` | `chat_sessions` + staff listings | employee chat sessions get `owner_id = NULL`, `employee_account_id = <id>` — staff UI can't list them, by construction |
| `ai_calls` workflow telemetry | `lib/ai-calls.ts`, `callProvider` boundary | one row per employee-chat attempt, `workflow: "employee_chat"` |
| Append-only account events | existing `enterprise_resets` / `audit_runs` style | `employee_account_events` records register / reset / sign-in / deactivate |
| Fail-closed flags | `.env.example` (`TOOL_*`) | `EMPLOYEE_VIEW_ENABLED` defaults off; flag off ⇒ routes inert, actions refuse |

## 3. Options considered (with what each gives up)

**Option A — Parallel principal: new `employee_accounts` / `employee_sessions` / `employee_account_events` + `chat_sessions.employee_account_id` (recommended).**
Gives up: some code duplication (session create/validate is mirrored, ~150 lines) and one extra migration.
Gets: staff auth path stays byte-identical; independent revocation, TTL, rate limits and cookie; clean fail-closed flag; additive-only migration (nullable column, new tables) — roll-forward/rollback safe.

**Option B — Extend `auth_users` with `principal_type = staff|employee` and reuse `auth_sessions`.**
Gives up: isolation of the most security-critical table in the app; the single-operator unique index and every staff guard would need re-auditing in one change; forces a risky bundled migration; violates "smallest reversible step".
Gets: one session table and one guard with a branch — real but modest saving.
**Rejected** — the savings don't buy back the blast radius.

**Option C — Stateless HMAC grant cookies only (like guest grants, no `employee_sessions`).**
Gives up: server-side revocation — deactivating an account would not actually cut access until token expiry; contradicts the spec's "deactivate revokes immediately" requirement and the audit story.
Gets: no session table at all — smallest schema.
**Rejected** — fails a hard requirement; guests are re-verified at the door, employees hold live sessions.

**Decision: Option A.** Reversibility: flag off in seconds; full undo = revert merge; tables left behind are additive and unused.

## 4. Implementation steps (with gates)

**Phase 0 — CR filed, triage, this plan approved by a human.** No code before the thumbs-up. XL rules do not apply; L does — one approving review is still required before merge, plan approval precedes implementation.

**Phase 1 — Schema + migration** (`src/db/schema.ts` → `npm run db:generate` → inspect SQL → `DATABASE_URL=file:/tmp/cr-emp.db npm run db:migrate`)
Additive only: tables `employee_accounts` (unique `lower(employee_id)`, `agent_id` unique FK → `agents.id` onDelete cascade), `employee_sessions` (mirror of `auth_sessions` + `employee_account_id` index), `employee_account_events` (append-only), and `chat_sessions.employee_account_id` nullable FK `set null` + index. No changes to existing tables' semantics. Seed changes: **none**.

**Phase 2 — Server domain** (`src/lib/employee/`)
`workstation.ts`: `getWorkspaceId()` (create-once in `assistant_settings`, `RWS-` + 8 base32), `registerEmployee()` (owner-CEO only; target unretired, bot not already bound; mints uuid-v4 `employee_id` (`crypto.randomUUID()`, lowercase, unique per workspace, not editable); initial password shown exactly once), `resetEmployeePassword()` (new one-time password + `mustChangePassword = true`), `setEmployeeActive()` (deactivate ⇒ delete/revoke all sessions), `getEmployeeDeskProjection()` (reduced DTO: layout, employee appearance fields, `TourAgentDTO`-ceiling bot view, room + deskIndex). `session.ts`: `createEmployeeSession`, `getEmployeeSession` (live re-read), `requireEmployeeAccess()` (redirect `/employee`), `revokeEmployeeSession`. Pure, testable helpers: `isLowercaseUuid`, desk-spot offset math.

**Phase 3 — Routes + pages** (fail closed behind `EMPLOYEE_VIEW_ENABLED`)
`proxy.ts` allow-list gains `/employee` and `/api/employee/chat`; pages `/employee` (three-field gate, per-IP limit, identical refusal), `/employee/[employeeId]/password` (forced change), `/employee/[employeeId]/workstation` (session ⇔ param match, else redirect `/employee`), signout POST; `POST /api/employee/chat` (no tools, no deep links, no decision markers; `buildSystemPrompt` pipeline as `/api/chat`; `callProvider({ workflow: "employee_chat" })`; `recordNoKeyAiCall` on missing key; `localAnswer()` fallback; read-only own-tasks block in the system prompt (assignee = linked bot, open statuses, cap 10, title/status/points + project code); ≤ 20 req/min/session; sessions namespaced `emp-<uuid>`, `owner_id = NULL`, `employee_account_id` set). Update `AiCallWorkflow` union if closed.

**Phase 4 — 3D view** (`scene.ts` workstation mode + views)
Opt-in `workstation?: { employee: {…}; agentId }`: employee avatar at the desk Spot (`src/lib/office.ts`), bot at adjacent standing Spot (room `stand` within 1.2 m, else rotated −90° offset 0.9 m) facing both; camera behind shoulder (≈ 2.3 m back, 1.9 m high), OrbitControls target = desk centre, `minDistance 1.5 / maxDistance 6`, polar clamp 0.35–1.35, azimuth ±60°, pan off; picks only on the assigned bot; reduced-motion skips easing; WebGL failure keeps the existing fallback card. `EmployeeWorkstationView` wraps `OfficeScene`; `EmployeeChatPanel` (adapted from `panels.tsx` `ChatPanel`) hits only `/api/employee/chat`, `localStorage` key `radof.employee-chat.v1`.

**Phase 5 — Admin surfaces**
`/account`: "Employee workspace" — `workspace_id` with copy button. `/agents`: per-bot "Employee access" card — register / reset / deactivate / reactivate; all writes append `employee_account_events` (`registered|password_reset|password_changed|signed_in|deactivated|reactivated`). Unassign/retire a bound bot while an active employee exists → **refused** (fail closed) until deactivated.

**Phase 6 — Docs + evidence + PR**
`.env.example` (`EMPLOYEE_VIEW_ENABLED` block + `EMPLOYEE_SESSION_TTL_DAYS` (documented: integer 1–30, default 7), mirroring harness flag docs), README (feature-map row, env table entry, roadmap), `/guide` diagram only if a flow changed, this file's `Status` set per outcome at merge; at merge, spec `20261126T091708Z-employee-view.md` Status → "implemented in #<PR>" (no renames). Full clean-checkout verification per §6 below; PR per template with evidence pasted; **human merge only**.

Suggested commit slicing: `feat(cr): employee schema + migration`, `feat(cr): employee server domain + sessions`, `feat(cr): /employee auth + forced password change`, `feat(cr): workstation 3D mode + employee chat`, `feat(cr): CEO admin surfaces + events`, `docs(cr): README, .env.example, guide`. One PR — atomic behind the flag.

## 5. Touch-map

`src/db/schema.ts` · new `drizzle/<ts>_employee_accounts/` · `src/proxy.ts` · `src/middleware` behaviour unchanged · `src/lib/employee/{workstation,session}.ts` (new) · `src/lib/ai-call-format.ts` (workflow union) · `src/app/employee/**` (new) · `src/app/api/employee/chat/route.ts` (new) · `src/components/office/{scene.ts,OfficeScene.tsx,EmployeeWorkstationView.tsx (new)}` · `src/components/office/EmployeeChatPanel.tsx` or reuse patterns in `panels.tsx` · `src/components/agents/*` (Employee access card) · `src/components/auth/AccountForm.tsx` (workspace id) · `src/lib/data.ts` unaffected (no employee fields in staff DTO) · `.env.example` · `README.md` · possibly `src/components/guide/*` · tests if/when the `tests/` harness is restored (see README known findings); otherwise manual evidence.

## 6. Verification plan

```bash
npm ci --ignore-scripts
npm run typecheck && npm run lint && npm run build
DATABASE_URL=file:/tmp/cr-emp.db npm run db:migrate
npm start &  curl -fsS localhost:3000/api/health   # {"ok":true}
```

| # | Check | Expected |
| --- | --- | --- |
| 1 | Flag off → `/employee`, `/employee/x/workstation`, all `/api/employee/*` | disabled page; actions refuse; zero queries beyond bootstrap |
| 2 | CEO registers employee | id + one-time password shown once; scrypt hash in row; event `registered` |
| 3 | Wrong creds (any field, all combinations) | identical refusal copy; 12 tries/15 min/IP → refusal persists |
| 4 | Correct creds, first sign-in | redirect to `/employee/<id>/password`; workstation + chat blocked until changed |
| 5 | Sign-in after change | `/employee/<id>/workstation`; scene loads; employee avatar at desk; bot beside; camera bounded; only assigned bot pickable |
| 6 | Chat with no keys configured | `local assistant` label, facts from records (incl. read-only own-tasks block), one `ai_calls` row (`workflow=employee_chat`) |
| 7 | Chat with key configured | model-labelled reply; one redacted `ai_calls` row |
| 8 | Employee vs staff isolation | `/`, `/dashboard`, `/agents`, `/api/chat`, `/api/tools` → redirect/401 as today; staff `/chats` omits employee sessions |
| 9 | `EMPLOYEE_SESSION_TTL_DAYS=1` | new session rows carry `expires_at ≈ created_at + 86400`; unset/invalid → default 7 days |
| 10 | Deactivate account | live session stops working immediately (next request redirects to `/employee`); events logged |
| 11 | URL/session mismatch | `/employee/00000000-0000-4000-8000-000000000000/workstation` with a different valid session → redirect `/employee`; non-uuid path shapes also redirect |

## 7. Risk register

| # | Failure mode | Detector | Mitigation |
| --- | --- | --- | --- |
| R1 | Employee creds/cookie bleed into staff paths | route audit, isolation test #8 | distinct cookie/guard/tables; staff paths unchanged |
| R2 | Projection leaks roster/finance data | review of `getEmployeeDeskProjection` against DTO ceiling | reuse `TourAgentDTO` field ceiling; reviewer line-item |
| R3 | Provider cost/abuse via employee chat | `ai_calls` rate + per-session limiter | 20 req/min/session; telemetry tagged |
| R4 | Deactivation not immediate | test #9 | sessions revoked in the same transaction as `is_active = 0` |
| R5 | Migration locks/confuses prod DB | scratch-DB run, DDL review | additive-only; SQLite instant ALTER ADD COLUMN |
| R6 | `workspace_id` misused as secret assumption | doc strings, `.env.example` comment | documented non-secret; possession grants nothing |
| R7 | Unassign/retire bound bot leaves orphan | admin action review | refuse unassign while active employee linked |
| R8 | Scene regresses staff office render | default-mode diff review; build | mode is opt-in; shared path untouched |
| R9 | Own-tasks visibility scope-creeps to other employees/projects | prompt review vs tasks query; test row 6 | query filters `assignee_id = linked bot` only; cap 10; title/status/points + project code; no other columns |

## 8. Rollback

Flag `EMPLOYEE_VIEW_ENABLED=0` → routes inert instantly (no deploy needed beyond env). Full undo: revert the merge commit; drop additive objects only if desired (`chat_sessions.employee_account_id` column, three new tables) — safe because nothing else references them. Rollout order anywhere: staging scratch DB → flag on → one internal test employee → general.

## 9. Decisions by the approver (2026-11-26)

1. **Employee id format → UUID.** `employee_id` is uuid v4 (`crypto.randomUUID()`), stored lowercase, unique per workspace, uneditable; URLs and logs carry the uuid.
2. **Session TTL → configurable.** `EMPLOYEE_SESSION_TTL_DAYS` (integer 1–30, default 7), read at session creation; unset, non-numeric or out-of-range → 7; existing sessions keep their issued expiry; documented in `.env.example`.
3. **Employee chat may see the employee’s own tasks.** Read-only block in the system prompt: tasks assigned to the employee’s **linked bot** (`assignee_id = agent_id`) with status in `todo | in_progress | review | blocked`, `updated_at` desc, cap 10, exposing only title/status/points and the project code. Rank filtering is unchanged (bot rank); the block never widens context to other agents, employees or projects. Constraint: `tasks` rows are bot-assigned, so “own tasks” = the pair’s shared workload; a human-side task model is a separate CR.

---

*Plan owner: PT Radius Data Solusi · Supersedes `20261126T091258Z-cr-employee-view.md` (kept in-tree, Status: superseded) · Executes spec `docs/prompts/20261126T091708Z-employee-view.md` · At merge set header Status to "approved by <human> on <date> / implemented in #<PR>".*
