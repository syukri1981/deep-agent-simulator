# CR-3C execution evidence — partial work in progress

Plan: `docs/change-requests/20261202T170752Z-cr-phase3-cr-3c-async-execution-plan.md`.

## Human decisions

The owner instructed “Approved. This is for POC only, so I will go with any recommendation for the open questions. Proceed with executing Phase 3C, async execution plan.” The owner subsequently stated: “I've completed the review and authorize the proposed changes. Proceed with the execution of Phase 3C.” This records the owner's plan approval, acceptance of the recommended choices and assertion of completed security review; it is not a separate review report or production authorization. The owner-assumed role seats are documented in the phase governance plan §12.11.

## Current scope and limitations

Only an initial additive schema, generated migration and scratch schema test are present. WP-C1 is **not fully verified**: old-code/new-schema and new-code/old-schema compatibility and backup restoration have not been tested. The schema is preliminary until the runner and parent-resumption design are implemented and reviewed; no migration has been applied to an operational database. WP-C2–C5 are incomplete: there is no async flag, admission, claim, runner, sweeper, pause, resume, parent receipt, failure telemetry, QA harness or production integration. No task can be launched or reconciled by this change. Do not infer restart safety or use this as exit evidence.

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

## §8.3 reconciliation matrix

| Case | Result |
| --- | --- |
| Restart reclaim / real SIGKILL | Not implemented or run. |
| Two-runner CAS | Not implemented or run. |
| Late terminal completion | Not implemented or run. |
| Parent resume once | Not implemented or run. |
| Breaker pause | Not implemented or run. |

Remaining exit evidence includes all five rows, concurrency/idempotency, cancellation/timeout/cleanup, atomic state/event statement-spy and redaction tests, backwards compatibility, complete documentation and clean-checkout Node 20/22 CI. Previous 3B evidence remains frozen.
