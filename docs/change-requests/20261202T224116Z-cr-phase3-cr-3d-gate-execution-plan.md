# CR-3D — Independent phase-gate evaluation: Stage 2 execution plan

```text
Version:    20261202T224116Z
Status:     approved for execution by the owner (2026-12-03 UTC) — RETROACTIVE: the owner
            ratified §11 D1–D7 after implementation began, so Stage 2's pre-implementation
            approval was not met in order; recorded in
            docs/change-requests/20261203T021733Z-cr-phase3-cr-3d-owner-decisions.md.
            D6 is ratified as (c) — the guard is judged NOT proven — so both gate flags stay
            off and enablement needs F-3D-2. Mandatory human security review of
            src/lib/project-phase-service.ts is still outstanding. Body text below is
            unchanged: this field is a status update, not a rewrite (workflow P5).
Supersedes: none
CR Issue:   #22 (CR-3D); Phase 3 tracking #18; prerequisite #19 (CR-3A, merged via PR #25)
ADR:        docs/adr/20261202T122347Z-adr-0005-phase3-multi-agent-sdlc-gate-governance.md
            (existing ADR covers 3D; no new ADR required)
Plan:       docs/change-requests/20261202T122347Z-cr-phase3-multi-agent-sdlc-gate-governance-plan.md
            (§1.4 XL classification; §2.3 F-6/F-9; §3.3 D3/D3b; §3.5 D5; §4.3;
            §5; §6 WP-D1…WP-D5; §8.4; §10; §12 decisions)
Baseline:   syukri1981/deep-agent-simulator @ 4ffc76b2501cc7c1dbf2646aa5834d18d05cdc62
            (origin/main, verified with git rev-parse HEAD and git ls-remote on 2026-12-02;
            this plan's citation baseline; no tracked file is modified)
Branch:     arena/5a5294d4-deep-agent-simulator (session branch, branched from 4ffc76b…;
            current HEAD equals origin/main. Future implementation branch: owner-designated,
            not created here.)
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md (§3.2)
Versioning: timestamp is fresh from the environment at authoring; never reuse/rename after merge
```

> **Planning-only artifact.** This document is a proposal for CR-3D. It creates no code, schema,
> migration, dependency, environment-file, CI, compose, feature-flag, sidecar, worker, staging,
> or production change, and it implements nothing. The header status is
> `draft — planning-only, awaiting owner approval`. Implementation starts only after the owner
> (`syukri.suwandha.1981@gmail.com`) explicitly approves **this** document, the XL approval
> gates are satisfied, and the mandatory human security review — including the
> `src/lib/project-phase-service.ts` diff — is recorded. Phase-level or other-sub-CR approval is
> not 3D approval. Nothing here authorizes a merge, flag enablement, canary, staging, or release.
> Issue #22 is read-only in this session; no issue, PR, comment, commit, or push is created.

## 0. Issue-mode preflight

| Preflight item | Finding (read-only, 2026-12-02) |
| :--- | :--- |
| Issue #22 | `gh api repos/syukri1981/deep-agent-simulator/issues/22`: `open` / `Backlog`, title `CR: Phase 3 — 3D Independent phase-gate evaluation`, labels `[]`, milestone `null`, assignees `[]`, comments `0`; `updated_at 2026-12-02T12:22:56Z`. Body requires typed criteria, all-seven-verdict RASQ combination, reviewer separation, staff decision/risk ledgers, guarded auto-advance, flags, tests, security review, and this plan. No approval recorded. |
| Branch / PR | `arena/5a5294d4-deep-agent-simulator`; `HEAD = origin/main = 4ffc76b`. `git status --porcelain` shows no tracked modification; this plan is the only untracked deliverable. `gh pr list --state open --json number,title,headRefName,baseRefName,url` → `[]` at authoring. No 3D implementation branch or PR exists. |
| Governing plan / ADR | Merged `20261202T122347Z-…-plan.md`; §2.3 CR-3D, §3.3 D3/D3b, WP-D1…D5, §8.4, §10.5, §12 are binding scope. Merged ADR `20261202T122347Z-adr-0005-…`; Decision §3 (independent gate), §5 (human authority), §6 (flags/additive schema). |
| Structural model | Merged 3B plan `20261202T152130Z-cr-phase3-cr-3b-fanout-execution-plan.md`: header/status conventions, evidence tables, topology, WP/test/flag/rollback structure mirrored here. 3B is **not** a 3D runtime dependency. |
| Current 3D surface | No `src/lib/sdlc-harness/gates/**`; no `phase_gate_decisions`, no `phase_risk_acceptances`, no `SDLC_PHASE_GATES_ENABLED`, no `SDLC_RISK_ACCEPTANCE_ENABLED`, no gate tests, no `.env.example` entries (literal grep of `src`, `tests`, `.env.example`, 2026-12-02). |
| Phase writer | `writeProjectPhaseStatus` (`src/lib/project-phase-service.ts:27-141`) validates project/phase/status, reads project and phase rows (`:31-43`), then runs one `db.transaction` (`:47-115`) that upserts the phase, writes `project_activity`, auto-starts the next phase when `status === "completed"`, and closes open status requests. It has no gate check and no staff/session check itself. |
| Callers | Staff action `setProjectPhaseStatus` (`src/app/actions.ts:1588-1631`) calls `requireStaffAccess()` (`:1589`), checks `canUpdateProjectStatus(role)` (`:1594-1596`), then the writer (`:1602-1608`). Approval-required tool `db.phases.update` (`src/lib/tooling/adapters/database.ts:508-549`, `approval: "required"` at `:514`) calls `requireProjectParticipant` + `requirePhaseUpdateRank` (`:535-536`) then the writer (`:538-544`). The guard must cover both paths. |
| 3A / 3B / 3C state | 3A merged (PR #25): `src/lib/sdlc-harness/delegation/{flags,identity,context,contracts,audit}.ts`. The 3B plan merged in PR #27; the current baseline also contains 3B implementation/evidence (`reports.ts`, `reports-reviewers.ts`, `dispatch.ts`, fan-out flags, `tests/sdlc-fanout-*.test.mjs`, `docs/change-requests/evidence/phase3-cr-3b.md`), but no 3D runtime dependency on it is assumed. 3C PR #29 merged **partial** at `4ffc76b`: `src/lib/sdlc-harness/async/{flags,tasks}.ts`, `agent_async_tasks` / `agent_async_task_events` (`src/db/schema.ts:1327-1365`), migration `drizzle/20261202172455_superb_cannonball/`. Admission control, safe reclaim, parent resumption, and exit evidence are **not assumed complete**. |
| Schema / migrations | `project_phases` `src/db/schema.ts:414-434`; `project_reports` `:437-455`; `verification_links` `:737-750`; `verification_snapshots` `:756-789`; `verification_snapshot_runs` `:792-807`; `sdlc_artifacts` `:1306-1325`; `agent_async_tasks` / `agent_async_task_events` `:1327-1365`. Drizzle uses timestamped directories; head is `drizzle/20261202172455_superb_cannonball/` (not `0009_*`). Generated migrations only via `npm run db:generate` (`drizzle.config.ts`, `package.json`). |
| Tests | Relevant existing files: `tests/sdlc-delegation-{contracts,identity,context,dispatch,flags}.test.mjs`, `tests/sdlc-fanout-{phase-artifacts,meetings}.test.mjs`, `tests/sdlc-async-{controls,restart,schema}.test.mjs`, `tests/tooling-loader.test.mjs`, `tests/poc-approval-review.test.mjs`, `tests/env-example.test.mjs`, `tests/support/tooling-test-utils.mjs`. No phase-gate, RASQ-matrix, or `writeProjectPhaseStatus` test file exists. `tests/tooling-loader.test.mjs:59-62` pins the 21-tool registry. |
| CI | `.github/workflows/ci.yml:13-41`: `verify` Node 20/22 (`npm ci --ignore-scripts`, `npm run typecheck`, `npm run lint`, `npm run skills:sync -- --check`, `npm test`, `npm run build`, scratch `npm run db:migrate` + `npm run radof-tool -- health --json`), plus `sandbox-verify`, `sandbox-topology`, `sidecar-verify`, `sidecar-topology`. Main run `46929277192` at `0789c8d` all success. PR #29 run `46983750002` at `26a27699…` all success. Current main run `46985783103` at `4ffc76b` was `in_progress` at authoring (`verify (22)` still running; `verify (20)` and sandbox/sidecar jobs success) — not claimed green. |
| Flags | `.env.example:249-299` documents `SDLC_VFS_*`, `SDLC_DELEGATION_ENABLED` (`:268`), `SDLC_FANOUT_*` (`:276`, `:283`), `SDLC_ASYNC_TASKS_ENABLED` (`:299`). No 3D flags. Exact-literal patterns: `src/lib/sdlc-harness/delegation/flags.ts:13-14`, `:26-27`, `:39-40`; async requires delegation `src/lib/sdlc-harness/async/flags.ts:5-6`. |
| Local checks | **Not run here.** This is a documentation-only planning session; no install, typecheck, lint, test, build, migration, or `qa:delegation` was executed. Baseline CI references above are API reads, not local proof. |

**Current-state verdict.** Typed criteria, deterministic gate evaluation, dossier, staff decision/risk ledgers, reviewer separation, and a guarded transition path are absent. `writeProjectPhaseStatus` is transactional but ungated and auto-starts the next phase; both a staff action and an approval-required tool reach it. 3D adds additive, default-off controls while preserving lifecycle rules, staff authority, tool approval/session/CSRF/token semantics, and the 21-tool registry.

## 1. Scope, non-goals, classification, approval state

### 1.1 In scope (CR-3D only; governing plan §4.3 and §6 WP-D1…D5)

1. **WP-D1** typed `Criterion[]` for all seven phases, extending `SDLC_PHASES` while retaining every `reviewFocus`; pure catalogue/evaluator helpers.
2. **WP-D2** deterministic evidence checks over `sdlc_artifacts` / `project_reports` / traceability, all-seven-verdict × gate-phase RASQ matrix with 336-hour freshness and stored method/provenance, advisory-only dossier.
3. **WP-D3** server-enforced reviewer separation (agent id, and model slot where configured), bounded advisory grading with provenance, maximum three repairs then human escalation.
4. **WP-D4** additive `phase_gate_decisions` and `phase_risk_acceptances` ledgers; staff-only actions; flag-gated guard inside `writeProjectPhaseStatus`; completion and next-phase auto-start behind the same guard; no automatic completion.
5. **WP-D5** clearly labeled existing advisory `reviewPhaseDecision` inside the dossier, docs, and `docs/change-requests/evidence/phase3-cr-3d.md`; no model-facing tool/registry change.

### 1.2 Verdict and outstanding approval/security state

**Plan status: draft — planning-only, awaiting owner approval. Nothing is implemented, enabled, or merged.**

- **Owner plan approval: outstanding.** Issue #22 has no labels, milestone, assignees, or comments recording approval. Implementation requires explicit approval of **this** 3D plan by `syukri.suwandha.1981@gmail.com`; phase-level Stage 3 GO and other-sub-CR approvals do not satisfy it.
- **Human security review: outstanding and mandatory before merge.** The owner is the designated security reviewer (governing plan §12 item 11), but designation is not completion. The guard diff and reviewer-separation design require explicit recorded review, including the `src/lib/project-phase-service.ts` diff; deterministic checks and advisory models cannot substitute.
- **XL approval seats:** `docs/agentic-change-request-workflow.md:96,167` requires a written ADR and two human approvals; the ADR already exists. The owner holds both seats in form only (owner-accepted separation-of-duties concentration, governing plan §12 item 11), so two recorded approval acts are required even though the same person holds both seats. This is not a substitute for the per-sub-CR approval or the separate security review.
- **Predecessors:** 3A is merged (PR #25) and is the only runtime prerequisite. The 3B plan (PR #27) and the 3B implementation/evidence artifacts present in this baseline are not 3D runtime dependencies; 3C (PR #29, partial) is also not a dependency. Baseline CI references are in §0; current main run `46985783103` was in progress at authoring and is not claimed green.
- **Staging:** the staging class is designated; the concrete instance remains **TBD absent current evidence**. No canary or release is authorized.

### 1.3 Classification and XL approval gate

**XL / high risk** (governing plan §1.4; issue #22): new governance semantics, human decision/risk ledgers, race-sensitive phase writes, reviewer identity and authority. XL controls apply: approved plan before code; issue references; threat model (§9); generated-migration review; focused security review of `src/lib/project-phase-service.ts` and new gate modules; rollback notes; complete evidence pack. Owner approval is required for each policy decision in §11, not just the CR as a whole.

### 1.4 Non-goals / explicit exclusions

- No model/rubric approval, phase completion, risk acceptance, phase advancement, merge, release, or production enablement (governing plan §3.3/§4; ADR Decision §3/§5).
- No sub-CR changes to `compose.yaml`, Dockerfiles, `sidecar/**`, `sandbox-worker/**`; no new sandbox/network capability, provider key, dependency, or tool. Freeze the 21-tool registry (`src/lib/tooling/registry.ts:8-15`, `tests/tooling-loader.test.mjs:59-62`).
- No 3A/3B/3C schema changes; no dependency on 3B or completed 3C. No changes to `projectVerdict` verdict semantics or defaults (only WP-D2's optional `nowMs` injection with omitted-value compatibility), RASQ ingestion, artifact publish semantics, or staff auth/session/CSRF/token behavior.
- No staging/canary/production/release authorization. The staging class was designated at phase level, but the concrete instance remains **TBD absent current evidence** (governing plan §12 item 11).
- No `.env.example` change in this planning session. No `RubricMiddleware` reference or Python API transplant: RATIH-local TypeScript only (governing plan F-1/D3).
- No invented counts, test results, staging names, benchmarks, or CI success claims.

## 2. Binding decisions and constraints

| Decision | Binding rule for 3D | Evidence |
| :--- | :--- | :--- |
| D3 | RATIH-local typed criteria; deterministic evidence and RASQ evaluation; optional bounded advisory grading; human-held gate. No nonexistent JS `RubricMiddleware` or Python API transplant. | Governing plan §3.3, F-1, §12 item 3 |
| D3b | Cover all seven `VerificationVerdict` values. `verified` eligible; `failed` blocked; `stale` blocked pending refresh or recorded human risk acceptance; `absent`/`inconclusive`/`not-configured`/`unlinked` block gate phases by default. No invented override or weakened CI/RASQ blocking criterion. | Governing plan §3.3, §12 item 4; `src/lib/verification/verdict.ts:17-24` |
| Authority (D6 in the task brief) | No model output approves/completes phases, accepts risk, advances phases, merges, releases, or enables production. Preserve staff and approval/session/CSRF/token semantics. | Governing plan §3.3/§4; ADR Decision §3/§5 |
| Deterministic-first (D7 in the task brief) | Typed deterministic checks first; optional bounded advisory grading only. | Governing plan §3.3 |
| Advisory containment (D8 in the task brief) | Advisory findings cannot mutate authoritative task/phase state; no new model-facing tool; freeze 21 tools. | ADR Decision §6; `src/lib/tooling/registry.ts:8-15` |
| D5 / rollback (D11 in the task brief) | New `SDLC_*` flags exact-literal `"true"`, default off; per-sub-CR rollback; old-code/new-schema and new-code/old-schema with flags off must be safe. | Governing plan §3.5, §10.5, §12 item 7 |
| Schema | Add only 3D objects (`phase_gate_decisions`, `phase_risk_acceptances`, approved criteria storage); generated migrations only; order 3A → 3C → 3D → 3E. 3D requires 3A, not 3B/complete 3C. | Governing plan §5, §12 item 8; ADR Consequences |
| Lifecycle | `writeProjectPhaseStatus` remains the single write path and keeps its current status/auto-advance semantics when flags are off; 3D adds a guard, not a new lifecycle. | `src/lib/project-phase-service.ts:27-141`; `src/lib/sdlc.ts:121-133` |
| Evidence | Merged plans/evidence are frozen under `docs/document-versioning.md` §3.2: cite, never amend meaning. | `docs/document-versioning.md:35-48` |
| Flag-off identity | Only exact `"true"` enables; absent/other values disable 3D; legacy behavior must be byte-identical. | `src/lib/sdlc-harness/delegation/flags.ts:7-14`; `src/lib/sdlc-harness/async/flags.ts:4-6` |

## 3. Verified current state (code-line evidence)

### 3.1 Phase definitions, writers, callers, transactions

| Concern | Verified current state | Citations |
| :--- | :--- | :--- |
| Seven phases | `SDLC_PHASES` has seven literal entries with `key`, `position`, `name`, `goal`, `deliverable`, `activities`, `reviewFocus`; `SdlcPhaseKey`, `SDLC_PHASE_KEYS`, `phaseMeta`, `nextPhaseKey` derive from it. | `src/lib/sdlc.ts:12-104`, `:106-108`, `:121-133` |
| Phase status vocabulary | `PhaseStatus = pending | in_progress | review | completed`; `isSdlcPhaseKey` / `isPhaseStatus` validate inputs. There is no separate gate status column. | `src/lib/sdlc.ts:110-125` |
| Lifecycle persistence | `project_phases` is unique per `(project_id, phase)`, stores `position`, `status` default `pending`, `owner_id`, `started_at`, `completed_at`, `updated_at`; seed backfill creates all seven rows from `defaultPhasePlan`. | `src/db/schema.ts:410-434`; `src/db/seed.ts:460-525`; `src/lib/sdlc.ts:135-147` |
| Sole writer | `writeProjectPhaseStatus` validates input and project, computes timestamps, and is the shared persistence/domain path for both callers. It does **not** call `requireStaffAccess`; authority is caller-provided. | `src/lib/project-phase-service.ts:26-45`, `:117-141`; `src/app/actions.ts:1588-1608`; `src/lib/tooling/adapters/database.ts:508-549` |
| Transaction | One `db.transaction(async (tx) => …)` upserts the phase (`onConflictDoUpdate`), inserts activity, auto-starts next phase when `completed` and next is `pending`/missing, and resolves open status requests. Reads of project/phase rows occur **before** the transaction. | `src/lib/project-phase-service.ts:31-43`, `:47-115` |
| Auto-advance | Inside the same transaction, `nextPhaseKey(input.phase)` is set to `in_progress` when the current phase becomes `completed` and the next row is absent or `pending`; activity rows are written for both. There is no gate check. | `src/lib/project-phase-service.ts:71-96`; `src/lib/sdlc.ts:129-133` |
| Post-commit behavior | The writer re-reads and returns the written row after commit. The staff action sends `notifyGateClosed` after the writer returns; notification failure is caught and does not roll back. The tool adapter wraps errors as `ToolExecutionError`. | `src/lib/project-phase-service.ts:117-141`; `src/app/actions.ts:1610-1622`; `src/lib/tooling/adapters/database.ts:537-547` |
| Status-request side effect | Open `project_status_requests` are marked `done` inside the same transaction and an activity row is appended. | `src/lib/project-phase-service.ts:98-114` |
| Staff caller | `setProjectPhaseStatus` requires staff access, validates role via `canUpdateProjectStatus`, checks the project is active, calls the writer, and revalidates `/dashboard` and `/notifications`. | `src/app/actions.ts:1584-1631` |
| Tool caller | `db.phases.update` is a frozen-registry tool with `risk: "write"`, `approval: "required"`; it rechecks database enablement, project participation, and phase-update rank before calling the writer. Human tool approval does not equal a gate decision. | `src/lib/tooling/adapters/database.ts:508-549`; `src/lib/tooling/registry.ts:8-15` |
| Existing CAS precedent | Async `transition` uses `UPDATE … WHERE id=? AND version=? AND status=?` with `.returning()` and treats zero rows as conflict; `withTx` uses `db.transaction(fn, { behavior: "immediate" })`. This is the local pattern for WP-D4, not a guarantee that the phase guard is already race-free. | `src/lib/sdlc-harness/async/tasks.ts:23-30`, `:40-43` |

**Transaction implication.** The phase writer already has a transaction, but its authorization-relevant reads happen before it and its write is an upsert, not a compare-and-swap on the observed status. A race-free 3D guard must re-read evidence/decision/risk/authority/expiry inside a transaction with appropriate write serialization (the local precedent is `behavior: "immediate"`), then perform a conditional status update (or an equivalent owner-approved serialization) and verify exactly one row changed. If the current Drizzle/libSQL model cannot guarantee this, WP-D4 must stop with blocking finding P-001 rather than promise race-freedom. Flag-off behavior must remain the existing code path.

### 3.2 Verification (RASQ/RADOF) verdicts, staleness, provenance

| Concern | Verified current state | Citations |
| :--- | :--- | :--- |
| Verdict vocabulary | `VerificationVerdict = not-configured | unlinked | absent | verified | failed | inconclusive | stale`; `VERDICT_METHOD = "radof-verification.v1"`; `STALE_AFTER_HOURS = 336`. | `src/lib/verification/verdict.ts:11-24`; `src/lib/verification/policy.ts:9-15` |
| Pure projection | `projectVerdict` filters execution evidence to `playwright` / `desktop_robotjs`; no execution → `inconclusive`; failed/error counts → `failed`; truncated pull → `inconclusive`; clean passed with no needs-review → `verified`; other mixes → `inconclusive`. | `src/lib/verification/verdict.ts:78-114`; `src/lib/verification/types.ts:10-16`, `:101-104` |
| Staleness | A `verified` or `failed` result becomes `stale` when `fetchedAt` predates `phaseUpdatedAt` or age exceeds `staleAfterHours`; age uses `Date.now() - fetchedAt > hours*3600_000`. `projectVerdict` is pure by contract but reads the wall clock through `Date.now()` for age, so gate tests must control time. | `src/lib/verification/verdict.ts:46-57`, `:116-123` |
| Configuration | `normalizeVerificationPolicy` reads `RASQ_BASE_URL` / `RASQ_TIMEOUT_MS`; absent URL ⇒ `baseUrl: null`; `isConfigured` false. Policy staleness is fixed at 336 hours; there is no per-link override column. | `src/lib/verification/policy.ts:18-30`; `src/db/schema.ts:737-750` |
| Link / snapshot / run schema | Links store project, opaque target ref/name, lane, archived/created timestamps. Snapshots are append-only with `fetched_at`, contract/source/target fields, coverage, truncation, `verdict`, `verdict_method`, `evidence_digest`, actor snapshot. Runs store `run_ref`, `workflow_ref`, executor, run verdict, status counts, start/finish. | `src/db/schema.ts:732-807` |
| Ingest | `ingestVerificationEvidence` validates the whole snapshot, computes canonical SHA-256 `evidenceDigest`, computes `projectVerdict`, and writes snapshot + runs in one transaction; transport/contract failure persists nothing. | `src/lib/verification/ingest.ts:46-65`, `:83-121`, `:121-163`; `src/lib/verification/source.ts:72-88` |
| Pull caller | `pullVerificationEvidence` requires staff + `canPullVerification`, requires `isConfigured`, resolves the current phase `updatedAt`, and passes `staleAfterHours`. | `src/app/actions.ts:1748-1775`, `:1789-1812` |
| Read model | `verificationForProject` returns links with newest snapshot per link (ordered `fetched_at`, `id`) and runs; DTO exposes `digest`, `verdict`, `verdictMethod`, `partial`, truncation, runs, coverage, target. | `src/lib/data.ts:508-563` |
| UI | `VerificationPanel` renders verification state; `not-configured`/`unlinked`/`absent` are UI/derived states, while stored snapshots carry `verified|failed|inconclusive|stale` (schema comment). | `src/components/dashboard/VerificationPanel.tsx:11`, `:63-72`, `:198-223`; `src/db/schema.ts:783` |
| External adapter | `rasq-client.ts` provides bounded RASQ fetch with timeout and contract validation; 3D evaluation must consume stored evidence, not call RASQ/provider from pure evaluation. | `src/lib/verification/rasq-client.ts:126-150`, `:203-295`; `src/lib/verification/ingest.ts:83-121` |

**Gate-time derivation.** `not-configured` comes from policy (`isConfigured` false), `unlinked` from no active link, `absent` from a link with no snapshot, and `inconclusive` from stored verdict/recomputation. A stored snapshot verdict is evidence at ingest time; the gate must re-evaluate freshness against the gate phase's current `updatedAt` and the 336-hour policy, using `projectVerdict`/`STALE_AFTER_HOURS` rather than inventing a second staleness rule. `verdictMethod` and `evidenceDigest` must be carried into gate findings/decision binding so old evidence cannot be silently reinterpreted.

### 3.3 Artifacts, reports, traceability

| Concern | Verified current state | Citations |
| :--- | :--- | :--- |
| Artifact ledger | `sdlc_artifacts` stores project/phase/path/version/content/hash/byte length/audience/status (`draft|published`), `author_agent_id`, `source_thread_id`, `published_report_id`, `created_at`; unique `(project,phase,path,version)`. | `src/db/schema.ts:1306-1325` |
| Reports | `project_reports` stores project/phase/kind (`review|report`), summary/body, `source` (`model|local`), `source_label`, `author_id`, `created_at`; indexed by project/phase. | `src/db/schema.ts:437-455` |
| Generation | `generatePhaseArtifacts` builds local review/report from `PhaseFacts`; uses the author/lead model when a key exists, otherwise local fallback; fan-out review only when `SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED` is exactly true, and it never persists. | `src/lib/sdlc-reports.ts:64-76`, `:129-201`; `src/lib/sdlc-harness/delegation/flags.ts:30-40` |
| Staff persistence | `generateProjectPhaseReports` requires staff, calls `generatePhaseArtifacts`, then inserts review + report + activity in one transaction. This is the only phase-report write path. | `src/app/actions.ts:1913-1973` |
| Publish | `publishArtifactForStaff` requires `SDLC_VFS_ENABLED` + `SDLC_VFS_ARTIFACTS_ENABLED`, validates actor membership/rank/audience/hash/draft state, then inserts a `project_reports` row, marks artifact `published`, and writes activity in one `behavior: "immediate"` transaction. | `src/lib/sdlc-harness/publish-artifact.ts:7-30`; `src/app/actions.ts:2627-2633` |
| Traceability | `verification_snapshots` carry `verdict_method` and canonical `evidence_digest`; `verification_snapshot_runs` carry run/workflow refs and executor/status counts; `project_activity` records actor id/name/action/detail. There is no unified artifact→run→gate-decision traceability row today. | `src/db/schema.ts:756-807`, `:483-503` |
| Async provenance | `agent_async_tasks` has `parent_agent_id`, `child_agent_id`, `project_id`, idempotency/body hash, status/version/attempt, but it is 3C and not a 3D dependency. | `src/db/schema.ts:1327-1355`; `src/lib/sdlc-harness/async/tasks.ts:51-62` |
| Frozen docs | Merged plan/evidence cannot be amended; this plan cites them only. | `docs/document-versioning.md:35-48` |

### 3.4 Staff auth, roles, and audit

| Concern | Verified current state | Citations |
| :--- | :--- | :--- |
| Staff guard | `requireStaffAccess()` returns `{mode:"demo"}` only when auth is explicitly disabled, otherwise requires a real session; `requireSession` redirects unauthenticated/must-change-password users. Gate actions must use this server-side and preserve demo-mode refusals. | `src/lib/auth/session.ts:100-120` |
| Role checks | `setProjectPhaseStatus` uses `canUpdateProjectStatus(role)` from `actingContext`; `pullVerificationEvidence` uses `canPullVerification`; the tool path uses `requirePhaseUpdateRank`. 3D must not collapse these into a client-supplied role. | `src/app/actions.ts:1588-1608`, `:1752-1775`; `src/lib/tooling/adapters/database.ts:533-544` |
| Session semantics | Session token/cookie/revocation logic is in `src/lib/auth/session.ts`; approval tokens/CSRF/tool approval live under `src/lib/tooling/`. 3D adds no new auth mechanism and does not alter these. | `src/lib/auth/session.ts:122-130`; `src/lib/tooling/csrf.ts`; `src/lib/tooling/approvals.ts`; `src/lib/tooling/token.ts` |
| Audit surfaces | `project_activity` records actor id/name/action/detail; `src/lib/audit.ts` aggregates projects, status requests, verification, AI calls, tool requests, etc. Delegation emits `sdlc.delegation.*` events through its audit sink. Gate decisions/risk acceptances need their own additive ledger; existing audit alone is not the gate record. | `src/db/schema.ts:483-503`; `src/lib/audit.ts:89-108`; `src/lib/sdlc-harness/delegation/audit.ts:27-35` |

### 3.5 Advisory reviews and AI surfaces

| Concern | Verified current state | Citations |
| :--- | :--- | :--- |
| Existing phase advisory | `reviewPhaseDecision(current, proposed, {reviews, reports})` returns CTO/COO `Proceed to human review` / `Hold` recommendations; it is pure metadata and is rendered by `ProjectLifecyclePanel`. | `src/lib/poc-approval-review.ts:1-24`; `src/components/dashboard/ProjectLifecyclePanel.tsx:238` |
| Local review | `localPhaseReview` builds deterministic review text using `reviewFocus`; it is advisory text, not approval. | `src/lib/sdlc.ts:207-249`; `src/lib/sdlc-reports.ts:64-76` |
| Fan-out review | `composeFanoutReview` renders bounded child findings as quoted advisory sections with provenance and the explicit footer that it cannot approve/complete/advance/accept risk/merge/release. `applyFanoutReview` replaces only the review half; persistence stays with the staff action. | `src/lib/sdlc-harness/delegation/reports.ts:44-54`, `:62-113`, `:116-138`; `src/app/actions.ts:1918-1966` |
| Reviewer resolution | 3B resolves Architecture/DevSecOps/SQA reviewers from DB-verified `project_members`, deterministically, failing closed when a remit is unresolved. 3D may reuse the pattern but must not require 3B. | `src/lib/sdlc-harness/delegation/reports-reviewers.ts:26-50`, `:76-157` |
| Identity / model slot | 3A `resolveDelegationPrincipal` re-resolves agent, membership, retirement, rank, and `ai_models` (`provider`, `modelId`, `keySlot`) server-side; `keySlot` is an env var name, never a secret. This is the authoritative substrate for reviewer separation. | `src/lib/sdlc-harness/delegation/identity.ts:9-23`, `:48-66`, `:96-160`; `src/db/schema.ts:20-34` |
| Delegation containment | `parseDelegationFindings` enforces strict bounded schema/redaction/caps; `dispatchDelegation` admits all-or-nothing, re-verifies identity, and returns only validated findings. No child inherits parent authority. | `src/lib/sdlc-harness/delegation/contracts.ts:26-35`, `:143-178`; `src/lib/sdlc-harness/delegation/dispatch.ts:3-27`, `:69-119` |
| Tool registry | `TOOLS` is an immutable code-owned array of 21 entries; `db.phases.update` is one of them and is approval-required. No phase-gate tool exists. | `src/lib/tooling/registry.ts:8-22`; `tests/tooling-loader.test.mjs:59-62` |

### 3.6 Tests and flags (verified baseline)

| Area | Existing coverage | Gap for 3D |
| :--- | :--- | :--- |
| Delegation | `tests/sdlc-delegation-contracts.test.mjs`, `-identity`, `-context`, `-dispatch`, `-flags` cover bounds, DB identity, flags, and dispatch behavior. | No gate reviewer-separation or advisory-grading tests. |
| Fan-out | `tests/sdlc-fanout-phase-artifacts.test.mjs`, `tests/sdlc-fanout-meetings.test.mjs` cover advisory composition/provenance and flag-off behavior. | No gate dossier or decision/risk integration. |
| Async | `tests/sdlc-async-controls.test.mjs`, `-restart`, `-schema` cover 3C ledger/CAS/transaction patterns. | No phase guard; 3C is not a 3D dependency. |
| Tooling | `tests/tooling-loader.test.mjs` pins 21 tools and safety metadata; `tests/tooling-orchestrator.test.mjs`, `tests/tooling-policy.test.mjs` cover approval/policy paths. | No gate tool (must remain absent); no guard integration through `db.phases.update`. |
| Advisory | `tests/poc-approval-review.test.mjs` covers existing CTO/COO advisory. | No dossier labeling test. |
| Env | `tests/env-example.test.mjs:21-49` scans literal `process.env.X` reads under `src`/`scripts` and requires `.env.example` documentation. | New flags must be literal reads in a flags module and documented in the same future commit. |
| Scratch DB | `tests/support/tooling-test-utils.mjs:40-74` migrates a unique local SQLite file, removes remote aliases, imports `@/db` and `@/db/schema`, and closes the client. One scratch DB per test file; `@/db` modules dynamically imported inside the test body and bound as `loaded`. | Gate tests follow this pattern; no ambient DB/provider. |
| Lifecycle/RASQ | No dedicated test file for `writeProjectPhaseStatus`, `projectVerdict`, `verificationForProject`, or `setProjectPhaseStatus` was found. | WP-D2/D4 must add focused tests, including baseline capture for flag-off identity. |

### 3.7 Discrepancies and constraints to carry

1. **3C is partial in current main.** `agent_async_tasks` / `agent_async_task_events` and async controls exist, but issue #21's admission-control, safe-reclaim, parent-resume, and exit-evidence scope must not be assumed complete. 3D baseline depends only on 3A identity/model-slot resolution and existing artifact/RASQ tables.
2. **`SDLC_ASYNC_TASKS_ENABLED` is inert without a separately reviewed runtime caller** (`.env.example:297-299`; `src/lib/sdlc-harness/async/tasks.ts:64-66` says no endpoint invokes `claimTask`). 3D must not use 3C async as a hidden dependency.
3. **No `RubricMiddleware` exists in this JS/TS repository** (governing plan F-1). D3 is implemented as RATIH-local typed criteria + deterministic checks + optional bounded advisory grading; no Python API transplant.
4. **Phase writes are transactional but not CAS-guarded.** `writeProjectPhaseStatus` reads before `db.transaction`, upserts, and auto-starts the next phase. Guard atomicity is a genuine open risk; see §3.1, §9, §11 Decision 6.
5. **Reviewer identity and model slots do exist in 3A.** `resolveDelegationPrincipal` resolves `ai_models.provider/modelId/keySlot`; `keySlot` is a name, not a secret. Missing/dangling model references resolve to `model: null`; same-slot collusion must fail closed when slot policy is active. Do not claim a separate slot registry exists.
6. **Implementer provenance is distributed.** Available sources are `sdlc_artifacts.author_agent_id`, `project_reports.author_id`, `project_phases.owner_id`, `tasks.assignee_id`, and (optionally, not required) 3C `agent_async_tasks.parent_agent_id/child_agent_id`. Missing/ambiguous implementer identity must fail closed under the owner-selected policy; do not invent a task-session table.
7. **Artifact publish and report generation are separate transactions.** Gate evidence must bind to immutable artifact hashes/versions/report ids and verification digests, not assume a single cross-table publish transaction.
8. **Published-artifact evidence has an operational prerequisite.** Authoring and publishing SDLC artifacts require the existing VFS/artifact flags (`publish-artifact.ts:7-10`). If they are off and no published artifact already exists, every phase whose criteria require that artifact blocks; this is intentional fail-closed behavior, not a reason to accept drafts. The owner must account for this in gate-phase/rollout decisions without changing those flags in this CR.
9. **No staging instance evidence.** The staging class is designated; the concrete instance is TBD. No staging/canary/release claim is made.
10. **Test convention.** Single test: `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`; scratch DB via `withScratchDatabase`/`withEnv`; `@/db` dynamically imported inside the test body; bind `loaded`, never `module`.
11. **Baseline CI is time-sensitive.** Main run `46985783103` was still in progress at authoring; the plan does not claim it passed. PR #29's own run `46983750002` succeeded, and prior main `46929277192` succeeded.

## 4. Target topology and authority model

### 4.1 Mermaid topology

```mermaid
flowchart TD
  subgraph Sources["Existing evidence sources (read-only to 3D)"]
    PP["project_phases<br/>schema.ts:414"]
    SA["sdlc_artifacts + project_reports<br/>schema.ts:1306,437"]
    VL["verification_links / snapshots / runs<br/>schema.ts:737-807"]
    AI["agents + ai_models + project_members<br/>identity.ts:96-160"]
    PA["project_activity<br/>audit context only; not digest input"]
    AT["agent_async_tasks (optional 3C provenance)<br/>schema.ts:1327"]
  end

  subgraph D1["WP-D1 pure criteria"]
    CAT["SDLC_PHASES + criteria.ts<br/>all 7 phases, reviewFocus retained"]
  end

  subgraph D2["WP-D2 deterministic evaluation"]
    EV["evidence.ts<br/>scoped DB reads -> typed snapshot"]
    GE["evaluate.ts<br/>all 7 verdicts x gate phase"]
    DOS["dossier.ts<br/>advisory read model"]
    EV --> GE --> DOS
    CAT --> GE
  end

  subgraph D3["WP-D3 bounded advisory review"]
    RS["review.ts: resolveReviewerSeparation<br/>server-resolved agent + model slot"]
    AG["review.ts: advisory grading<br/>bounded schema + provenance"]
    RP["repair policy<br/>max 3 then human escalation"]
    RS --> AG --> RP
  end

  subgraph D4["WP-D4 authority + guarded writes"]
    FLAGS["flags.ts<br/>SDLC_PHASE_GATES_ENABLED<br/>SDLC_RISK_ACCEPTANCE_ENABLED"]
    LD["phase_gate_decisions<br/>append-only human decisions"]
    RA["phase_risk_acceptances<br/>bounded, expiring"]
    GA["staff-only gate actions<br/>requireStaffAccess"]
    GUARD["writeProjectPhaseStatus guard<br/>one transaction + CAS/serialization"]
    GA --> LD
    GA --> RA
    LD --> GUARD
    RA --> GUARD
    GE --> GUARD
    DOS --> GA
    FLAGS --> GUARD
    FLAGS --> GA
    RP -. "advisory only" .-> DOS
  end

  subgraph D5["WP-D5 UX/docs"]
    UI["ProjectLifecyclePanel / dossier<br/>labeled advisory"]
    POC["poc-approval-review.ts<br/>read-only reuse"]
    EVD["docs/change-requests/evidence/phase3-cr-3d.md"]
  end

  PP --> EV
  SA --> EV
  VL --> EV
  AI --> EV
  AI --> RS
  PA --> GA
  AT -. "optional, not required" .-> EV
  GUARD --> CP["completed phase write"]
  GUARD --> NP["next-phase auto-start<br/>same transaction"]
  POC --> DOS
  GA --> UI
  GUARD --> EVD
  GA --> EVD
  D2 -. "advisory dossier; cannot approve" .-> GA
  D3 -. "never authority" .-> GA
  TOOL["db.phases.update<br/>approval-required tool"] --> GUARD
  STAFF["setProjectPhaseStatus<br/>staff action"] --> GUARD
  HUMAN["Human staff<br/>authenticated + role-checked"] --> GA
  HUMAN --> STAFF
  HUMAN --> UI
```

### 4.2 Authority and state-transition table

| Actor / component | Read evidence/dossier | Write advisory review | Record gate decision | Accept risk | Complete / auto-start phase | Authority source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Model output / advisory grader / child agent | Bounded context only | Yes, advisory, provenance-bound | **No** | **No** | **No direct writer call** | Authority/advisory constraints; `delegation/contracts.ts`; `tooling/registry.ts` |
| Deterministic evaluator | DB evidence snapshot | No (produces findings) | No | No | No | WP-D2 pure functions |
| Staff (authenticated, role-checked) | Yes | May request advisory review | Yes, staff-only action with reason | Yes, only with risk flag and exact scope/expiry | Yes, via guarded writer; valid decision/risk required when flags on | `requireStaffAccess` `src/lib/auth/session.ts:117-120`; `setProjectPhaseStatus` `src/app/actions.ts:1588-1608` |
| `db.phases.update` tool | Via approved tool request | No | No | No | No autonomous authority. Reaches writer only after existing human tool approval + participation/rank checks; with flags on, `completed` still requires recorded human gate decision and applicable risk acceptance | `src/lib/tooling/adapters/database.ts:508-549` |
| `writeProjectPhaseStatus` | Evidence/decision/risk rows | No | No (executes) | No | Executes only if legal status + gate authorization in one guarded path; auto-start next phase behind same guard | `src/lib/project-phase-service.ts:27-141` |
| CI / RASQ | Publishes verification snapshots | No | No | No | No | `src/lib/verification/**`; CI evidence only |
| Human security reviewer | Plan/diff/evidence | Review findings | Plan/PR-level approval, not a runtime ledger substitute | No runtime authority unless also staff | No runtime authority unless also staff | Workflow §7–§9; governing plan §12 item 11 |

**State overlay (per phase, derived, not a new `project_phases.status`):** `ungated (flags off, legacy)` → `evidence_pending` → `eligible` (Verified/no blocking criteria) → `awaiting_staff_decision` → `approved` (decision recorded) → `completed` → `next_phase_in_progress`. Blocking branches: `blocked_failed`, `blocked_stale`, `blocked_absent`, `blocked_inconclusive`, `blocked_not_configured`, `blocked_unlinked`, `blocked_reviewer_separation`, `risk_accepted` (bounded scope), `expired_decision`, `revoked_decision`, `escalated_human` (advisory repair cap). Risk acceptance is not approval and never grants authority beyond its recorded project/phase/evidence/verdict scope.

**Authority / state-transition table (derived gate state; `project_phases.status` is unchanged):**

| From | Event / guard condition | To | Writer / authority |
| :--- | :--- | :--- | :--- |
| any | `SDLC_PHASE_GATES_ENABLED !== "true"` | `ungated (legacy)` | Existing `writeProjectPhaseStatus`; no 3D read/write |
| `ungated` / `evidence_pending` | flags on; evidence collected; one or more deterministic criteria fail | `blocked_<verdict/reason>` | Evaluator only; no state write |
| `evidence_pending` | all deterministic criteria pass and RASQ is `verified`; no reviewer separation gap | `eligible` → `awaiting_staff_decision` | Dossier read model; staff must still decide |
| `blocked_failed` / `blocked_stale` / `blocked_absent` / `blocked_inconclusive` / `blocked_not_configured` / `blocked_unlinked` | applicable staff risk acceptance recorded, exact binding/scope/expiry | `risk_accepted` for that finding only | Staff-only action; approval decision still required |
| `awaiting_staff_decision` or `risk_accepted` | valid staff `approved` decision for exact project/phase/digest | `approved` | Staff-only action; append-only `phase_gate_decisions` |
| `awaiting_staff_decision` | staff `rejected` decision | `rejected` / blocked | Staff-only action; append-only |
| `approved` | guard recheck finds new evidence/digest, expired/revoked decision, missing/revoked/expired acceptance, or authority mismatch | `expired_decision` / `revoked_decision` / `blocked_*` | Guard aborts; no completion or next-phase side effects |
| `approved` | `writeProjectPhaseStatus({status:"completed"})` with valid `PhaseGateAuthority`, all findings pass or are covered, serialization/CAS proof succeeds | `completed` | Guarded writer in one transaction; staff action or approved tool caller |
| `completed` | next phase is `pending`/absent, no other phase is `in_progress`, same guard/transaction succeeds | `next_phase_in_progress` | Same guarded transaction only; never a model/rubric call |
| advisory repair count 0–2 | failed/`needs_revision` advisory result | `evidence_pending` / advisory retry | Advisory-only; no authoritative state |
| advisory repair count 3 | fourth automatic repair requested | `escalated_human` | Server refuses automation; staff may decide within policy |
| `rejected` / `escalated_human` | new evidence and a new staff decision | `awaiting_staff_decision` or `approved` | New append-only rows; prior rows are never rewritten |


## 5. Work packages

All paths below are **future** paths; no file is created in this planning session except this plan. Every implementation commit must keep the 21-tool registry unchanged and must not touch `compose.yaml`, Dockerfiles, `sidecar/**`, `sandbox-worker/**`, dependencies, or CI topology unless a separate approved CR requires it.

### WP-D1 — Typed criteria catalogue (`src/lib/sdlc.ts`, `src/lib/sdlc-harness/gates/criteria.ts`)

**Purpose.** Extend the seven `SDLC_PHASES` entries with typed `Criterion[]` while preserving every `reviewFocus` string and the module's purity.

**Proposed interface (future, acyclic):**

```ts
// src/lib/sdlc.ts (future) — runtime-pure; only a type-only import is allowed.
import type { VerificationVerdict } from "./verification/verdict";

export type GateEvidenceKind =
  | "sdlc_artifact"
  | "project_report"
  | "rasq_verdict"
  | "traceability"
  | "human";
export type GateCriterionMode = "deterministic" | "advisory-model" | "human";
export type GateBlockingSeverity = "blocking" | "advisory";

/** Stored on each SDLC_PHASES entry; no DB, provider, clock, or network value. */
export type PhaseCriterion = {
  id: string;                    // stable, phase-scoped
  text: string;                  // human-readable criterion
  evidenceKind: GateEvidenceKind;
  mode: GateCriterionMode;
  severity: GateBlockingSeverity;
  /** All seven verdicts are accounted for; omitted means not applicable to this kind. */
  blockingVerdicts: readonly VerificationVerdict[];
  requiresHumanRiskAcceptance: boolean;
};

// Each SDLC_PHASES entry gains `criteria: readonly PhaseCriterion[]` and keeps
// `reviewFocus` verbatim. `as const`/literal keys and helper semantics are preserved.

// src/lib/sdlc-harness/gates/criteria.ts (future)
import { SDLC_PHASES, phaseMeta, type SdlcPhaseKey } from "@/lib/sdlc";
import type { PhaseCriterion } from "@/lib/sdlc";

export type Criterion = PhaseCriterion & {
  phase: SdlcPhaseKey;
  reviewFocus: string;           // copied verbatim from the owning phase entry
};

export const GATE_CRITERIA: readonly Criterion[];       // flattened, all seven phase groups
export function criteriaForPhase(phase: SdlcPhaseKey): readonly Criterion[];
export function isGatePhase(phase: SdlcPhaseKey): boolean; // owner decision §11
export const GATE_CRITERIA_METHOD = "ratih-phase-gate-criteria.v1";
// Any criteria/verdict-policy change must bump GATE_CRITERIA_METHOD; old decisions stay bound.
```

`criteria.ts` only imports and derives from `SDLC_PHASES`; `sdlc.ts` does **not** import `criteria.ts`, so the enrichment cannot create a circular runtime dependency. `SDLC_PHASES` remains the single source of truth, and the existing `SDLC_PHASE_KEYS`, `phaseMeta`, `nextPhaseKey`, `defaultPhasePlan`, local review/report, and progress helpers are unchanged. Neither module may import `@/db`, `next/cache`, provider modules, or `fetch`; purity scans inspect imports only.

**Proposed catalogue content (future, owner-reviewed).** Every phase receives the same three common criteria plus one phase-deliverable criterion. The common criteria are:

- `<phase>.verification-verdict` — `rasq_verdict`, `deterministic`, `blocking`; evaluated with the all-seven-verdict matrix in WP-D2.
- `<phase>.staff-decision` — `human`, `human`, `blocking`; satisfied only by a valid human `phase_gate_decisions` row for the exact project/phase/evidence.
- `<phase>.advisory-review` — `traceability`, `advisory-model`, `advisory`; optional WP-D3/WP-D5 evidence, never sufficient for eligibility. Whenever a grading reviewer or model slot is used, WP-D3 separation is mandatory; owner Decision 2 determines whether every approval must name a reviewer or only advisory-graded approvals must do so.

The phase-deliverable criterion is `sdlc_artifact`, `deterministic`, `blocking`: a same-phase published artifact with non-null `published_report_id`, matching hash/byte length/version/path, plus its `project_reports` provenance. The exact IDs and the `reviewFocus` strings that must be retained are:

| Phase | Deliverable criterion ID | `reviewFocus` retained verbatim from `src/lib/sdlc.ts` |
| :--- | :--- | :--- |
| planning | `planning.deliverable-published` | `Is the scope small enough to deliver, and does the plan name its risks?` (`:24`) |
| analysis | `analysis.deliverable-published` | `Are the requirements complete, testable and agreed by the sponsor?` (`:37`) |
| design | `design.deliverable-published` | `Does the design meet the requirements without adding unnecessary parts?` (`:50`) |
| coding | `coding.deliverable-published` | `Is the code complete against the design, and is anything silently blocked?` (`:63`) |
| testing | `testing.deliverable-published` | `Do the test results support a release decision, and who signs it off?` (`:76`) |
| deployment | `deployment.deliverable-published` | `Is the release reversible, observed and communicated to its users?` (`:89`) |
| maintenance | `maintenance.deliverable-published` | `Are the fixes reaching production, and is the cost of ownership known?` (`:102`) |

In addition, `testing.execution-traceability` is a `traceability`, `deterministic`, `blocking` criterion over `verification_snapshot_runs` + snapshot coverage: the latest snapshot must carry at least one real execution run (`playwright` or `desktop_robotjs`) with bounded run/workflow refs and status counts; `dry_run`/`desktop_mock` alone cannot satisfy it, and any truncation remains visible to the RASQ verdict. No arbitrary coverage-percentage threshold is invented by this plan; the owner reviews the catalogue semantics before implementation.

**Rules.**

- All seven phases have at least one deterministic criterion; every `reviewFocus` is retained verbatim (`src/lib/sdlc.ts:24,37,50,63,76,89,102`). A drift test compares each flattened criterion's `reviewFocus` to `phaseMeta(phase).reviewFocus`.
- Evidence kinds map to real stores: `sdlc_artifact` → `sdlc_artifacts`; `project_report` → `project_reports`; `rasq_verdict` → `verification_links`/`verification_snapshots`; `traceability` → `verification_snapshot_runs` + `verification_snapshots.coverage_json`; `human` → `phase_gate_decisions`. `project_activity` is contextual audit only, not a criterion or digest input; otherwise the gate decision's own audit row would invalidate its evidence.
- `advisory-model` criteria are advisory-only and cannot satisfy deterministic, RASQ, reviewer-separation, or human criteria.
- The all-seven verdict matrix is data-driven from this catalogue, not hard-coded in UI/actions.
- Gate-phase selection is owner Decision 5; the default recommendation is all seven phases, because `writeProjectPhaseStatus` accepts `completed` for any valid phase (`src/lib/project-phase-service.ts:27-30`).

**Acceptance criteria.**

1. Exactly seven phase groups; `SdlcPhaseKey` exhaustiveness proven by typecheck and runtime test; every phase has ≥1 deterministic criterion.
2. Every `reviewFocus` preserved verbatim; existing lifecycle behavior unchanged.
3. All seven `VerificationVerdict` values have explicit blocking/eligibility semantics for every gate phase; no default-allow branch.
4. Import scan proves no DB/network/model imports; `npx tsc --noEmit`, `npx eslint .`, and focused test pass.

**Tests/commands (future).** `tests/sdlc-gate-criteria.test.mjs`; single-test command from §6; `npm test`, `npx tsc --noEmit`, `npx eslint .`.

**Dependencies.** 3A merged baseline only. **Commit boundary:** `feat(cr-<n>): add typed phase-gate criteria (WP-D1)`.

### WP-D2 — Deterministic evidence, verdict matrix, dossier (`src/lib/sdlc-harness/gates/{evidence,evaluate,dossier}.ts`, `src/lib/verification/verdict.ts`)

**Purpose.** Produce deterministic, reproducible gate findings from DB-verified evidence and compose an advisory-only dossier. No model calls, provider keys, or RASQ network calls in evaluation.

**Proposed interfaces (future):**

```ts
// evidence.ts
import type { StatusCounts } from "@/lib/verification/types";
import type { DelegationModelSlotDTO } from "@/lib/sdlc-harness/delegation/identity";
type DbLike = Pick<typeof import("@/db").db, "select">;

export type GateEvidenceSnapshot = {
  projectId: number;
  phase: SdlcPhaseKey;
  phaseStatus: "pending" | "in_progress" | "review" | "completed" | null;
  phaseUpdatedAt: string | null;
  collectionTruncated: boolean;     // any bounded collection cap exceeded -> blocking inconclusive
  collectedAt: string;             // explicit evaluation clock (injected in tests); excluded from evidenceDigest
  artifacts: { id: number; path: string; version: number; contentSha256: string;
               byteLength: number; status: "draft" | "published";
               authorAgentId: number; sourceThreadId: string;
               publishedReportId: number | null }[];
  reports: { id: number; kind: string; source: string; sourceLabel: string;
             authorId: number | null; createdAt: string }[];
  verification: {
    configured: boolean;
    linkId: number | null; targetRef: string | null; targetName: string | null;
    verdict: VerificationVerdict; verdictMethod: string | null;
    evidenceDigest: string | null; fetchedAt: string | null;
    snapshotId: number | null; truncated: boolean;
    runs: { runRef: string; workflowRef: string; executor: string;
            runVerdict: string; statusCounts: StatusCounts;
            startedAt: string | null; finishedAt: string | null }[];
  }[];
  authorAgentIds: number[];
  implementerAgentIds: number[];   // owner/assignees/authors, policy-dependent
  reviewerCandidates: { agentId: number; model: DelegationModelSlotDTO | null }[];
};
export async function collectGateEvidence(projectId: number, phase: SdlcPhaseKey,
  opts?: { now?: Date; db?: DbLike }): Promise<GateEvidenceSnapshot>;

// evaluate.ts — deterministic over the supplied snapshot; node:crypto only.
// No DB, network, model, ambient Date.now(), or other hidden clock read.
import { createHash } from "node:crypto";
export function canonicalGateEvidence(snapshot: GateEvidenceSnapshot): string;
export function gateEvidenceDigest(snapshot: GateEvidenceSnapshot,
  criteriaMethod?: string): string; // SHA-256 hex; excludes collectedAt/evaluatedAt
export type GateFinding = {
  criterionId: string; phase: SdlcPhaseKey; ok: boolean;
  verdict?: VerificationVerdict; reason: string;
  evidenceRefs: string[];          // ≤32 stable refs, no raw payload
  /** True only for deterministic/RASQ blocks; never for human/advisory/separation findings. */
  requiresHumanRiskAcceptance: boolean;
};
export type GateEvaluation = {
  phase: SdlcPhaseKey; gatePhase: boolean; eligible: boolean;
  findings: GateFinding[]; blocking: GateFinding[];
  evaluatedAt: string; evidenceDigest: string; method: string;
};
export function evaluateGate(snapshot: GateEvidenceSnapshot,
  criteria?: readonly Criterion[]): GateEvaluation;

// dossier.ts
export type GateDossier = {
  projectId: number; phase: SdlcPhaseKey; evaluation: GateEvaluation;
  deterministic: GateFinding[];
  advisory: { source: "poc" | "local" | "fanout" | "model"; label: "advisory";
              reportId: number | null; body: string }[];
  human: { decisionId: number | null; status: "none" | "approved" | "rejected" | "revoked" };
  riskAcceptances: { id: number; criterionId: string; verdict: VerificationVerdict;
                     expiresAt: string | null; revoked: boolean }[];
  authority: "staff-only"; generatedAt: string;
};
export async function composeGateDossier(projectId: number, phase: SdlcPhaseKey,
  opts?: { now?: Date }): Promise<GateDossier>;
```

**Deterministic evidence rules.**

- Evidence collection reads `project_phases`, `sdlc_artifacts`, `project_reports`, `verification_links`, latest `verification_snapshots` per active link, `verification_snapshot_runs`, `agents`/`ai_models`/`project_members`, and `tasks`; it never mutates them and never calls RASQ/provider. Gate decisions and `project_activity` are read separately for the dossier's human/audit sections and never feed the deterministic evidence digest.
- **Bounded collection.** Proposed caps are 100 artifacts, 100 reports, 32 verification links, and the schema's 50 runs per snapshot; `GATE_MAX_SCOPE_REFS = 32` also bounds decision/risk scope references and the dossier's decision/risk display lists. If a cap is exceeded, the collector sets an explicit `collectionTruncated` marker, the evaluator emits a blocking `inconclusive` finding, and the digest covers the marker. Silent truncation or "first N wins" eligibility is forbidden, and the bounded evaluation can still fit the decision `evaluationJson` limit.
- Artifact criteria require `status = "published"`, non-null `published_report_id`, matching `content_sha256` and `byte_length`, and a version/path in the phase. Drafts and model-only text do not satisfy evidence. Report criteria require a `project_reports` row of the expected kind and source provenance. Existing artifact authoring/publishing is independently gated by `SDLC_VFS_ENABLED` and `SDLC_VFS_ARTIFACTS_ENABLED` (`src/lib/sdlc-harness/publish-artifact.ts:7-10`, `src/app/actions.ts:2627-2633`); when those surfaces are off and no prior published artifact exists, the criterion blocks. 3D does not treat drafts, generated-but-unpublished reports, or local review text as a fallback and does not change the VFS flags.
- Verification derivation reuses `normalizeVerificationPolicy`/`isConfigured` (`policy.ts:18-30`), `projectVerdict` (`verdict.ts:78-125`), `STALE_AFTER_HOURS` (`verdict.ts:14`), and stored `verdictMethod`/`evidenceDigest` (`schema.ts:783-785`). It must not reimplement the verdict rules. Stored snapshots are re-evaluated for gate-time freshness against the gate phase's `updatedAt`; a conclusive snapshot that predates the phase change becomes `stale`.
- **Explicit clock:** `projectVerdict` currently calls `Date.now()` inside `isAged` (`verdict.ts:53-57`). WP-D2 adds an optional `nowMs` to `ProjectVerdictOptions` and uses it in `isAged(fetchedAt, staleAfterHours, nowMs)`; omitted `nowMs` defaults to `Date.now()`, so `ingestVerificationEvidence` and every existing caller keep identical semantics (`ingest.ts:112-116`). `collectGateEvidence` records its explicit clock in `collectedAt`, and `evaluateGate` passes `Date.parse(snapshot.collectedAt)` as `nowMs`; an invalid/non-finite value fails closed as `inconclusive` rather than defaulting to the wall clock. Thus `evaluateGate` is a pure function of its snapshot: it never reads the ambient clock, and the same snapshot yields the same verdict/evaluation. The collector reads server time once (or receives an injected test clock), and `collectedAt` is excluded from the evidence digest because staleness is represented by the recomputed verdict; a `verified`→`stale` transition therefore still changes the digest. No test may monkeypatch the global clock to hide an implicit read; tests assert that explicit time is used.
- `not-configured` = policy unconfigured; `unlinked` = configured but no active link; `absent` = active link with no snapshot; `inconclusive` = stored/recomputed inconclusive (including no execution evidence, truncated pull, needs-review dominance); `failed`/`stale` = stored/recomputed values. Missing/unknown stored verdict strings fail closed as `inconclusive`.
- **Stored/recomputed reconciliation.** The stored verdict is evidence, not an authority. For each latest snapshot, recompute `current` from its runs/truncation with `projectVerdict` and the explicit gate clock. If `verdictMethod !== VERDICT_METHOD` or the stored verdict is outside the seven-value union ⇒ effective `inconclusive`. Otherwise, if stored equals `current`, use it; if `current === "stale"`, use `stale` (the current age/phase contract, including a previously conclusive snapshot); otherwise use the more severe of stored and `current` according to `verdictRank` (`verdict.ts:28-40`). Examples: stored `verified` + recomputed `failed` ⇒ `failed`; stored `failed` + recomputed `verified` ⇒ `failed` (discrepancy, fail closed); stored `verified` + recomputed `inconclusive` ⇒ `inconclusive`; stored `absent` + recomputed `verified` ⇒ `absent`. The finding records both stored and recomputed values and `verdictMethod`; it never silently rewrites the stored snapshot.
- **All-seven-verdict × gate-phase matrix** (default policy; owner Decision 5 may select gate phases but may not weaken blocking):

| Verdict | Gate phase eligible? | Blocking? | Human risk acceptance path | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `verified` | Yes, if other criteria pass | No | Not needed | Only positive eligibility verdict; still requires artifact/traceability, reviewer separation when applicable under owner Decision 2, and a human decision. |
| `failed` | No | Yes | Yes, exact failed-verdict/project/phase/evidence acceptance | D3b. |
| `stale` | No | Yes | Yes, exact stale-verdict/project/phase/evidence acceptance | 336h and/or predates phase change; refresh is the normal path. |
| `absent` | No | Yes | Yes, subject to governance human-risk rules | No snapshot is not Verified. |
| `inconclusive` | No | Yes | Yes, subject to governance human-risk rules | Includes no execution, truncation, needs-review, malformed/unknown stored verdict. |
| `not-configured` | No | Yes | Yes, subject to governance human-risk rules | RASQ off by default; fail closed for gate phases. |
| `unlinked` | No | Yes | Yes, subject to governance human-risk rules | No active target link. |

- The evaluator records a finding for every criterion and every configured verification link. A per-link finding uses the stable criterion id `<phase>.verification-verdict:<linkId>` (the catalogue criterion remains `<phase>.verification-verdict`), so risk acceptance cannot be replayed across links. With multiple links, every required link must be eligible; the worst case blocks, and WP-D4 may apply an applicable risk acceptance to an emitted block. `eligible` means deterministic/RASQ/reviewer evidence is eligible: it is computed without applying risk acceptance (WP-D4 applies it), without the human decision (the guard requires it separately), and without advisory output. The human `staff-decision` criterion is therefore not self-satisfied by the evaluator.
- `evidenceDigest` is a deterministic SHA-256 hash (Node `createHash`, canonical key-ordered JSON) of bounded refs: project/phase, phase status and `updatedAt`, artifact ids/path/version/hash/report ids, link/snapshot ids, `verdictMethod`, stored `evidenceDigest`, verdict, `fetchedAt`, run refs/executors/status counts, collection/verification truncation markers, and criteria method. Rows are sorted by stable keys before serialization (project/phase/path/version for artifacts; link id, snapshot id, run id for verification). Timestamps are normalized to ISO-8601 UTC; absent values use explicit `null`/empty markers. `collectedAt`, `evaluatedAt`, raw CI payloads, artifact bodies, and unbounded text are excluded. `canonicalGateEvidence` must therefore make the same rows produce the same digest regardless of query order; `tests/sdlc-gate-evidence.test.mjs` proves stability and sensitivity to each bound field.
- Dossier is a read model labeled `authority: "staff-only"`. It separates `deterministic`, `advisory`, and `human` sections. `reviewPhaseDecision` output and local/fan-out reviews are advisory and excluded from `eligible`. The dossier cannot approve, complete, accept risk, or advance. `GateFinding.reason` is a fixed/truncated single-line string (proposed ≤500 chars), `evidenceRefs` is capped at 32 stable refs per finding, and dossier advisory bodies use the existing bounded review/grade limits; no artifact body, raw CI payload, raw model response, or secret-bearing field is serialized into the dossier.

**Acceptance criteria.**

1. Matrix covers all 7 verdicts × all gate phases; `verified` is the only eligible verdict; failed/stale and absent/inconclusive/not-configured/unlinked block by default.
2. Staleness uses 336 hours and phase-change ordering; provenance includes link/snapshot/run ids, `verdictMethod`, `evidenceDigest`, `fetchedAt`, phase `updatedAt`, executor/status counts, and truncation.
3. `collectGateEvidence` performs reads only; tests assert no writes and no `fetch`/provider calls.
4. Dossier is deterministic for the same evidence + injected clock; advisory sections are labeled and cannot change `eligible`.
5. `evaluateGate` is pure and exported: it passes `snapshot.collectedAt` to the new explicit-time parameter, reads no ambient clock, and its import scan passes. Legacy `projectVerdict` callers retain `Date.now()` behavior when `nowMs` is omitted; `verdict.ts` gains a focused regression test plus the gate matrix.

**Tests/commands (future).** `tests/sdlc-gate-evidence.test.mjs`, `tests/sdlc-gate-verdict-matrix.test.mjs`, `tests/sdlc-gate-dossier.test.mjs`, `tests/sdlc-gate-clock.test.mjs`; scratch DB via `withScratchDatabase`/`withEnv`, dynamic `const loaded = await import("@/db")` inside test body; stub `fetch` and cover no-key refusal/fallback; full gates.

**Dependencies.** WP-D1; 3A for identity/model-slot references; existing RASQ/artifacts. No 3B/3C runtime. **Commit boundary:** `feat(cr-<n>): evaluate gates against criteria and RASQ (WP-D2)`. No migration in baseline D2.

### WP-D3 — Reviewer separation and bounded advisory grading (`src/lib/sdlc-harness/gates/review.ts`, `src/app/actions.ts` advisory action only)

**Purpose.** Enforce independent review server-side and add optional bounded advisory grading with provenance. Neither the reviewer nor the model can approve, complete, accept risk, or advance a phase.

**Server-resolved reviewer separation.**

```ts
export type ReviewerIdentity = {
  agentId: number;
  model: DelegationModelSlotDTO | null; // from resolveDelegationPrincipal
  role: "author" | "implementer" | "reviewer" | "unknown";
};

export type SeparationResult =
  | { ok: true; reviewer: ReviewerIdentity; authorIds: number[]; implementerIds: number[];
      slotCompared: boolean }
  | { ok: false; reason: "missing-reviewer" | "missing-author" | "missing-implementer" |
      "same-agent" | "same-model-slot" | "ambiguous-identity" | "unconfigured-model-slot" };

type DbLike = Pick<typeof import("@/db").db, "select">;

export async function resolveReviewerSeparation(input: {
  projectId: number; phase: SdlcPhaseKey; reviewerAgentId: number;
}, opts?: { db?: DbLike }): Promise<SeparationResult>;
```

- Reviewer identity is resolved through 3A `resolveDelegationPrincipal({projectId, childAgentId: reviewerAgentId})` (`src/lib/sdlc-harness/delegation/identity.ts:96-160`), not from client name/email/model fields. Unknown, retired, non-member, archived-project, and unknown-rank cases propagate as typed refusals and fail closed.
- **Delegation master-gate interaction (explicit).** `resolveDelegationPrincipal` returns `disabled` before any DB read unless `SDLC_DELEGATION_ENABLED === "true"` (`identity.ts:96-100`, `delegation/flags.ts:13-14`). Therefore the reviewer/advisory path is available only when both the delegation and phase-gate masters are exactly true. Deterministic evidence/dossier assembly remains available with delegation off, but a gate that requires a reviewer cannot be approved in that configuration; no second, weaker identity resolver is introduced. Owner Decision 2 determines whether every approval requires a reviewer or only advisory-graded approvals do, and rollout stage 3/5 must set the delegation master accordingly.
- Author ids are derived from `sdlc_artifacts.author_agent_id` and `project_reports.author_id` for the project/phase. Implementer ids are derived from `project_phases.owner_id`, `tasks.assignee_id`, and the author ids; when 3C rows exist, `agent_async_tasks.parent_agent_id/child_agent_id` may be added as optional corroboration but are not required. The reviewer must differ from every author/implementer id.
- **Advisory rows are excluded from authorship.** Gate advisory records written through the staff-owned path use the reserved `source_label = ADVISORY_METHOD` (`project_reports`) or reserved `gate-advisory/` path (`sdlc_artifacts`, only if owner Decision 7 chooses that store). They are review evidence, not phase deliverables: evidence collection and author/implementer resolution must exclude that exact method/path in the query and add a regression fixture proving that storing an advisory does not make its reviewer the phase author. A broad "all reports/artifacts" query is not acceptable.
- **Model-slot separation where configured:** `resolveDelegationPrincipal` returns `model: {id, label, provider, modelId, keySlot}` from `ai_models` (`identity.ts:48-66`, `:126-145`; `src/db/schema.ts:20-34`). Normalize metadata without reading any key value: validate `provider` against `KEY_SLOTS`; map `keySlot: null` **and** every member of `PRIMARY_SLOTS[provider]` (`src/lib/provider-slots.ts:9-24`) to one canonical `<provider>:primary` family; map a valid secondary slot to `<provider>:<slot>`; an unknown provider/slot is `unconfigured-model-slot`. This makes `null` and an explicit primary alias (including Google's aliases) the same family without choosing an environment variable, and makes different `modelId`s on the same provider/slot collusion. Different providers or different secondary slots are distinct.
- The comparison proves **configured-slot separation only**. It never reads or compares secret values, so two slots that an operator filled with the same secret remain an accepted residual risk. `keySlot` is an env var name, never a key (`identity.ts:48-56`; `provider-request.ts:119-143` is the runtime key resolver and is not called by the gate evaluator).
- Missing/ambiguous author/implementer/reviewer identity fails closed. If slot separation is mandatory and either side has no model or a dangling model reference, return `unconfigured-model-slot` and block. Under an "agent-only" owner policy, a missing model does not block, but same-slot collusion still blocks whenever both slots are configured.
- A client-supplied reviewer id is only a selector; the server re-resolves it and all author/implementer ids. The caller cannot assert "independent".

**Bounded advisory grading.**

```ts
export const ADVISORY_MAX_BYTES = 16_384;
export const ADVISORY_MAX_FINDINGS = 20;
export const ADVISORY_MAX_GAP_CHARS = 1_000;
export const ADVISORY_METHOD = "ratih-advisory-grading.v1";

export type AdvisoryGrade = {
  method: typeof ADVISORY_METHOD;
  reviewerAgentId: number;
  model: { id: number; provider: string; modelId: string; keySlot: string | null } | null;
  verdict: "satisfied" | "needs_revision" | "failed" | "insufficient_evidence";
  criteria: { criterionId: string; verdict: "satisfied" | "needs_revision" | "failed";
              gap: string; evidenceRefs: string[] }[];
  provenance: { source: "local" | "model"; sourceLabel: string;
                contextSha256: string | null; generatedAt: string };
  repairsUsed: number; // 0..3, server-derived
};
export function parseAdvisoryGrade(input: unknown): AdvisoryGrade; // strict, bounded
export function advisoryToDossierSection(grade: AdvisoryGrade): { label: "advisory"; body: string };

// src/app/actions.ts — staff-owned advisory persistence; not a registered tool.
export async function recordPhaseAdvisoryGradeAction(input: {
  projectId: number; phase: SdlcPhaseKey; evidenceDigest: string;
  reviewerAgentId: number; grade: unknown;
}): Promise<ActionResult>;
```

- Use the existing `zod` dependency and `redactMemory` (`src/lib/sdlc-harness/versioned.ts:22`) for bounded, redacted parsing. Reject unknown keys, oversized payloads, invalid enums, missing provenance, and any `approve`/`acceptRisk`/`complete`/`advance`/`merge`/`release` field or instruction. Model output is data: `advisoryToDossierSection` renders bounded gap strings as inert quoted text (no raw HTML, Markdown headings, or executable instruction), following the existing fan-out quoting pattern.
- Provenance records reviewer agent id, model id/provider/keySlot name (never the key), source label, context hash, method, and generation time. No provider keys; tests stub `fetch` and cover no-key refusal/fallback. If no model is configured, deterministic local advisory remains available and is labeled `local`.
- Advisory output never changes `GateEvaluation.eligible`. **Recommended concrete store (owner Decision 7):** a staff-owned `project_reports` row, not a new table. `recordPhaseAdvisoryGradeAction` is added to `src/app/actions.ts`; it is a server action, not a model-facing tool. It calls `requireStaffAccess()` (session only), `actingContext()` + `canUpdateProjectStatus`, rechecks the evidence digest and reviewer separation, parses the grade, and only then inserts:
  - `project_id`/`phase` from validated input; `kind: "review"`; `source: "local" | "model"` from validated provenance;
  - `source_label: ADVISORY_METHOD` (the reserved exclusion key above);
  - `author_id: reviewerAgentId` (the DB-resolved reviewer; exclusion from deliverable authorship is mandatory);
  - `summary`: bounded `Advisory grade: <verdict> — not approval`;
  - `body`: the canonical bounded `AdvisoryGrade` JSON envelope, including `method`, `evidenceDigest`, reviewer/model provenance, criteria findings and server-computed `repairsUsed`;
  - one `project_activity` row with action `gate_advisory` and no raw grade body.
  The write requires `SDLC_PHASE_GATES_ENABLED === "true"` (the risk-acceptance flag is irrelevant to advisory grading) and uses one `behavior: "immediate"` transaction for the count/duplicate/repair check + insert + activity. A model never receives this action as a tool and cannot invoke it directly; the server route must not accept an arbitrary author id. If the owner instead selects the draft-artifact alternative, the equivalent transaction writes only `status: "draft"` under `gate-advisory/<evidenceDigest>/<reviewerAgentId>/<attempt>` with the same envelope and exclusion semantics; it can never satisfy a published-artifact criterion. No direct model write exists.
- Human override of an advisory `needs_revision` is a staff decision recorded separately. It does **not** override a deterministic/RASQ block. Risk acceptance of a deterministic/RASQ block does **not** override advisory grading or grant authority beyond its scope.

**Repair policy.**

- Maximum **three** repair attempts per `(projectId, phase, evidenceDigest, reviewerAgentId)`; each attempt is advisory-only and records provenance and attempt count. After three failed/`needs_revision` repairs, stop automatic repair and mark `escalated_human`; staff may still decide/accept risk within policy.
- Attempt count is server-derived inside the advisory write transaction from prior rows with the same `(projectId, phase, sourceLabel, evidenceDigest, reviewerAgentId)` and a `needs_revision`/`failed` verdict in the canonical envelope. `repairsUsed` is the count of those prior repair outcomes (0, 1, 2, then 3), never a client value. A fourth automatic attempt is refused with a typed `escalated_human` result; a `satisfied` grade does not erase earlier repair history, and a new evidence digest starts a new bound tuple. No autonomous retry loop, no model-driven state mutation, and no hidden 3C async dependency.

**Acceptance criteria.**

1. Separation tests cover different agent, same author, same implementer, same provider+slot, different slot, missing reviewer/author/implementer, ambiguous identity, unknown/retired/non-member reviewer, and client-spoofed identity.
2. Advisory parser rejects oversized/unknown/unprovenanced/authority-claiming payloads; advisory cannot alter eligibility or satisfy published-artifact criteria.
3. Repair cap exactly 3 then human escalation; a fourth automatic attempt is impossible; staff authority remains intact.
4. No provider calls in tests; no-key refusal/fallback covered; no secret appears in provenance.
5. No new model-facing tool; registry count unchanged.

**Tests/commands (future).** `tests/sdlc-gate-reviewer-separation.test.mjs`, `tests/sdlc-gate-advisory.test.mjs`, `tests/sdlc-gate-repair-policy.test.mjs`; focused single-test command; full gates.

**Dependencies.** WP-D1/D2; 3A identity/model-slot resolution. **Commit boundary:** `feat(cr-<n>): enforce independent reviewer separation (WP-D3)`. This commit includes `review.ts`, its tests, and the staff-owned advisory action in `src/app/actions.ts`; it does not add gate decision/risk actions or the writer guard.

### WP-D4 — Decision/risk ledgers, staff actions, guarded writer (`src/db/schema.ts`, `src/lib/sdlc-harness/gates/{flags,ledger,guard}.ts`, `src/lib/project-phase-service.ts`, `src/app/actions.ts`, `drizzle/<generated>/`)

**Purpose.** Add authoritative human decision and bounded risk-acceptance records; guard `completed` and the existing next-phase auto-start in one safe transaction path.

**Additive schema (generated migration only; future):**

```ts
// src/db/schema.ts additions (future; exact columns subject to owner decisions §11).
// Both ledgers are append-only: revocation is a new row, never UPDATE/DELETE.
export const phaseGateDecisions = sqliteTable("phase_gate_decisions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  phase: text("phase").notNull(),
  decision: text("decision", { enum: ["approved", "rejected", "revoked"] }).notNull(),
  evidenceDigest: text("evidence_digest").notNull(), // sha-256 hex, exact evaluation binding
  criteriaMethod: text("criteria_method").notNull(),
  evaluationJson: text("evaluation_json", { mode: "json" }).notNull(), // bounded findings
  reviewerAgentId: integer("reviewer_agent_id").references(() => agents.id),
  reviewerName: text("reviewer_name"), // DB-resolved snapshot; null only when no reviewer
  reviewerModelJson: text("reviewer_model_json", { mode: "json" }), // id/provider/modelId/keySlot snapshot, never a key
  actorUserId: integer("actor_user_id").notNull().references(() => authUsers.id),
  actorAgentId: integer("actor_agent_id").notNull().references(() => agents.id),
  actorUsername: text("actor_username").notNull(),
  actorName: text("actor_name").notNull(),
  reason: text("reason").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  /** For revoked rows: the prior decision being revoked. No row is mutated. */
  supersedesId: integer("supersedes_id"),
}, (t) => [
  index("phase_gate_decisions_project_phase_idx").on(t.projectId, t.phase),
  index("phase_gate_decisions_digest_idx").on(t.projectId, t.phase, t.evidenceDigest),
  uniqueIndex("phase_gate_decisions_supersedes_idx").on(t.supersedesId),
]);

export const phaseRiskAcceptances = sqliteTable("phase_risk_acceptances", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** acceptance = grant; revocation = a new row pointing at the grant. */
  entryType: text("entry_type", { enum: ["acceptance", "revocation"] }).notNull(),
  // Self-FK in the implementation: .references((): AnySQLiteColumn => phaseRiskAcceptances.id)
  revokesAcceptanceId: integer("revokes_acceptance_id"),
  projectId: integer("project_id").notNull().references(() => projects.id),
  phase: text("phase").notNull(),
  evidenceDigest: text("evidence_digest").notNull(),
  verdict: text("verdict").notNull(),           // one of the seven VerificationVerdict values
  criterionId: text("criterion_id").notNull(),
  scopeJson: text("scope_json", { mode: "json" }).notNull(), // bounded link/run/artifact refs
  reason: text("reason").notNull(),            // acceptance reason or revocation reason
  actorUserId: integer("actor_user_id").notNull().references(() => authUsers.id),
  actorAgentId: integer("actor_agent_id").notNull().references(() => agents.id),
  actorUsername: text("actor_username").notNull(),
  actorName: text("actor_name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }), // null on revocation rows
}, (t) => [
  index("phase_risk_acceptances_project_phase_idx").on(t.projectId, t.phase),
  index("phase_risk_acceptances_digest_idx").on(t.projectId, t.phase, t.evidenceDigest),
  // SQLite unique indexes permit many NULLs, so ordinary acceptances are unaffected;
  // one revocation row per acceptance is enforced.
  uniqueIndex("phase_risk_acceptances_revokes_once_idx").on(t.revokesAcceptanceId),
]);
```

- Only additive 3D objects; `npm run db:generate` creates `drizzle/<timestamp>_<name>/migration.sql` + snapshot. Do not edit existing migration directories. Schema order 3A → 3C → 3D → 3E. No changes to `project_phases` columns; gate state is derived from ledgers + evidence.
- **Append-only means no UPDATE or DELETE in the gate ledger module.** Decision revocation inserts a `decision: "revoked"` row with `supersedesId` and copies the target's project/phase/digest/criteria method/bounded evaluation/reviewer provenance; the guard deterministically considers the newest applicable decision and rejects an approval that has a valid revocation descendant. Risk revocation inserts an `entryType: "revocation"` row with `revokesAcceptanceId`, copies the target's project/phase/digest/verdict/criterion/scope for audit, uses `reason` for the revocation reason, and sets `expiresAt: null`. The unique revocation index prevents a second revocation. A revocation row itself cannot authorize risk acceptance. Decision revocation may target only an `approved`/`rejected` row, never another revocation; risk revocation may target only an `entryType: "acceptance"` row in the same project/phase/digest scope.
- `evaluationJson`/`scopeJson` are bounded and contain no raw evidence payloads. `evaluationJson` includes the deterministic findings plus reviewer-separation provenance (author/implementer ids, reviewer id/name, canonical slot family, and whether slot comparison occurred) but never a key value or unbounded model text. Proposed ingress constants in `gates/ledger.ts`: `GATE_REASON_MAX_CHARS = 1_000`, `GATE_SCOPE_MAX_BYTES = 4_096`, `GATE_EVALUATION_MAX_BYTES = 16_384`, `GATE_MAX_SCOPE_REFS = 32`, and a 64-character lowercase hex digest validator. Server actions enforce the same bounds before insert; the database is not the only parser.
- "Latest applicable decision" means the row with greatest `(createdAt, id)` among rows matching project/phase/evidence digest; `id` breaks same-millisecond ties. A later `approved` row can supersede an earlier rejection, but an approval with a valid `revoked` row pointing to it through `supersedesId` can never be revived. Risk revocation is target-specific through `revokesAcceptanceId`; it does not affect later independent acceptances. The guard and tests must not depend on wall-clock ordering alone.
- Risk acceptance is separate from approval and separately flagged. An acceptance row is valid only for its exact project/phase/digest/criterion/verdict and scope; a different evidence digest makes it inapplicable without mutating history. For both decision and risk rows, `expiresAt <= serverNow` is expired; comparisons use explicit UTC milliseconds and injected test time, and an absent expiry is valid only if the owner's Decision 3/4 permits it.

**Flag semantics (`src/lib/sdlc-harness/gates/flags.ts`, future):**

| Flag | Exact literal | Effect |
| :--- | :--- | :--- |
| `SDLC_PHASE_GATES_ENABLED` | `"true"` only | Enables gate evaluation/dossier/decision/guard. Absent/other → legacy `writeProjectPhaseStatus` behavior byte-identical; 3D tables may exist but are unread/unwritten. |
| `SDLC_RISK_ACCEPTANCE_ENABLED` | `"true"` only | Enables staff risk-acceptance action and its use by guard. Requires `SDLC_PHASE_GATES_ENABLED === "true"`; otherwise inert. |
| `SDLC_DELEGATION_ENABLED` | `"true"` only | Required by 3A `resolveDelegationPrincipal`; therefore required for any reviewer/advisory-graded gate path, but not for deterministic evidence/dossier assembly or local-only advisory text. Optional child advisory uses both this and phase gates. If owner Decision 2 requires a reviewer for every approval, an approval is impossible with delegation off (fail closed, never a bypass). |

Both new gates must be literal `process.env.X` reads in `flags.ts` (mirroring `delegation/flags.ts`) so `tests/env-example.test.mjs` sees them. Before adding them, grep tests for assertions that they do not exist; necessary updates belong in the same future commit. `.env.example` additions are future reviewed implementation work.

**Staff-only actions (future, `src/app/actions.ts`):**

```ts
export async function recordPhaseGateDecisionAction(input: {
  projectId: number; phase: SdlcPhaseKey; decision: "approved" | "rejected";
  evidenceDigest: string; reviewerAgentId?: number | null; reason: string;
  expiresAt?: string | null;
}): Promise<ActionResult>;
export async function revokePhaseGateDecisionAction(input: {
  decisionId: number; reason: string;
}): Promise<ActionResult>;
export async function acceptPhaseRiskAction(input: {
  projectId: number; phase: SdlcPhaseKey; evidenceDigest: string;
  criterionId: string; verdict: VerificationVerdict; scope: unknown;
  reason: string; expiresAt?: string | null;
}): Promise<ActionResult>;
export async function revokePhaseRiskAcceptanceAction(input: {
  acceptanceId: number; reason: string;
}): Promise<ActionResult>;
export async function getPhaseGateDossierAction(projectId: number,
  phase: SdlcPhaseKey): Promise<ActionResult<GateDossier>>;
```

- Every action calls `requireStaffAccess()` and requires `mode === "session"` (demo mode has no human principal; precedent `publishSdlcArtifact` `src/app/actions.ts:2627-2632`). Actor user/agent/username/name come from `access.session`, never input. Preserve existing auth/CSRF/token/session and safe error mapping.
- Every decision/risk/advisory mutation also calls the existing `actingContext()` and `canUpdateProjectStatus(role)` (`src/app/actions.ts:1296-1298`, `:1594-1596`; `src/lib/project-policy.ts:122-127`), mirroring `setProjectPhaseStatus`. The role is the server-read acting view, never an action argument; `getSession` independently re-reads active/operator/owner/CEO account and agent state (`src/lib/auth/session.ts:69-90`). Revocation uses the same phase-update rule unless owner Decision 4 selects a stricter one; no new role vocabulary is invented.
- Validate that the project exists and is not archived, the phase is a gate phase, the evidence digest matches, the reason is bounded and non-empty, the expiry is valid, and (when a reviewer is named or required by owner Decision 2) separation passes. Reject stale/mismatched digest with a conflict result; never silently rebind to new evidence.
- Risk acceptance requires both flags true, exact project/phase/digest/criterion/verdict match, bounded scope, reason, and expiry. The tuple must identify a blocking deterministic/RASQ finding that the current evaluation actually emits; a caller cannot pre-accept a hypothetical, advisory, human, or reviewer-separation finding. Reject expired/mismatched/non-emitted acceptances at write and at guard time.
- A `rejected` decision blocks completion; revocation blocks future use; existing audit/activity records are appended. Advisory grades are referenced, never copied into authority fields.

**Authority context passed to the writer (future).** `ProjectPhaseWrite` gains an optional `gate` field, ignored when flags are off and required for `completed` when flags are on:

```ts
export type PhaseGateAuthority =
  | { kind: "staff-session"; userId: number; agentId: number; username: string;
      actingRole: "manager" | "cto" }
  | { kind: "approved-tool"; requestId: string; agentId: number };
// ProjectPhaseWrite.gate?: PhaseGateAuthority
```

The authority context deliberately carries **no client-selected decision or risk ids**. The guard recomputes the evidence digest and resolves the newest applicable decision/acceptance rows itself, so a caller cannot substitute an older, broader, or unrelated row.

- `setProjectPhaseStatus` supplies `staff-session` from `requireStaffAccess()` plus the server-read `actingContext().role` (`src/app/actions.ts:1588-1608`, `:1296-1298`); `db.phases.update` supplies `approved-tool` from `ToolExecutionContext.requestId` and the server-resolved agent (`src/lib/tooling/contracts.ts:50-58`, `src/lib/tooling/adapters/database.ts:533-544`). The model cannot forge either context: the staff session is server-side, and the tool request id is server-generated and revalidated against `tool_execution_requests` (`src/db/schema.ts:900-934`). With gates on, `setProjectPhaseStatus` must capture the `requireStaffAccess()` result and require `mode === "session"` for `completed`; demo mode has no authority context and must refuse `completed` rather than call the guard with a fabricated actor. With flags off, the existing demo/legacy writer path is unchanged. The session `userId`/`agentId` is the authority subject; the existing `actingBotFor(role, workspace.agents)` remains only the activity/phase actor (`actions.ts:1296-1298`, `project-policy.ts:188-192`) and is not allowed to substitute for the authenticated human.
- The guard rechecks the selected decision/risk rows and the authority source. For `staff-session`, the `auth_users`/`agents` rows must still be active/operator/owner/CEO as in `getSession` (`src/lib/auth/session.ts:69-90`), `canUpdateProjectStatus(authority.actingRole)` must still pass, and the decision's `actorUserId`/`actorAgentId` must match the current session. For `approved-tool`, the request must match `db.phases.update@1`, be `running`, have the same principal agent and the canonical argument hash of the current project/phase/`completed` payload; `requirePhaseUpdateRank` is re-applied to the actor's current DB rank; and the selected decision's staff actor must still be active and valid. Tool approval is necessary but not sufficient; it never replaces the human gate decision.

**Guarded writer path (`src/lib/sdlc-harness/gates/guard.ts` + `project-phase-service.ts`, future).**

One server-only guard is invoked inside `writeProjectPhaseStatus` when `SDLC_PHASE_GATES_ENABLED === "true"` and the write would set `status === "completed"` (which also triggers next-phase auto-start). It must:

1. Open a write-serialized transaction (`behavior: "immediate"` precedent `src/lib/sdlc-harness/async/tasks.ts:40-43`) and re-read the project, all phase rows, evidence, decisions, risk acceptances, and the authority source (staff user/agent or `tool_execution_requests`) inside it. The current pre-transaction reads (`project-phase-service.ts:31-43`) must move into or be repeated inside this boundary for the guarded path.
2. Recompute `collectGateEvidence` + `evaluateGate` from current rows; require the referenced decision's `evidenceDigest` and `criteriaMethod` to match; require an unexpired `approved` decision for the exact project/phase and authority context, with no `revoked` descendant referencing it through `supersedesId` and no newer applicable rejection. Verify reviewer separation when the decision names a reviewer or uses advisory grading (or whenever owner Decision 2 requires it).
3. For every blocking deterministic/RASQ finding not covered by the approval, require an unexpired risk-acceptance row matching project/phase/evidence digest/criterion/verdict and bounded scope, with no `entryType: "revocation"` row referencing it. Risk acceptance never substitutes for the human decision itself, and a row for a finding the current evaluation no longer emits is irrelevant, not a wildcard.
4. Preserve existing status validation and auto-advance semantics (`project-phase-service.ts:47-115`). Apply the phase write as a conditional update on the observed status (or owner-approved serialization) and require exactly one changed row. If zero, abort with conflict; no activity, status-request, notification, or auto-start side effects.
5. Only after the guarded `completed` write is authorized may the existing next-phase auto-start execute, in the same transaction, with the same guard context. The next phase must be `pending`/absent and no other phase may be `in_progress`; otherwise abort. This is the "one safe transaction path" for completion and next-phase start.
6. Commit, then return the written row; existing post-commit notification behavior remains in `setProjectPhaseStatus` (`src/app/actions.ts:1610-1622`). Side effects must be idempotent/retry-safe; a post-commit notification failure does not roll back the phase.

**No automatic completion.** Both existing callers reach the same guard (`src/app/actions.ts:1602-1608` and `src/lib/tooling/adapters/database.ts:538-544` are the only call sites found by grep). `db.phases.update` may be model-invoked only after its existing human tool approval, but that approval is not a gate decision: with flags on, `completed` still requires the recorded human gate decision and any required risk acceptance. No model/rubric path can create those rows. A call-graph/source test must assert that `src/lib/sdlc-harness/gates/**`, `poc-approval-review.ts`, local/fan-out review modules, and advisory parsers do not import `project-phase-service.ts` or call `writeProjectPhaseStatus`; only the two existing caller modules may do so, and the tool caller must keep its `approval: "required"` metadata.

**Race-free requirement / blocking condition.** The guard must recheck current evidence, decision, risk acceptance, authority, and expiry race-free. If the current libSQL/Drizzle transaction model cannot provide the needed isolation for evidence reads + conditional write under concurrent writers, or if moving reads into `behavior: "immediate"` is insufficient, the implementation must stop and record **P-001 blocking finding** with a concrete reproduction; it must not claim race-free behavior. Owner Decision 6 selects the acceptable fallback before merge. No new `project_phases` version/CAS column is assumed: the approved baseline permits only the 3D additive objects, so a future schema-changing fallback would require a separately approved amendment.

**Acceptance criteria.**

1. Generated migration only; schema diff contains only `phase_gate_decisions`, `phase_risk_acceptances`, approved criteria storage (if any), and indexes; 3A→3C→3D order preserved.
2. Flag-off characterization tests prove legacy writer output, SQL effects, activity rows, auto-start, status-request resolution, and return DTO are identical to the pre-change baseline for the same fixtures (timestamps frozen or normalized), with no 3D reads/writes.
3. Staff-only actions reject anonymous/non-staff/demo callers; actor identity is server-resolved; client-supplied username/agent/model is ignored.
4. Decision/risk rows bind project/phase/evidence digest; expired/revoked/mismatched rows cannot authorize; risk acceptance cannot substitute for the decision or cover a different criterion/verdict. Grant and revocation rows are INSERT-only; no gate-ledger path issues UPDATE/DELETE, and original rows remain byte-identical after revocation.
5. `completed` without a valid decision is refused when flags are on; with valid decision + applicable risk acceptance it succeeds and records; next-phase auto-start occurs only behind the same guard.
6. Concurrent completion attempts yield exactly one success; evidence/decision changes between read and write abort; no side effects on aborted attempts.
7. Existing lifecycle/tool tests pass; the call-graph test proves no advisory/model module reaches the writer and the only callers remain `actions.ts` and the approval-required `db.phases.update` adapter; human security review of the `project-phase-service.ts` diff is recorded before merge.

**Tests/commands (future).** `tests/sdlc-gate-ledger.test.mjs`, `tests/sdlc-gate-actions.test.mjs`, `tests/sdlc-gate-guard.test.mjs`, `tests/sdlc-gate-concurrency.test.mjs`, `tests/sdlc-gate-flag-off.test.mjs`; one scratch DB per file; `withScratchDatabase`/`withEnv`; dynamic `@/db` import inside test body; `loaded` binding; full gates.

**Dependencies.** WP-D1/D2/D3; 3A identity. **Commit boundaries:** (a) characterization tests for the current writer (test-only, before behavior change); (b) schema + generated migration + ledgers; (c) actions + flags; (d) guarded writer integration + tests. Suggested messages: `test(cr-<n>): characterize phase writer before gate guard`, `feat(cr-<n>): add phase gate decision ledgers (WP-D4a)`, `feat(cr-<n>): add staff gate actions (WP-D4b)`, `feat(cr-<n>): gate phase completion on human decisions (WP-D4c)`. WP-D4c requires security review.

### WP-D5 — Clearly labeled advisory review, docs, evidence (`src/lib/poc-approval-review.ts` read-only reuse, `src/components/dashboard/ProjectLifecyclePanel.tsx`, docs)

**Purpose.** Surface the gate dossier and staff decision/risk state without changing authority or the tool registry.

- Reuse `reviewPhaseDecision(current, proposed, {reviews, reports})` (`src/lib/poc-approval-review.ts:17-24`) read-only inside the dossier's `advisory` section, with `current = snapshot.phaseStatus ?? "pending"`, `proposed = "completed"`, and counts from the scoped report/review rows (advisory rows excluded). `ProjectLifecyclePanel` already renders it (`src/components/dashboard/ProjectLifecyclePanel.tsx:238`); label it and all local/fan-out reviews "Advisory — not approval". Deterministic findings and human decisions are distinct sections.
- Staff decision/risk controls are visible/enabled only to authenticated staff; server actions remain authoritative. No UI text implies model approval or automatic phase advancement. Demo mode cannot record decisions/risk or complete a gated phase. When `SDLC_PHASE_GATES_ENABLED` is off, the existing lifecycle panel and actions render/behave exactly as before; no gate query, dossier section, decision control, or advisory badge is introduced into the legacy path.
- No new model-facing tool. `TOOLS` remains 21; `db.phases.update` remains approval-required; no gate tool is added.
- Docs: at implementation time, update `README.md` and the `/guide` sources (`src/components/guide/diagrams.ts`, `src/components/guide/GuideView.tsx`) for the staff-visible gate flow, plus only the relevant `docs/` cross-references. Do not edit `docs/agentic-change-request-workflow.md` in this CR; it is itself subject to the workflow and needs its own CR. Create `docs/change-requests/evidence/phase3-cr-3d.md` at implementation evidence time with verified commands/results, CI run IDs, migration review, security review record, flag matrix, rollback drill, and owner decision outcomes. Do not create that evidence file in this planning session.

**Acceptance criteria.** Advisory labeling test; staff-only rendering/action tests; flags-off legacy-panel identity test; tool-registry count unchanged; evidence doc records only executed checks and labels unexecuted checks "not run here"; no staging/release claims without evidence.

**Tests/commands (future).** `tests/sdlc-gate-ui-advisory.test.mjs` (or extend existing app tests); `npm test`, `npm run build`.

**Dependencies.** WP-D1–D4. **Commit boundary:** `docs(cr-<n>): document phase-gate governance (WP-D5)` plus a separate evidence commit after execution.

## 6. Required test matrices

All tests are future work. Every DB test uses `withScratchDatabase`/`withEnv` from `tests/support/tooling-test-utils.mjs`, one scratch DB per test file; `@/db` modules are dynamically imported inside the test body after env setup and bound as `loaded` (never `module`). No provider keys/calls; stub `fetch`; cover no-key refusal/fallback. Single-test invocation: `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/<file>.test.mjs`.

### 6.1 Verdict × gate-phase matrix (`tests/sdlc-gate-verdict-matrix.test.mjs`)

For each of the seven phases and each verdict, assert the evaluator result. `eligible` assumes all non-verification evidence criteria pass and no risk acceptance; `RA` means an applicable recorded human risk acceptance may unblock only that verdict/criterion.

| Verdict \ Phase | planning | analysis | design | coding | testing | deployment | maintenance |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `verified` | eligible | eligible | eligible | eligible | eligible | eligible | eligible |
| `failed` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |
| `stale` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |
| `absent` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |
| `inconclusive` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |
| `not-configured` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |
| `unlinked` | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA | block; RA |

Additional assertions: gate-phase selection (if owner narrows it) is explicit and non-gate phases never require gate rows; `verified` still requires published artifact/traceability, reviewer separation when applicable, and a staff decision; mixed links use worst-case blocking semantics; unknown stored verdict strings fail closed as `inconclusive`; `verdictMethod` mismatch is surfaced and cannot be silently reinterpreted.

### 6.2 Staleness and provenance matrix (`tests/sdlc-gate-evidence.test.mjs`)

| Case | Expected |
| :--- | :--- |
| Snapshot age exactly 336h | Not stale (`>` comparison; `src/lib/verification/verdict.ts:53-57`); gate supplies `nowMs` from `snapshot.collectedAt` |
| Snapshot age 336h + 1ms | `stale`, blocks |
| `fetchedAt` predates gate phase `updatedAt` | Recomputed conclusive `verified`/`failed` becomes `stale`; already-inconclusive evidence stays `inconclusive`; both block |
| `fetchedAt` equals/after phase `updatedAt`, within 336h | Freshness does not force stale; verdict follows execution evidence |
| Future `fetchedAt` | Not stale under the existing `isAged` comparison; still requires valid contract/provenance; no fabricated Verified |
| Stored `verified`, clean execution runs | `verified`, eligible only if other criteria pass |
| Stored `failed` or failed/error status counts | `failed`, blocks |
| No execution runs (`dry_run`/`desktop_mock` only) | `inconclusive`, blocks |
| Truncated workflows/runs | `inconclusive`, blocks; truncation provenance retained |
| Needs-review-dominated runs | `inconclusive`, blocks |
| Link with no snapshot | `absent`, blocks |
| No active link | `unlinked`, blocks |
| `RASQ_BASE_URL` absent | `not-configured`, blocks |
| Snapshot `verdictMethod` / `evidenceDigest` present | Included in findings and decision digest |
| Snapshot `verdictMethod` unknown/mismatch | Effective `inconclusive`; no silent reinterpretation |
| Stored verdict differs from recomputed verdict | Deterministic reconciliation rule above; both values and method retained in the finding; discrepancy fails closed |
| Evidence digest recomputation | Deterministic for same rows; changes when artifact hash/report/verdict/snapshot, phase status/`updatedAt`, criteria method, or any bound run/truncation field changes; `collectedAt`/`evaluatedAt` do not change it |
| Collection cap exceeded | `collectionTruncated = true`; blocking `inconclusive`; marker in digest; no silent first-N eligibility |
| Collector write/fetch scan | No DB writes, no `fetch`, no provider/RASQ calls |

### 6.3 Decision/risk revocation and expiry matrix (`tests/sdlc-gate-ledger.test.mjs`)

| Case | Write action | Guard use |
| :--- | :--- | :--- |
| Valid approval, exact project/phase/digest, future/absent expiry | Accepted | Authorizes completion if other criteria pass |
| Valid risk acceptance, exact project/phase/digest/criterion/verdict, future/absent expiry per owner policy | Accepted | Covers only that block |
| Decision expired at guard time | Accepted earlier | Rejected; blocks |
| Decision/risk `expiresAt` exactly server-now | N/A | Expired (inclusive boundary); blocks |
| Decision revoked by a new `decision: "revoked"` row | New row with `supersedesId`; original row untouched | Rejected; blocks |
| Decision superseded by newer rejection | Append-only rows | Latest valid authority is rejection; blocks |
| Risk acceptance expired at write | Rejected | N/A |
| Risk acceptance expired after write, before guard | Accepted earlier | Rejected; blocks |
| Risk acceptance revoked by a new `entryType: "revocation"` row | New row with `revokesAcceptanceId`; original row untouched | Rejected; blocks |
| Wrong project/phase/digest/criterion/verdict | Rejected | Rejected; no rebind |
| Acceptance without `SDLC_RISK_ACCEPTANCE_ENABLED=true` | Rejected | Inert |
| Acceptance with risk flag true but phase gates false | Rejected | Inert |
| Acceptance used as the human decision | N/A | Rejected; decision still required |
| Acceptance used for a different/non-covered criterion | N/A | Rejected |
| Acceptance for a hypothetical/non-emitted blocking finding | Rejected | Rejected; no wildcard future acceptance |
| Acceptance scope broader than owner policy | Rejected | Rejected |
| Acceptance by non-staff / demo / spoofed actor | Rejected | Rejected |
| Reason empty/oversized | Rejected | N/A |
| Revocation races / duplicate revocation | One revocation row wins per target via unique index; no duplicate effects | Revoked; blocks |
| Ledger mutation attempt | No gate-ledger API issues UPDATE/DELETE; statement spy + source scan prove it | N/A; append-only |
| Risk revocation row presented as an acceptance | Rejected by `entryType` check | Rejected |
| Revocation targets another revocation or a different project/phase/digest | Rejected | Rejected |
| Risk acceptance of advisory `needs_revision` | N/A | Does not override deterministic/RASQ block; advisory override is separate |

### 6.4 Reviewer separation matrix (`tests/sdlc-gate-reviewer-separation.test.mjs`)

| Case | Expected |
| :--- | :--- |
| Reviewer distinct active project member, no author/implementer overlap | Pass (agent-identity policy) |
| Reviewer is artifact/report author | `same-agent`, block |
| Reviewer is phase owner or task assignee | `same-agent`, block |
| Reviewer id missing/unknown/retired/non-member | Typed refusal / `missing-reviewer`, block |
| Author/implementer provenance missing | `missing-author`/`missing-implementer`/`ambiguous-identity`, block |
| Client submits another agent's id/name/model/keySlot | Server re-resolves; spoof ignored; block on mismatch |
| Same provider + same normalized key slot (both configured) | `same-model-slot`, block |
| Same provider + same slot, different `modelId` | `same-model-slot`, block |
| Same provider, different secondary key slot | Pass if other checks pass |
| Different providers | Distinct slots; pass if other checks pass |
| `keySlot: null` vs explicit primary slot for same provider | Same canonical `<provider>:primary` family; block |
| Google `null` vs each `PRIMARY_SLOTS.google` alias | Same canonical primary family; block; no env value read |
| Unknown provider or malformed/non-allowlisted slot | `unconfigured-model-slot`, block |
| Slot metadata absent while slot policy mandatory | `unconfigured-model-slot`, block |
| Slot metadata absent under agent-only policy | Pass if agent separation passes; no invented slot |
| `SDLC_DELEGATION_ENABLED` absent while reviewer resolution required | `resolveDelegationPrincipal` returns `disabled`; block; no fallback resolver |
| Two secondary slots holding the same operator-copied secret | Metadata says distinct; residual risk only, because secret values are never read/compared |
| Reviewer thread/session belongs to another project | `ambiguous-identity`, block |
| Advisory grade claims approval/risk acceptance | Parser rejects; no authority change |
| Advisory row carries reserved `source_label = ADVISORY_METHOD` | Excluded from phase-deliverable and author/implementer queries; reviewer does not become author of their own review; dossier labels it advisory |
| Client supplies `repairsUsed` | Ignored; server derives the value inside the advisory transaction |
| Concurrent advisory writes at repair boundary | Serialized; at most three stored repair outcomes; the next automatic attempt returns `escalated_human` |
| Advisory row body oversized / malformed on read | Bounded parse fails closed; excluded from repair count and dossier; no raw body rendered |

### 6.5 Human authority matrix (`tests/sdlc-gate-actions.test.mjs`)

| Actor / claim | Expected |
| :--- | :--- |
| Anonymous action call | `UNAUTHORIZED`/redirect per existing auth; no rows |
| Authenticated non-staff/non-operator | `FORBIDDEN`/no rows per existing session/role rules |
| Demo mode (`isAuthDisabled`) | Rejected for decision/risk; no human principal. `completed` with gates on is also refused for lack of staff-session authority; flag-off legacy demo behavior is unchanged |
| Staff with valid session | Action proceeds subject to flags/validation |
| Revoked/expired session | Rejected; no rows |
| Client-supplied actor username/agent/model | Ignored; server session identity used |
| Model/child tool attempts decision/risk/complete/start | No gate tool exists; registry unchanged; writer guard refuses without human rows |
| Advisory `satisfied` without staff decision | Gate remains awaiting staff; no completion |
| Staff decision with stale evidence digest | Rejected; no completion |
| Staff rejection | Recorded; phase cannot complete on that decision |
| Revoked decision | Cannot authorize; audit/activity recorded |
| Risk acceptance without approval decision | Covers only specified block; does not mark phase approved |
| Staff override of advisory `needs_revision` | Recorded separately; does not override deterministic/RASQ block |
| Staff risk acceptance of deterministic/RASQ block | Requires risk flag + exact scope; does not grant advisory override or other authority |
| `db.phases.update` with human tool approval but no gate decision | `completed` refused when flags on; non-completed legacy behavior preserved |
| `db.phases.update` with valid gate decision + risk acceptance | `completed` succeeds and records; no automatic model authority |

### 6.6 Concurrent writes matrix (`tests/sdlc-gate-concurrency.test.mjs`)

| Race | Expected |
| :--- | :--- |
| Two `writeProjectPhaseStatus({status:"completed"})` calls same phase/observed status | Exactly one commits; other conflict/aborts; one activity/auto-start set |
| Completion concurrent with artifact publish/report write | Either old digest decision invalid → abort, or new evidence evaluated; never mixed/unverified completion |
| Completion concurrent with verification ingest | Either old digest invalid → abort, or new snapshot evaluated; no stale-decision completion |
| Decision revoked between action read and guard | Guard re-reads; abort |
| Risk acceptance expires between action read and guard | Guard rechecks expiry; abort |
| Session revoked, agent retired/owner/rank changed, or acting role no longer authorized between action and guard (staff path) | Guard/action rechecks authority; abort |
| Two staff decisions concurrently | Append-only rows; deterministic latest/valid selection; no lost update |
| Completion and direct next-phase status write concurrently | One serialized outcome; never two `in_progress` phases; auto-start invariant holds |
| Two non-completed status writes different phases | Existing semantics preserved; no gate regression when flags off |
| Post-commit notification failure | Phase state authoritative; error logged; retry is idempotent or explicitly conflicted; no duplicate auto-start/activity |
| Transaction/serialization insufficient | Blocking P-001 finding; no false race-free claim; implementation stops for owner Decision 6 |

### 6.7 Flag-off identity matrix (`tests/sdlc-gate-flag-off.test.mjs`)

| Env | Expected |
| :--- | :--- |
| `SDLC_PHASE_GATES_ENABLED` absent | Legacy writer behavior; no 3D reads/writes; no gate UI/action effect |
| `SDLC_PHASE_GATES_ENABLED="false"` / `"TRUE"` / `"1"` / `"true "` | Disabled (exact literal only) |
| `SDLC_PHASE_GATES_ENABLED="true"`, risk flag absent | Gates active; risk acceptance inert; failed/stale/etc. block |
| Risk flag `"true"`, phase gates absent/false | Risk acceptance inert; legacy behavior |
| Both `"true"` | Gates + risk acceptance active |
| Delegation flag absent with gate flags true | Deterministic evidence/dossier and local-only advisory text work; no child advisory. Any approval requiring a reviewer fails closed; if Decision 2 requires a reviewer for every approval, all approvals fail closed. |
| Delegation flag true, phase gates absent/false | Existing delegation behavior only; no gate decision/risk/guard effect; no 3D read/write from the writer |
| Old code + new schema | Old code ignores 3D tables; behavior unchanged |
| New code + old schema, flags off | New code does not query 3D tables; behavior unchanged; no migration required to boot |
| New code + old schema, flags on | Fail closed with explicit "schema missing" error; no legacy bypass; no writes |
| `.env.example` future additions | Tests grepped first for absence assertions; literal reads documented in same commit |

## 7. Flags, rollout, rollback

### 7.1 Flag contract

- Add future `phaseGatesEnabled()` and `riskAcceptanceEnabled()` helpers to `src/lib/sdlc-harness/gates/flags.ts` using exact `=== "true"` semantics (pattern `src/lib/sdlc-harness/delegation/flags.ts:7-14`). No truthy coercion.
- `SDLC_PHASE_GATES_ENABLED` is the 3D master. `SDLC_RISK_ACCEPTANCE_ENABLED` is meaningful only when the master is true. `SDLC_DELEGATION_ENABLED` is a separate 3A master: it is **not** needed for deterministic evidence/dossier or local-only advisory text, but it is required for reviewer resolution and any child advisory because `resolveDelegationPrincipal` refuses when it is off (`identity.ts:96-100`). The three masters are independent inputs to a fail-closed interaction matrix, never truthy aliases.
- `.env.example` additions (future reviewed implementation only) must document default-off, exact-literal, dependency, and authority boundaries. This session makes no `.env.example` change.

### 7.2 Rollout stages (no authorization implied)

| Stage | Preconditions | Flags | Evidence |
| :--- | :--- | :--- | :--- |
| 0. Plan approval | Owner approves this plan incl. §11 decisions; XL/security review plan; issue #22 linkage | None | Approval record; this plan |
| 1. Schema-only deploy | Generated 3D migration reviewed; backup; old code remains | All off | Migration diff, `drizzle-kit` output, old-code/new-schema smoke |
| 2. Code deploy, flags off | CI verify green; new code boots against new and old schema with flags off | All off | Flag-off identity tests; no 3D reads/writes |
| 3. Internal staff enablement | Owner approval; staff-only environment; security review of guard diff; existing VFS/artifact authoring surface available if published artifacts are required, or owner accepts fail-closed blocking | Phase gates true; risk false; delegation true only if reviewer/advisory path is enabled (mandatory if Decision 2 requires a reviewer for every approval); existing VFS flags separately governed | Dossier/decision tests; audit/activity records; flag-interaction matrix; artifact-evidence prerequisite check |
| 4. Risk acceptance enablement | Separate owner approval of risk policy/expiry/scope; security review | Phase gates + risk true; delegation per stage 3 / Decision 2 | Risk matrix; expiry/revocation drills |
| 5. Optional advisory model path | Separate approval; no provider keys in CI; bounded provenance | Delegation true + gate flags as approved; risk remains separately controlled | Advisory parser/no-key tests; reviewer/slot separation |
| 6. Staging | **TBD** — no concrete staging instance verified; requires named target and owner authorization | Per approved stage | Staging evidence; not claimed here |
| 7. Production/canary/release | **Not authorized** by this plan; separate release process | N/A | N/A |

### 7.3 Rollback

- **Flag rollback (preferred):** set `SDLC_PHASE_GATES_ENABLED=false` (and risk false). New code must immediately restore legacy behavior without requiring schema rollback; gate tables remain inert. Verify no 3D reads/writes occur while off.
- **Code rollback:** redeploy previous release. Because 3D schema is additive and old code ignores it, old-code/new-schema is safe. No destructive down migration is required or permitted for rollback.
- **New-code/old-schema with flags off:** must boot and behave identically; 3D code paths must not query missing tables. With flags on and schema missing: fail closed with explicit error, never silently bypass gates.
- **Data preservation:** decisions/risk acceptances are audit records; rollback does not delete them. If a bad decision was recorded, revoke via staff action after roll-forward; do not rewrite history.
- **Migration rollback:** forward-fix generated migration only; no manual edits to applied migrations. If the migration itself is defective, restore DB backup per deployment runbook and re-deploy a fixed generated migration.
- **Rollback drill evidence:** future `docs/change-requests/evidence/phase3-cr-3d.md` records flag-off and old-code/new-schema checks; unexecuted drills labeled "not run here."

## 8. Verification and evidence policy

### 8.1 CI proof vs human review

| Claim | CI/local proof (future) | Human review required |
| :--- | :--- | :--- |
| Types/lint/unit/build pass | `npx tsc --noEmit`, `npx eslint .`, `npm test`, `npm run qa:delegation`, `npm run build`; CI `verify (20/22)` and sandbox/sidecar jobs | Reviewer confirms logs correspond to PR head |
| Scratch migration/health | `npm run db:migrate` against scratch SQLite + `npm run radof-tool -- health --json` (CI `verify`) | Human migration review of generated SQL/snapshot |
| Pure criteria/evaluator | Import scans + unit tests | Confirm criteria semantics match owner decisions and all `reviewFocus` strings |
| Verdict/staleness/provenance | Matrix tests; scratch DB tests; explicit-`nowMs` `projectVerdict` reuse with legacy-default regression | Confirm no weakened blocking criterion, no ambient clock in the evaluator, and no second verdict implementation |
| Reviewer separation | Server-resolution tests incl. spoofing/same-slot/dangling model | Security review of identity sources and model-slot normalization |
| Guard race-freedom | Characterization + concurrency tests; transaction/serialization evidence; statement spy | **Security review of `project-phase-service.ts` diff**; assess DB isolation and residual race risk |
| Staff authority | Action tests; audit/activity rows; demo/anonymous/non-staff negatives | Confirm session/CSRF/token/tool-approval semantics preserved; no model authority |
| Flag-off identity | Flag matrix tests; old/new schema tests | Confirm production env flags and rollout stage |
| Risk acceptance policy | Expiry/scope/binding/revocation tests | Owner approves risk policy; human accepts only in runtime |
| Registry freeze | `tests/tooling-loader.test.mjs` unchanged + gate guard re-asserting `TOOLS.length === 21` | Confirm no new model-facing tool |
| Staging/canary/release | **Not run here / TBD** | Separate explicit authorization; no inference from CI |

### 8.2 Evidence document

At implementation completion, `docs/change-requests/evidence/phase3-cr-3d.md` must record: exact commands and pass/fail, CI run IDs/head SHAs, migration directory/hash, security reviewer/date/scope, owner decision outcomes (§11), flag matrix results, rollback drill, staging target if any (or TBD), and any unexecuted check labeled "not run here." No counts/runs/results may be invented; baseline references are only those in §0. The evidence file is not created in this planning session.

## 9. Risks, threats, mitigations, unresolved decisions

| ID | Risk / threat | Impact | Mitigation / required control | Residual / blocker |
| :--- | :--- | :--- | :--- | :--- |
| P-001 | Guard cannot be race-free: phase reads precede the transaction and writes are upserts, not CAS | Concurrent completion, stale evidence/decision, duplicate auto-start/activity | Move guarded reads into write-serialized transaction; conditional status write or owner-approved serialization; concurrency tests; security review. If impossible, stop with blocking finding | **Open blocker until proven.** No false atomicity claim. |
| P-002 | Model/advisory output treated as approval or risk acceptance | Unauthorized phase advancement | Authority/advisory constraints; advisory-only dossier; staff-only actions; strict parser rejects authority claims; registry frozen; statement spy | Low if enforced; tests required |
| P-003 | Reviewer identity spoofing / same-agent or same-slot collusion | Non-independent review | 3A server-resolved identity/model slot; fail closed on missing/ambiguous; canonical primary-family normalization; owner policy | Slot policy details need owner Decision 2; configured-slot separation cannot detect two slots filled with the same secret |
| P-004 | Risk acceptance becomes blanket override | Failed/stale/unlinked evidence ignored broadly | Exact project/phase/evidence/criterion/verdict binding, bounded scope, expiry, revocation, separate flag, audit | Owner scope/expiry decisions needed |
| P-005 | Stale evidence/decision used after new artifact/CI/phase update | Gate passes on outdated facts | Evidence digest includes phase `updatedAt`, artifact hashes/report ids, snapshot digests/verdicts; guard recomputes; stale digest aborts | Digest coverage must be complete |
| P-006 | Flag-off behavior changes or 3D tables queried | Legacy regression, boot failure on old schema | Exact-literal flags; lazy imports; characterization tests; old/new schema tests | Must be proven per release |
| P-007 | Schema order violation or manual migration | 3E conflict, broken deploys | Generated migrations only; additive objects; order 3A→3C→3D→3E; migration review | Process control |
| P-008 | Partial 3C assumed complete | Hidden dependency on admission/reclaim/async | Baseline 3D independent of 3C; optional async provenance separately approved | Owner must confirm if any 3C dependency is requested |
| P-009 | Side-effect duplication (activity/auto-start/status requests/notification) after commit/retry | Audit/state inconsistency | CAS/serialization; side-effect tests; post-commit notification remains non-authoritative; record partial failures | Existing behavior remains for flag-off |
| P-010 | Provider key/network exposure in advisory grading | Secret leakage, cost, nondeterminism | No provider keys in CI; stub fetch; no-key refusal/fallback; bounded payloads; optional path separately flagged | Residual only if owner enables model path |
| P-011 | Sensitive evidence/CI data over-exposed in dossier | Confidentiality | Bounded DTOs; no raw payload/artifact bodies; staff-only read action; existing auth | Human review of dossier fields |
| P-012 | Expiry/clock ambiguity | Premature/late acceptance | Injected clock in tests; server time only; explicit UTC; owner expiry policy | Owner decision needed |
| P-013 | Gate-phase selection too narrow/wide | Governance bypass or friction | Owner selects; default all seven; non-gate phases explicit | Owner Decision 5 |
| P-014 | 3D plan/evidence edited after merge | Loss of audit baseline | §3.2 frozen docs; new version/evidence file for updates | Process control |
| P-015 | Existing VFS/artifact flags are off, so no publishable evidence exists for a gate phase | Every affected phase blocks; rollout appears broken or pressure to accept drafts | Surface the prerequisite in dossier/rollout; keep published-only criteria; owner explicitly chooses gate phases and evidence prerequisites; no 3D change to VFS flags | Owner rollout decision; fail closed |
| P-016 | Tool approval confused with gate approval | Model-invoked `db.phases.update` completes a phase without human gate decision | Guard requires ledger decision regardless of caller; tool approval and gate decision are distinct records; tests cover both callers | Low if guard is caller-independent |

**Unresolved owner decisions:** see §11. The most consequential are the two-flag interaction, reviewer/model-slot policy, decision/evidence binding and expiration, risk-acceptance scope, gate-phase selection, and the guard serialization fallback. D3 and D3b are settled and are not reopened.

## 10. Findings register, merge order, shared-file constraints

### 10.1 P-* / F-* register (planning findings)

| ID | Severity | Finding | Disposition |
| :--- | :--- | :--- | :--- |
| P-001 | Blocking until resolved | `writeProjectPhaseStatus` reads before its transaction and upserts; no status CAS/version | WP-D4 must prove write-serialized recheck + conditional write, or stop with a concrete reproduction and owner-selected fallback. No version column or atomicity claim without a separate approved amendment. |
| P-002 | High | Model-slot identity exists only as `ai_models` provider/modelId/keySlot; no separate slot registry | Owner selects agent-only vs slot policy; normalize primary slots; mandatory slot policy fails closed on missing/dangling model. |
| P-003 | High | 3C is partial (PR #29); admission/safe-reclaim/parent-resume/exit evidence not verified | 3D baseline must not depend on 3C runtime; optional async provenance requires separate readiness review. |
| P-004 | Medium | Artifact publish and phase report generation are separate transactions; no unified traceability row | Evidence binds immutable hashes/report ids/snapshot digests; guard side effects post-commit/idempotent; tests cover partial failure. |
| P-005 | Medium | No concrete staging instance evidence | Staging TBD; no staging/canary/release claim or authorization. |
| P-006 | Medium | `.env.example` has no 3D flags; `tests/env-example.test.mjs` only sees literal reads | Implementation uses literal reads in `gates/flags.ts`, greps tests for absence assertions, and documents flags in the same commit. |
| P-007 | High | `db.phases.update` is a model-invocable, approval-required path to the same writer | Guard is caller-independent; tool approval is not a gate decision; tests prove no completion without human ledger rows. |
| F-001 | Info | `SDLC_PHASES` is `as const`; adding `criteria` must preserve literal keys and purity | WP-D1 type design + `reviewFocus` drift test; no runtime behavior change to existing phase helpers. |
| F-002 | Info | `projectVerdict` uses `Date.now()` for age despite its pure-contract comment | WP-D2 adds optional `nowMs` (omitted ⇒ legacy `Date.now()`) and the gate evaluator always supplies `snapshot.collectedAt`; the same snapshot is deterministic, while existing ingest semantics remain unchanged. |
| F-003 | Info | Stored snapshots carry `verified|failed|inconclusive|stale`; `not-configured`/`unlinked`/`absent` are derived states | WP-D2 derives all seven explicitly and fails closed on unknown stored values. |
| F-004 | Info | Existing local/fan-out reviews and `reviewPhaseDecision` are advisory | WP-D5 labels them; WP-D2 excludes them from eligibility. |
| F-005 | Info | Issue #22 has no labels/milestone/comments | Owner approval must be explicitly recorded; not inferred. |
| F-006 | Info | Main CI run `46985783103` was in progress at authoring | Evidence must cite final run status; no green claim in this plan. |

### 10.2 Merge order and shared-file constraints

1. **Prerequisite:** owner approval of this 3D plan and §11 decisions; XL/security review plan; issue linkage. No implementation branch/PR before that.
2. **Schema order:** 3A (merged) → 3C (partial merged; 3D does not wait on remaining 3C) → **3D additive migration** → 3E (later). 3D migration must be generated after `drizzle/20261202172455_superb_cannonball/`; never edit prior migration directories/snapshots.
3. **Code order:** WP-D1 → WP-D2 → WP-D3 → WP-D4 characterization → WP-D4a (schema/ledger) → WP-D4b (actions/flags) → WP-D4c (guard integration) → WP-D5. D4c is the only WP that changes `src/lib/project-phase-service.ts`; it requires human security review.
4. **Shared-file constraints:**
   - `src/db/schema.ts`: append 3D tables only; coordinate with any concurrent 3E branch to avoid migration timestamp/snapshot conflicts. Rebase and regenerate if head moved; never hand-edit generated SQL.
   - `src/lib/sdlc-harness/gates/flags.ts`, `.env.example`: add literal flags/helpers only; grep tests for absence assertions first; `.env.example` in the same commit.
   - `src/app/actions.ts`: add gate actions near existing phase/verification actions; preserve `"use server"`, auth, demo-mode, revalidation conventions; no unrelated changes. Advisory grade actions use the reserved `project_reports.source_label` exclusion and must not affect `generateProjectPhaseReports` output.
   - `src/lib/project-phase-service.ts`: single guarded path; preserve exported signature and flag-off behavior; no drive-by refactor.
   - `src/lib/sdlc.ts`: add criteria without changing `SDLC_PHASE_KEYS`, `phaseMeta`, `nextPhaseKey`, `localPhaseReview`, or `localPhaseReport` semantics; `reviewFocus` strings unchanged.
   - `src/lib/verification/verdict.ts`: only the optional `nowMs` explicit-clock injection in WP-D2 is in scope; all verdict rules and default behavior remain unchanged. Other `src/lib/verification/**`, `src/lib/sdlc-reports.ts`, `src/lib/sdlc-harness/delegation/**`, `src/lib/sdlc-harness/publish-artifact.ts`, and `src/lib/tooling/registry.ts`: read/reuse only; no other baseline 3D changes.
   - `tests/support/tooling-test-utils.mjs`: reuse; do not alter semantics for gate tests.
   - `package.json`, CI workflows, `compose.yaml`, Dockerfiles, `sidecar/**`, `sandbox-worker/**`: no baseline 3D changes.
5. **3B/3E coordination:** the 3B plan is merged (PR #27), and 3B implementation/evidence artifacts exist in this baseline; neither is a 3D runtime dependency. No open PR existed at authoring (`gh pr list --state open` → `[]`). 3E must not be assumed to supply 3D criteria/gates. If 3E lands first, preserve 3D's additive migration ordering and avoid shared gate-table ownership conflicts; 3E may consume 3D decisions only after 3D is approved/merged.

### 10.3 Genuine open questions (not policy reopenings)

1. Can the current libSQL/Drizzle transaction + `behavior: "immediate"` + conditional write provide the required isolation for evidence recheck + completion/auto-start under actual deployment concurrency? If not, what serialization mechanism is acceptable?
2. What is the authoritative implementer set for a phase when `tasks.assignee_id`, `project_phases.owner_id`, artifact authors, and report authors disagree or are absent? Should missing implementer provenance block separation?
3. Must every approval name an independent reviewer, or only approvals that use advisory grading? A universal reviewer requirement also requires `SDLC_DELEGATION_ENABLED=true`; a gate-only rollout can remain deterministic but has no named independent grader.
4. Is canonical primary-family normalization (`null` and every `PRIMARY_SLOTS` alias ⇒ `<provider>:primary`; secondary slots exact; different `modelId` on the same family ⇒ collusion) the intended model-slot policy, and is configured-slot separation sufficient given that two slots may contain the same operator-copied secret?
5. What exact evidence-digest fields are stable across artifact republish, verification refresh, report regeneration, and phase status changes? Which changes should invalidate a decision?
6. What is the maximum acceptable risk-acceptance duration and scope granularity (per link/snapshot/run/criterion/verdict)?
7. Should non-`completed` transitions (e.g., `in_progress → review`) require a dossier/decision, or only `completed` and auto-start as the governing plan specifies?
8. What is the named staging target and deployment topology, if any? (Currently TBD.)

## 11. Numbered owner decisions required before implementation

Each decision is genuinely unresolved. Recommendations are planning recommendations, not policy. Until the owner decides, the fail-closed default applies. D3 and D3b are already decided and are not reopened.

### Decision 1 — Two-flag interaction and rollout authority

- **Options:** (the two flag names, exact-literal semantics, and default-off values are already approved in governing plan §12 item 7; only their interaction is open) (a) `SDLC_RISK_ACCEPTANCE_ENABLED` is subordinate and usable only when `SDLC_PHASE_GATES_ENABLED === "true"` (recommended); (b) the risk flag may record audit-only acceptances while gates are off, but the guard stays legacy; (c) the risk flag independently enables risk-acceptance semantics even when gates are off.
- **Recommendation:** (a). Risk acceptance is meaningful only with gates; both exact-literal `"true"`, default off. The delegation master remains independent for deterministic/local operation, but is required for reviewer resolution and child advisory; a universal reviewer policy (Decision 2) makes it required for every approval.
- **Consequences:** (a) preserves a safe gate-only stage and makes risk acceptance a separate approval; (b) creates records with no runtime effect and risks operator confusion; (c) risks orphan risk rows and ambiguous authority.
- **Fail-closed default:** risk flag inert unless phase gates are true; if flags conflict, gates enforce deterministic blocks and risk acceptance is unavailable.

### Decision 2 — Reviewer identity and model-slot policy

- **Options:** (a) server-resolved agent-identity separation only; (b) configured model-slot separation only; (c) agent separation plus slot separation whenever both sides have configured slots (recommended); (d) allow the same agent if a different slot is used.
- **Recommendation:** (c), using 3A `resolveDelegationPrincipal` and `ai_models` provider/modelId/keySlot; canonicalize `null` and primary aliases to `<provider>:primary`, keep secondary slots exact, and treat different `modelId`s on one provider/slot as collusion. Reject (d) because it weakens independence. A deterministic-only decision may proceed without a reviewer only if the owner explicitly allows it; any decision naming a reviewer or using advisory grading must pass separation. If a reviewer is required, `SDLC_DELEGATION_ENABLED` must also be true because 3A refuses resolution before DB access otherwise.
- **Consequences:** (a) is simplest but cannot prove model independence; (b) can miss same-agent collusion; (c) covers both and is implementable with 3A; (d) is rejected. Mandatory slot policy blocks when model metadata is missing/dangling; "where configured" policy ignores absent slots but still blocks same-slot collusion when both are present. Requiring a reviewer for every approval couples gate rollout to the 3A delegation master; allowing deterministic-only approvals preserves a smaller gate-only rollout but relies on staff review without a named independent grader.
- **Fail-closed default:** missing/ambiguous author/implementer/reviewer identity blocks; if slot policy is active and slot metadata is missing/ambiguous, block. No client-supplied identity or slot. Delegation off + reviewer required ⇒ no approval; there is no gate-local weaker resolver.

### Decision 3 — Decision/evidence binding and expiration

- **Options:** (a) bind decisions to a deterministic evidence digest and expire on any evidence change plus optional TTL (recommended); (b) bind to snapshot ids only, no TTL; (c) manual revalidation without digest; (d) TTL-only.
- **Recommendation:** (a), with digest covering project/phase/status/`phaseUpdatedAt`, artifact ids/path/version/hash/report ids, verification link/snapshot ids, `verdictMethod`, stored `evidenceDigest`, verdict, `fetchedAt`, run refs/executors/status counts, collection/verification truncation markers, and criteria method. Owner sets optional TTL (recommend 24–72h) and whether next-phase auto-start requires a fresh evaluation.
- **Consequences:** (a) prevents stale approvals but requires careful digest stability; (b) misses content/verdict/phase changes; (c) is error-prone; (d) permits stale evidence within TTL.
- **Fail-closed default:** digest mismatch, missing digest, or expired decision blocks; no automatic rebind to new evidence. If TTL is undecided, a decision is valid only for the exact evidence digest and is revalidated at the completion attempt.

### Decision 4 — Risk-acceptance scope, duration, and authority

- **Options:** (a) per project/phase/evidence-digest/criterion/verdict, bounded scope, owner-chosen expiry (recommended); (b) per project/phase/verdict with longer expiry; (c) per project with broad scope; (d) permanent acceptance.
- **Recommendation:** (a), staff-only, separate flag, reason required, short expiry (recommend ≤72h), revocation supported, audit mandatory. The governing issue permits optional expiry; if the owner allows no-expiry rows, they must still be bound to the exact evidence digest and treated as inapplicable when that digest changes. Acceptance may cover deterministic/RASQ blocks only; it is not approval and does not override advisory review or grant other authority.
- **Consequences:** (a) is auditable and least-privilege but requires more staff actions; (b/c) increase stale/broad risk; (d) is incompatible with D3b and human-held authority.
- **Fail-closed default:** absent/expired/revoked/mismatched acceptance blocks; no implied acceptance from prior phases, other projects, advisory grades, or staff role alone. If expiry policy is undecided, acceptance expires on any evidence change and at the completion attempt.

### Decision 5 — Gate-phase selection and start-guard semantics

- **Options:** (a) all seven phases are gate phases for `completed`; existing next-phase auto-start requires the same guard (recommended); (b) only `testing`/`deployment` gate phases; (c) owner-configured subset; (d) completion gated but auto-start ungated.
- **Recommendation:** (a), because `writeProjectPhaseStatus` accepts `completed` for any valid phase and auto-starts the next phase inside the same transaction (`src/lib/project-phase-service.ts:71-96`). Non-`completed` status writes keep existing behavior under the flag unless the owner explicitly adds a review-stage gate; no invented gate is placed on `in_progress`/`review`.
- **Consequences:** (a) is uniform and auditable but adds staff decisions for early phases; (b/c) may leave governance gaps and require explicit non-gate semantics; (d) permits starting without a verified predecessor and violates the governing plan. Because the WP-D1 deliverable criteria require published artifacts, options that gate phases without an available VFS/artifact publish surface must either use already-published evidence or block. The owner cannot convert drafts into passing evidence through this decision; changing artifact semantics requires its own CR.
- **Fail-closed default:** all seven phases gated for `completed`; auto-start requires the completed phase's valid unexpired decision; if selection is ambiguous, treat the phase as gated. Non-completed transitions are not silently blocked by an undecided extra gate. If the artifact publish surface is unavailable, the deliverable criterion remains unsatisfied and the phase cannot complete with gates on.

### Decision 6 — Guard implementation fallback if transaction/CAS is insufficient

- **Options:** (a) `behavior: "immediate"` transaction with guarded rechecks and a conditional status write (recommended if proven); (b) application-level serialization/mutex around the same rechecks + write, covering every writer caller and process; (c) stop with P-001 unresolved and seek a separately approved schema/design amendment; (d) accept non-atomic behavior with compensating audit.
- **Recommendation:** (a) if characterization/concurrency tests and security review prove it; otherwise (b) if it can be made deployment-wide. If neither is proven, choose (c) and do not enable gates. Reject (d) for XL governance. An additive `project_phases.version` CAS column is **not** an approved option in this plan; it would need its own schema amendment and generated migration.
- **Consequences:** (a) adds no schema but depends on DB isolation and moving reads into the transaction; (b) adds operational complexity and must cover all writer callers/processes; (c) leaves gates disabled while preserving legacy behavior; (d) violates the race-free requirement.
- **Fail-closed default:** if no option is proven, 3D flags must not be enabled and implementation stops at P-001; legacy behavior is available only by explicit owner rollback with flags off, never as a silent gate bypass.

### Decision 7 — Advisory grading provider path, evidence store, and repair escalation

- **Options:** (a) deterministic/local advisory only in baseline; optional model advisory separately flagged; recommended storage is a staff-owned `project_reports` advisory row with reserved `source_label = ADVISORY_METHOD` (recommended); (b) enable model advisory with the gate flag; (c) require model advisory for all gate decisions; (d) store advisory only as a reserved `gate-advisory/...` draft artifact; (e) add a dedicated advisory table.
- **Recommendation:** (a). Model advisory is optional, bounded, provenance-bound, max three repairs then human escalation; no provider keys in CI. The concrete default is the staff-owned `project_reports` envelope and transaction in WP-D3; the draft-artifact alternative uses the same envelope and exclusion rules. Both stores are excluded from deliverable/authorship queries, so advisory cannot satisfy published-artifact criteria or make its reviewer the phase author. (c) would make model output a de facto gate authority and is rejected. (e) requires separate schema justification and is not in the approved 3D additive-object list.
- **Consequences:** (a) preserves determinism, no-key operation, and the approved two-ledger schema; (b) introduces provider/cost/nondeterminism risk; (c) violates the human-held gate; (d) is equally bounded but mixes advisory drafts into VFS namespace; (e) adds schema surface and migration review.
- **Fail-closed default:** no model configured → local advisory + deterministic checks; advisory failure/parse error/`insufficient_evidence` never counts as approval and never blocks staff indefinitely; after three repairs, human escalation only. If the owner does not select a store, no advisory grade is persisted and no advisory-based repair loop runs; deterministic evidence/dossier evaluation still works and advisory text remains local/read-only.

## 12. Final planning statement

This document is a plan only. Nothing was implemented, filed, enabled, staged, committed, pushed, or released. No issue/PR/comment was created, no flags were changed, no migrations were generated, no tests were run, and no CI/staging/production action was taken. The only output of this session is this execution-plan file. Implementation remains blocked pending explicit owner approval of this plan and §11 decisions, XL approval gates, and recorded human security review including the `src/lib/project-phase-service.ts` diff.
