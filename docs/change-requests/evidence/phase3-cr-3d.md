# CR-3D — Independent phase-gate evaluation: implementation evidence

```text
Date:       2026-12-03 (UTC)
Branch:     arena/5a5294d4-deep-agent-simulator
Baseline:   4ffc76b2501cc7c1dbf2646aa5834d18d05cdc62
Plan:       docs/change-requests/20261202T224116Z-cr-phase3-cr-3d-gate-execution-plan.md
Flags:      SDLC_PHASE_GATES_ENABLED=false (default)
            SDLC_RISK_ACCEPTANCE_ENABLED=false (default)
PR:         #30 (https://github.com/syukri1981/deep-agent-simulator/pull/30)
Runtime:    Node v22.22.3, npm 10.9.8, linux x64
```

## Scope delivered

- Typed criteria for all seven phases, preserving every `reviewFocus` string, plus the
  testing execution-traceability criterion.
- Bounded, read-only evidence collection over artifacts, reports, verification
  links/snapshots/runs, membership, and task provenance. Reserved advisory provenance is
  excluded in SQL before caps are applied. Artifact/report/link/run caps follow the plan;
  task and membership reads are also capped and set the same explicit truncation marker.
- Pure deterministic evaluation with an injected clock, all seven verdicts, stored/recomputed
  reconciliation, 336-hour freshness, phase-change staleness, and a canonical SHA-256 evidence
  digest.
- Server-resolved reviewer separation (agent identity and canonical configured model-slot
  family) and strict bounded advisory grading with server-derived repair counts.
- Append-only `phase_gate_decisions` and `phase_risk_acceptances` ledgers with exact
  project/phase/digest/criterion/verdict/scope binding, expiry, and revocation rows. Ledger
  writes also validate verdict/method/criterion bounds and reject secret-shaped provenance.
- Staff-only server actions; demo mode has no human authority. A guarded `completed` writer
  rechecks evidence, decision, risk, reviewer, and authority inside one `BEGIN IMMEDIATE`
  transaction and conditionally writes completion plus next-phase auto-start.
- Staff dashboard dossier with clearly separated deterministic, advisory, and human sections.
  The browser never calls the phase writer. Flag-off rendering preserves the legacy panel.
- Advisory repair history is bounded and fails closed on overflow; malformed historical
  envelopes are re-parsed before they can count toward the server-derived repair cap.
- The tool registry remains 21 entries; `db.phases.update` remains `approval: "required"`.

## Migration review

Generated only with `npm run db:generate`:

- `drizzle/20261202233104_living_red_skull/migration.sql`
- `drizzle/20261202233104_living_red_skull/snapshot.json`

The migration is additive and creates only `phase_gate_decisions`,
`phase_risk_acceptances`, and their indexes (including unique revocation indexes). No existing
migration directory was edited. No `project_phases` column was added.

## Verification executed

| Command | Result |
| :--- | :--- |
| `npx tsc --noEmit` | pass |
| `npx eslint .` | pass |
| `npm test` | pass — 330 tests, 0 failures (`--test-concurrency=2`) |
| `npm run build` | pass (Next.js production build, clean `.next`) |
| `npx drizzle-kit generate` | "No schema changes, nothing to migrate" — schema and migration are in sync |
| `npm run skills:sync -- --check` | pass — 1 bundle validated |
| GitHub Actions on `b96388f` | pass — `verify (20)`, `verify (22)`, `sandbox-verify`, `sandbox-topology`, `sidecar-verify`, `sidecar-topology` |
| `npm run radof-tool -- health --json` | pass — `ok: true` |
| Scratch `npm run db:migrate` via `withScratchDatabase` | pass in gate/ledger tests |

The test script pins `--test-concurrency=2`. With the expanded suite, the default scheduler
allowed concurrent scratch-database migrations to starve the pre-existing async restart test
into its 30-second timeout; bounded concurrency completed the same suite reliably. One local
run was also invalidated by orphaned test processes left by earlier interrupted runs; after
terminating those processes, the same suite completed cleanly with no orphan processes.

**Reproduced again at head `99712f6`, and it is not gate-related.** One full-suite run stalled past
600 s: `tests/sdlc-async-restart.test.mjs` (`real killed claimant is fenced after simulated expiry;
two processes race a claim`) hit its 30 s `testTimeoutFailure` mid-suite and the runner then produced
no further output until it was killed. The same file passes solo in 4.2 s, and the whole suite passed
on an immediate clean re-run — `1..189`, `# tests 330`, `# pass 330`, `# fail 0` in 75.5 s, with zero
surviving node processes. The test spawns real claimant processes and is sensitive to CPU contention
from concurrent scratch-database migrations; it is pre-existing, unrelated to
`src/lib/sdlc-harness/gates/**`, and CR-3D neither fixes nor worsens it. It is recorded here because
it can turn CI red on an untouched commit: the durable fix is a load-scaled per-test timeout or moving
the claim race off the shared scheduler, which belongs to its own CR.

### Focused gate coverage

- `tests/sdlc-gate-criteria.test.mjs`
- `tests/sdlc-gate-verdict-matrix.test.mjs`
- `tests/sdlc-gate-evidence.test.mjs`
- `tests/sdlc-gate-clock.test.mjs`
- `tests/sdlc-gate-dossier.test.mjs`
- `tests/sdlc-gate-reviewer-separation.test.mjs`
- `tests/sdlc-gate-advisory.test.mjs`
- `tests/sdlc-gate-ledger.test.mjs`
- `tests/sdlc-gate-guard.test.mjs`
- `tests/sdlc-gate-flags.test.mjs`
- `tests/sdlc-gate-call-graph.test.mjs`
- `tests/sdlc-gate-ui-advisory.test.mjs`

Coverage includes all seven verdicts across all seven phases, explicit-clock staleness, digest
stability/sensitivity, read-only collection, advisory provenance exclusion, reviewer/model-slot
collusion, append-only revocation, expiry, exact risk scope, one-winner concurrent completion,
flag-off legacy behavior, and the writer call graph.

## Definition-of-Done verification pass (clean install at `75d96a6`)

Run after `rm -rf .next` and a full `npm ci` rebuild of `node_modules`, from a clean tree
(`git status --porcelain` empty). `git diff --check` against `4ffc76b2` is clean.

| # | Command | Exit | Exact result |
| :--- | :--- | :--- | :--- |
| 1 | `npm ci --ignore-scripts` | 0 | `added 620 packages, and audited 621 packages in 20s`; deprecation notice for `eslint@9.39.4` only |
| 2 | `npm run typecheck` (`tsc --noEmit`) | 0 | no output |
| 3 | `npm run lint` (`eslint .`) | 0 | no output |
| 4 | `npm test` | 0 | `1..189` top-level TAP tests; `# tests 330`, `# pass 330`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`; 48 test files; 34 gate tests (29 top-level + 5 nested under `phase gate guard`) in 12 files |
| 5 | `npm run build` | 0 | `Compiled successfully in 30.8s`; 54 route rows; 7 Turbopack warnings, all pre-existing `Dynamic filesystem access causes tracing of the whole project` in `src/lib/tooling/adapters/files.ts:180,181`, `adapters/media.ts:24`, `approval-preview.ts:55,62,65`, `orchestrator.ts:170` — no file added or newly broken by this CR |
| 6 | `npm run qa:delegation` | 0 | `"ok": true, "harness": "qa-delegation", "cr": "cr-3a", "checks": 14, "passed": 14, "failed": 0, "failures": []` |
| 7 | `npm run db:migrate` on scratch DB | 0 | `migrations applied successfully!`; 65 tables, including exactly `phase_gate_decisions` and `phase_risk_acceptances`; indexes `phase_gate_decisions_{project_phase,digest,supersedes}_idx`, `phase_risk_acceptances_{project_phase,digest,revokes_once}_idx`; **re-running migrate is a no-op success** |
| 8 | `npm start` + `curl /api/health` | 0 | Next 16.4.6 `Ready in 128ms`; `{"ok":true}` HTTP 200 |
| 9 | `curl -o /dev/null -w "%{http_code} %{redirect_url}" /` | 0 | `HTTP 307 Location: /login` |
| 10 | `curl /login` | 0 | `HTTP 200` (13,946 bytes) |
| 11 | `curl /dashboard`, `curl /guide` (no session) | 0 | both `HTTP 307 → /login`; no unintended auth change |
| 12 | `npm run skills:sync -- --check` | 0 | `Validated 1 skill bundle(s).` |
| 13 | `npm run radof-tool -- health --json` | 0 | `"ok": true`; `harness/aiToolCalls/files/database` all `false`; `warnings: []` |

Row 7 uses `DATABASE_URL=file:<temp>` with `TURSO_*`/`DATABASE_AUTH_TOKEN` unset, mirroring the
CI step in `.github/workflows/ci.yml`.

### Flag-off boot on the pre-3D schema (plan P-006)

The migrated scratch DB was copied and both new tables dropped (`63` tables, gate tables absent),
then `npm start` was run again with both flags unset. `curl` results were unchanged:
`{"ok":true}` on `/api/health`, `307 → /login` on `/`, `200` on `/login`, `307` on `/guide`. No
missing-table error appeared in the server log. After the authenticated-row smoke, both gate
tables still held `0` rows, so a flag-off boot writes nothing.

### Registry, deny-list and append-only scans (commands + output)

| Check | Command | Result |
| :--- | :--- | :--- |
| Registry frozen | `node … /tmp/reg.mjs` importing `@/lib/tooling/registry` | `TOOLS.length = 21`; `db.phases.update = {"risk":"write","approval":"required","timeoutMs":5000,"maxResultBytes":50000}`; `entries missing risk/approval/timeout/maxResultBytes: none`; `src/lib/tooling/registry.ts` untouched by the diff |
| Harness refuses when off | `npm run radof-tool -- tools list --json` | `{"ok": false, "error": {"code": "disabled", "message": "Tool harness disabled."}}` — expected with `TOOL_HARNESS_ENABLED` unset; the listing itself was therefore not exercised through the tool path |
| Gate ledgers append-only | `grep -rnE "(gateDecisions\|gateR\|phaseGate\|riskAccept)[A-Za-z]*\.(update\|delete)\(" src/` | `count: 0` |
| No raw mutation SQL | `grep -rniE "(update\|delete from)[^;]*(phase_gate_decisions\|phase_risk_acceptances)" src/ drizzle/20261202233104_living_red_skull/migration.sql` (excluding `CREATE`) | `count: 0` |
| Insert-only write surface | `grep -nE "db\.insert\(\|\.update\(\|\.delete\(" src/lib/sdlc-harness/gates/ledger.ts` | 4 hits, all `db.insert(...)`: decision, acceptance, and the two revocation rows |
| Frozen paths untouched | `git diff 4ffc76b2..HEAD --name-only -- <path>` per path | `0 changed` for `.github/workflows`, `compose.yaml`, `Dockerfile`, `sidecar`, `sandbox-worker`, `tests/tooling-loader.test.mjs`, `tests/support/tooling-test-utils.mjs`, `src/proxy.ts`, `src/lib/auth`, `next.config.ts` |
| Migration discipline | `git diff --name-status 4ffc76b2..HEAD -- drizzle/` | only `A drizzle/20261202233104_living_red_skull/{migration.sql,snapshot.json}`; no prior migration directory edited |

### Secret scan of the PR diff

On the 16,266 added lines of `git diff 4ffc76b2..HEAD`:

- token-shaped literal assignments (`api_key|secret|token|password|authorization|bearer` = `"…"`,
  excluding obvious canaries such as `masked|placeholder|example|dummy|fixture|canary|redact|fake|invalid|wrong`): `count: 0`
- provider key prefixes (`gh[pousr]_`, `github_pat_`, `sk-…`, `xox[baprs]-`, `AKIA…`): `count: 0`
- JWT-shaped `eyJ….….…` strings: `count: 0`; PEM private-key headers: `count: 0`
- `.env*` / `**/secret*` deny-list globs: only `.env.example`, which adds
  `SDLC_PHASE_GATES_ENABLED=false` and `SDLC_RISK_ACCEPTANCE_ENABLED=false` with comments — no value
  to generate, no secret. `npm audit --json`: 1 finding, `cross-spawn` critical, `isDirect: false`
  (transitive; `package.json` diff changes only the `test` script, so no dependency was added or bumped).

### `/guide` diagram

`node … /tmp/guide-diagram.mjs` importing `@/components/guide/diagrams`: `diagram count: 17`,
`duplicate keys: none`, `phase-gates present: true`, chart 906 chars, `flowchart TD` declared,
bracket balance `[` = 9 and `]` = 9. Rendered HTML was **not** verified: `/guide` is
staff-authenticated and this sandbox has no seeded session, so the proof is typecheck plus the
structure check above.

### Not proven by this workspace

- CI is green on the head these commands were run at, not merely on an earlier commit: on `c750811`
  run `47015884795` completed all six jobs — `verify (20)` pass 3m2s, `verify (22)` pass 2m34s,
  `sandbox-verify` pass 14s, `sandbox-topology` pass 33s, `sidecar-verify` pass 38s,
  `sidecar-topology` pass 38s. An earlier run of `verify (20)` on `75d96a6` had stayed
  `in_progress` for over an hour before being superseded, so each head's own check list is treated
  as the authority rather than a carried-over green.
- Authenticated `/guide` and `/dashboard` HTML, a real browser flow, staging, canary, provider-backed
  advisory calls, and flag enablement in any environment: not run here.
- Branch protection: `GET /repos/…/branches/main/protection` returned `403 Resource not accessible
  by integration`, so whether `verify (20)`/`verify (22)` are configured as required checks could not
  be read with this token; a GitHub administrator must confirm.
- Human security review of `src/lib/project-phase-service.ts` and owner approval of plan §11
  Decisions 1–7: not recorded in this workspace.

## Flag matrix

| `SDLC_PHASE_GATES_ENABLED` | `SDLC_RISK_ACCEPTANCE_ENABLED` | Behavior |
| :--- | :--- | :--- |
| absent / any value other than `"true"` | any | Legacy writer; no gate reads/writes; legacy panel |
| `"true"` | absent / not `"true"` | Gates active; risk acceptance inert; non-verified blocks |
| `"true"` | `"true"` | Exact, expiring staff risk acceptance may cover an emitted deterministic/RASQ finding |

`SDLC_DELEGATION_ENABLED="true"` is additionally required for reviewer resolution; deterministic
evidence/dossier assembly remains local. Reviewer resolution never falls back to a weaker
client-supplied identity.

## Rollback drill

The guard test `flag-off completion preserves the legacy writer without gate rows` completes a
phase with the flags absent and asserts that no decision or risk rows are written. The flag-off
path does not query the gate tables. Reverting the implementation commits also removes the
additive code; the additive tables may remain inert, consistent with the approved rollback
model.

## Owner decision ratification (2026-12-03)

§11 Decisions 1–7 are recorded in
`docs/change-requests/20261203T021733Z-cr-phase3-cr-3d-owner-decisions.md`, including that the
ratification is retroactive (implementation preceded Stage 2 approval). Outcome against this
implementation:

* **Ratified as built (no code change):** D1 (risk flag subordinate, exact-literal, both default
  off), D4 (per project/phase/digest/criterion/verdict, bounded scope, staff-only, ≤72 h),
  D5 (all seven phases gated for `completed`, auto-start behind the same guard), D7 baseline
  (deterministic/local advisory in `project_reports` under the reserved `source_label`, ≤3 repairs
  then human). D2 is built **stricter** than the chosen (c): missing or dangling model metadata
  blocks instead of being ignored, so it keeps the plan's fail-closed default; relaxing it is
  deferred to the owner as F-3D-3.
* **Changed by D3:** `GATE_DECISION_MAX_TTL_MS` 72 h → **48 h**, enforced at the ledger write and in
  the staff action. The cap is inclusive and the boundary is now asserted in
  `tests/sdlc-gate-ledger.test.mjs`, alongside `GATE_RISK_MAX_TTL_MS === 72 h`. No other TTL constant
  and no flag-off path is affected.
* **D7 model-advisory half:** not delivered — `gates/**` makes no provider call, so there is no
  separate flag to gate. Tracked as F-3D-1.
* **D6 recorded as (c) — not proven:** `BEGIN IMMEDIATE` + conditional write passed the concurrency
  test, but the plan requires that *and* the security review, plus deployment-topology evidence this
  workspace cannot produce. Both flags therefore stay off in every environment; enablement needs
  F-3D-2 (CAS column or deployment-wide serialization). The dormant code is left in place because
  the flag-off path is asserted byte-identical to the legacy writer.

## Security review and remaining gates

- **Human security review is not recorded in this workspace.** The mandatory review of the
  guarded writer diff, including `src/lib/project-phase-service.ts`, remains required before
  merge. No approval, merge, flag enablement, canary, staging, or release is claimed here.
- Configured model-slot separation compares provider/slot metadata only. It never reads secret
  values, so two slots populated with the same operator-copied secret remain a residual risk.
- The guard uses `BEGIN IMMEDIATE`, in-transaction re-resolution, and conditional writes on the
  observed phase status/timestamp. The one-winner concurrent completion test passes. No
  cross-process deployment-wide mutex or new CAS column is claimed.
- No staging instance, provider-backed advisory call, or production rollout was exercised.
