# CR-3A — Delegation identity & context substrate — local verification

Issue #19 (Phase 3 tracking #18); plan §6 CR-3A, WP-A1–WP-A4; ADR-0005. Branch
`arena/14483206-deep-agent-simulator`, commits `3bc3417` (WP-A1), `e40d0d9` (WP-A2),
`273d551` (WP-A3), `95d36fa` (WP-A4), plus this docs commit. Node 22.22.3, npm 10.9.8.

Commands run locally, all green: `npm ci`, `npm run typecheck`, `npm run lint`,
`npm test` (**252 passed, 0 failed** — 240 baseline on `main` + 12 new tests in four new
files), `npm run qa:delegation` (**14/14 checks, exit 0**), one deliberate harness
negative control (a zero-reads assertion flipped → **exit 1** with the failed check
listed), and `git diff --check` (staged) at every commit boundary (exit 0 each time).

## Acceptance criteria → evidence

| Criterion (issue #19 / plan §6 CR-3A) | Evidence |
| --- | --- |
| Membership/rank/retirement DB-verified per dispatch; nothing from request input | `src/lib/sdlc-harness/delegation/identity.ts` re-resolves `agents` ⋈ `project_members` ⋈ active `projects` per call; input carries identifiers only. `tests/sdlc-delegation-identity.test.mjs`: member/non-member/archived-project/retired/unknown/bogus-rank matrix, 10-rank ladder sweep, model-slot resolution (reference by `keySlot` name only), dangling-model degradation. |
| Typed refusals bounded ≤300 chars, no child content | Fixed message map in `identity.ts`; every refusal asserted ≤300 chars and free of fixture names ("Secret Name") in both the identity and context test files. |
| Rank-isolation fixtures on the real 10-rank ladder; staff child cannot see manager-audience context | `tests/sdlc-delegation-context.test.mjs`: staff child receives staff-audience documents only; manager/CEO/officer documents excluded; manager child additionally receives manager-audience context. |
| Cross-project refusal | `buildDelegationContext` resolves identity first, so membership in another (or archived) project refuses `non_member` — asserted in the context test file and harness. |
| Isolated child context — never the parent transcript | `context.ts` has no code path reading `chat_messages`, `chat_memories`, `agent_long_term_memories`, `agent_scratch_files` or `sdlc_artifacts`; a SQL-spy test (unit + harness) fails if any of those tables appears in build-time SQL. |
| Byte caps | Brief >8 KiB refuses `oversized`; per-document bodies, section, skills and total assembled block are byte-capped with an explicit `…[truncated]` marker and the `truncated` flag — asserted in the context test file and harness. |
| Bounded findings schema (zod) with redaction; oversized/hostile rejected or `truncated:true` | `src/lib/sdlc-harness/delegation/contracts.ts`: strict zod schema, per-key string caps, collection slices, `redactMemory` on every string, fixed refusal messages that never echo input or zod issue text; cyclic/control-char/unknown-key/wrong-type/over-deep payloads refuse `invalid`. `tests/sdlc-delegation-contracts.test.mjs` (5 tests). |
| Child tool principal `{agentId, source:"ai"}` passthrough to the unchanged orchestrator | `delegationToolPrincipal` / `delegationToolContext` typed as `ToolExecutionContext["principal"]` with a compile-time shape proof in `contracts.ts`; absolute server-configured `toolRoot` enforced; runtime shape asserted in tests + harness. |
| Registry still 21 tools; `tests/tooling-loader.test.mjs` unmodified and passing | Loader test untouched; `tests/sdlc-delegation-flags.test.mjs` and the harness re-assert `TOOLS.length === 21`, frozen, no delegation-named tool. |
| `SDLC_DELEGATION_ENABLED` exact-literal, default off; flag off ⇒ zero DB reads | `delegation/flags.ts` uses `=== "true"`; `tests/sdlc-delegation-flags.test.mjs` runs the value matrix (`""`, `1`, `0`, `True`, `TRUE`, `" true "`, `false`, `yes`, `on`, `2` → off) and a client-method query counter proving zero reads with the gate off and >0 reads with it on. |
| `.env.example` documents the flag | Block added next to the other `SDLC_*` gates ("Only the exact string true enables it"); `tests/env-example.test.mjs` green. |
| Redacted `sdlc.delegation.*` audit events | `delegation/audit.ts`: registered event-name pattern only, ≤12 fields, values pass through `redactMemory` and a 500-char cap, never throws. Events emitted: `identity_resolved`, `identity_refused`, `context_built`, `context_refused`, `findings_accepted`, `findings_refused`. Secret canaries asserted absent from every captured line (tests + harness). |
| `npm run qa:delegation` scratch-DB harness exits non-zero on any refusal/bound violation | `scripts/qa-delegation.mjs` (14 checks, unique temp DB, closed afterwards); positive run exit 0; negative control exit 1. |

## Design notes and documented deviations from plan §6

1. **Pulled forward for green commit boundaries.** The plan lists `flags.ts` and
   `.env.example` under WP-A4, but the WP-A1 code is flag-gated and
   `tests/env-example.test.mjs` fails on any literal `process.env` read that is not
   documented. `flags.ts`, `audit.ts` (new small module — the plan names no file for the
   WP-A4 audit events) and the `.env.example` block therefore landed in the WP-A1 commit.
   All four commit boundaries remain independently typecheck/lint/test-green.
2. **Extra test files.** The plan names `tests/sdlc-delegation-identity.test.mjs` and
   `tests/sdlc-delegation-context.test.mjs`; `tests/sdlc-delegation-contracts.test.mjs`
   (WP-A3) and `tests/sdlc-delegation-flags.test.mjs` (WP-A4 flag matrix, zero-read proof,
   registry guard) were added to carry the remaining acceptance rows.
3. **Audit surface.** 3A adds **no tables**. `sdlc.delegation.*` events are bounded,
   redacted console lines (precedent: the `sdlc.vfs.memory_version` event in
   `composite-backend.ts`) with a capture seam for tests/harness — matching plan §1.3
   ("bounded structured delegation/gate/cost events; no governance-ledger semantic
   change"). Durable ledger events arrive with the 3C schema (WP-C1).
4. **Recursion guard is a 3B obligation.** Plan §7 T-1's "grandchildren refused" needs
   chain state; the 3A substrate has none (no dispatcher exists). Identity resolution is
   the server-side re-resolution T-1 requires; the depth/recursion refusal lands with the
   3B dispatcher and must be covered there.
5. **No delegation-direction rule was invented.** Neither the plan's CR-3A table nor
   issue #19 prescribes which ranks may delegate to which; 3A verifies membership,
   retirement and rank validity from the database and keeps per-rank tool grants in the
   existing default-deny gates (`chat-tool-gates.ts`), unchanged. Any rank-direction
   policy is a 3B dispatch concern and needs its own approved decision.
6. **Skill playbooks are not inlined** in child context: only the bounded brief line
   (name + trimmed definition, `skillBrief`) is composed, mirroring `skillPromptLine`.
   The child reaches playbooks at runtime through the governed skills mount, which
   enforces the audience rule there.

## Findings

- **F-3A-1 (test-authoring trap).** `src/lib/tooling/adapters/database.ts` imports `@/db`
  at module top level, and `src/db/index.ts` caches the libSQL client on `globalThis`.
  Any test or script that *statically* imports the tooling registry before
  `withScratchDatabase` has set its URL pins the client to the ambient environment
  (observed during development: `SQLITE_ERROR: no such table: agents` plus a stray
  0-byte `ratih.db`, since removed; `*.db` is gitignored). Delegation tests and the
  harness import the registry dynamically inside the check that needs it. 3B–3F test
  authors must do the same.
- **F-3A-2.** `withScratchDatabase` spawns a real `db:migrate` and closes its client in
  `finally`; one scratch block per test file is the established pattern (client cached
  process-wide). All four new files follow it.
- **P-7 carried.** Node 20 clean-checkout runs happen in CI (Node 20 and 22), not
  locally; Docker sidecar/sandbox topology and egress checks were not run locally and
  are not claimed.

## Rollback

`SDLC_DELEGATION_ENABLED` unset or any non-`true` value disables the substrate
(flag-off ⇒ zero DB reads, proven above). Reverting the commits removes it entirely: no
existing runtime path imports it (no callers outside tests and the QA harness), no
schema migration, no registry, approval, session, CSRF or token change, and no
governance-ledger write. Rollback time: minutes, per plan §10.

## Not done here (by design)

No dispatcher, no fan-out, no graph rewiring, no production flag flips, no releases.
Security reviewer (repository owner, mandatory per plan §12.11), second approver,
canary owner and the concrete staging instance remain **TBD**; merge of this sub-CR is
gated on the owner's security review.