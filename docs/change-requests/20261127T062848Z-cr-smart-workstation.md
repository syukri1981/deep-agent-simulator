# Change Request Plan: Smart Workstation — Full Integration Design

Version: 20261127T062848Z
Status: superseded by 20261127T063912Z-cr-smart-workstation.md
Supersedes: 20261127T062643Z-cr-smart-workstation.md

## Classification

- **Size:** L (employee UI/auth + persistent preferences + department-scoped orchestration + multiple external data sources).
- **Risk:** high (employee identity, email/task content, external AI-provider credentials, management-to-employee agent access and outbound tool actions).
- **Domains:** `office/experience`, `identity`, `notifications`, `AI provider boundary`, `tool-harness` (only if future action execution is approved).
- **Likely touch map:** new `/smart-workstation` route/components; existing employee sign-in/password-change flow and projection; employee-scoped notification/task readers; settings or new preferences table/migration; new server-only Agent Swarm adapter/API; connection mapping and audit events; tests; README and `/guide`; deployment documentation/compose changes if RATIH operates a swarm service.
- **Gate:** This plan does not authorize implementation yet. The architecture below is a recommendation; email/Jira source and swarm deployment choices require requester confirmation, followed by explicit plan approval and mandatory human security review.

## 1. Problem and complete acceptance criteria

Provide an employee `/smart-workstation` with the exact `/employee` Workspace ID + Employee ID + Password credentials; an immersive 3D office; live activity monitors; urgent email and management notifications; employee-customizable management notices; an orchestrator bot; more than two additional agents, each able to use different AI models; and a management bot that connects automatically to all employee orchestrators in its department, without cross-department visibility.

The complete feature is done only when:

1. The new route reuses the employee principal, session cookie, throttling, disabled-feature gate and forced first-password-change rules. It does not create a second password store. Wrong/tampered return targets cannot reach staff pages.
2. The 3D office uses the existing Three.js renderer with a monitor-rich workspace view. Activity panels show source, timestamp/freshness, and a real empty/error state. Sample data is never labelled live.
3. Activity comes from the agreed task source (RATIH records, Jira or both). Email comes from an explicitly selected, authorized inbound source. Existing outbound SMTP delivery is not treated as an inbox.
4. Employees can customize which notification classes appear and their urgency/visibility, with preferences scoped to the signed-in employee and validated by the server.
5. The swarm has one orchestrator and at least three configured workers (satisfies “more than two”), with independently selected model/harness configurations. Provider/API credentials stay in the swarm's server-side secret store or deployment environment; RATIH/browser storage never receives them.
6. RATIH agent-to-swarm identity mapping is server-controlled. A management bot can enumerate/invoke only mapped employee orchestrators in the same normalized department. Missing/ambiguous department, unmapped agent, inactive employee, or unavailable service fails closed.
7. Connection, task dispatch, status and revocation have bounded timeouts/concurrency, redacted logs and auditable records. No new external write capability bypasses the existing human approval harness.
8. Desktop and mobile UX is accessible and profile-verified against the documented GPU budget. README, `/guide`, configuration/deployment docs and rollback procedure match the shipped system.

## 2. Repository facts and external runtime findings

- RATIH already has a separate employee principal (`employee_accounts`/`employee_sessions`), a shared sign-in action with throttling and forced password update, a 3D `OfficeScene`, employee-linked bot, department fields, task/project records, per-bot RATIH notifications, and a server-only AI provider/key-slot boundary.
- RATIH email support currently sends notifications/approval links through SMTP; it is not an inbound employee email mailbox. RATIH does not currently have a Jira connector/MCP source.
- `desplega-ai/agent-swarm` describes itself as a self-hosted AI company operating system, with a lead/worker model, workers in isolated Docker containers, model/harness choice, and integrations including Jira and AgentMail. Its upstream README's reference Compose deployment has a larger independent operational footprint (README states a planning minimum of 4 vCPU, 8 GB RAM and 40 GB free disk).
- The published `@desplega.ai/agent-swarm-sdk` README documents task send/get/wait/run and agent listing. It does not document provisioning worker agents or configuring providers. Therefore the SDK alone cannot satisfy in-app worker/model provisioning. We must either use Agent Swarm's own setup/dashboard as the provisioning surface or verify a supported management API before promising that RATIH itself configures agents.
- Upstream source references reviewed: [Agent Swarm README](https://github.com/desplega-ai/agent-swarm/blob/main/README.md), [Agent Swarm SDK README](https://github.com/desplega-ai/agent-swarm/blob/main/packages/agent-swarm-sdk/README.md). Pin and review a specific upstream release/commit before implementation; `main` is fast-moving.

## 3. Recommended architecture (subject to user decisions)

### 3.1 RATIH employee experience

- Add a separate `/smart-workstation` login/presentation entry, reusing the same employee action and session. Use a closed return destination enum (`employee` or `smart-workstation`), not an arbitrary redirect URL. Preserve the must-change-password gate and return to the originally chosen view afterward.
- Render `OfficeScene` once. Compose HTML/CSS monitor panels as lightweight overlays rather than creating a second WebGL context or modeling a wall of high-poly displays.
- Use server-side projections to read RATIH tasks and per-bot management notices. Customization is employee-scoped and server-validated. Email/Jira panels remain visibly disconnected until the selected source is configured and verified; do not fill them with demo content.

### 3.2 Agent Swarm boundary

- Recommended: operate Agent Swarm as a **separate, private-network self-hosted service**, not an embedded Next.js dependency/process. Use a server-only RATIH adapter to call its documented API; never call the service directly from browser code.
- Configure the swarm's lead, ≥3 workers, harness/model providers and provider credentials in the upstream supported setup/dashboard unless a pinned, documented management API is verified. RATIH should offer mapping/status/task surfaces only for capabilities supported by that API. Do not present read-only agent listing as worker provisioning.
- Keep API key in a deployment secret (minimum length/rotation documented); do not save it in SQLite. Restrict service network exposure; validate configured URL; cap request/response bytes, task duration, retries and parallel requests; redact request/response bodies and secrets. Avoid synchronous long-polling in user-facing server actions—use bounded async task submission/status refresh or background processing after design review.
- Add a RATIH mapping from a RATIH agent/employee to an external swarm agent ID, controlled by an authorized operator. Resolve identity and department server-side for every operation. The caller cannot submit an arbitrary external agent ID or department.
- Automatically scope a manager's candidate orchestrators to active employee accounts whose department matches the manager's department, plus an active explicit RATIH↔swarm mapping. No global swarm API response is returned to a browser. Department changes, deactivation, unmapped IDs and revocation must remove access immediately.
- Preserve RATIH's human approval rule: swarm outputs are advisory and auditable. Any action that mutates RATIH/external systems must flow through the existing one-shot approval harness; no swarm key becomes an approval credential.

### 3.3 Model/API keys

- RATIH models use its existing server-side `aiModels` key-slot/environment boundary. Agent Swarm worker providers are managed by Agent Swarm's own secret/configuration boundary. Different worker agents may select different supported models/harnesses, but RATIH only displays non-secret labels and connection state.
- Do not copy RATIH API key values into Agent Swarm or vice versa. If separate provider credentials/slots are required in both processes, document each deployment secret and rotation owner. Never add secrets to employee preferences, browser local storage, DB rows, logs or AI body capture.

### 3.4 Email and Jira source adapters

- Urgent email requires an inbound source choice and explicit mailbox/department access rules. Existing SMTP is outbound-only. Agent Swarm lists AgentMail integration, but its SDK README does not document an inbox-reading method; verify upstream API/webhook contract and retention before selecting it. Alternative sources (Microsoft Graph/Google Gmail/IMAP) require a separate connector plan, OAuth/scopes and secret handling. Show minimal metadata and link-out; do not expose whole message bodies to every employee by default.
- Jira can be sourced via Agent Swarm's supported Jira integration or a separately approved Jira MCP adapter. Define project allowlists, read-only scope, issue fields, update cadence and identity mapping. Default to read-only; no task creation/update from this dashboard in the initial release.
- RATIH task and notification records remain available as the first-party baseline, clearly labelled. Each external adapter is optional, isolated and fail-closed.

## 4. Options and trade-offs

### A. Use Agent Swarm as separate self-hosted control plane (recommended)

Use the upstream deployment for worker isolation/provider configuration; RATIH integrates through a server-side adapter and maps RATIH bots to swarm agents. **Gives up** one-process simplicity and requires independent deployment, capacity, API-key rotation, health monitoring and version pinning. Best fit with upstream's documented product/deployment model.

### B. Embed Agent Swarm or fork its runtime inside RATIH

One product surface and potentially tighter mapping. **Gives up** release isolation, supported upgrade path, resource containment and clear licensing/operational ownership; SDK does not document worker provisioning, so this may become a maintained fork. Not recommended without upstream confirmation and a separate architecture/security review.

### C. Build RATIH-native worker configuration and delegate via SDK

Reuse RATIH provider model catalog and call the SDK. **Gives up** isolation and full Agent Swarm capabilities; published SDK task methods do not document creating workers/provider configuration. It may be a future RATIH-native swarm, but does not currently satisfy the requested external swarm.

## 5. Open decisions required before plan approval

1. **Swarm hosting/operator:** approve a separate self-hosted Agent Swarm deployment (and its resource/upgrade/API-key ownership), or require RATIH-only deployment? Separate service is recommended.
2. **Urgent email source:** choose AgentMail (only after upstream inbox API/retention verification), Microsoft Graph, Google Gmail, another named provider, or defer email until source approval. Name who owns mailbox authorization; do not send credentials in chat.
3. **Jira source:** use Agent Swarm's Jira integration, a separate Jira MCP connector, RATIH first-party tasks only, or defer Jira. Define whether read-only is acceptable; recommendation is read-only.
4. **Provisioning boundary:** accept Agent Swarm's own dashboard/setup for configuring ≥3 workers and models, with RATIH providing only mapped controls/status, or require all provisioning inside RATIH. The latter needs a verified supported upstream management API or an explicit fork decision.
5. **Orchestrator authority:** confirm the manager bot may dispatch advisory tasks to same-department employee orchestrators only. Default proposed policy: read-only/advisory and human review for all mutations; no autonomous sending/email/issue updates.

No secrets or tokens are requested in these decisions. Production endpoint URLs and credentials should be configured later through the approved deployment secret channel, never chat.

## 6. Security, schema and audit design

- Keep the employee principal wholly separate from staff authentication. Share existing server action/session and feature flag; do not add staff grants to employees.
- Return path is a closed enum. Session is re-read server-side at every page/API/action; employee ID, account status and `mustChangePassword` are checked on every relevant request.
- Employee/department access is derived server-side from the live account and manager bot records. Normalize department identifiers; fail closed for empty values; never trust client-provided department, employee ID or swarm agent ID.
- Proposed additive persistence (only after approved design): employee notification preferences; RATIH-agent ↔ Agent-Swarm agent mapping; append-only orchestration events (actor, target IDs, action, timestamps, bounded outcome category, no prompt/secret body). External service key stays in environment/secret management. No decision yet whether separate department mapping is needed; current RATIH `agents.department` and `employee_accounts.department` must be reconciled.
- Proposed external service boundary: private base URL in env, API key in secret manager/env, fixed HTTPS/private-network allowlist, HTTPS certificate verification, bounded timeout/body size/concurrency, retries only for safe/idempotent requests, redacted logs, health checks and no client-side proxy bypass.
- Threat model includes prompt injection from email/Jira/task text and swarm worker outputs. Treat all external content as untrusted data; do not execute instructions or route write tools without independent policy and a human decision.
- Mandatory human security review applies to auth actions/session handling, API routes, environment/deployment, dependency additions and schema changes.

## 7. Art and performance budget

- Visual language: high-signal operations floor, calm neutrals with semantic urgency accents, clear source and freshness chips; no unlabelled live-looking placeholders.
- Reuse current office and one Three.js renderer/canvas. CSS/HTML monitors overlay the scene; no duplicate renderer, full-screen post-processing, new real-time shadows or new particle system.
- First release adds no custom 3D hero asset. If a later custom hero mesh is approved: document poly/texture/draw-call budgets before production and provide LOD0–LOD3. Keep texture asset additions out of the first slice.
- GPU target: ≤5% increase in draw calls versus current employee workstation and zero additional full-screen transparent 3D layers. Profile representative 1080p and mobile devices; record baseline and result before merge. Use bounded panel/activity lists (initial visible cap 20), no per-frame React updates, and no polling faster than 5 seconds for external status unless a measured need and server budget are approved. Honor reduced motion and preserve keyboard/touch movement controls.
- Responsive hierarchy: on narrow screens collapse monitors into a capped tab/stack UI while retaining an accessible route to the 3D view; avoid persistent overlays blocking office navigation.

## 8. Risk register and detectors

| Failure | Detector | Control |
| --- | --- | --- |
| Employee return target bypasses password change or becomes open redirect | Auth tests for mode tampering, wrong employee, inactive account, must-change and flag-off | Closed enum; session-derived redirects; reuse employee auth |
| Cross-department data/dispatch due stale mapping or untrusted target ID | Authorization tests for changed department, empty department, deactivation, mapping removal and arbitrary IDs | Re-read relationships per request; server-only target resolution; fail closed; revoke immediately |
| Swarm API key or provider credentials leak through browser/log/error | Secret scan, response schema tests, redacted failure tests | Secret-only server adapter; env/secret store; no DB/client value; bounded/redacted logs |
| Email/Jira content prompt-injects agents or exposes unrelated records | Adversarial fixture tests and access-scope tests | Treat external text as untrusted; allowlist sources/fields; read-only; independent approval for mutation |
| External service unavailable or long tasks tie up Next.js resources | Timeout/concurrency tests, health/error telemetry, load smoke | Separate service; bounded async dispatch/status; circuit-breaker/backoff; no unbounded polling |
| Office overlays/agent screens exceed mobile GPU or hurt navigation | Draw-call/frame-time comparison, narrow viewport and touch smoke | Single canvas, HTML overlays, capped rows, avoid transparency and extra effects |
| Upstream API changes or tool cannot provision workers | Contract test pinned to release, upgrade review | Pin version/commit, schema test, maintain adapter boundary; do not imply unsupported provisioning |
| New orchestration silently bypasses human write approvals | Harness security test + audit trail review | Advisory-only default; all writes through existing approval harness |

## 9. Implementation/verification plan after decisions

1. Freeze the architecture and update this plan with selected email/Jira/deployment/provisioning assumptions; obtain explicit human approval for L scope.
2. Pin Agent Swarm release/commit and verify its API/docs, license, supported management endpoints, auth, retention, and integration behavior. Decide whether integration contract tests can run against a local disposable deployment.
3. Implement employee entry/presentation and first-party dashboard using existing projection; security tests for auth and department scope.
4. Implement employee preferences and additive mapping/audit schema only after contracts are approved; generate migrations via `npm run db:generate`.
5. Implement server-only Agent Swarm adapter and source adapters behind disabled-by-default capability flags. Add bounded timeouts/concurrency and error handling. Keep all external mutation paths absent or harness-gated.
6. Add truthful setup/connection/empty/stale/offline states, operational docs, `/guide` and README.
7. Clean verification: `npm ci --ignore-scripts`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, migration smoke against a scratch database, auth/authorization integration tests, boot health smoke, mobile/desktop manual walkthrough, and GPU profile against employee workstation baseline.
8. Human security review, CI/PR review and staged deployment. Swarm service and optional external sources remain off until an operator configures and verifies them.

## 10. Rollback

- Preserve `/employee` and its existing behavior; `/smart-workstation` can be disabled independently.
- New source adapters and Agent Swarm calls default off and can be disabled without disabling employee sign-in.
- Mapping/preference tables are additive; rollback is code-first with data retained until a later approved cleanup CR. Do not delete external swarm agents or email data as an automatic rollback action.
- Service deployment rollback is managed independently from RATIH, using the pinned prior image/config; retain audit events and do not include secrets or prompt bodies in incident notes.

## Approval gate

This is an L/high-risk feature. Await the five product/operations decisions in §5, then publish a revised, fully scoped plan and request explicit human approval. No implementation, new dependency, database migration, secret, service, external connection, or deployment change is approved by this draft.
