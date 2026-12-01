# Change Request: Independent Smart Workstation Virtual Office

Version: 20261127T072500Z
Status: implemented; automated verification passed (2026-11-27). Visual and authenticated walkthrough not run.
Supersedes: none
Related feature: `docs/change-requests/20261127T063912Z-cr-smart-workstation.md`

## Request and design

The requester asks that `/smart-workstation` no longer reuse the `/employee`/`/office` floor or share its location, while retaining the signed-in employee's existing RATIH orchestrator. Give the smart workstation its own private 3D room, initially a 5 m × 5 m room with a large desk, a voxel human employee, and three animated voxel-fairy swarm avatars. Let the employee customize room size, fairy display count, and room palette from account-scoped preferences.

## Boundaries

- `/smart-workstation` renders a dedicated scene component and never joins/publishes shared-floor presence; `/employee` and `/office` retain their existing shared-office behavior.
- The same employee session and RATIH orchestrator identity remain in use. The three default fairy avatars are **local visual representations**, not a claim that Agent Swarm is connected or that workers are executing. Real external runtime status remains separately displayed.
- Room settings are bounded, validated, employee-account-scoped, and do not contain secrets. Default dimensions are 5 m × 5 m, default fairy count is 3.
- Respect reduced-motion, dispose GPU resources on unmount, cap pixel ratio, and avoid loading another model asset or adding another renderer to the page.

## Verification

- Preference validation/default tests and department/presence isolation review.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, scratch migration.
- Automated verification completed: typecheck, lint, all 12 tests, production build, and a scratch SQLite migration passed. The migration added `room_size_meters`, `fairy_count`, and `room_theme`.
- Route smoke returned HTTP 200 for `/smart-workstation`, `/employee`, and `/api/health` on the available local dev server. The server port was already occupied, so this smoke used that existing listener.
- Code review confirms smart mode selects the private scene and skips shared-presence heartbeat/deletion; `/employee` still selects `OfficeScene`. An authenticated browser/network walkthrough and visual review were not run in this environment.
