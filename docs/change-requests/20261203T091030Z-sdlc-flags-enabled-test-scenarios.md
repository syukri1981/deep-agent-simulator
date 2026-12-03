# Guided Test Scenarios — Testing RATIH with `SDLC_*` Variables Enabled (`true`)

Version: 20261203T091030Z · Status: draft — issued against `main` @ `c74e58cf4007b1a71a8044b7488f5cb0cc492cd5` (post-PR #36, Phase 3 complete default-off) · Type: guided QA & verification playbook

- **Scope:** Step-by-step local / isolated-scratch testing of every `SDLC_*` feature flag across **Phase 2** (`SDLC_VFS_*`, `SDLC_SKILLS_*`) and **Phase 3** (CR-3A through CR-3F: delegation, fan-out/fan-in, durable async work, independent phase gates, observational cost governance, and CR-workflow dogfooding).
- **Governance references:**
  - Phase 3 Master Plan: [`docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md`](20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md) (§8–§10)
  - Evidence files: [`phase3-cr-3a.md`](evidence/phase3-cr-3a.md), [`phase3-cr-3b.md`](evidence/phase3-cr-3b.md), [`phase3-cr-3c.md`](evidence/phase3-cr-3c.md), [`phase3-cr-3c-completion.md`](evidence/phase3-cr-3c-completion.md), [`phase3-cr-3d.md`](evidence/phase3-cr-3d.md), [`phase3-cr-3e.md`](evidence/phase3-cr-3e.md), [`phase3-cr-3f.md`](evidence/phase3-cr-3f.md)
  - Flag reference: [`.env.example`](../../.env.example) (lines 248–327) · Versioning: [`docs/document-versioning.md`](../document-versioning.md)

> **SAFETY WARNING — LOCAL / SCRATCH TESTING ONLY**
>
> All `SDLC_*` boolean flags ship **`false` by default** and **must remain `false`** in `.env.example`, staging, and production unless authorized by a separate approved operational CR.
>
> 1. **Always use a disposable scratch database** (`DATABASE_URL=file:/tmp/sdlc-qa.db`) — never run these scenarios against a production or real workspace database, and never create a stray `ratih.db` in the repository root.
> 2. **Known pre-enablement caveats** (safe to test locally on a single-process scratch DB, but **block** multi-process staging/production enablement until resolved in follow-up CRs):
>    - **`F-3D-2` (CR-3D):** `SDLC_PHASE_GATES_ENABLED` / `SDLC_RISK_ACCEPTANCE_ENABLED` rely on SQLite `BEGIN IMMEDIATE` + conditional writes; deployment-wide multi-process serialization / CAS column proof is still open.
>    - **`F-03E-4` (CR-3E):** `promoteCostPostingAction` resolves `projectId` via `ai_calls.agent_task_id`, which no runtime caller populates yet (returns `no_project` unless seeded with correlation).
>    - **`P-2` (`F-03F-2`, CR-3F):** Code execution sandbox is unresolved; CR-3F implementation remains human/branch-based (`execute_implementation_code` always refuses with `p2_execution_blocked`).

---

## 0. Complete `SDLC_*` Variable Reference & Dependency Map

Every boolean `SDLC_*` flag uses **exact-literal string comparison (`=== "true"`)**. Values such as `"1"`, `"TRUE"`, `"True"`, `"yes"`, or `" true "` are treated as **`false`** (fail closed).

### 0.1 Phase 2 — Internal SDLC Virtual Filesystem & Skills (9 booleans + 6 numeric bounds)

| Variable | Default | Depends on | Runtime surface when `"true"` |
| :--- | :--- | :--- | :--- |
| `SDLC_VFS_ENABLED` | `false` | — (master) | Internal server-side VFS (`src/lib/sdlc-harness/composite-backend.ts`); not a model tool |
| `SDLC_VFS_SCRATCH_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` | Per-principal/thread scratch mount |
| `SDLC_VFS_CONTEXTS_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` | Rank-filtered read-only contexts mount |
| `SDLC_VFS_TOOLSPACE_READ_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` **and** `TOOL_FILES_ENABLED=1` | Confined read-only toolspace mount |
| `SDLC_VFS_MEMORIES_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` | Scoped/audience-checked versioned memories |
| `SDLC_VFS_ARTIFACTS_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` | Project-membership versioned artifacts + `publishSdlcArtifact` server action (`src/app/actions.ts:2670`) |
| `SDLC_VFS_SKILLS_ENABLED` | `false` | `SDLC_VFS_ENABLED=true` **and** `SDLC_SKILLS_DISCLOSURE_ENABLED=true` | Rank-filtered skills mount |
| `SDLC_SKILLS_DISCLOSURE_ENABLED` | `false` | — | Injects rank-filtered skill pointers in `POST /api/chat`, `POST /api/employee/chat`, and `src/lib/assistant.ts` |
| `SDLC_VFS_MODEL_CONTEXT_ENABLED` | `false` | — | Staff-owned text-only playbook context for explicitly referenced playbooks in `POST /api/chat` |
| `SDLC_VFS_MAX_FILE_BYTES` | `65536` | bounds `4096..262144` | Max single VFS file size |
| `SDLC_VFS_MAX_THREAD_BYTES` | `1048576` | bounds `65536..4194304` | Max per-thread VFS storage |
| `SDLC_VFS_MAX_PATHS` | `256` | bounds `16..2048` | Max paths per thread |
| `SDLC_VFS_SCRATCH_TTL_SECONDS` | `259200` | bounds `3600..2592000` | Scratch entry TTL (default 72 h) |
| `SDLC_VFS_GREP_MAX_MATCHES` | `100` | bounds `1..500` | Max grep hits returned |
| `SDLC_VFS_READ_MAX_LINES` | `500` | bounds `1..2000` | Max lines returned per VFS read |

### 0.2 Phase 3 — Multi-Agent SDLC & Gate Governance (9 booleans)

| Variable | Sub-CR | Default | Depends on | Where to test when `"true"` |
| :--- | :--- | :--- | :--- | :--- |
| `SDLC_DELEGATION_ENABLED` | 3A | `false` | — (master) | Server-only delegation substrate + `npm run qa:delegation` + prerequisite for 3B, 3C, 3D reviewer, 3F child stages |
| `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` | 3B | `false` | `SDLC_DELEGATION_ENABLED=true` | **Browser UI:** `/dashboard` → Project Lifecycle Panel → generate phase reports (`generateProjectPhaseReports` / `src/lib/sdlc-reports.ts`) |
| `SDLC_FANOUT_MEETINGS_ENABLED` | 3B | `false` | `SDLC_DELEGATION_ENABLED=true` | **Browser UI / HTTP API:** `POST /api/meetings` (`src/lib/meetings.ts`) |
| `SDLC_ASYNC_TASKS_ENABLED` | 3C / 3C.2 | `false` | `SDLC_DELEGATION_ENABLED=true` | Server-only async ledger & bounded runner (`src/lib/sdlc-harness/async/**`) + `scripts/qa-async-reconcile.mjs` (no HTTP route or daemon) |
| `SDLC_PHASE_GATES_ENABLED` | 3D | `false` | — (reviewer resolution also needs `SDLC_DELEGATION_ENABLED=true`) | **Browser UI:** `/dashboard` → Project Lifecycle Panel → **`PhaseGatePanel`** + guarded `setProjectPhaseStatus` (`src/lib/project-phase-service.ts`) |
| `SDLC_RISK_ACCEPTANCE_ENABLED` | 3D | `false` | `SDLC_PHASE_GATES_ENABLED=true` | **Browser UI:** `/dashboard` → `PhaseGatePanel` → **"Accept this exact risk"** & **"Revoke"** buttons |
| `SDLC_MODEL_COST_ENABLED` | 3E | `false` | — | **Runtime + Server Action:** `recordAiCall` (`src/lib/ai-calls.ts`) writes append-only `agent_cost_postings`; `promoteCostPostingAction` (`src/app/actions.ts:3200`) |
| `SDLC_COST_BUDGETS_ENABLED` | 3E | `false` | `SDLC_MODEL_COST_ENABLED=true` | **Runtime + Server Action:** budget breach opens 3C `pauseBackgroundTasks()` breaker; `resumeCostBreakerAction` (`src/app/actions.ts:3171`) |
| `SDLC_CR_DOGFOOD_ENABLED` | 3F | `false` | Child stages also need `SDLC_DELEGATION_ENABLED=true` | Server-only CR graph (`src/lib/sdlc-harness/cr-graph/**`) + `scripts/qa-cr-verify.mjs` + `/guide` diagram |

---

## 1. Environment Bootstrap & Disposable Scratch Setup

Run all commands from the repository root (`/home/user/deep-agent-simulator` or your local clone).

### Step 1.1 — Prepare a clean scratch database (never touch `ratih.db`)

```bash
export QA_DB="/tmp/sdlc-qa-$(date -u +%Y%m%dT%H%M%SZ).db"
rm -f "$QA_DB" "$QA_DB-wal" "$QA_DB-shm"
unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN DATABASE_AUTH_TOKEN

# Apply all migrations (including Phase 2 & Phase 3 additive tables)
DATABASE_URL="file:$QA_DB" npm run db:migrate

# Verify idempotency (second run must exit 0 cleanly)
DATABASE_URL="file:$QA_DB" npm run db:migrate
```

### Step 1.2 — Start the local app with selected `SDLC_*` flags enabled

Use **one** terminal to run the Next.js server with your target `SDLC_*` profile (start with one subsystem at a time, then finish with the combined all-on profile in Section 9):

```bash
# Example: Phase 3 browser-visible surfaces enabled on scratch DB (port 3000)
DATABASE_URL="file:$QA_DB" \
SDLC_DELEGATION_ENABLED="true" \
SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED="true" \
SDLC_FANOUT_MEETINGS_ENABLED="true" \
SDLC_PHASE_GATES_ENABLED="true" \
SDLC_RISK_ACCEPTANCE_ENABLED="true" \
SDLC_MODEL_COST_ENABLED="true" \
SDLC_COST_BUDGETS_ENABLED="true" \
npm run dev
```

Wait until Next.js reports ready on `http://127.0.0.1:3000`, then confirm health in a second terminal:

```bash
curl -fsS http://127.0.0.1:3000/api/health
# Expected: {"ok":true}
```

### Step 1.3 — Sign in as IT Management (required for human-authority gates)

1. Open `http://127.0.0.1:3000/login` in Chrome/Edge/Firefox.
2. On first boot of a fresh scratch DB, the app seeds default staff accounts and projects automatically (or register/sign in with the seeded operator account).
3. Confirm you are **NOT** in Demo Mode (Demo Mode intentionally has **zero human authority** for Phase 3D gates, risk acceptances, and Phase 3E/3F staff actions).

### Step 1.4 — Optional quick DB inspection one-liner

Whenever a scenario asks you to inspect SQLite rows in `$QA_DB`, run:

```bash
node -e '
  const { createClient } = require("@libsql/client");
  const c = createClient({ url: process.env.DATABASE_URL });
  c.execute(process.argv[1]).then((r) => console.table(r.rows));
' "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

*(Prefix with `DATABASE_URL="file:$QA_DB"`.)*

---

## 2. Baseline & Exact-Literal Flag Parser Scenarios (`PRE-*`)

### `PRE-01` — Verify exact-literal `"true"` parsing across all `SDLC_*` flags
- **Preconditions:** Dependencies installed (`npm ci --ignore-scripts`).
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/env-example.test.mjs \
    tests/sdlc-delegation-flags.test.mjs \
    tests/sdlc-async-flags.test.mjs \
    tests/sdlc-gate-flags.test.mjs \
    tests/sdlc-cr-graph-flags.test.mjs \
    tests/sdlc-cost-boundaries.test.mjs
  ```
- **Expected result:** All tests pass (`0` failures). Every flag accepts **only** exact `"true"`; `"1"`, `"TRUE"`, `"yes"`, `" true "`, and `""` evaluate to `false` and perform **zero** database reads.

### `PRE-02` — Verify 21-tool registry & CLI health remain unaffected
- **Steps:**
  ```bash
  npm run radof-tool -- health --json
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/tooling-loader.test.mjs
  ```
- **Expected result:** `radof-tool` returns `{"schemaVersion":1,"command":"health","ok":true,...}`; `tooling-loader` confirms the frozen external manifest remains at exactly **21** tools.

---

## 3. Phase 2 — Internal VFS & Skills Scenarios (`VFS-*`, `SKL-*`)

**Flags to enable:**
`SDLC_VFS_ENABLED=true`, `SDLC_VFS_SCRATCH_ENABLED=true`, `SDLC_VFS_CONTEXTS_ENABLED=true`, `SDLC_VFS_TOOLSPACE_READ_ENABLED=true` (+ `TOOL_FILES_ENABLED=1`), `SDLC_VFS_MEMORIES_ENABLED=true`, `SDLC_VFS_ARTIFACTS_ENABLED=true`, `SDLC_VFS_SKILLS_ENABLED=true`, `SDLC_SKILLS_DISCLOSURE_ENABLED=true`, `SDLC_VFS_MODEL_CONTEXT_ENABLED=true`.

### `VFS-01` — Mount isolation, quotas, TTL, and artifact publication
- **Steps:**
  ```bash
  npm run qa:vfs
  ```
- **Expected result:** All tests in `tests/sdlc-vfs.test.mjs` and `tests/sdlc-vfs-versioned.test.mjs` pass:
  - Scratch writes respect `SDLC_VFS_MAX_FILE_BYTES`, `SDLC_VFS_MAX_THREAD_BYTES`, `SDLC_VFS_MAX_PATHS`, and `SDLC_VFS_SCRATCH_TTL_SECONDS`.
  - Toolspace mount fails closed if `TOOL_FILES_ENABLED !== "1"` even when `SDLC_VFS_TOOLSPACE_READ_ENABLED=true`.
  - Artifact publication (`publishSdlcArtifact`) requires authenticated staff session + matching expected content hash.

### `SKL-01` — Skills sync integrity & progressive disclosure
- **Steps:**
  ```bash
  npm run skills:sync -- --check
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/sdlc-skills.test.mjs
  ```
- **Expected result:** `Validated 1 skill bundle(s).` and all `sdlc-skills` assertions pass.

### `SKL-02` — Browser check: `/skills` and `/chat` with `SDLC_SKILLS_DISCLOSURE_ENABLED=true` & `SDLC_VFS_MODEL_CONTEXT_ENABLED=true`
- **Preconditions:** Local dev server running on `$QA_DB` with `SDLC_SKILLS_DISCLOSURE_ENABLED=true` and `SDLC_VFS_MODEL_CONTEXT_ENABLED=true`; signed in as staff.
- **Steps:**
  1. Navigate to `http://127.0.0.1:3000/skills` and verify synced skill playbooks load cleanly.
  2. Navigate to `http://127.0.0.1:3000/chats` and send a chat message to an agent that references a registered skill playbook (works even with no external API key via local assistant path).
  3. Open `/ai-calls` and confirm the turn was recorded cleanly without leaking secrets or throwing a 500.
- **Expected result:** Page renders HTTP 200; skill disclosure pointers are filtered by the acting agent's rank; no unauthorized cross-rank skill leaks.

---

## 4. CR-3A — Delegation Identity & Context Substrate (`DEL-*`)

**Flag to enable:** `SDLC_DELEGATION_ENABLED=true`.

### `DEL-01` — Run the offline CR-3A QA harness (positive + negative control)
- **Steps:**
  ```bash
  npm run qa:delegation
  node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-delegation.mjs --negative-control
  echo "negative-control exit code: $?"
  ```
- **Expected result:**
  - First command prints **`14/14` checks passed** and exits `0`.
  - Second command (`--negative-control`) fails the deliberate negative control and exits **`1`** (proving the harness cannot false-pass).

### `DEL-02` — Full CR-3A unit & contract matrix
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-delegation-identity.test.mjs \
    tests/sdlc-delegation-context.test.mjs \
    tests/sdlc-delegation-contracts.test.mjs \
    tests/sdlc-delegation-dispatch.test.mjs
  ```
- **Expected result:** All pass:
  - Child principals resolve strictly from `agents ⋈ project_members` (non-members, archived projects, retired bots refused).
  - Rank-filtered isolated context strips parent private memory and higher-rank records.
  - Recursive delegation (`depth !== 0`) refuses with `recursion_refused` before any DB read.

---

## 5. CR-3B — Synchronous Fan-Out / Fan-In Orchestration (`FAN-*`)

**Flags to enable:** `SDLC_DELEGATION_ENABLED=true`, `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=true`, `SDLC_FANOUT_MEETINGS_ENABLED=true`.

### `FAN-01` — Browser walkthrough: Phase Review fan-in on `/dashboard`
- **Preconditions:** Server started on `$QA_DB` with `SDLC_DELEGATION_ENABLED=true` and `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=true`; signed in as staff.
- **Steps:**
  1. Navigate to `http://127.0.0.1:3000/dashboard`.
  2. Open an active project that has at least two assigned project members in `project_members`.
  3. In the **Project Lifecycle** panel, trigger **Generate phase reports** (invokes `generateProjectPhaseReports(projectId, phase)`).
  4. Inspect the generated **review** artifact vs the **report** artifact.
- **Expected result:**
  - The phase **review** composes bounded, DB-verified child findings labeled as **advisory** (never approves or completes the phase).
  - The **report** artifact and staff-owned publish path remain unchanged.
  - No 500 error even when no external LLM API key is configured (deterministic local fallback).

### `FAN-02` — Negative control: surface flag on without master gate
- **Steps:** Restart the server with `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED=true` and `SDLC_DELEGATION_ENABLED=false` (or unset), then repeat `FAN-01`.
- **Expected result:** Identical to legacy behavior — dispatcher refuses `disabled` before any DB read and returns the legacy review artifact.

### `FAN-03` — Browser / API walkthrough: Meeting fan-out (`SDLC_FANOUT_MEETINGS_ENABLED=true`)
- **Preconditions:** Server running with `SDLC_DELEGATION_ENABLED=true` and `SDLC_FANOUT_MEETINGS_ENABLED=true`; signed in as staff.
- **Steps:**
  1. **Positive case (1 common active project):** Schedule/trigger a meeting (`POST /api/meetings` or via the Meetings UI) where **every** invited bot belongs to **exactly one** common active project.
  2. **Negative case (0 or 2+ common projects):** Trigger a meeting whose attendees share **zero** active projects (or belong to **two or more** shared active projects).
- **Expected result:**
  - Positive case: each invited bot answers once under its own DB-verified identity, assembled from validated bounded findings; if a provider key is configured, `ai_calls` records child-actor correlation.
  - Negative case: cleanly falls back to the unchanged deterministic local transcript (no crash, no cross-project leak).

### `FAN-04` — Automated CR-3B snapshot & canary verification
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-fanout-phase-artifacts.test.mjs \
    tests/sdlc-fanout-meetings.test.mjs
  ```
- **Expected result:** All tests pass (flag-off identical snapshots, membership refusal, bounded-findings injection & secret canaries).

---

## 6. CR-3C / CR-3C.2 — Durable Asynchronous Work (`ASY-*`)

**Flags to enable:** `SDLC_DELEGATION_ENABLED=true`, `SDLC_ASYNC_TASKS_ENABLED=true`.

> **Architecture note:** CR-3C/3C.2 intentionally exposes **zero** public HTTP routes, background daemons, cron jobs, or chat-path callers. Test it via its offline QA harness and scratch-DB integration suite.

### `ASY-01` — Run the offline CR-3C.2 reconciliation QA harness (positive + negative control)
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs
  node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-async-reconcile.mjs --negative-control
  echo "negative-control exit code: $?"
  ```
- **Expected result:**
  - First command prints **`6/6 checks passed`** and exits `0`.
  - Second command (`--negative-control`) prints **`6/7 checks passed`** and exits **`1`**.

### `ASY-02` — Execute the complete 5-row Master Plan §8.3 reconciliation matrix
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-async-tasks.test.mjs \
    tests/sdlc-async-reconcile.test.mjs \
    tests/sdlc-async-restart.test.mjs \
    tests/sdlc-async-controls.test.mjs \
    tests/sdlc-async-audit.test.mjs \
    tests/sdlc-async-schema.test.mjs
  ```
- **Expected result:** All 6 suites pass, proving:
  1. **Admission idempotency:** `(projectId, launchKey)` and `(parentKey, idempotencyKey)` replay identically on matching `bodyHash` and reject conflicts; deadlines clamp to `1–60 min`, `maxAttempts` to `1–3`.
  2. **Restart reclaim:** real `SIGKILL` on a spawned claimant reclaims `running -> queued` only when `isRetrySafe(row)` returns `true`; default/unknown tasks dead-letter immediately as `unsafe_retry`.
  3. **Two-runner CAS:** two concurrent spawned Node processes race `claimTask` ⇒ exactly 1 winner, 1 loser.
  4. **Late terminal completion:** `completeTask` after `timed_out`, `cancelled`, or `paused` is fenced (`stale`).
  5. **Parent-resume-once:** `consumePendingResumptions` commits `resumeStatus: "pending" -> "resumed"`, receipt, and `sdlc.async.parent_resumed` atomically (and rolls back cleanly on error).
  6. **Drain & rollback:** setting `SDLC_ASYNC_TASKS_ENABLED=false` halts ordinary paths with zero DB reads while operator `sweepDeadlines()` can still drain expired tasks.

---

## 7. CR-3D — Independent Phase-Gate Evaluation (`GAT-*`)

**Flags to enable:** `SDLC_DELEGATION_ENABLED=true`, `SDLC_PHASE_GATES_ENABLED=true`, `SDLC_RISK_ACCEPTANCE_ENABLED=true`.

> **Reminder (`F-3D-2`):** Run these scenarios on your single-process local scratch instance only. Multi-process staging/production enablement requires a separate serialization/CAS CR.

### `GAT-01` — Browser walkthrough: Inspect the Independent Phase Gate panel on `/dashboard`
- **Preconditions:** Server running on `$QA_DB` with `SDLC_DELEGATION_ENABLED=true`, `SDLC_PHASE_GATES_ENABLED=true`, `SDLC_RISK_ACCEPTANCE_ENABLED=true`; signed in as IT Management.
- **Steps:**
  1. Navigate to `http://127.0.0.1:3000/dashboard` and expand a project's **Project Lifecycle** panel.
  2. Locate the **`Independent phase gate`** section (`PhaseGatePanel`).
- **Expected result:**
  - Displays **"Human decision bound to current evidence. No model can approve, complete, or advance."**
  - Shows deterministic verdict (`Deterministic evidence eligible` or `Deterministic evidence blocked`), human decision status, and a 12-char `evidence <digest>…` prefix.
  - Displays a collapsible **`Advisory — not approval`** `<details>` section.
  - Displays the **`Staff decision`** form with: **Independent reviewer** dropdown, **Reason** textarea, **Expiry** datetime picker, **Record approval**, and **Record rejection** buttons.

### `GAT-02` — Negative control: Completing a phase without a human gate decision is refused
- **Steps:** On a phase whose human decision status is NOT `approved`, try to set the phase status to **`Completed`** in the Project Lifecycle controls.
- **Expected result:** Refused cleanly with a user-visible error message (no 500); the phase status in `project_phases` does **not** change to `completed`, and the next phase does **not** auto-start.

### `GAT-03` — Negative control: Demo Mode has zero human authority
- **Steps:** Open `/dashboard` in an incognito window without signing in as staff (Demo Mode).
- **Expected result:** `PhaseGatePanel` hides the decision form and shows:
  **"Sign in as IT Management to record a gate decision or risk acceptance. Demo mode has no human authority."**

### `GAT-04` — Bounded risk acceptance (`SDLC_RISK_ACCEPTANCE_ENABLED=true` vs `false`)
- **Preconditions:** A phase showing at least one blocking finding with `requiresHumanRiskAcceptance` (for example, `absent` / `not-configured` / `stale` verification verdict on a default scratch DB where RASQ is unconfigured).
- **Steps:**
  1. **TTL boundary refusal:** Enter a Reason and set **Expiry** to **more than 72 hours** from now, then click **`Accept this exact risk`**.
  2. **Valid acceptance:** Set **Expiry** to **24 hours** from now (≤72 h), enter a bounded Reason, and click **`Accept this exact risk`**.
  3. Inspect the **`Current risk acceptances`** list and verify `phase_risk_acceptances` has 1 new row.
  4. Click **`Revoke`** (after entering a revocation reason) and verify a new revocation row is appended (append-only — original row is never deleted or updated).
  5. **Subordinate flag off check:** Restart with `SDLC_PHASE_GATES_ENABLED=true` and `SDLC_RISK_ACCEPTANCE_ENABLED=false`, reload `/dashboard`, and confirm the **`Accept this exact risk`** and **`Revoke`** buttons disappear.
- **Expected result:** >72 h expiry is refused (never truncated); valid ≤72 h acceptance records and unlocks eligibility for that exact `(projectId, phase, evidenceDigest, criterionId, verdict)` only; revoking re-blocks eligibility.

### `GAT-05` — Happy path: Record Staff Approval (≤48 h TTL cap) & atomic phase completion
- **Preconditions:** Phase is deterministic-eligible (either verified evidence or active risk acceptance covering every blocking finding) and has at least one eligible **Independent reviewer** in the dropdown (distinct from the phase author/model slot).
- **Steps:**
  1. **TTL cap refusal:** Select an Independent reviewer, enter a Reason, set **Expiry** to **>48 hours** from now, and click **`Record approval`**.
  2. **Valid approval:** Clear Expiry (optional) or set Expiry to **≤48 hours** from now, and click **`Record approval`**.
  3. Confirm the banner displays approval recorded and `human decision: approved` appears.
  4. Change the phase status to **`Completed`**.
  5. Query `$QA_DB`:
     ```bash
     DATABASE_URL="file:$QA_DB" node -e '
       const { createClient } = require("@libsql/client");
       const c = createClient({ url: process.env.DATABASE_URL });
       c.execute("SELECT id, project_id, phase, decision, reviewer_agent_id, evidence_digest FROM phase_gate_decisions ORDER BY id DESC LIMIT 5").then(r => console.table(r.rows));
     '
     ```
- **Expected result:** >48 h expiry is refused; valid approval persists in `phase_gate_decisions`; marking the phase `Completed` succeeds and atomically advances the next phase inside the same transaction.

### `GAT-06` — Automated CR-3D full verification suite
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-gate-*.test.mjs
  ```
- **Expected result:** All 12 `tests/sdlc-gate-*.test.mjs` files pass (7-phase criteria, 7-verdict RASQ matrix, reviewer separation, 48 h/72 h TTL caps, stale-digest invalidation, append-only ledgers, concurrent single-winner guard).

---

## 8. CR-3E — Observational Model Cost Governance (`CST-*`)

**Flags to enable:** `SDLC_MODEL_COST_ENABLED=true`, `SDLC_COST_BUDGETS_ENABLED=true` (plus `SDLC_DELEGATION_ENABLED=true` and `SDLC_ASYNC_TASKS_ENABLED=true` to observe the 3C circuit breaker).

> **Architecture note:** CR-3E intentionally has **no UI buttons** for pricing promotion or breaker resume; estimates are written automatically by `recordAiCall` (`src/lib/ai-calls.ts`), and promotion/resume are session-gated staff server actions (`promoteCostPostingAction`, `resumeCostBreakerAction`).

### `CST-01` — Live `recordAiCall` observational posting (unknown vs priced)
- **Preconditions:** Server running on `$QA_DB` with `SDLC_MODEL_COST_ENABLED=true`.
- **Steps:**
  1. Trigger any AI turn in the browser (e.g., `/chats` or `/dashboard` stand-up) while `model_pricing` is **empty** (or no API key is configured).
  2. Inspect `ai_calls` and `agent_cost_postings` in `$QA_DB`:
     ```bash
     DATABASE_URL="file:$QA_DB" node -e '
       const { createClient } = require("@libsql/client");
       const c = createClient({ url: process.env.DATABASE_URL });
       Promise.all([
         c.execute("SELECT id, workflow, model_id, prompt_tokens, completion_tokens FROM ai_calls ORDER BY id DESC LIMIT 5"),
         c.execute("SELECT id, posting_key, model_id, estimate_minor_units, label FROM agent_cost_postings ORDER BY id DESC LIMIT 5"),
       ]).then(([a, p]) => { console.log("ai_calls:"); console.table(a.rows); console.log("agent_cost_postings:"); console.table(p.rows); });
     '
     ```
- **Expected result:**
  - When provider usage or an unexpired `model_pricing` row is absent ⇒ **zero fabricated cost row** is inserted (`unknown`), and `ai_calls` provider columns remain untouched.
  - When both provider usage AND an active `model_pricing` row exist ⇒ exactly 1 append-only row is written to `agent_cost_postings` labeled `ratih-obs-estimate.v1` in integer minor units; `finance_entries` is **never** automatically modified.

### `CST-02` — Budget breach circuit breaker, foreground safety, and idempotent staff promotion
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-cost-*.test.mjs
  ```
- **Expected result:** All 6 `tests/sdlc-cost-*.test.mjs` files pass:
  - Unknown/expired pricing produces `unknown` (zero fabricated number).
  - Duplicate call IDs are idempotent (append-only, zero `UPDATE`/`DELETE`).
  - Budget breach opens the **single** 3C `pauseBackgroundTasks()` breaker (`claimTask` returns `paused`), while **foreground human work (`recordAiCall`, `finance_entries`) remains completely unblocked**.
  - `resumeCostBreakerAction` refuses empty reasons and records `sdlc.cost.resume_decision` **before** `sdlc.cost.resume_applied`.
  - `promoteCostPostingAction` is session-gated, idempotent via promotion marker, and refuses `no_project` if `ai_calls.agent_task_id` is absent (`F-03E-4`).

---

## 9. CR-3F — CR-Workflow Dogfooding Graph (`DOG-*`)

**Flags to enable:** `SDLC_CR_DOGFOOD_ENABLED=true`, `SDLC_DELEGATION_ENABLED=true`.

> **Architecture note:** CR-3F is a default-off internal server-side graph (`src/lib/sdlc-harness/cr-graph/**`) with zero external HTTP routes and zero code-execution automation (`P-2` / `F-03F-2`). Its `/guide` diagram is always visible to document boundaries.

### `DOG-01` — Run the external read-only verification CLI (positive + negative control)
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-cr-verify.mjs
  node --conditions=react-server --import ./scripts/register-app-loader.mjs scripts/qa-cr-verify.mjs --negative-control
  echo "negative-control exit code: $?"
  ```
- **Expected result:**
  - First command prints **`qa-cr-verify: 3/3 checks passed`** and exits `0`.
  - Second command prints **`qa-cr-verify: 3/4 checks passed`** and exits **`1`**.

### `DOG-02` — Execute all 6 CR-3F verification & T-8 negative-authority suites
- **Steps:**
  ```bash
  node --conditions=react-server --import ./scripts/register-app-loader.mjs --test \
    tests/sdlc-cr-graph-*.test.mjs
  ```
- **Expected result:** All 6 suites pass, proving:
  - **WP-F1 (`triage`):** 3A child identity intersected with `tool.risk === "read"` ∩ `chat_tool_gates`; every write/destructive tool refused (`write_tool_denied`); bounded redacted advisory draft; zero GitHub write or scope approval.
  - **WP-F2 (`plan`):** §6.3 UTC timestamp/slug naming, immutability, `Status: Draft`, zero issue-closing keywords; valid drafts queue governed `files.create` v1 requests awaiting human approval (never auto-executed).
  - **WP-F3 (`verify`):** 100% spawn-free; enforces all 9 frozen §8 checks (`incomplete_evidence` if any omitted); ignores prompt-injection text when `exitCode !== 0`; caps server-derived repairs at `<=3` before `escalated_human` (`repair_cap_exceeded`).
  - **WP-F4 (`controller` & `ledger`):** All **11/11** T-8 forbidden autonomous actions refused (`p2_execution_blocked` for `execute_implementation_code`, `authority_refused` for the other 10); Plan Approval pinned to exact `(planPath, planSha256)` (`missing_human_approval` & `stale_plan_digest`); zero `UPDATE`/`DELETE` on `cr_workflow_events`.
  - **Boundaries:** zero `child_process`/`spawn`/`exec`/`fetch` or governance-writer imports across `src/lib/sdlc-harness/cr-graph/**`; zero `ratih.db` created in repo root.

---

## 10. Combined All-Flags-On Smoke Test (`COMB-*`)

### `COMB-01` — Boot the entire application with all 18 `SDLC_*` boolean flags set to `"true"`
- **Steps:**
  1. Start the app on a fresh migrated scratch DB (`$QA_DB`) with **every** `SDLC_*` boolean flag set to `"true"`:
     ```bash
     DATABASE_URL="file:$QA_DB" \
     TOOL_FILES_ENABLED="1" \
     SDLC_VFS_ENABLED="true" \
     SDLC_VFS_SCRATCH_ENABLED="true" \
     SDLC_VFS_CONTEXTS_ENABLED="true" \
     SDLC_VFS_TOOLSPACE_READ_ENABLED="true" \
     SDLC_VFS_MEMORIES_ENABLED="true" \
     SDLC_VFS_ARTIFACTS_ENABLED="true" \
     SDLC_VFS_SKILLS_ENABLED="true" \
     SDLC_SKILLS_DISCLOSURE_ENABLED="true" \
     SDLC_VFS_MODEL_CONTEXT_ENABLED="true" \
     SDLC_DELEGATION_ENABLED="true" \
     SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED="true" \
     SDLC_FANOUT_MEETINGS_ENABLED="true" \
     SDLC_ASYNC_TASKS_ENABLED="true" \
     SDLC_PHASE_GATES_ENABLED="true" \
     SDLC_RISK_ACCEPTANCE_ENABLED="true" \
     SDLC_MODEL_COST_ENABLED="true" \
     SDLC_COST_BUDGETS_ENABLED="true" \
     SDLC_CR_DOGFOOD_ENABLED="true" \
     npm run dev
     ```
  2. Verify every primary route responds cleanly (HTTP 200 after staff sign-in; zero uncaught console or server errors):
     - `GET /api/health` → `{"ok":true}`
     - `/login` → sign in as IT Management
     - `/dashboard` → Project Lifecycle Panel displays **`Independent phase gate`** (`PhaseGatePanel`)
     - `/guide` → switch diagrams to **`Internal SDLC virtual filesystem`** (`sdlc-vfs`) and **`CR-workflow dogfooding graph (default off)`** (`sdlc-cr-dogfood`) and confirm Mermaid diagrams render cleanly
     - `/skills`, `/chats`, `/ai-calls`, `/finance`, `/audit`, `/management` → all render with zero 500s
- **Expected result:** Full application boots and serves all staff views cleanly with all `SDLC_*` flags active simultaneously; no flag interference or crash.

---

## 11. Rollback & Cleanup Drill (`RB-*`)

### `RB-01` — Return all `SDLC_*` flags to `false` (verify instant safe rollback)
- **Steps:**
  1. Stop the dev server (`Ctrl+C`).
  2. Restart with **no** `SDLC_*` overrides (all default to `false`), pointing at the **same** `$QA_DB` that now contains rows in `phase_gate_decisions`, `phase_risk_acceptances`, `agent_cost_postings`, etc.:
     ```bash
     DATABASE_URL="file:$QA_DB" npm run dev
     ```
  3. Open `/dashboard` as IT Management.
  4. Verify **`Independent phase gate`** (`PhaseGatePanel`) is **gone** and legacy phase-status transitions work cleanly without touching Phase 3 gate tables.
  5. Stop the dev server and delete the scratch database:
     ```bash
     rm -f "$QA_DB" "$QA_DB-wal" "$QA_DB-shm"
     test ! -e ratih.db && echo "REPO_ROOT_CLEAN_OK"
     ```
- **Expected result:** Zero errors on rollback; additive Phase 2/3 rows stay harmlessly dormant; `.env.example` remains untouched with every `SDLC_*` flag `false`; zero `ratih.db` left in the repository root.

---

## 12. Test Execution Sign-Off Record

| Scenario ID | Area | Mode | Result (`PASS`/`FAIL`/`N/A`) | Notes / Browser / Run Ref |
| :--- | :--- | :--- | :--- | :--- |
| `PRE-01` | Exact-literal flag parser | Automated CLI | | |
| `PRE-02` | 21-tool registry & health | Automated CLI | | |
| `VFS-01` | Internal VFS mounts & quotas | Automated CLI | | |
| `SKL-01` | Skills sync & disclosure unit tests | Automated CLI | | |
| `SKL-02` | `/skills` & `/chats` disclosure | Browser | | |
| `DEL-01` | `qa:delegation` (+ neg control) | Automated CLI | | |
| `DEL-02` | CR-3A identity/context/dispatch | Automated CLI | | |
| `FAN-01` | `/dashboard` phase review fan-in | Browser | | |
| `FAN-02` | Fan-in off without master gate | Browser | | |
| `FAN-03` | `POST /api/meetings` fan-out & fallback | Browser / API | | |
| `FAN-04` | CR-3B snapshot & canary tests | Automated CLI | | |
| `ASY-01` | `qa-async-reconcile` (+ neg control) | Automated CLI | | |
| `ASY-02` | §8.3 5-row async reconciliation | Automated CLI | | |
| `GAT-01` | `/dashboard` `PhaseGatePanel` render | Browser | | |
| `GAT-02` | Block `completed` without decision | Browser | | |
| `GAT-03` | Demo Mode zero authority | Browser | | |
| `GAT-04` | Risk acceptance (≤72 h cap & revoke) | Browser | | |
| `GAT-05` | Staff approval (≤48 h cap) & advance | Browser + DB | | |
| `GAT-06` | CR-3D 12-file test suite | Automated CLI | | |
| `CST-01` | Live `recordAiCall` observational row | Browser + DB | | |
| `CST-02` | CR-3E budget breaker & promotion | Automated CLI | | |
| `DOG-01` | `qa-cr-verify` (+ neg control) | Automated CLI | | |
| `DOG-02` | CR-3F 6-file test & T-8 suite | Automated CLI | | |
| `COMB-01` | All 18 `SDLC_*` flags `true` smoke | Browser + API | | |
| `RB-01` | Flag-off rollback & scratch cleanup | Browser + CLI | | |

- **Tester:** _______________________ · **Date (UTC):** _______________________ · **Commit SHA:** _______________________
