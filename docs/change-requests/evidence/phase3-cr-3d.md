# CR-3D — Independent phase-gate evaluation: implementation evidence

```text
Date:       2026-12-03 (UTC)
Branch:     arena/5a5294d4-deep-agent-simulator
Baseline:   4ffc76b2501cc7c1dbf2646aa5834d18d05cdc62
Plan:       docs/change-requests/20261202T224116Z-cr-phase3-cr-3d-gate-execution-plan.md
Flags:      SDLC_PHASE_GATES_ENABLED=false (default)
            SDLC_RISK_ACCEPTANCE_ENABLED=false (default)
PR:         #30 (https://github.com/syukri1981/deep-agent-simulator/pull/30)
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
