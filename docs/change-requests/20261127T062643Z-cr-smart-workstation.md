# Change Request Plan: Smart Workstation

Version: 20261127T062643Z
Status: superseded by 20261127T062848Z-cr-smart-workstation.md
Supersedes: none

## Classification

- **Size:** L (the requested complete feature spans employee identity, 3D office experience, activity/notification sources, persistent preferences, model configuration, and an external multi-agent runtime).
- **Risk:** high (employee-authenticated surface, external AI providers, management-to-employee agent links, and potentially sensitive task/email content).
- **Domain:** `office/experience`, `identity`, `notifications`, `AI provider boundary`.
- **Likely paths:** `/smart-workstation` route and employee components/actions; employee projection and task/notification readers; preferences schema/migration if persistent; `OfficeScene`; README and `/guide`; deployment/config only if the swarm runtime is approved.
- **Flags/migrations:** employee view remains gated by `EMPLOYEE_VIEW_ENABLED`; persistent customizations and any runtime wiring need an explicit plan before schema/deployment changes.

## 1. Problem and acceptance criteria

Employees currently sign in at `/employee` and reach a task/chat-oriented 3D workstation. They need a management-oriented workstation at `/smart-workstation` with the same Workspace ID, Employee ID and Password sign-in, a 3D office with activity monitors, prioritized urgent email and management notices, user-customizable notices, and a bot orchestrator that can coordinate with more than two configurable swarm agents. A management bot should discover/connect only to employee orchestrators in its department.

Acceptance criteria for the complete request:

1. `/smart-workstation` uses the existing employee identity/session and password rules; no second password store or weaker auth path is introduced. Disabled employee view fails closed. First-login password change remains mandatory.
2. The authenticated page reuses the office scene and shows task/activity, urgent email and management-notification surfaces with source and freshness labels. It never presents sample/demo items as live data.
3. Users can configure visibility/priority of management notifications. Preferences are scoped to the authenticated employee and are validated server-side.
4. A user can configure at least three swarm worker agents (more than two) with per-agent model selection. Provider credentials stay server-side and are never returned to the browser or persisted as plaintext.
5. The management orchestrator can discover/connect only to employee orchestrators in its own department, with an auditable, revocable connection lifecycle. No autonomous write to external systems is added; existing approval gates remain authoritative.
6. Monitoring panels remain usable at desktop and mobile sizes, and the scene meets a documented performance budget without a second 3D scene or unbounded transparency/particle work.
7. README and `/guide` distinguish implemented sources/runtime from unavailable integrations. Automated checks cover employee-session boundaries, department isolation, preferences, and maximum agent count; manual smoke covers desktop/mobile and disabled-feature behavior.

## 2. Non-goals and scope boundary

- No Jira connection will be claimed unless an authenticated Jira source/tool is explicitly implemented and approved; the first delivery may use RATIH's existing task/activity records, with clear source labels.
- RATIH currently provides outbound email notifications, not an assumed inbound employee mailbox. Urgent email cannot be populated with fictitious records; a real mail source and its credentials/authorization must be approved and specified.
- No user-supplied API secrets are sent to client code, stored in browser storage, or written to RATIH's SQLite database.
- No agent may approve its own write, bypass the existing controlled-tool harness, or send messages to other departments.
- The external `desplega-ai/agent-swarm` repository will not be embedded as an npm dependency or spawned in the Next.js request process without an explicit compatibility/security review. It is a substantial standalone agentic operating system, not yet established here as a drop-in library.

## 3. Options considered

### A. Build UI and pretend integrations are live

Fastest; mostly visual. **Gives up** data provenance, safe credential handling, real coordination and user trust. Rejected.

### B. One monolithic Next.js feature with new direct Jira/email/provider clients and an embedded swarm dependency

Potentially one deployable. **Gives up** process isolation, clear ownership of provider secrets, independent runtime/resource limits, and a bounded failure domain; the external project may be a standalone deployment rather than an embeddable package. Rejected absent evidence it is a supported library.

### C. Staged feature with a secure workstation first, then explicit source/runtime adapters (recommended)

Reuse employee auth and 3D office; make RATIH-owned task/notification panels truthful, build custom notification preferences, then integrate email and agent-swarm behind separately reviewed server-side adapters. **Gives up** claiming the full cross-system experience in one release; live Jira/email and swarm coordination are not enabled until their source, runtime, and authorization contracts are approved. Chosen for reversible rollout and honest source provenance.

## 4. Proposed implementation sequence

1. **Workstation UI and identity (first approved slice):** add `/smart-workstation`; share the current employee sign-in action/session, with a validated return mode so successful sign-in and forced password change return to the intended workstation. The URL employee ID must still match the server-resolved session. Reuse `OfficeScene`; add a responsive dashboard presentation with explicit live/source/empty states. No fake email or swarm data.
2. **First-party data and preferences:** use existing task/activity and management notification records where employee/department authorization can be proven. Add employee-scoped validated preferences only if an existing setting store cannot safely hold them. Urgent email is an explicit unavailable state until a source is approved. No external Jira claims.
3. **Swarm architecture spike, separate approval:** inspect and pin a supported agent-swarm release/commit; choose isolated service vs supported SDK; define API auth, worker lifecycle, model credential references, resource limits, audit records, same-department discovery, revocation, and a human approval boundary. Do not execute this slice until its plan and security review are approved.
4. **Email/Jira adapters, separate approval:** choose source and permissions; enforce server-side authorization, timeouts, rate limits, data minimization, provenance and safe rendering. An unavailable connector must fail closed and not expose stale data as current.

The requested `>2` agent setup and manager-to-department orchestration are complete only after step 3, not by adding a decorative control to step 1.

## 5. Security and data changes

- Preserve the existing employee principal, scrypt verification, login throttling, employee session cookie, forced password update, and `EMPLOYEE_VIEW_ENABLED` gate. Reuse code paths rather than minting another auth scheme.
- A return-target parameter is a closed enum (employee workstation vs smart workstation), never a client-provided arbitrary redirect URL; tests must cover login, password-change, logout, disabled view, wrong employee ID, and tampered target.
- Any employee/department data lookup must be resolved from the server session, not query/body identity. Department matches are normalized and fail closed when missing/ambiguous.
- Model/API secrets remain in the existing server-side key boundary. The browser receives non-secret model/provider labels only.
- No persistence schema is approved yet. If preferences or orchestration relationships require tables, generate an additive Drizzle migration; do not hand-write migration SQL. Connection records require lifecycle/audit semantics and revocation.
- No new external write route or dependency is included in the first slice. New dependency, service, environment variable, or network egress requires human sign-off and `.env.example`/deployment updates.

## 6. Art direction and performance budget

- Art direction: a calm, high-contrast operations room; retain the existing office's visual language. Use HTML/CSS monitor surfaces composited over the reused 3D scene instead of duplicating monitor geometry or adding another renderer. Each panel has source, timestamp/freshness, empty/error state, and readable urgency hierarchy.
- Geometry: no new hero mesh or texture asset in the first slice; existing office/agent assets and layout are reused. If custom 3D assets are later approved, each hero mesh must ship LOD0–LOD3; texture/draw-call budgets are to be documented before production.
- Rendering: one existing Three.js canvas/context only; no post-processing pass, real-time shadows, or new particle effects. Target no more than **+5% draw calls** over the existing employee scene and **0 additional full-screen transparent 3D layers**. Verify with a representative scene capture/profile before release.
- UI: CSS overlays should avoid large blurred backdrops over the full viewport; keep pointer interaction, keyboard controls and reduced-motion behavior intact. No status depends on color alone.
- Data: bounded visible activity (initial cap 20); no high-frequency polling beyond existing employee presence behavior. Prefer existing server reads/cache policy; define freshness per source.

## 7. Risk register and detectors

| Failure mode | Detector / evidence | Mitigation |
| --- | --- | --- |
| Return-mode handling redirects an employee into a staff route or bypasses forced password change | Auth-action tests for tampered mode, inactive employee, wrong employee ID, disabled flag and must-change path | Closed target enum; session-derived redirect; reuse existing employee action and session guard |
| Manager orchestrator sees another department's employees or tool output | Authorization unit tests for missing, changed and mismatched department; audit connection events | Resolve department server-side; fail closed; revocable scoped connection; no cross-department fallback |
| Stale/fabricated email or task items are shown as urgent | Component/API contract tests for empty, stale and failed source states; source labels in smoke test | No sample data in live panel; source-specific freshness/error status; external mail/Jira deferred until approved |
| Three.js/HUD increases GPU cost or harms mobile usability | Compare existing vs new draw calls/frame time at 1080p and representative mobile viewport; manual touch/keyboard smoke | Reuse one canvas, cap panel count, avoid 3D screen geometry and transparent effects; responsive HTML panels |
| Swarm/provider outage leaks secrets or causes uncontrolled retry/work | Adapter contract tests, timeout/retry cap, redacted logs and server-side secret scan | Isolated adapter, bounded concurrency/timeouts, server-held credentials, no automatic external writes |

## 8. Touch map

Expected first-slice files: `src/app/smart-workstation/page.tsx`; a smart-workstation gate/presentation component under `src/components/employee/`; narrowly shared employee auth/action/password redirect logic; possibly an employee-scoped read projection; `/guide`, `README.md`, tests. A preference migration, new APIs, service/deployment files and external integrations are conditional and require an amended plan. Sensitive auth paths will receive mandatory human security review.

## 9. Verification plan

Run from clean dependency install where available:

```bash
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npm run build
```

Domain tests: employee action return-target allowlist and forced password change; server session/employee ID matching; employee feature flag closed behavior; department boundary denial; source empty/stale/error states; preference validation and account scoping; swarm agent count ≥3 only when the separately approved runtime slice exists. Manual smoke: sign in with Workspace ID + Employee ID + Password at both employee entry points; verify password-change round trip, sign-out and disabled feature; view office at desktop/mobile and check keyboard/touch controls. Profile draw calls against the employee workstation baseline before release.

## 10. Rollback

Keep the existing `/employee` route and workstation behavior intact. Remove/disable only `/smart-workstation` presentation in a follow-up revert if it regresses; do not change employee session semantics or delete additive settings. Any service/runtime adapter has its own disabled-by-default flag and independent rollback. No migrations are to be created before the preferences/runtime scope is approved.

## Approval gate

This is an L/high-risk plan. Stage 3 implementation is paused pending explicit human approval of the scope and the first-slice boundary. Approval of the first slice does **not** approve the agent-swarm service, Jira, inbound email, new provider credentials, migrations or external writes; those need their own plan/security approval.
