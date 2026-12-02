# CR-3C execution evidence — partial work in progress

Plan: `docs/change-requests/20261202T170752Z-cr-phase3-cr-3c-async-execution-plan.md`.

## Human decisions

The owner instructed “Approved. This is for POC only, so I will go with any recommendation for the open questions. Proceed with executing Phase 3C, async execution plan.” The owner subsequently stated: “I've completed the review and authorize the proposed changes. Proceed with the execution of Phase 3C.” This records the owner's plan approval, acceptance of the recommended choices and assertion of completed security review; it is not a separate review report or production authorization. The owner-assumed role seats are documented in the phase governance plan §12.11.

## Current scope and limitations

The additive schema, default-off exact-literal gate, and preliminary server-only controls now exist. There is **no production admission caller, executor, scheduler or parent-resumption adapter**. Internal claims revalidate stored parent/child project membership and rank; pause fences in-flight claims. The control sentinel defaults closed and uses transactional task/event CAS. Disabled-gate maintenance sweeps are a trusted internal seam, not an authorized operator endpoint. Expired unknown-outcome claims dead-letter rather than execute again. Pending parent resumption is only a ledger marker, not delivery or an exactly-once parent effect.

WP-C1 is **not fully verified**: old-code/new-schema and new-code/old-schema compatibility and backup restoration have not been tested. WP-C2 lacks the private server-resolved admission/idempotency implementation and its concurrency tests. WP-C3 lacks the safe retry/reclaim path and idempotent parent delivery; §8.3 remains incomplete. WP-C4 lacks comprehensive statement-spy and redaction canary coverage. WP-C5 lacks the complete evidence pack and PR-head CI. No migration was applied to an operational database; do not use this as 3C exit evidence.

## Commands run locally (Node v22.22.3)

- `npm ci --ignore-scripts`: succeeded; npm reported one critical audit vulnerability, not investigated or fixed here.
- `npm run db:generate`: succeeded; generated `drizzle/20261202172455_superb_cannonball/`.
- `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/sdlc-async-schema.test.mjs`: 1/1 passed. It applies migrations to a scratch database, reruns migrations and checks unique task and event keys. This is not a rollback or old-code compatibility test.
- `npx tsc --noEmit`: passed.
- `npx eslint .`: passed.
- `npm test`: 287/287 passed.
- `npm run qa:delegation`: 14/14 passed.
- `npm run build`: passed with seven Turbopack dynamic-filesystem tracing warnings.

These are local results, not clean-checkout CI or Node 20 evidence. No CI run, staging, canary, release, deployment or production enablement was performed.

## Continued work — local results (Node v22.22.3)

- `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/sdlc-async-controls.test.mjs`: 8/8 including subtests passed. Tests cover exact flags, membership refusal, pause/fencing, late completion rejection, cancellation, deadline cleanup intent and transactional rollback on an event insertion failure. SQL logging observes both task updates and event inserts; it is not yet a comprehensive statement-spy proof.
- `node --conditions=react-server --import ./scripts/register-app-loader.mjs --test tests/sdlc-async-restart.test.mjs`: 1/1 passed. A separate process committed a claim and was killed with SIGKILL; the lease was then forced expired in the test. The unknown outcome dead-lettered; **safe reclaim/attempt+1 is not proved**. A subsequent independent-process race gave one claim winner and one no-op with one claim event.
- `npx tsc --noEmit`, `npx eslint .`, `npm test` (296/296), `npm run qa:delegation` (14/14), and `npm run build`: passed locally before adding the independent-process race subcase; the revised restart test was then rerun and passed. Build reported dynamic-filesystem tracing warnings. These are not CI results.

## §8.3 reconciliation matrix

| Case | Current evidence / gap |
| --- | --- |
| Restart reclaim | Real SIGKILL with simulated expiry proves unsafe-outcome dead-letter fencing only. Safe reclaim and attempt+1 remain unimplemented. |
| Two-runner CAS | Two independent processes raced one scratch-DB task; one claim winner, one no-op and one claim event (`sdlc-async-restart.test.mjs`). |
| Late terminal completion | Cancellation and pause fencing reject late completion in `sdlc-async-controls.test.mjs`; timeout-specific late completion still to test. |
| Parent resume once | Pending marker only; parent intent delivery/receipt and once-only effect not implemented. |
| Breaker pause | Test exercises pause, refusal, fencing, unsafe resume and foreground fixture; no 3E integration. |

Remaining exit evidence includes all five complete rows, admission/idempotency concurrency, timeout-specific late completion, full statement-spy/redaction coverage, backwards compatibility, clean-checkout Node 20/22 CI and final documentation. No staging, canary, production enablement or CI result is claimed. Previous 3B evidence remains frozen.
