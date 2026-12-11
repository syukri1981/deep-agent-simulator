# KIRIN — Knowledge-driven Intelligence for Rapid Improvement and New possibilities

> A self-hosted, single-workspace **AI-enterprise operations console**: a three-dimensional office of AI bot-employees — with personas, skills and models — that delivers real projects through a seven-phase SDLC, tracks finance and audit truthfully, and may touch external systems **only through a human-approved, one-shot tool harness**.

[![License](https://img.shields.io/badge/license-proprietary-lightgrey)](LICENSE)
[![Stack](https://img.shields.io/badge/stack-Next.js%2016%20%C2%B7%20React%2019%20%C2%B7%20TypeScript-black)](#tech-stack)

Internal product of **PT Radius Data Solusi**. The deployed app, Docker image and environment variables use the **KIRIN** brand (`kirin`, `TOOLSPACE_ROOT`, `kirin-tool`, `kirin-mcp`); the repository, package and database files use **kirin**. They are the same system.

---

## Table of contents

- [What this is](#what-this-is)
- [Feature map](#feature-map)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Running with Docker](#running-with-docker)
- [Scripts](#scripts)
- [Configuration](#configuration)
- [Architecture](#architecture)
  - [Layering and dependency direction](#layering-and-dependency-direction)
  - [Reading: one workspace DTO](#reading-one-workspace-dto)
  - [Writing: guarded server actions](#writing-guarded-server-actions)
  - [AI provider boundary and the local fallback](#ai-provider-boundary-and-the-local-fallback)
  - [Controlled tool harness](#controlled-tool-harness)
  - [Approval loop](#approval-loop)
- [Data model](#data-model)
- [Security model](#security-model)
- [Project structure](#project-structure)
- [Verification status and known findings](#verification-status-and-known-findings)
- [Roadmap and milestones](#roadmap-and-milestones)
- [Contributing](#contributing)
- [License](#license)

---

## What this is

KIRIN is a deliberately **opinionated simulation running on real discipline**. Bots are not decoration: they hold titles, ranks, skills and models; they run stands-ups, open projects, write reports and hold meetings; their work rolls up into the same ledgers, audit trails and notification inbox a human organization would keep.

The same rigor is applied to the bots' hands. The **controlled tool harness** is the only path by which a bot (or a remote caller) may affect anything outside the database: every write-class tool stops at an authenticated human, executes at most once, and leaves append-only evidence. There is no hidden second executor.

What this is **not**:

- ❌ Not a multi-tenant SaaS. One deployment = **one workspace** with one shared, case-folded login (by design — see [Security model](#security-model)).
- ❌ Not an autonomous-agent swarm. Bots never approve their own work; writes require a human decision through the harness.
- ❌ Not a provider wrapper. With no API keys configured it still runs — a deterministic **local assistant** answers from recorded workspace facts, labelled `local assistant`, never from invented records.

## Feature map

| Area | What you get | Route |
| --- | --- | --- |
| **Office** | 3D voxel office (three.js); bots walk between rooms, meetings and the cafeteria; floor-plan editor; bot models from `public/glb/` | `/` |
| **CEO console / Agents** | Roster, personas, skills, models (provider + key slot + headers + UA), directives, environment lifecycle (clean enterprise transition), owner-CEO direct tool console | `/agents` |
| **Chat** | Per-bot sessions with steering memory; skills-aware system prompts; rank-scoped context documents; verified deep links; append-only feedback votes | `/` (office panel), `/chats` |
| **Chat tool gates** | Per-session, per-tool grants: which tools an owner may enable inside a model's chat loop | `/chat-tool-gates` |
| **Tool approvals** | The human decision surface for pending tool requests (also reachable from e-mail and Telegram) | `/tool-approvals`, `/tool-approvals/[requestId]` |
| **Dashboard** | Project portfolio, lifecycle panel, verification panel, admin | `/dashboard` |
| **Management** | Kanban, Gantt and Scrum views over the same tasks/sprints; seven SDLC phases; five management styles (PRINCE2, PMBOK/Waterfall, Agile/Scrum, Hybrid, Lean/Kanban) | `/management` |
| **Organization** | Live org chart; bot-to-bot meetings (`discussion`, `urgent summon`, `smallTalk`) authorised by rank rules | `/organization` |
| **Contexts** | Rank-scoped Markdown documents (audience = most junior rank allowed to read) | `/contexts` |
| **Skills** | Skill catalogue with definitions injected into prompts | `/skills` |
| **Finance** | Budgets, append-only cost and revenue ledgers, labour derived from recorded sprints, least-squares ±1σ forecast (always a range), IDR minor units | `/finance` |
| **AI Calls** | Telemetry for every provider attempt: redacted headers, provider-reported usage, optional CEO-confirmed body capture | `/ai-calls` |
| **Audit** | Seven append-only trails normalised into one read-only list with CSV export and a retention-archive (never deletes) | `/audit`, `/audit/actor/[key]` |
| **Notifications** | Per-bot inbox (read/dismiss) + external fan-out via Telegram, Discord, WhatsApp and e-mail with delivery log | `/notifications` |
| **Visitors & Tour** | Visitor badges, access codes with expiry, public `/tour` with a guest gate | `/visitors`, `/tour` |
| **Employee view** | Human employee sign-in at `/employee` (workspace ID + employee ID + password), forced first password change, third-person 3D workstation beside their assigned bot, bot-scoped chat (no tools), read-only open tasks and optional voice turns | `/employee` |
| **Smart workstation** | Same employee credentials/session; a private editable 5 m × 5 m 3D room (separate from `/office` and `/employee`, with no shared presence), the same KIRIN orchestrator, a voxel human and three customizable voxel-fairy avatars; use the dedicated 2D/3D floorplan editor with a live 3D preview beside the 2D plan; add/delete and drag furniture, adjust X/Y/Z position and rotation, and give every monitor/TV its own sandboxed HTML, isolated HTTP(S) URL, or Mermaid content; employee-scoped room/panel preferences plus task, bot-inbox, Gmail, Jira MCP and Agent Swarm panels with explicit integration states | `/smart-workstation` and `/smart-workstation/floorplan` |
| **Guide** | The in-app architecture guide (Mermaid diagrams, kept in sync with the code) | `/guide` |
| **SDLC governance simulator** | Self-contained, client-side simulation of an enterprise SDLC governance graph on the four-layer LangChain stack (`langchain`/`@langchain/core`, `@langchain/langgraph`, `deepagents`, `langsmith`): live graph topology, four HITL `interrupt()` gates resumed with `Command({ resume })`, a nested delegated-coding subgraph with `write_todos`, ScopeGuard escalation and a LangSmith Sandboxes `ShellGate`, time-travel over `MemorySaver` checkpoints, a LangSmith trace tree, generated ADR/gap-report/diff/ServiceNow artifacts, four scenario presets plus custom Jira tickets, and a configurable Gemini endpoint (simulation or live, proxied or direct) | `/sdlc-simulator` |
| **Floorplan** | Interactive office floor plan | `/floorplan` |
| **Account** | Shared-workspace account, password change, theme | `/account` |

Public routes: `/login`, `/tour`, `/tour/gate`, `/api/health`, `/api/mcp` (bearer-gated at the app layer, not by the middleware), `/api/notify/*` (self-authenticating webhooks — each route verifies its channel secret/signature), `/employee` + `/api/employee/*`, and `/smart-workstation` plus `/smart-workstation/floorplan` (the employee gate and its APIs render/return closed unless `EMPLOYEE_VIEW_ENABLED=1`, and every employee page/API re-checks the database session). Everything else requires a staff session — **including the tool-approval review page and its POST**: the sign-off decision is taken by an authenticated workspace member, never by a link alone, and demo mode (`AUTH_DISABLED=1`) is deliberately excluded from approving tool mutations.

## Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16.4 (App Router, React Server Components, Server Actions) + React 19 |
| Language | TypeScript (strict), path alias `@/*` → `src/*` |
| UI | Tailwind CSS 4, lucide-react, CSS theme switching, three.js (office scene), Mermaid (guide) |
| Data | SQLite/libSQL via `@libsql/client` + Drizzle ORM (driver: `drizzle-orm/libsql`); migrations in `drizzle/` (52 tables, see [data model](#data-model)) |
| AI providers | OpenAI, Anthropic, Google, OpenCode — pluggable per model, keys from the environment only |
| Tooling protocols | Model Context Protocol via `@modelcontextprotocol/sdk` (`/api/mcp` HTTP, `npm run mcp:stdio` stdio) |
| Notifications | Telegram (grammY), Discord, WhatsApp (Cloud API / Twilio), SMTP/Nodemailer e-mail |
| Validation | Zod at ingress, hand-written bounded parsers in the tool harness |
| Runtime | Node.js ≥ 20.18.1 (Docker: `node:20-alpine`; CI verifies Node 20 and 22) |

## Quick start

### Prerequisites

- Node.js ≥ 20.18.1 and npm ≥ 10
- No database server required — SQLite/libSQL is embedded by default (or point `TURSO_DATABASE_URL` at Turso).

### Setup

```bash
npm ci --ignore-scripts   # or: npm install --ignore-scripts
cp .env.example .env       # then edit; see "Configuration" below
npm run db:migrate         # apply drizzle/ migrations (the app also self-migrates on first use)
npm run dev                # http://localhost:3000 → redirected to /login
```

On **first run** the workspace seeds itself (models, skills, roster, office slots, demo projects, SDLC backfill) the first time it reads its records. A fresh workspace requires an explicit bootstrap password:

```dotenv
WORKSPACE_INITIAL_PASSWORD=replace-with-a-strong-one-time-password   # 12–1024 chars, removed after provisioning
```

Use `AUTH_DISABLED=1` only for a disposable demo database — it turns off sessions and `/` becomes unauthenticated (advisory gates remain, but the app refuses clean-start/retention writes and AI body capture while disabled). Never point it at real data.

### Employee view (optional, off by default)

Employees are the humans who work at the simulated company — one human is registered against exactly one bot on the agent console (owner-CEO only), and signs in at `/employee` or `/smart-workstation` with the same **workspace ID** (`RWS-XXXXXXXX`, non-secret, shown on `/account`), **employee ID** (uuid v4, lowercase) and password. First sign-in forces a permanent password change. `/employee/<employeeId>/workstation` remains the 3D office view with a plain-text chat (no tools, no deep links, no staff routes) and a read-only list of the pair's open tasks. `/smart-workstation` uses the same employee session in its independent private virtual room, with KIRIN task and bot-inbox snapshots plus account-scoped room and panel preferences. The linked `/smart-workstation/floorplan` editor uses only that employee's private room data: furniture/accessories can be added or removed, and every item can be directly dragged to a new position in the top-down 2D plan, with a live 3D preview alongside it and matching Y/facing rotation; X/Y/Z position and rotation are editable in the inspector; every item has a 0–360° floor-facing rotation control plus X/Y/Z rotation fields. Each monitor/TV stores its own passive sandboxed HTML document/fragment, isolated HTTP(S) URL, or Mermaid diagram; safe inline CSS and rich semantic/SVG markup are retained, and diagrams scale to the display. Existing layouts convert legacy quarter-turn rotations and shared screen content during load, and subsequent saves use per-item display content. A department manager can connect existing Agent Swarm agents, set per-agent harness/model choices, and revoke links; department scope is checked server-side. Task dispatch is disabled by default until an operator independently verifies that the isolated Agent Swarm runtime enforces a read-only worker policy, then explicitly enables `AGENT_SWARM_ADVISORY_DISPATCH_ENABLED=1`. Dispatch also requires a mapped department lead, at least three mapped workers, and three distinct worker model IDs. The flag is an operator attestation, not an enforcement mechanism. Worker containers must already exist in the isolated Agent Swarm runtime. If Agent Swarm is unavailable or dispatch is disabled, managers can use the KIRIN-local human handoff queue: assign bounded instructions to an active same-department employee, who can acknowledge and complete them in the workstation. Local handoffs are not run by AI, are never auto-replayed to Agent Swarm, and are scoped to the employee session. Gmail and Jira MCP remain explicit **setup required** states because their read-only source adapters are not implemented yet; no sample items are represented as live data. Mailpit remains a local development SMTP fixture only. Employees can walk the shared floor (W/A/S/D, drag to look, first- or third-person); their assistant accompanies them, and while signed in they — and their bot — appear live and in sync for staff on the main office console and other signed-in employees. Closing the tab withdraws the avatar within seconds (heartbeats expire after ~15s).

Enable it explicitly; a flag that is off has no side effects:

```dotenv
EMPLOYEE_VIEW_ENABLED=1
# EMPLOYEE_SESSION_TTL_DAYS=7   # integer 1–30, default 7; applied at session creation
```

Fail-closed by design: the routes 404/refuse when the flag is off, the employee session is a separate principal from staff auth (separate cookie `kirin-employee-session`, revocable, live re-read from the database), the URL must match the signed-in employee, and deactivating the account revokes every live session immediately. Registration, password reset and deactivation append to the employee account event log. See `docs/prompts/20261126T091708Z-employee-view.md` for the binding spec.

**Voice chat.** The workstation chat supports full voice turns via the browser's Web Speech API — no server round-trip for audio, no per-minute cost. Tap the mic, speak, and the interim transcript renders live in the input; on silence the final transcript auto-sends (or, with **Confirm before send** on — the default — the bot reads back "You said: … Send?" and you answer yes/no by voice (`yes`/`ya`/`iya` vs `no`/`tidak`/`enggak`) or tap the on-screen buttons). **Speak replies** (also on by default) reads the assistant's answer aloud via the browser's speech synthesis, capped at ~600 characters. Voice language follows the browser by default, with an Auto / English / Bahasa Indonesia override; the active language shows while listening, and a "voice active" pill appears in the 3D HUD. Voice audio is processed by the browser vendor — accepted knowingly; the transcript posts as an ordinary chat message (existing 2,000-character cap, rate limiting and employee-principal checks all apply, and no audio is ever stored). Needs Chrome or Edge (or a `webkitSpeechRecognition` browser) over HTTPS or localhost; Firefox shows a disabled mic with an explanation. Esc cancels listening (keeping what you said as a draft) and stops read-aloud. See `docs/prompts/20261127T055916Z-employee-voice-chat.md`.

### Verify

```bash
npm ci --ignore-scripts
npm run typecheck   # tsc --noEmit
npm run lint        # eslint .
npm test            # 89 top-level tests / 196 total test cases on the Phase 0 head
npm run build       # production build — 31 pages and 21 API routes

# Use a new scratch path; never point this check at a developer or production database.
export DATABASE_URL="file:/tmp/kirin-phase0-scratch.db"
npm run db:migrate
npm run kirin-tool -- health --json
```

`.github/workflows/ci.yml` runs every command above as blocking checks on Node 20 and Node 22, including the scratch migration and operator health check. `kirin-tool health` exiting successfully is not proof that default-disabled capabilities are enabled or that the harness is production-ready.

> `npm test` uses `scripts/register-app-loader.mjs`; stdio MCP uses `scripts/kirin-mcp-loader.mjs`. Both entry points share TypeScript transpilation and alias/relative resolution, run on Node 20/22, and load the real `server-only` package under `--conditions=react-server`. Test fixtures remain excluded from the production image; the loaders are shipped for the read-only operator and MCP entry points.

## Running with Docker

```bash
docker compose up --build            # app on :3000, SQLite in the `kirin-db` named volume
docker compose --profile dev up      # additionally starts Mailpit (SMTP sink, inbox on :8025)
```

The image is a packaging boundary, **not a trust bypass**:

- Three stages: `deps` (production deps), `build` (full build), `runner` (non-root `kirin`, no shell).
- `read_only: true` root filesystem, `cap_drop: ALL`, `no-new-privileges`, `tmpfs /tmp` (64 MB), only port 3000 published, healthcheck on `/api/health`.
- Secrets enter **only** at runtime via environment/`.env` — never in layers; the image starts empty and refuses file tooling when `TOOLSPACE_ROOT` is absent.
- `/toolspace` is the **only** directory the `files.*` capability may touch, bind-mounted from `KIRIN_TOOL_HOST_DIR` (defaults to the isolated `./toolspace-dev`). Never mount the repository, home directory, host root, Docker socket or application secrets there.
- `docker compose` requires `package-lock.json` for `npm ci`; it was missing from the upstream commit and is restored in this branch.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server on port 3000 |
| `npm run build` / `npm start` | Production build / serve |
| `npm run typecheck` / `npm run lint` | `tsc --noEmit` / `eslint .` |
| `npm run db:generate` / `npm run db:migrate` | Drizzle-kit: generate a migration from schema changes / apply migrations |
| `npm run glb:generate` | Regenerate the voxel-bot GLB assets (`scripts/generate-voxel-bot.mjs`) |
| `npm run kirin-tool` | **Read-only operator CLI** over the harness: `health`, `tools list`, `requests list`, `request show <id>`, `audit show <id>` — never writes, never invents identity |
| `npm run mcp:stdio` | Local stdio MCP server exposing the built-in tools (same orchestrator as `/api/mcp`) |
| `npm run mcp:token` | Mint an HMAC-signed, bot-bound MCP bearer: `npm run mcp:token -- --agent-id <id>` |
| `npm test` | Node test suite (`tests/*.test.mjs`) using the TypeScript/alias loader in `scripts/register-app-loader.mjs` |
| `npm run qa:seed-tool-request` / `qa:show-tool-request` | Local harness QA helpers using the same app loader |

## Configuration

Everything is environment-driven and documented inline in [`.env.example`](.env.example) — treat it as the canonical reference. The non-negotiable rules:

1. **Secrets are runtime-only** — never in the image, git, the database or client bundles.
2. **Capability flags default off** and must be exactly `1`. A flag that is off has no side effects: `TOOL_HARNESS_ENABLED`, `AI_TOOL_CALLS_ENABLED`, `TOOL_FILES_ENABLED`, `TOOL_DATABASE_ENABLED`, `TOOL_CLI_ENABLED`, `TOOL_HTTP_ENABLED`, `TOOL_MEDIA_ENABLED`.
3. **Fail closed** — a missing or weak (`< 32` char) secret disables its capability rather than falling back: `APPROVAL_TOKEN_SECRET`, `COMMAND_TOKEN_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `GUEST_GRANT_SECRET` (prod), `MCP_AUTH_SECRET`, `WORKSPACE_INITIAL_PASSWORD` bootstrap.
4. **`AUTH_DISABLED=1`** is a demo escape hatch, outside production, with the restrictions listed in `.env.example`.
5. **Model keys** live in slots (`OPENAI_API_KEY`, `OPENAI_API_KEY_2`, …); a model row stores only the *slot name*, never the key.

Most-used variables (details in `.env.example`):

| Group | Variables |
| --- | --- |
| Database | `DATABASE_URL` (default `file:./kirin-ai.db`), `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` (remote libSQL) |
| AI providers | `OPENAI_API_KEY[_2..3]`, `ANTHROPIC_API_KEY[_2]`, `GEMINI_API_KEY[_2]`, `OPENCODE_API_KEY[_2]`, `OPENCODE_PAYG_API_KEY[_2]` |
| Tool harness | `TOOL_HARNESS_ENABLED`, `AI_TOOL_CALLS_ENABLED`, `TOOL_*_ENABLED`, `TOOLSPACE_ROOT`, `TOOL_CLI_ALLOWLIST`, `TOOL_HTTP_ALLOW_PRIVATE`, `KIRIN_TOOL_HOST_DIR`, `APPROVAL_TOKEN_SECRET`, `TOOL_APPROVER_EMAILS`, `APP_URL` |
| Telegram M3 | `TELEGRAM_ENABLED`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (≥32), `TOOL_APPROVER_TELEGRAM_IDS` (numeric user ids — never usernames) |
| Other channels | `DISCORD_*`, `WHATSAPP_*` (or `TWILIO_*`), `EMAIL_*` / `RESEND_API_KEY` / `SENDGRID_API_KEY` / `POSTMARK_API_KEY`, `COMMAND_TOKEN_SECRET` |
| Verification | `RASQ_BASE_URL`, `RASQ_TIMEOUT_MS`, `TOOL_RASQ_AI_ENDPOINT` (unset = links-only mode, no verdicts recorded) |
| MCP | `MCP_AUTH_SECRET` (rotates to revoke all bot tokens), `MCP_AGENT_TOKEN` |

## Architecture

### Layering and dependency direction

```mermaid
flowchart TD
  B["Browser<br/>office · dashboards · consoles"] --> R["src/app — RSC pages, layouts,<br/>server actions (actions.ts), API routes"]
  R --> L["src/lib — server-only domain services<br/>(policy, orchestration, SDLC, finance, audit, ai, tooling/)"]
  L --> D["src/db — Drizzle schema + seed/migrate<br/>(schema.ts, index.ts, seed.ts)"]
  D --> S[("SQLite / libSQL")]
  B -. never imports .-> L
```

- `src/lib/**` modules import `server-only`; the client bundle never sees them.
- Domain services must not import `src/app` or `src/components`. Shared workspace DTO types live in `src/lib/types.ts`. One pre-existing exception remains at `src/lib/notifications/remoteExecution.ts:213-216`; it is outside Phase 0 and is not permission to add new upward imports.
- Authorization is **re-checked on the server for every write**; the `kirin-project-role` cookie selects a simulated view, never an identity. Rank rules (`src/lib/project-policy.ts`, `hierarchy.ts`) decide who may open/archive projects, move SDLC phases, call meetings and read context documents.
- Migrations are the only DDL path: `drizzle-kit generate` produces `drizzle/<timestamp>_<name>/` (SQL + snapshot), applied by `drizzle-kit migrate` or by the runtime self-migrator on first workspace access.

### Reading: one workspace DTO

Pages render from `getWorkspace()` (`src/lib/data.ts`) — a single, composed read model. There are no per-page bespoke queries scattered through the UI; filters, pagination and normalisation happen in `src/lib` (e.g. `audit.ts` normalises seven trails, caps at 1,000 rows per trail, 25 per page).

### Writing: guarded server actions

`src/app/actions.ts` (~2,600 lines) is the only write surface for the staff console. Each action: resolves the session → re-reads the linked active owner-CEO and rank → validates input → applies the domain policy → writes → appends to `project_activity` / audit tables. Nothing "succeeds" silently; every refusal is a specific, user-readable error.

### AI provider boundary and the local fallback

```mermaid
flowchart LR
  U["chat · stand-up · meeting · SDLC report"] --> B["callProvider() — src/lib/ai.ts<br/>the ONE provider boundary"]
  B --> R{"key for this model's slot?"}
  R -->|yes| P["OpenAI / Anthropic / Google / OpenCode<br/>native tool calls honoured"]
  R -->|no / error| F["localAnswer() / localDiscussion()<br/>deterministic, from recorded facts"]
  B --> T["recordAiCall() — redacted headers,<br/>provider usage, optional capped body"]
  T --> A[("ai_calls — append-only telemetry")]
```

- Prompts are composed in layers (`prompt-layers.ts`): master prompt → role → persona → assigned skills and their definitions → rank-filtered context documents → relevant recorded facts.
- Every attempt (success, HTTP error, timeout, missing key) lands exactly one row in `ai_calls` (`ai-calls.ts`); `/ai-calls` reads the table, never re-runs the call. Headers are allowlist-redacted; bodies are stored only when the owner-CEO explicitly enables capture, truncated to the configured cap.
- The local fallback is a feature: the workspace is demonstrable offline, and every record-backed claim in a fallback reply is labelled as such.

### Controlled tool harness

The harness (`src/lib/tooling/`) is the only path to external effects. It is **code-owned, not configuration-owned**:

- **Static registry** (`registry.ts`) — 21 frozen tools (versioned inventory; Phase 2 CR-2A added `files.read_range/glob/grep/edit`), no runtime registration API:
  `files.list/read/create/update/move/archive/read_range/glob/grep/edit` (rooted at `/toolspace`), `db.projects.list/get`, `db.tasks.list/create/update`, `db.phases.update` (with a hard deny-list: `auth_users`, `auth_sessions`, `ai_models`, `approval_requests`, `remote_execution_jobs`, `notification_log`, `notifications`, `audit_runs`, `audit_archive_marks`, `ai_calls`, `tool_execution_*`), `cli.run`, `http.browse` / `http.request`, and `media.render_chart` / `media.generate_image`. Each tool declares `risk: read|write|destructive`, an `approval` mode, `timeoutMs` and a `maxResultBytes` cap (16 KB – 64 KB).
- **CLI execution boundary** — `TOOL_CLI_ALLOWLIST` is mandatory and contains case-sensitive exact executable names; unset, blank, prefix/suffix, and wildcard-like values do not enable anything. `TOOLSPACE_ROOT` defaults to `/toolspace`, never the application repository. Authorization and execution both resolve the real root/cwd and deny absolute, escaping, missing, or symlink-escaping directories. Spawn uses no shell, ignores stdin, bounds output/time, and gives the child only configured `PATH`, `LANG`, `TZ`, plus a synthesized toolspace `HOME`—never provider, database, approval, MCP, or npm secrets.
- **HTTP egress boundary** — `http.browse` and `http.request` normalize HTTP(S) URLs before numeric IPv4/IPv6 classification, including mapped IPv4 and special-use ranges. Each hop performs one `dns.lookup(..., {all:true})`, denies empty/mixed/private/reserved answers as applicable, and connects through a fresh Undici dispatcher pinned to the validated address set without rewriting the URL hostname, HTTP `Host`, HTTPS SNI, or certificate identity. Redirects are manual and capped at three followed hops; every hop is revalidated, HTTPS→HTTP is denied, and cross-origin credentials are stripped. Existing response caps remain in force.
- **Private override and scope limits** — exact `TOOL_HTTP_ALLOW_PRIVATE=1` can permit only private/local destinations outside production; `NODE_ENV=production` makes it inert, and reserved/invalid addresses always remain denied. It does not skip DNS or pinning. These controls are **not a container/VM sandbox or application-wide firewall**. An allowlisted executable remains trusted code, realpath checks are not a race-free OS sandbox, and separate outbound paths—including `media.generate_image`, providers, and Agent Swarm—are not covered by this HTTP guard.
- **One orchestrator** (`orchestrator.ts`) validates the envelope, checks arguments against JSON-schema + prototype-pollution guards, enforces idempotency keys, applies the authorization predicate **twice** (queue entry and pre-execution), and records an event for every transition (`tool_execution_events` is append-only, hashes only).
- **MCP access** uses the same orchestrator: `/api/mcp` (bearer, HMAC-signed bot tokens minted by `npm run mcp:token`, rotatable via `MCP_AUTH_SECRET`) and `npm run mcp:stdio` for local clients. Rate-limited (`mcp-rate-limit.ts`).
- **Read-only operator CLI** (`npm run kirin-tool`) inspects health, registered policy and individual requests; it cannot approve, execute or write.

### Approval loop

```mermaid
flowchart TD
  A["Tool call from chat or MCP"] --> B{"harness + flags on?"}
  B -->|no| C["Plain reply, unchanged path"]
  B -->|yes| D["Advertise granted tools only<br/>from the static registry"]
  D --> E{"risk"}
  E -->|read| F["Run inline; result ≤ 50,000 bytes<br/>fed back into the same turn"]
  E -->|write| G["Persist awaiting_approval<br/>nothing executed"]
  G --> H["Signed 24h challenge;<br/>only SHA-256 hashes stored"]
  H --> I["Approval e-mail / Telegram buttons"]
  I --> J["Human decision<br/>authenticated POST + CSRF"]
  J --> K{"bearer, audience, hash,<br/>policy, status still valid?"}
  K -->|no| L["Fail closed: 401 / 403 / 409 / 410"]
  K -->|yes| M["Compare-and-set → runs exactly once"]
  M --> N["succeeded | failed + event trail"]
```

Key properties: challenges expire in **24 h**, bearers exist only in the outbound message, arguments are hash-bound at decision time, approver identity is **server-resolved** (the Telegram approver must appear in `TOOL_APPROVER_TELEGRAM_IDS`; e-mail approvers in `TOOL_APPROVER_EMAILS`), and the one executor is `POST /api/tool-approvals/[requestId]` — the CEO chat's "decide" button, the e-mail links and the Telegram callbacks all funnel there.

## Data model

52 tables (`src/db/schema.ts`), grouped by responsibility. Append-only tables are marked †.

| Group | Tables |
| --- | --- |
| Identity & access | `auth_users`, `auth_sessions`, `visitors` |
| Employee workstation | `employee_accounts`, `employee_sessions`, `employee_account_events`†, `employee_presence`, `employee_workstation_preferences`, `employee_fallback_tasks` |
| Swarm coordination | `agent_swarm_mappings`, `orchestration_events`† |
| Roster & agents | `ai_models`, `skills`, `agents`, `agent_skills`, `dress_code_days`, `app_state` |
| Chat & memory | `chat_messages`, `chat_sessions`, `chat_memories`, `chat_feedback`†, `assistant_settings` |
| Delivery / SDLC | `projects`, `project_members`, `tasks`, `project_phases`, `project_reports`†, `project_status_requests`, `project_activity`†, `project_sprints`, `project_sprint_snapshots`†, `scrum_notes`† |
| Finance | `project_budgets`, `finance_entries`†, `revenue_entries`† (IDR, integer minor units) |
| Knowledge & meetings | `context_documents`, `meetings`† |
| Notifications & approvals | `notifications`, `notification_log`†, `approval_requests`, `remote_execution_jobs` |
| Tool harness | `tool_execution_requests`, `tool_approvals` (single-use), `tool_execution_events`†, `tool_telegram_updates` |
| Audit & telemetry | `audit_runs`†, `audit_archive_marks`†, `ai_calls`† |
| Verification (RASQ) | `verification_links`, `verification_snapshots`, `verification_snapshot_runs` |
| Lifecycle | `enterprise_resets`† |

Schema changes: edit `src/db/schema.ts` → `npm run db:generate` → review the SQL under `drizzle/` → `npm run db:migrate`. Never hand-edit applied migrations; snapshots must stay consistent with the SQL. The runtime migrator applies pending folders automatically on first workspace access (failures are logged, not thrown, so a read-only boot does not crash).

## Security model

| Control | Implementation |
| --- | --- |
| Staff session | `kirin-session` cookie = opaque id; revocable rows in `auth_sessions` with `userAgentHash`; bootstrap via `WORKSPACE_INITIAL_PASSWORD`; shared case-folded login with one unique operator (`auth_users_single_operator_idx`) |
| Edge gate | `src/proxy.ts` middleware: allow-list of public paths; everything else redirects to `/login`; `AUTH_DISABLED=1` bypasses outside production only |
| Rank/role rules | Re-read server-side on every action (`project-policy.ts`, `hierarchy.ts`); the operator cookie only selects the simulated view |
| Tool approvals | 24 h signed challenge; SHA-256 hashes only at rest; arguments hash bound at decision; CAS status transition; single executor; per-request event trail |
| Webhook security | Telegram: `X-Telegram-Bot-Api-Secret-Token` compared before body read; WhatsApp: HMAC over raw body (`WHATSAPP_APP_SECRET`); Discord: Ed25519 public key; all via `notifications/webhook-security.ts` |
| Deny-list | Tool DB adapter refuses sensitive tables (see [harness](#controlled-tool-harness)); `files.*` confined to `TOOLSPACE_ROOT`, resolved server-side |
| Telemetry hygiene | `ai_calls` redacts headers to an allowlist; body capture is opt-in, capped and labelled |
| Audit integrity | Seven trails, append-only; retention **marks** rows (`audit_archive_marks`) — nothing is ever deleted; CSV export is generated from the same query |
| Demo mode | `AUTH_DISABLED=1` — unauthenticated, advisory gates, clean-start/retention/body-capture writes refused; disposable databases only |
| Employee sessions | Separate principal (`kirin-employee-session` cookie), opaque token, scrypt passwords, forced first change, live DB re-read, atomic revoke on deactivate/reset, per-IP sign-in limit, URL ⇔ principal match; `/smart-workstation` shares this same principal and uses an allowlisted return destination |
| Smart workstation | Employee preferences are account-scoped; Agent Swarm manager operations resolve manager, target employee and bot department server-side; external API key stays in server environment; task dispatch is fail-closed behind an operator attestation; KIRIN fallback handoffs are same-department, session-bound, size-limited and monotonic; Smart Workstation renders an isolated private room and does not publish or poll shared-office presence; room settings are bounded and employee-account-scoped; task bodies are not stored in the orchestration event trail |
| Dependencies | `package-lock.json` is committed (restored here); Docker builds with `npm ci`, image runs non-root, read-only |

## Project structure

```
├── Dockerfile · compose.yaml      # 3-stage image; non-root, read-only, healthchecked
├── drizzle/                       # 33 migration folders (SQL + snapshot) — apply with db:migrate
├── glb/ → public/glb/             # avatar/bot sources → served assets (npm run glb:generate)
├── scripts/                       # kirin-tool (read-only CLI), kirin-mcp (stdio MCP), QA helpers
├── src/
│   ├── proxy.ts                   # session gate (middleware) — public path allow-list
│   ├── app/                       # (staff) route group: 26 pages + actions.ts + auth-actions.ts
│   │   └── api/                   # 15 route handlers: chat, scrum, meetings, mcp, notify/*, employee/chat,
│   │                              # tool-approvals, tools, audit/export, health
│   ├── components/                # per-domain consoles (agents, management, office, finance, …)
│   ├── db/                        # schema.ts · index.ts (client) · seed.ts (self-migrate + demo seed)
│   └── lib/                       # server-only domain services (see Architecture)
├── toolspace-dev/                 # local, ISOLATED tool root for development (never use for prod data)
└── .env.example                   # canonical, commented environment reference
```

Inside the app, `/guide` renders the living architecture guide (Mermaid diagrams for the data flow, approval loop, audit, finance, SDLC styles, context assembly) — when you change a flow, change the guide with it.

## Verification status and known findings

Verified on **2026-11-26** against commit `e132615` + this branch's additions (Node v22.22.3, npm 10.9.8):

| Check | Result |
| --- | --- |
| `npm run typecheck` | ✅ passes |
| `npm run lint` | ✅ passes |
| `npm run build` | ✅ passes — 26 pages, 17 API routes, `ƒ Proxy` middleware |
| Boot smoke (flag `EMPLOYEE_VIEW_ENABLED=1`, scratch DB) | ✅ `/api/health` 200; `/employee` gate 200; unauthenticated workstation/password redirect to `/employee`; cookie + `mustChangePassword` → forced change (chat 403); after change → workstation 200 rendering employee + bot; chat GET creates thread, POST answers (local fallback) with `owner_id` NULL; staff-owned `emp-*` thread → 404; staff-format session id → 400; flag off → `/employee` disabled notice, API 404; deactivation revokes access immediately |
| `npm start` + `GET /api/health` | ✅ `{"ok":true}`; `/` 307 → `/login`; `/login` 200 |

Verified again on **2026-11-27** on branch `arena/17afcb97-kirin` (Node v22.22.3, npm 10.9.8; `npm ci --ignore-scripts` from clean `node_modules`):

| Check | Result |
| --- | --- |
| `npm run typecheck` | ✅ passes |
| `npm run lint` | ✅ passes |
| `npm run build` | ✅ passes — route table unchanged (26 pages, 17 API routes); voice code confirmed in the client bundle (`.next/static/chunks/*`) |
| Boot smoke, flag off (scratch DB) | ✅ `/employee` 200 with the disabled notice; `GET`/`POST /api/employee/chat` → `404 {"error":"Not found."}` |
| Boot smoke, flag on (scratch DB) | ✅ `/employee` gate renders (workspace ID + sign-in); unauthenticated `/employee/<uuid>/workstation` redirects to `/employee`; migration applies clean on an empty scratch DB |
| `Voice-01`…`Voice-09` | ⏳ manual browser scenarios — require Chrome/Edge (Firefox as negative control) and a microphone; not executable in this CI-less workspace. See `docs/change-requests/20261127T055917Z-employee-view-test-scenarios.md` §18 — run them before release. |

Smart workstation verification on **2026-11-27** (Node v22.22.3, npm 10.9.8; current branch):

| Check | Result |
| --- | --- |
| `npm run typecheck` / `npm run lint` | ✅ both pass |
| `npm test` | ✅ 16 tests pass (preference compatibility, per-display HTML/URL content and transform bounds, matched 2D/3D yaw, top-down drag bounds, return-target allowlist, department scope, pinned Agent Swarm adapter contracts, dispatch default-off behavior, and local fallback input/state transitions) |
| `DATABASE_URL=file:/tmp/kirin-smart-room-interactive.db npm run db:migrate` | ✅ all migrations apply on a fresh scratch database, including workstation room preferences, active-mapping uniqueness, fallback queue, and interactive room layout/display migration `20261128210837_slippery_nick_fury` |
| `npm run build` | ✅ passes — 27 pages and 20 API routes; existing Turbopack dynamic-filesystem tracing warnings remain in tool adapters |
| Boot smoke, `EMPLOYEE_VIEW_ENABLED=1` | ✅ `/smart-workstation` and `/employee` return 200; smart login has its closed `returnTo` value; preferences, swarm, and fallback APIs reject unauthenticated requests with 401; `/api/health` returns `{"ok":true}` |
| Private floorplan route smoke | ✅ `/smart-workstation/floorplan` returns the employee-session redirect when anonymous; preference PATCH remains unauthorized without the employee session |
| 2D drag/display rendering walkthrough | ⏳ unit coverage verifies bounded drag translation for every default room item; no authenticated browser walkthrough was available to manually exercise the side-by-side 3D preview, pointer dragging, rotation controls, URL embedding, or large-display HTML/Mermaid rendering |
| Authenticated manager/employee fallback walkthrough | ⏳ not run; disposable preview has no seeded employee credentials. Local create/read/acknowledge/complete path is covered by bounded-input/state-transition unit tests, but requires a browser test with manager and employee sessions before release |
| External integration smoke | ⏳ no live Agent Swarm runtime, Gmail OAuth or Jira MCP server configured; Gmail/Jira remain setup-required, Agent Swarm mapping/model controls need operator environment setup, dispatch stays disabled pending a verified runtime read-only policy, and the KIRIN-local manual handoff queue is designed to work without the external service |

Findings from the review, in decreasing severity:

1. **`package-lock.json` was missing** while `Dockerfile`, `compose.yaml` and any `npm ci` flow hard-require it (`COPY package.json package-lock.json ./` fails the build outright). **Restored on this branch** (`npm install` on 2026-11-26; `npm ci --ignore-scripts` now succeeds). If you regenerate the lockfile, keep both files in sync.
2. **Loader portability (resolved in Phase 0).** The app and MCP entry points now share direct TypeScript transpilation plus alias/relative resolution on Node 20 and 22, with real `server-only` loading. Tests remain excluded from the production image.
3. **CI workflow added; repository settings remain human-owned.** `.github/workflows/ci.yml` now runs the blocking Node 20/22 matrix. Branch protection, required-check selection and secret scanning are not configured by this change and still require a GitHub administrator.
4. **Database filename drift**: `.env.example` sets `file:./kirin-ai.db`; `src/db/index.ts` and `drizzle.config.ts` default to `file:./kirin.db`. Harmless (env wins) but confusing — pick one.
5. **`next.config.ts` carries a personal tunnel origin** (`donated-untrue-hydroxide.ngrok-free.dev`) in `allowedDevOrigins`. Dev-only, but it should be env-driven or removed before exposing a deployed instance.
6. **Runtime floor (resolved in Phase 0).** `package.json` now requires Node `>=20.18.1`, matching the direct `undici@7.30.2` runtime dependency; CI verifies Node 20 and 22.
7. **LICENSE is a single line** (`COPYRIGHT © 2026 PT Radius Data Solusi`) — fine for proprietary, but make the all-rights-reserved intent explicit.
8. **IDR formatting**: money is integer rupiah (no minor unit in circulation) — deliberate; keep every finance amount a `bigint`-safe integer, never a float.
9. **`AUTH_DISABLED=1`** is honoured in production-adjacent paths; the banner only helps if read — do not ship it enabled.

## Roadmap and milestones

Naming follows the code's own milestone tags (Dockerfile header, `.env.example`, `tooling/`):

- **M1 — Harness core**: static registry, orchestrator, policy v1, persistence, event trail, MCP transports (`/api/mcp`, `mcp:stdio`), read-only `kirin-tool` (PR D). ✅ in tree
- **M2 — Approvals & packaging**: signed 24 h e-mail challenges, CAS transitions, 3-stage Dockerfile hardening, compose stack. ✅ in tree
- **M3 — Telegram approvals**: webhook ingress with secret-token verification, approver allow-list, callback dedupe table. ✅ in tree
- **Verification — Option C (RASQ-Ai)**: pull-based evidence ingestion into `verification_*`; links-only mode when `RASQ_BASE_URL` is unset. ✅ in tree
- **Change management**: all new work flows through the agentic change-request process in [`docs/agentic-change-request-workflow.md`](docs/agentic-change-request-workflow.md) — including the option to run the harness itself as the execution layer.

## Contributing

1. Open a **Change Request** from [`.github/ISSUE_TEMPLATE/change-request.md`](.github/ISSUE_TEMPLATE/change-request.md).
2. Follow the agentic workflow in [`docs/agentic-change-request-workflow.md`](docs/agentic-change-request-workflow.md) — triage → plan (mini-ADR) → implementation → verification → human approval → merge. In-repo prompt and CR artifacts are UTC datetime-prefixed per [`docs/document-versioning.md`](docs/document-versioning.md).
3. Non-negotiables: `npm run typecheck && npm run lint && npm test && npm run build` green, with the Node 20/22 `ci` matrix passing on the PR head; no secrets in the diff; migrations generated, never hand-written; `/guide` and this README updated when a flow changes; write tools stay behind the harness.
4. Use conventional-style commits (`feat:`, `fix:`, `docs:`…), one logical change per commit, and reference the change-request number in the PR.

## License

© 2026 PT Radius Data Solusi. All rights reserved. See [LICENSE](LICENSE). This repository and its documentation are proprietary; do not distribute without written permission.

### SDLC virtual files and skill playbooks

The internal virtual filesystem is default-off and does not add any external tools.
`npm run qa:vfs` exercises it against temporary local SQLite databases. Operators can
set the master gate and individual mount gates in `.env.example`; only the literal
`true` enables a gate. Disable the relevant gates to roll back behavior without
removing persisted data.

Skill bundles are authored under `.agents/skills/<slug>/SKILL.md`. Run
`npm run skills:sync -- --check` to validate repository bundles without writing
the database. After applying migrations, `npm run skills:sync` backfills
unambiguous slugs and imports validated bundles into the configured database.
Existing non-empty DB playbooks win; an intentional override requires
`npm run skills:sync -- --force --reason "Reviewed change"`. Review the reported
conflicts and retain the command output for forced changes. Runtime skill reads
come only from the database, and recommended tools do not grant permissions.

The Phase 2 sandbox is **not deployable** yet. The `sandbox-verify` CI job checks
request validation and authentication only; it does not establish container
isolation. See the [worker status](sandbox-worker/README.md) and
[CR-2F evidence](docs/change-requests/evidence/phase2-cr-2f.md).

### Delegated sub-agent review (Phase 3 CR-3A/CR-3B, default off)

CR-3A added an identity and context substrate with no runtime caller; CR-3B added a bounded,
**synchronous** dispatcher and one surface that uses it. Nothing here is enabled by default, and
nothing here can approve, complete or advance a phase, accept risk, merge or release.

| Gate (exact string `true` only) | Default | Effect |
| --- | --- | --- |
| `SDLC_DELEGATION_ENABLED` | `false` | Master gate. Off ⇒ every dispatch refuses with a typed `disabled` and issues **zero** database reads. |
| `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` | `false` | Lets `generatePhaseArtifacts` compose the phase **review** from bounded child findings. Does nothing unless the master gate is also exactly `true`. |
| `SDLC_FANOUT_MEETINGS_ENABLED` | `false` | Lets a meeting fan out so each invited bot answers once under its own identity. Also requires the master gate. A meeting only fans out when every attendee belongs to exactly one common active project; otherwise the deterministic transcript is kept. |
| `SDLC_PHASE_GATES_ENABLED` | `false` | Enables independent phase-gate evaluation, staff decision/risk ledgers, and the guarded `completed` writer. Off ⇒ the legacy lifecycle writer path is unchanged and no gate rows are read or written. |
| `SDLC_RISK_ACCEPTANCE_ENABLED` | `false` | Allows bounded, staff-only risk acceptance for an exact project/phase/evidence/criterion/verdict. Effective only when `SDLC_PHASE_GATES_ENABLED` is also exactly `true`. |
| `SDLC_MODEL_COST_ENABLED` | `false` | Master gate for observational model-cost postings (Phase 3E). Off ⇒ zero reads of `model_pricing`/`agent_cost_postings` and the telemetry write path is byte-identical. CR-3E never enables it. |
| `SDLC_COST_BUDGETS_ENABLED` | `false` | Allows project-budget evaluation and the circuit breaker that opens the 3C async pause control. Effective only when `SDLC_MODEL_COST_ENABLED` is also exactly `true`. Foreground human work is never blocked. |
| `SDLC_CR_DOGFOOD_ENABLED` | `false` | Master gate for the Phase 3F internal CR-workflow dogfooding graph (`src/lib/sdlc-harness/cr-graph/**`). Off ⇒ every entrypoint refuses with `disabled` and issues **zero** database reads. Child stages also require `SDLC_DELEGATION_ENABLED=true`. |

What a fan-out does, in order: check the master gate; validate the batch; refuse a nested
dispatch; apply the rank-direction policy; then verify **every** child against `agents ⋈
project_members ⋈ active projects`. One refusal fails the whole batch and no child runs — there
is no partial dispatch. Admitted children get only their own brief, rank-filtered context and
assigned skills; their reply is parsed into bounded, redacted findings, and only that validated
value crosses back. Every child call records `ai_calls.actor_id` as **the child**, never the
caller.

Bounds are fixed constants, not environment knobs: 8 children per batch, 2 concurrent, one model
call per child, and a 45 s per-child wall-clock bound. The bound sits above the provider's own
30 s transport timeout because the transport owns the only abort signal: the dispatcher stops
waiting, it cannot cancel the request. An abandoned child is never retried, and a late finish is
ignored.

The composed review is advisory only: sections are labelled as advisory, findings are quoted as
data with heading markers stripped, reviewers that failed are named with their outcome, and the
`sourceLabel` is a fixed composite label. `source` becomes `model` only when a validated finding
is actually present — with zero survivors the deterministic local artifact is returned unchanged.
Reviewers come from the active project's membership, resolved by skill slug with an agent-name
fallback; if a remit has no verified member the fan-in fails closed and names the gap rather
than substituting the project lead.

A meeting follows the same admission rules. Its scope is **derived, not chosen**: the one active
project every attendee (caller included) belongs to. If the attendees share no such project, or
share several, no scope is claimed and the meeting keeps the deterministic transcript — so in a
workspace with more than one project in common, meetings simply do not fan out. That is
deliberate: a guessed project would authorise a child against a project the meeting may not
concern.

Known limits, stated so nobody infers more: the fan-in covers the review artifact only (the
report keeps the single-author path); a meeting fan-out replaces the single-model transcript
rather than adding to it; durable/asynchronous work and cost accounting are **not** part of this.
Phase-gate evaluation is the separate CR-3D surface below. See the [CR-3B plan](docs/change-requests/20261202T152130Z-cr-phase3-cr-3b-fanout-execution-plan.md)
and [evidence](docs/change-requests/evidence/phase3-cr-3b.md).

### Independent phase gates (Phase 3 CR-3D, default off)

When `SDLC_PHASE_GATES_ENABLED` is exactly `true`, completing any of the seven phases requires a
current deterministic evidence evaluation, an independent server-resolved reviewer, and an
append-only staff decision bound to the exact project/phase/evidence digest. Reviewer resolution
additionally requires `SDLC_DELEGATION_ENABLED=true`. The next phase starts only inside the same
guarded transaction. `failed`, `stale`, `absent`, `inconclusive`,
`not-configured`, and `unlinked` verdicts block by default; a separately flagged, bounded staff
risk acceptance can cover only the exact emitted finding and never substitutes for the human
decision. Advisory/local/model reviews are labeled **Advisory — not approval** and cannot change
eligibility. Demo mode cannot record decisions or risk acceptance. Flags off preserve the legacy
lifecycle path. See the [CR-3D plan](docs/change-requests/20261202T224116Z-cr-phase3-cr-3d-gate-execution-plan.md)
and [evidence](docs/change-requests/evidence/phase3-cr-3d.md).

### Phase 3C durable async ledger & bounded runner (off by default)

CR-3C (completed in CR-3C.2) provides an internal, server-only durable task ledger
(`agent_async_tasks` + append-only `agent_async_task_events`) and bounded reconciliation runner
(`src/lib/sdlc-harness/async/{flags,tasks,runner,audit}.ts`) with **no public HTTP route, cron
scheduler, daemon, production executor, or chat-path wiring**. Both `SDLC_ASYNC_TASKS_ENABLED`
and `SDLC_DELEGATION_ENABLED` must be the exact literal `"true"` for admission, claiming,
reconciliation, and resumption; both default to `false` and remain off after merge.

- **Admission & bounds:** `admitTask` resolves active project/member/rank bindings server-side,
  refuses while the global pause control is missing or paused, enforces unique `(parentKey,
  launchKey)` and `(parentKey, idempotencyKey)` with `bodyHash` conflict checks, clamps deadlines
  to `1–60 min` (default `15 min`), and clamps `maxAttempts` to `1–3` (default `3`).
- **Bounded reconciliation & fail-closed retry:** `runner.ts` caps passes at `32` rows,
  concurrency `2`, and `30 s` wall-clock budget. Expired claims dead-letter immediately as
  `unsafe_retry` by default unless the caller explicitly classifies the task as retry-safe
  (`isRetrySafe`), in which case it reclaims `running -> queued` up to `maxAttempts` before
  escalating to `dead_letter` (`exhausted`). `consumePendingResumptions` couples
  `resumeStatus: "pending" -> "resumed"` and `sdlc.async.parent_resumed` inside one
  `BEGIN IMMEDIATE` transaction with a caller-supplied idempotent parent receipt handler.
- **Drain & rollback:** setting `SDLC_ASYNC_TASKS_ENABLED=false` halts ordinary async paths with
  zero DB reads; operator-invoked `sweepDeadlines()` remains callable off-flag to drain elapsed
  deadlines. Cancellation and timeout sweeps fence claims but cannot prove an external side
  effect stopped. See the [CR-3C.2 plan](docs/change-requests/20261203T070033Z-cr-phase3-cr-3c-async-completion-execution-plan.md),
  [initial partial evidence](docs/change-requests/evidence/phase3-cr-3c.md), and
  [completion evidence](docs/change-requests/evidence/phase3-cr-3c-completion.md).

### Phase 3E observational cost governance (off by default)

CR-3E adds labeled cost *observations*, not accounting: staff-maintained model pricing in
`model_pricing` and an append-only `agent_cost_postings` ledger with one row per provider call
when — and only when — provider usage and an unexpired price both exist. Missing data yields an
`unknown` result and **no** number; the gap stays derivable from `ai_calls`. Estimates are
labeled `kirin-obs-estimate.v1` in integer minor units, and promotion into `finance_entries` is
a session-gated staff server action (`promoteCostPostingAction`) that is idempotent through a
promotion marker — there is no UI surface. Budgets read the existing staff-owned
`project_budgets` row; a breach opens the 3C async pause control (the single breaker path),
resume happens only through a recorded staff decision (`resumeCostBreakerAction`), and
foreground human work is never blocked. `SDLC_MODEL_COST_ENABLED` and
`SDLC_COST_BUDGETS_ENABLED` both default to `false`, are never enabled by CR-3E, and would
need a separate approved operational CR to turn on. See the
[CR-3E plan](docs/change-requests/20261203T043430Z-cr-phase3-cr-3e-financial-governance-execution-plan.md)
and [evidence](docs/change-requests/evidence/phase3-cr-3e.md).

### Phase 3F CR-workflow dogfooding (off by default)

CR-3F wires the repository's own change-request workflow (`docs/agentic-change-request-workflow.md`)
as a default-off, server-side graph under `src/lib/sdlc-harness/cr-graph/` backed by an additive
append-only status ledger (`cr_workflow_events`):

- **Default-off & identity boundaries:** `SDLC_CR_DOGFOOD_ENABLED` defaults to `false` (exact
  literal `"true"` required; zero DB reads when off). Child stages (triage, plan drafting,
  verification evidence) additionally require `SDLC_DELEGATION_ENABLED=true`, resolve identity via
  Phase 3A `resolveDelegationPrincipal`, and intersect grants with `tool.risk === "read"` for
  read-only stages.
- **Explicit P-2 boundary (no automated code execution):** implementation remains human /
  branch-based because the sandbox execution engine (`P-2`) is unresolved. Any autonomous request
  for `execute_implementation_code` is refused fail-closed with `p2_execution_blocked`.
- **Human governance gates remain invariant:** triage drafts are advisory (never post to GitHub or
  approve scope); plan drafts queue governed `files.create` v1 requests awaiting human approval
  and enforce UTC versioning (`docs/document-versioning.md`), immutability, and `Status: Draft`;
  verification (`verify.ts`) is 100% spawn-free, validates the frozen 9-check §8 manifest
  (exercised externally via `scripts/qa-cr-verify.mjs`), and escalates to `escalated_human` after
  3 server-derived repair failures. All 11 autonomous-authority actions (plan self-approval, PR
  approval/merge, release, risk acceptance, flag flip, issue close, direct GitHub writes, etc.)
  are refused and audited. See the
  [CR-3F plan](docs/change-requests/20261203T063313Z-cr-phase3-cr-3f-dogfooding-execution-plan.md)
  and [evidence](docs/change-requests/evidence/phase3-cr-3f.md).
