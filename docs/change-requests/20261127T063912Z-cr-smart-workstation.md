# Change Request Plan: Smart Workstation — RATIH-Controlled Integrations

Version: 20261127T063912Z
Status: approved — workstation, preferences and guarded Agent Swarm controls implemented; Gmail/Jira adapters and isolated-runtime contract smoke remain pending (approved 2026-11-27)
Supersedes: 20261127T062848Z-cr-smart-workstation.md

## Classification

- **Size:** L. **Risk:** high. **Domains:** `office/experience`, `identity`, `notifications`, `AI provider boundary`, `tool-harness` (approval boundary only).
- **Scope:** employee entry/auth reuse; 3D office dashboard; employee preferences; Jira MCP and Gmail read-only adapters; RATIH-controlled Agent Swarm configuration/orchestration UI; department mapping; persistence/audit; Compose/deployment; README and `/guide`.
- **Mandatory human security review:** auth/session actions, API routes, `src/db/schema.ts`, dependency additions, environment/deployment config, secret handling and tool boundaries.
- **Approval:** requester approved this plan on 2026-11-27. This change does not provision Agent Swarm workers; it links only existing agents. API paths and payloads are contract-tested against pinned upstream source, but a live runtime smoke and operational read-only-policy verification remain release gates.

## 1. Confirmed requester decisions

- **Agent Swarm:** configure/control it from the RATIH experience, not require employees to use its dashboard.
- **Urgent email:** Google Gmail is the intended production source; use Mailpit for developer/local test mail only.
- **Jira:** use a separate Jira MCP connector, with its own read-only scoped contract.
- **Orchestration authority:** advisory task dispatch to same-department orchestrators; any RATIH or external-system mutation remains behind an existing human approval gate.
- **No credentials or tokens were provided or requested.** They must be configured later through the approved secret/deployment channel.

## 2. Repository and upstream facts

- RATIH has a distinct employee principal/session, Workspace ID + Employee ID + Password sign-in, throttling, forced first password change, and an `EMPLOYEE_VIEW_ENABLED` fail-closed gate. Employee accounts are 1:1 with RATIH bots and carry a department string. The existing `OfficeScene` supplies the reusable Three.js office.
- RATIH already stores per-bot management notifications, projects/tasks and a server-only model catalogue with OpenAI, Anthropic, Google and OpenCode providers. It currently sends mail through SMTP; it has no inbound Gmail or Jira connector.
- `compose.yaml` already has a development-only Mailpit profile. Its comments define Mailpit as an SMTP sink for local approval-mail testing; it is not an employee mailbox or production Gmail replacement.
- Upstream Agent Swarm is a self-hosted company/agent operating system with an HTTP API, Docker-isolated worker containers, provider/harness configuration and Jira/AgentMail integrations. The upstream README states a planning minimum of 4 vCPU, 8 GB RAM and 40 GB free disk for its reference deployment.
- The adapter contract is pinned to Agent Swarm commit `6b811660cdc98272a75040e6116685d547effcdc`. At that revision, `GET /api/agents?limit=100` returns `{agents}`; `Agent.role` is free-form job metadata while `Agent.isLead` discriminates lead from worker. `PATCH /api/agents/{id}/runtime` accepts `harness_provider`, `model`, and `allow_custom_model`. `POST /api/tasks` returns an `AgentTask` with `id`; when `agentId` is supplied it requires `routingReason`, so RATIH sends `human_pinned` and `source: api`. The SDK/API does not provision or safely start/stop worker containers; worker creation remains outside RATIH.
- The task route creates dispatch-eligible work; upstream `draft` refers to a temporary upload state, not an approval gate. Accordingly, RATIH disables dispatch by default. `AGENT_SWARM_ADVISORY_DISPATCH_ENABLED=1` is an operator attestation to enable dispatch only after verifying that the isolated runtime enforces a read-only worker policy; it is not itself a security control. No live runtime is currently configured or smoke-tested.
- Pinned source references: [agents.ts at 6b81166](https://github.com/desplega-ai/agent-swarm/blob/6b811660cdc98272a75040e6116685d547effcdc/src/http/agents.ts), [tasks.ts at 6b81166](https://github.com/desplega-ai/agent-swarm/blob/6b811660cdc98272a75040e6116685d547effcdc/src/http/tasks.ts), [SDK OpenAPI types at 6b81166](https://github.com/desplega-ai/agent-swarm/blob/6b811660cdc98272a75040e6116685d547effcdc/packages/agent-swarm-sdk/src/openapi.gen.ts).

## 3. Proposed architecture

### 3.1 RATIH-owned UI and integration boundary

- `/smart-workstation` is a new employee-facing entry and dashboard. It reuses the existing employee principal/session/password store and login verification, adds only a closed return-destination enum, and preserves the forced password-change flow. Every protected request re-reads and validates the session; no arbitrary redirect target is accepted.
- RATIH provides the operator/employee-facing swarm configuration and orchestration UX. External worker execution stays isolated in the Agent Swarm runtime. “Inside RATIH” means the RATIH UI and server adapter own the workflow; it does not mean running Docker worker processes inside the Next.js process.
- Add Agent Swarm as a separately isolated service/runtime in the RATIH deployment only if safe process/container isolation is demonstrated. RATIH's existing hardened app container has no Docker socket. Never mount the host Docker socket into the RATIH app. If the swarm requires Docker access, use a dedicated worker host/daemon or upstream-supported isolated runtime. The operator should be able to run RATIH without starting the swarm profile; the runtime remains disabled by default.
- The RATIH server-only adapter owns the Agent Swarm URL/key, validates URL and response schemas, caps bodies/timeouts/concurrency, redacts logs, and exposes only RATIH-authorized operations. Browser code never reaches the external swarm API directly.
- RATIH user surface should configure at least one lead/orchestrator plus **three or more** workers, each selecting a supported model/harness and a distinct model ID before dispatch is enabled. Before implementing worker creation, verify upstream API supports creating/starting/stopping/configuring workers safely. If only worker self-registration is supported, define how worker containers are provisioned without exposing admin credentials; do not fake a “create worker” control. If upstream lacks a supported safe API, stop and request approval for an alternate supported architecture rather than forking silently.
- Map existing RATIH manager/employee bots to external Agent Swarm agent IDs via server-controlled records. The manager bot's allowed targets are derived from active employee accounts with a normalized matching department and a valid mapping. All lookups/dispatch targets are resolved server-side; client-supplied department/agent IDs are ignored. Department missing, mismatch, deactivation or revoked mapping fails closed.
- A manager may dispatch a bounded task only to a mapped same-department worker, after an operator enables the dispatch flag following independent verification of the runtime's read-only policy. RATIH records only the returned external task ID and acceptance status, not the task body or worker output. Dispatch stays off by default; no RATIH-controlled worker result polling or writes are implemented. A global swarm API key is never treated as authorization/approval.

### 3.2 Different model APIs

- The UI shows a non-secret provider/model/harness choice per swarm agent, according to the pinned Agent Swarm's supported API. Worker model credentials remain in the Agent Swarm deployment's server-side secrets/configuration, never in SQLite, employee preferences, browser storage, logs or task payloads.
- RATIH's current `aiModels` and environment key slots remain the source for RATIH-owned bot conversations only. Do not copy key values between RATIH and the swarm runtime. Reuse only non-secret model labels/IDs when provider semantics are demonstrably compatible.
- Configuration changes require operator-level authorization, validation against supported model/harness choices, and an audit event. Employees may not change provider credentials or global runtime configuration.

### 3.3 Google Gmail and Mailpit

- Production urgent mail is read-only Google Gmail data for explicitly authorized mailbox(es). Implement a server-side OAuth/API adapter with the minimum Gmail scopes needed for message metadata and urgency classification. The exact OAuth app/consent owner, delegated vs per-user access, mailbox allowlist, token storage/rotation and retention must be approved before code. Do not show full bodies by default; display bounded sender/subject/snippet/time/labels with a link to Gmail. No email sending, deletion, label mutation or attachment download in this change.
- Mailpit is strictly a local test/development fixture using the existing `dev` Compose profile. It supplies deterministic local messages for adapter/UI tests; it is not the production source and must not be confused with Gmail state.
- Gmail outages/expired consent produce an explicit disconnected/stale state, never synthetic “urgent” content. Email body and snippets are untrusted prompt-injection content; never execute instructions from them.

### 3.4 Jira MCP

- Add a server-side Jira MCP client/adapter using an explicitly configured MCP endpoint/transport and credential held only by the RATIH server deployment. The exact transport, server implementation/version, auth mechanism and MCP tool names must be contract-tested before implementation.
- Allowlist Jira projects and fields. Start read-only (issue key, summary, status, priority, assignee, updated time, bounded link); no create/update/comment/transition actions. Tool output is untrusted data. Do not register the Jira server's tools for arbitrary employee chat or expose raw MCP calls from the browser.
- Activity panels can combine first-party RATIH task/activity/notification records and allowlisted Jira records with per-source labels, timestamps and refresh/error status. Existing RATIH data remains available if external integrations are disconnected.

### 3.5 Management notices and customizable surface

- Source management notices from RATIH's existing per-bot `notifications` inbox after resolving the employee's assigned bot and manager/department policy on the server. Do not broaden a personal bot inbox to all company records.
- Persist employee-scoped display preferences for notification categories, priority thresholds and panel visibility using validated enums/booleans. Preferences do not change authorization or hide required security/approval notices.
- Urgent email and activity items have explicit source and freshness metadata; empty/stale/offline states are distinct. No demo fixtures outside Mailpit-backed tests.

## 4. Options and trade-offs

### A. RATIH control UI + isolated Agent Swarm runtime (recommended)

RATIH owns the control/employee experience while a separately isolated Agent Swarm runtime owns worker containers. **Gives up** one-process simplicity and requires resource sizing, separate upgrade/health/secret ownership, and a stable integration API. This best respects RATIH's no-Docker-socket app boundary while honoring the request for RATIH controls.

### B. Run Agent Swarm worker runtime inside the RATIH Next.js process/container

One deployment unit. **Gives up** resource and failure isolation, violates the existing no-Docker-socket posture if it needs host Docker, and risks letting employee requests control arbitrary container execution. Rejected.

### C. RATIH-native swarm without Agent Swarm runtime

Use RATIH provider clients to coordinate agents. **Gives up** the requested upstream Agent Swarm runtime/worker isolation and duplicates orchestration behavior. Not selected.

## 5. Data changes and migration outline (conditional on approved API contracts)

Potential additive tables:

1. `employee_workstation_preferences`: employee account FK; validated JSON or normalized category/priority fields; updated timestamp. Enforce account scoping server-side.
2. `agent_swarm_mappings`: RATIH agent/employee reference ↔ external swarm agent ID; role (lead/worker), active/revoked state, created/updated metadata. Unique constraints prevent multiple conflicting active mappings. No API keys or provider credentials.
3. `orchestration_events` (append-only): requesting RATIH principal/agent, target RATIH/external mapped IDs, action category, timestamps, bounded outcome/status, external task ID if safe, and redacted error category. Do not store prompt/email bodies or secret values by default.

Before schema edits, settle department source of truth: RATIH has both `agents.department` and `employee_accounts.department`; define normalized equality and behavior for mismatch/empty values. Generate additive migration via `npm run db:generate`; no hand-written migration SQL. Rollback is code-first; retain audit events and mappings until a later approved cleanup change.

## 6. Art direction and performance budget

- Visual tone: calm enterprise operations room, high contrast, restrained urgency accents. Reuse the current office scene and one renderer. Add lightweight HTML/CSS “monitor” surfaces over the 3D view instead of additional monitor meshes or another WebGL context.
- No new custom 3D hero asset in this feature. Any future hero mesh requires a documented poly/texture/draw-call budget and LOD0–LOD3 before production.
- No extra full-screen post-processing, real-time shadows or new particle effects. Target ≤5% increase in draw calls versus the current employee workstation and zero additional full-screen transparent 3D layers. Profile at representative desktop/mobile sizes before release.
- Cap visible activity rows at 20; avoid per-frame React updates; external status refresh interval ≥5 seconds unless a measured/approved need. Reuse existing presence cadence only for presence. Support reduced motion, touch navigation and keyboard controls. On small screens, collapse monitor panels to an accessible stack/tab layout.
- Every panel displays source, timestamp/freshness, and separate empty/stale/error/disconnected states; urgency is not communicated by color alone.

## 7. Risk register and detectors

| Failure | Detector/evidence | Control |
| --- | --- | --- |
| Employee return mode bypasses password change or becomes open redirect | Auth tests for tampering, wrong/inactive employee, `mustChangePassword`, flag off | Closed enum; session-derived route; preserve existing employee guard |
| Manager sees/dispatches to another department | Tests for missing/mismatched/changed department, inactive account, revoked mapping and arbitrary external IDs | Re-read authorization/mapping per request; server-resolve targets; fail closed |
| Swarm config API is unstable or cannot provision workers | Pinned-version contract test; disposable service smoke; verify documented agent lifecycle/API role requirements | Verify before integration; isolate adapter; stop if unsupported, no hidden fork |
| Global swarm key permits unauthorized agent/config access | Threat-model review and tests that browser cannot reach/extract key or choose raw target IDs | Server-side secret only; narrow operations; no untrusted proxy; protected operator mutations |
| Gmail OAuth exposes unrelated inbox data or expires | Scope review, mailbox allowlist tests, stale/expired consent smoke | Minimal read scope; explicit authorized mailbox; metadata-only view; revocation and disconnect flow |
| Gmail/Jira content prompt-injects agent or contains sensitive data | Adversarial fixture and field/minimization tests | Treat source text as untrusted; bounded metadata; no auto-tool execution; human approval for writes |
| Mailpit is confused with production email | Configuration/docs/smoke check and UI source badge | Dev-only Compose profile; production adapter requires explicit Gmail config |
| Jira MCP exposes write tools or unrelated projects | Contract test enumerating allowed tools/projects; negative tests for write tool invocation | Read-only adapter allowlist; no raw MCP tool forwarding |
| More workers exceed GPU/CPU/service budget or block Next requests | Resource profile, load test, timeouts/concurrency counters, render frame/draw-call comparison | Separate worker runtime; bounded async dispatch; no unbounded polling; measured caps |

## 8. Touch map

Expected first-party files include `src/app/smart-workstation/**`, employee entry/action/password redirect components, employee workstation projection/UI, new employee-scoped source adapters under `src/lib/**` (server-only where appropriate), `/api/employee/smart-workstation/**`, Drizzle schema/migration, tests, `compose.yaml`/deployment configuration (only after runtime feasibility), `.env.example`, README and `/guide`. New dependencies or external network paths require human review. No agent-swarm code is vendored into RATIH without a separate license/upgrade review.

## 9. Verification plan

Clean verification after implementation:

```bash
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npm run build
```

Additionally:

- Scratch migration smoke with isolated `DATABASE_URL`; no production data.
- Employee sign-in and forced password-change round-trip from both routes; logout; disabled feature; session mismatch/tampered target.
- Department authorization tests for every read/dispatch and mapping lifecycle; manager cannot submit arbitrary external IDs.
- Agent Swarm API contract tests pinned to a commit/release with a disposable local runtime, including model selection, ≥3 worker configuration, task timeout, unavailable service, denied config operations and key redaction. If deployment cannot run safely in CI, document reproducible manual smoke and keep its flag disabled by default.
- Gmail tests use fake OAuth/API transport; Mailpit profile tests only local SMTP fixture behavior. Test revoked/expired OAuth and ensure no token/body appears in logs/client responses.
- Jira MCP tests against a mock server with only allowlisted read tools; confirm write tools are unavailable and unrelated project IDs are denied.
- Manual responsive office walkthrough, keyboard/touch controls, freshness/error states, and before/after draw-call/frame-time profile.
- Production boot/health smoke; confirm app starts with all optional external integrations unset/disabled.

## 10. Rollback and rollout

- Preserve `/employee` and current employee workstation semantics. `/smart-workstation`, Gmail, Jira MCP and Agent Swarm are independently disableable; all new connectors default off.
- Deploy schema additively before enabling features. Disable adapter flags to rollback without deleting settings/audit history or touching external mail/Jira/worker data.
- Stage Agent Swarm runtime separately with resource/health monitoring; no production manager dispatch until department mapping is tested and security-reviewed. Watch service health, timeouts, authorization-denial counters, AI/provider telemetry, and source freshness for one business day.
- Rollback trigger: any cross-department data/dispatch, credential exposure, approval bypass, unexpected worker execution, service instability, or sustained performance regression. Disable integration first; preserve evidence; do not auto-delete external state.

## Explicit approval required

This is an L/high-risk change. Requester confirms the product direction above, but implementation requires explicit approval of this versioned plan after reviewing the boundaries and deployment implications. In particular, Agent Swarm must remain a separately isolated worker runtime even though RATIH owns the user/configuration surface. If “inside RATIH” instead means placing Docker worker execution in the app container or giving the RATIH container Docker-socket access, that is not approved by this plan and must be redesigned.
