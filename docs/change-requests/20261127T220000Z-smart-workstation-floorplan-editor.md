# Change Request: Smart Workstation 3D Floorplan Editor

Version: 20261127T220000Z
Status: approved by requester; implementation and automated verification complete
Supersedes: none

## Request and acceptance criteria

The requester wants each monitor/TV to store and render its own HTML or Mermaid content; every room item needs editable elevation and independent X/Y/Z rotation; and room editing should move to a dedicated `/smart-workstation/floorplan` page linked from `/smart-workstation`, analogous in purpose (not shared data) to `/floorplan`.

- Add an employee-session-guarded `/smart-workstation/floorplan` route and a visible navigation link from the workstation. Do not expose or reuse the staff `/floorplan` editor or its shared office layout.
- Add a selection inspector to edit each item's X/Y/Z position and X/Y/Z rotation (degrees), with bounded values and a reset action; retain add/move/delete behavior and allow safe placement in the room.
- Persist each monitor/TV's own `{ kind, content }` as part of that room item's account-scoped layout. Editing one display must not change another.
- Continue to render passive, sanitized HTML in a sandbox with restrictive CSP and strict Mermaid SVG; preserve the current no-scripts/no-external-network boundary.
- Preserve existing users' layouts by converting old quarter-turn `rotation` values to Y-axis degrees and copying the legacy shared display content into each existing monitor/TV during preference parsing; future saves use the new item-level form.
- Keep `/employee`, `/office`, shared presence, staff `/floorplan`, and Agent Swarm state unchanged.

## Proposed design

1. **Data shape:** extend each `SmartRoomItem` with `y`, `rotationX`, `rotationY`, `rotationZ` and optional per-display content. Validate all fields server-side, normalize legacy JSON, cap rotations to -180…180 degrees, elevation to 0…3 m, and positions to room bounds. Existing JSON columns are sufficient; no new migration is expected.
2. **Editor route:** add `/smart-workstation/floorplan` with the existing employee feature flag/session/forced-password-change checks. Add a nested-path self-guard allowance in `src/proxy.ts`; route-level session validation remains authoritative. Render a private 3D scene and a selected-item inspector with numeric transform controls, display-specific content controls, add/delete/move operations, save status, and a back-to-workstation link.
3. **Compatibility:** preferences parser detects the existing `rotation` + global `displayContent` format, converts to the new layout in memory, and returns per-monitor content. Add tests for legacy conversion, per-display independence, bounds, and malformed values.
4. **Display safety/performance:** retain the current HTML allowlist/CSP and empty iframe sandbox; dynamically load Mermaid only for Mermaid screens; limit total room displays.

## Alternatives considered

- Keep editing on `/smart-workstation` and add a small modal inspector: lower implementation cost, but does not provide the dedicated floorplan page requested; rejected.
- Reuse the staff `/floorplan` route or its office-layout data model: would couple a private employee room to shared staff-controlled geometry and auth; rejected.
- Store one global display-content field and add a selector: doesn't satisfy independent monitors; rejected.

## Risks and verification

- **Legacy preferences could lose placement/content** → parser conversion tests and read/write round-trip tests.
- **Nested route may inherit staff auth unexpectedly** → review `src/proxy.ts`, verify unauthenticated employee route redirects to `/smart-workstation` login, and confirm staff login is not accepted as a substitute for employee session.
- **Invalid 3D transforms may clip or destabilize render** → strict bounds, numeric field validation, and room clamp tests.
- **Cross-screen content leakage or XSS** → per-item content tests, sanitizer review, sandbox/CSP regression tests.

## Implementation and verification outcome

- Added the employee-session-guarded private editor route, a workstation navigation link, and bounded transform/display controls. The route uses employee room preferences and does not load staff `/floorplan` data.
- Room items now persist X/Y/Z, Euler rotation X/Y/Z, and optional per-display content. Legacy quarter-turns normalize to the equivalent −180°…180° range, and legacy shared content is copied to each existing screen; saves use the item-level format. No schema migration was needed.
- HTML fragments are sanitized against the existing tag/attribute allowlist before entering the empty-sandbox iframe with restrictive CSP; Mermaid remains strict and loaded only when needed.
- `npm run typecheck`, `npm run lint`, `npm test` (13/13), `npm run build`, and `git diff --check` passed. Build reports the same eight unrelated Turbopack dynamic-filesystem tracing warnings already present before this change.
- Scratch production-server smoke with `EMPLOYEE_VIEW_ENABLED=1`: `/api/health` returned 200, `/smart-workstation` rendered the sign-in gate, anonymous `/smart-workstation/floorplan` emitted a server redirect to `/smart-workstation`, and anonymous preferences PATCH returned 401. The build includes `/smart-workstation/floorplan` as a dynamic route.
- No authenticated browser walkthrough was performed; interaction-level verification remains a manual follow-up.

No changes to production persistence were made during verification.