# Change Request: Interactive Smart Room Furniture and Displays

Version: 20261127T210420Z
Status: implemented in #10; authenticated visual walkthrough pending.
Supersedes: none

## Problem and acceptance criteria

The requester wants `/smart-workstation` room furniture and accessories to be user-managed: click any room item to open a context menu with move/delete; add new items; move them by choosing a destination in the room. Large monitor/TV items must support user-provided HTML or Mermaid diagrams.

- All placed furniture/accessory items (desk, monitor/TV, chair, rug, plant, shelf, speakers, keyboard, mouse, desktop) are selectable, movable, deletable, and account-scoped; room shell, employee, orchestrator, and fairy avatars are not furniture.
- Users can add catalog items and place them by clicking the floor; item positions stay inside the room.
- The existing default room remains furnished; new TV/monitor screen content can be edited as HTML or Mermaid and is visible on its screen.
- Persist layout and display settings to the signed-in employee account through the existing authenticated preferences endpoint.
- HTML is passive, sandboxed, and network-restricted (no JavaScript, external fetches, or top-level navigation); Mermaid uses strict rendering and bounded input.
- No new package; Mermaid is already a dependency.

## Options considered

1. **Keep fixed scene geometry and add UI-only controls** — simplest but item selection, movement, and persistence would not match what the room renders; rejected.
2. **Persist a bounded room-item model and generate each item as a selectable Three.js group** — chosen. It keeps the current room/renderer, makes item lifecycle explicit, and allows account-scoped movement/deletion without storing arbitrary Three.js state.
3. **Add a second WebGL viewport for HTML/diagram content** — rejected as unnecessary GPU cost. Use CSS3D DOM planes aligned to the existing camera for screen content; Mermaid renders to SVG in strict mode.

## Data and security

Add nullable-safe JSON text columns for the account's room items and shared display content. Parse strictly on every read/write, cap item count and content size, allow only known furniture types, validate finite bounded coordinates and quarter-turn rotations, and normalize out-of-room positions. Keep the existing employee session gate and same-origin authenticated PATCH route. HTML is shown only in a sandboxed iframe with a restrictive CSP; scripts, network resources, forms, nested frames, and top-level navigation are unavailable. Do not treat a Mermaid diagram or furniture label as executable content.

## Main risks and detectors

- **Malformed or oversized saved state** → strict parser falls back to defaults on read and returns 400 on write; preference parser tests.
- **Interactive UI conflicts with orbit camera** → pointer hit-testing only opens menus for item clicks and placement uses a bounded floor plane; room smoke/build review.
- **Untrusted HTML/diagram content** → restrictive iframe sandbox/CSP and Mermaid `securityLevel: strict`; tests cover bounds/type and code review verifies sandbox restrictions.

## Verification plan

Run `npm run db:generate`, typecheck, lint, tests, build, scratch migration, and route smoke. Review that mutations are account-scoped and `/employee` remains on `OfficeScene`; confirm visual HTML/Mermaid screen rendering and context-menu interactions where browser tooling is available.

## Verification outcome

- `npm run db:generate`, typecheck, lint, all 12 tests, build, and scratch SQLite migration passed. The scratch migration includes `room_items_json` and `display_content_json`.
- Local smoke returned HTTP 200 for `/smart-workstation` and `/api/health`; an unauthenticated preferences PATCH returned 401.
- Code review confirms the preference endpoint remains employee-session-gated, room items/content are strictly bounded, HTML is sanitized and shown in an empty-sandbox iframe with restrictive CSP, and Mermaid uses strict mode.
- No authenticated browser walkthrough or screenshot-based visual verification was available; pointer/context-menu and CSS3D screen rendering remain unverified in an actual browser.