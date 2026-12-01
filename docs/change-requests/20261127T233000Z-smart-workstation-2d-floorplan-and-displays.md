# Change Request: Smart Workstation 2D Floorplan and Display Rendering

Version: 20261127T233000Z
Status: approved by requester; implementation complete
Supersedes: none

## Request and acceptance criteria

The requester asked for a 2D floorplan at `/smart-workstation/floorplan` where every room item can be dragged and moved, and for large-TV HTML and Mermaid content to render more completely and fit the screen correctly.

- Add a top-down 2D view alongside the existing 3D editor, with direct pointer/touch dragging for every supported furniture and accessory item.
- Keep room moves account-scoped, room-bounded, and persisted through the existing employee preferences endpoint; keep 3D editing available.
- Expand safe display markup support for full HTML documents/fragments including head/body inline styles, semantic/table content, and passive inline SVG. Keep active content, event handlers, forms, frames, and network access blocked.
- Render strict Mermaid output as responsive SVG that preserves aspect ratio and fits the monitor/TV viewport, including the larger TV.
- Do not change employee authentication, `/office`, room schema, or Agent Swarm behavior.

## Design decision

Add a 2D/3D switch to the existing private editor. The 2D view maps world X/Z positions to a bounded room canvas and uses the same item selection/inspector and account-scoped PATCH persistence. Pointer deltas are converted to room meters and passed through the existing rotated-footprint clamp before saving.

Broaden the existing DOMParser allowlist rather than rendering arbitrary source HTML. Preserve passive rich markup and style blocks while removing active/embedded elements, event handlers, unsafe paint references, CSS URL/import references, and external image sources. Keep the empty iframe sandbox and restrictive CSP as independent layers. Normalize Mermaid's generated root SVG to a viewBox-aware, 100%-sized responsive viewport; retain `securityLevel: strict` and the lazy Mermaid import.

## Alternatives considered

- Replace the 3D editor with a 2D-only editor: rejected because it removes existing 3D inspection and display preview behavior.
- Allow raw HTML without sanitization and rely only on the iframe sandbox/CSP: rejected because defense in depth is required and unsafe markup need not be preserved to support the requested page layouts.
- Render Mermaid as an image or raster snapshot: rejected because it loses vector clarity and responsive scaling; responsive SVG preserves quality.

## Touch map and data

- `src/components/employee/SmartVirtualOfficeScene.tsx`: view switch, top-down draggable plan, wider safe display sanitizer, fitted Mermaid SVG.
- `src/lib/employee/workstation-preferences.ts`: pure bounded move helper for 2D drag.
- `tests/smart-workstation.test.mjs`: draggable item bounds coverage.
- `README.md`, `src/components/guide/GuideView.tsx`: user-facing behavior.
- No database/schema migration or new dependency.

## Risks and verification

- **Drag coordinates could escape or jump outside the room** → translate in meters, clamp by rotated footprints, and test all default item types.
- **Expanded HTML rendering could enable script/network execution** → active element/attribute stripping, restricted CSS and image sources, empty iframe sandbox, restrictive CSP.
- **Mermaid output could clip on large diagrams** → normalize SVG viewBox, dimensions, and `preserveAspectRatio`.

Verification passed: `npm run typecheck`, `npm run lint`, `npm test` (14/14), `npm run build`, and `git diff --check`. Production smoke returned 200 for `/api/health`, `/smart-workstation`, and `/smart-workstation/floorplan`; the anonymous floorplan response carried the server redirect back to `/smart-workstation`. Build retains eight existing Turbopack dynamic-filesystem tracing warnings. No authenticated browser walkthrough was performed, so the 2D drag UI and actual large-display rendering were not manually exercised in a browser.

## Follow-up request: item rotation and URL displays

The requester additionally asked that every item/furniture piece be rotatable using the rotation-slider pattern in `OfficeLayoutEditor.tsx`, and that monitors/TVs accept a URL instead of only pasted HTML.

- Added a 0–360° floor-facing slider for every selected room item, mapped to `rotationY`, alongside the existing X/Y/Z degree fields. It uses the same 15° slider steps as the office layout editor and saves through the same bounded transform persistence.
- Added per-display URL mode with absolute HTTP(S)-only validation, no embedded credentials, and a 2,048-character maximum. External pages load in a dedicated sandbox with scripts enabled only for URL mode; the iframe remains opaque-origin (no same-origin, forms, popups, downloads, or top-level navigation) and uses `no-referrer`. The destination may disallow framing or require authentication, which is called out in the editor.
- HTML and Mermaid modes retain their existing stronger no-script/rendering behavior; existing stored display data remains compatible.
- Added parser coverage for rotation persistence across all default furniture types and valid/invalid URL display content.

## Follow-up request: live 3D preview and matched yaw

The requester additionally asked for a live 3D preview alongside the 2D editor and corrected the remaining difference between top-down and 3D Y-axis rotations.

- Keep the same private room scene mounted while 2D editing is active, displaying it in a live preview panel beside the plan (full-screen 3D remains available). Apply active 2D drags and unsaved selected-item transform drafts directly to the corresponding Three.js furniture group for immediate visual feedback; committed changes continue through employee-scoped preferences.
- Correct the top-down plan's rotation sign conversion: Three.js positive Y yaw rotates local +X toward -Z, while CSS coordinates map +Z downward, so plan CSS uses the negative of the Three.js yaw. Add a regression test for the conversion.
- If WebGL is unavailable, keep the 2D editor usable and show the preview failure in its panel rather than blocking the editor.

Follow-up verification passed: `npm run typecheck`, `npm run lint`, `npm test` (16/16), `npm run build`, and `git diff --check`. Build retains eight existing Turbopack dynamic-filesystem tracing warnings. No authenticated browser walkthrough has been performed.
