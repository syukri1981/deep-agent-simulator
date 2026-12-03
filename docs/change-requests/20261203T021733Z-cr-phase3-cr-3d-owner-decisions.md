# CR-3D owner decision record — phase-gate policy ratification

```text
Version:    20261203T021733Z
Status:     ratified — owner decisions D1–D7 recorded; D6 recorded as (c) not-proven, so
            SDLC_PHASE_GATES_ENABLED / SDLC_RISK_ACCEPTANCE_ENABLED must stay off
Supersedes: none (this record resolves §11 of the 3D plan; it does not replace the plan)
Date:       2026-12-03 (UTC)
Owner:      syukri1981 (repository owner)
Plan:       docs/change-requests/20261202T224116Z-cr-phase3-cr-3d-gate-execution-plan.md §11
Issue:      #22 (CR-3D); Phase 3 tracking #18
PR:         #30 — branch arena/5a5294d4-deep-agent-simulator
Workflow:   docs/agentic-change-request-workflow.md §Stage 2 (plan approval), §Stage 5–6
```

## 1. What was decided, in the owner's words

> Owner decisions for CR-3D: D1=(a), D2=(c), D3=(a, TTL=48h), D4=(a, max 72h, staff-only),
> D5=(a), D6=(a, proven — if you judge it unproven, choose (c) and keep flags off), D7=(a).

The plan status change requested alongside it — `draft — planning-only, awaiting owner approval`
→ approved with this date — is applied to the plan header.

## 2. Ratification is retroactive, and that is recorded as a deviation

`docs/agentic-change-request-workflow.md` Stage 2 requires explicit human approval of an L/XL plan
**before** Stage 3 implementation. Implementation of CR-3D began before §11 was decided, so this
document **ratifies a decision set after the fact** rather than gating it beforehand. The code state
that was approved is `b96388f` (plus documentation heads). Nothing here back-dates an approval that
did not occur, and the mandatory human security review of
`src/lib/project-phase-service.ts` (plan §10.2(3)) is still outstanding after this record.

## 3. Decision by decision: ratified-as-built vs. behavior change

| # | Chosen | State of the code at ratification | Action taken in this record |
| :--- | :--- | :--- | :--- |
| **D1** | (a) risk flag subordinate to the phase-gate master | **Already built.** `riskAcceptanceEnabled()` returns true only when `SDLC_PHASE_GATES_ENABLED === "true"` **and** `SDLC_RISK_ACCEPTANCE_ENABLED === "true"`; exact-literal matching; both default off. `assertRiskAcceptanceEnabled()` re-checks at write time, so a row cannot be recorded while gates are off. | Ratify only. Pinned by `phase-gate flags use exact-literal matching and dependency rules` and `Acceptance with risk flag true but phase gates false → Rejected / Inert`. |
| **D2** | (c) agent separation **plus** slot separation where both sides are configured | **Already built, and stricter than the literal wording.** `resolveReviewerSeparation` canonicalizes `null` and every primary alias to `<provider>:primary`, keeps secondary slots exact, treats a same-family/different-`modelId` pair as collusion (`same-model-slot`), and **additionally** returns `unconfigured-model-slot` when reviewer or author/implementer model metadata is missing or dangling. The plan distinguishes the mandatory variant (blocks on missing metadata) from the "where configured" variant (ignores absent slots); the build implements the mandatory variant, i.e. the plan's own fail-closed default. | **Kept strict; no relaxation performed.** Turning missing metadata into "ignore" would widen who may approve, and an agent must not loosen an authority control on a one-line ambiguity. If the owner wants the literal (c), that is an explicit follow-up: delete the two `unconfigured-model-slot` returns and re-run the separation matrix. |
| **D3** | (a) digest-bound + optional TTL, **48 h** | **Partly built; one real change.** Evidence-digest binding, revalidation at the completion attempt, and rejection of any past expiry were already enforced. The maximum TTL was **72 h**, inherited from the plan's 24–72 h recommendation. | **Code changed.** `GATE_DECISION_MAX_TTL_MS` 72 h → **48 h** in `src/lib/sdlc-harness/gates/ledger.ts`, enforced twice (ledger write **and** the staff action via `parseGateExpiry`). Cap is inclusive; 48 h + 1 min is refused. Boundary pinned in `tests/sdlc-gate-ledger.test.mjs`. |
| **D4** | (a) per project/phase/digest/criterion/verdict, bounded scope, **≤ 72 h**, staff-only | **Already built at exactly 72 h.** `GATE_RISK_MAX_TTL_MS = 72 h`; staff-only action; `SDLC_RISK_ACCEPTANCE_ENABLED` sub-gate; reason required; bounded `scope_json`; revocation rows; `risk_accepted` is not approval and cannot cover an advisory/human/reviewer-separation finding. | Ratify, and pin the number: the same new test now asserts `GATE_RISK_MAX_TTL_MS === 72 h` and refuses 72 h + 1 min, so widening it later has to be a decision rather than an edit. |
| **D5** | (a) all seven phases gated for `completed`; auto-start behind the same guard | **Already built.** `GATE_CRITERIA` is derived from `SDLC_PHASES` so no phase can be un-gated by omission; `guard.ts` authorizes completion and the next-phase auto-start together; non-`completed` transitions keep existing behavior. An unknown phase yields `gatePhase: false` and cannot produce a vacuously eligible evaluation. | Ratify only. Pinned by `all seven verdicts × all seven gate phases follow the approved matrix`, `an unknown phase cannot produce a vacuous eligible evaluation`, `guard completes the phase and starts the next one in one transaction`. |
| **D6** | owner delegated the judgement: (a) if proven, otherwise (c) | **Judged NOT proven → recorded as (c).** See §4. | No code change. Posture change: gates must not be enabled in any environment until the P-001 proof obligation is met. |
| **D7** | (a) deterministic/local advisory only in baseline; model advisory separately flagged; storage in `project_reports` with reserved `source_label` | **Half built.** Storage and exclusion are exactly as specified (`ADVISORY_METHOD = "ratih-advisory-grading.v1"`, excluded in SQL before caps, advisory cannot satisfy a published-artifact criterion). Repair cap is 3 then human escalation, with malformed historical envelopes re-parsed before they count. There is **no** separately-flagged model advisory path: `gates/**` contains zero `fetch`/provider calls, so nothing to flag. | Ratify the baseline; record the model-advisory path as **not delivered**, requiring its own CR (finding F-3D-1). No advisory store was invented and no schema added. |

Net effect on code: **one** constant, `GATE_DECISION_MAX_TTL_MS` 72 h → 48 h, plus its test. Every
other decision confirmed behavior that already ships. This tightening is safe in the fail-closed
direction — it refuses more, never less — and it affects no flag-off path, because with the master
flag unset no gate row is ever written.

## 4. D6 in full: why the guard is recorded as unproven

The plan allows option (a) "**if characterization/concurrency tests and security review prove it**".
Half of that proof exists and half does not:

* **Exists:** guarded reads, re-resolution and the conditional write all happen inside one
  `BEGIN IMMEDIATE` transaction; the completion write is conditional on the observed
  `status`/`updatedAt`; `concurrent guarded completion has one winner and one conflict` passes;
  statement-spy and source-scan tests show no other writer reaches the gate path; `db.phases.update`
  still routes through the approval-required tool adapter.
* **Missing:** the human security review named in the same clause has not been recorded; there is no
  evidence about the **actual deployment topology** (embedded local SQLite vs a libSQL/Turso server,
  connection pooling, `busy_timeout`, WAL vs server-side serialization); and the tests are
  single-process scratch-file SQLite, which cannot demonstrate deployment-wide mutual exclusion.

Therefore D6 = **(c)**: P-001 stays open, the flag stays off, and gate enablement requires a
separately approved amendment — either a `project_phases.version` CAS column (a new additive
migration, explicitly *not* authorized inside this CR) or an application-level serialization that
provably covers every writer caller and process. Choosing (c) does **not** mean the dormant code
should be reverted: with both flags off the writer is byte-identical to today's path, which is what
the flag-off tests assert.

Recording (a) as "proven" on the strength of a green concurrency test would have been a false
atomicity claim, which plan §9 P-001 forbids.

## 5. What this record does **not** authorize

* Not approval to merge #30 — the mandatory human security review and the second XL approving
  review remain outstanding.
* Not permission to set `SDLC_PHASE_GATES_ENABLED` or `SDLC_RISK_ACCEPTANCE_ENABLED` to `true`
  anywhere, including locally-shared or staging environments (D6 = (c)).
* Not a migration of any real database. `drizzle/20261202233104_living_red_skull/` is applied only
  to scratch databases in tests and CI here.
* Not authorization for the model-advisory path, any provider key, or a new tool: the registry stays
  at 21 entries with `db.phases.update` `approval: "required"`.
* Not a re-review of D3b/D3 (already decided earlier and untouched by this record).

## 6. Follow-ups opened by these decisions

| ID | Follow-up | Why it is not folded into CR-3D |
| :--- | :--- | :--- |
| F-3D-1 | Optional model-backed advisory grading behind its own flag, bounded and provenance-bound | Plan D7 keeps it separate; needs provider-key policy, cost/no-key negatives, and its own evidence. Nothing in this CR calls a provider. |
| F-3D-2 | Guard serialization amendment: `project_phases.version` CAS column **or** deployment-wide mutex, plus topology evidence | Plan §11 D6 states the CAS column "would need its own schema amendment and generated migration"; adding schema here would exceed the approved additive-object list. |
| F-3D-3 | Explicit owner call on D2 strictness: keep blocking on missing model metadata (current) or relax to "where configured" (literal (c)) | Relaxing an authority control on an ambiguous instruction is the reviewer's/owner's call, not the executor's. |
| F-3D-4 | Confirm `verify (20)`/`verify (22)` are set as **required** checks on `main` | `GET /repos/…/branches/main/protection` returns `403 Resource not accessible by integration` for this token; only a GitHub administrator can verify, and workflow Stage 6 notes that CI existing does not make it required. |
| F-3D-5 | Pre-existing: `src/db/index.ts` silently creates a 0-byte `ratih.db` in the repo root when `DATABASE_URL` is unset | Documented as CR-3B finding P-21; observed again while running these scripts. Out of scope for CR-3D; should fail loudly instead. |

## 7. Reproducible checks for the D3 change

```bash
# the cap constant and its boundary
grep -n "GATE_DECISION_MAX_TTL_MS" src/lib/sdlc-harness/gates/ledger.ts src/app/actions.ts
node --conditions=react-server --import ./scripts/register-app-loader.mjs \
  --test tests/sdlc-gate-ledger.test.mjs        # 4/4 pass, incl. the 48h/72h boundary
npx tsc --noEmit && npx eslint .                  # clean
```
