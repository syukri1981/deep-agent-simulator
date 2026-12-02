# Agentic AI Workflow for Change Requests — RATIH

> How a **new change request (CR)** becomes merged, verified, audited software in this repository — with AI agents doing the reading, building and checking, and humans holding the gates that actually matter.

Status: adopted 2026-11-26 · Owner: PT Radius Data Solusi · Audience: anyone (human or agent) proposing a change to RATIH.
In-repository prompt and Change Request artifacts are named per [`docs/document-versioning.md`](document-versioning.md) (UTC `<YYYYMMDDTHHMMSSZ>-<kebab-slug>.md`, never renamed once merged).

This workflow is deliberately shaped like the system it governs. RATIH already knows that *"an AI-shaped action is only safe when identity is server-resolved, risk classes stop at a human, and everything lands on an append-only trail."* A change to RATIH is no different: the executor may be a model, but the merge button belongs to a person.

---

## 1. Design principles (non-negotiable)

| # | Principle | What it means in practice |
| --- | --- | --- |
| P1 | **Humans gate writes** | Agents may read, analyse, plan, code on a branch, test and open PRs. Nobody merges, releases or flips a production flag without an authenticated human decision — mirroring `awaiting_approval → approved` CAS in the harness. |
| P2 | **Fail closed** | Missing context, failed verification, ambiguous policy → the CR stops and waits for a human. Never "best effort" past a gate. |
| P3 | **Smallest reversible step** | Prefer flags, additive migrations and staged rollouts over rewrites. A migration may add a column; it must not rename/drop one in the same release that depends on it. |
| P4 | **Evidence over confidence** | "It builds on my machine" is not evidence. Verification is re-run from a clean checkout and pasted into the PR. |
| P5 | **Append-only memory** | Plans, decisions, verification output and rollback notes are written into the CR/PR trail and, when merged, into this repo's docs (ADR notes in `docs/`). Nothing is retro-edited. |
| P6 | **Domain first** | Name the bounded context you are touching before choosing code moves: `delivery/SDLC`, `finance`, `identity`, `chat/knowledge`, `notifications`, `tool-harness`, `audit`, `verification`, `office/experience`, `infra`. |
| P7 | **Dependency direction is sacred** | `src/components` → `src/app` → `src/lib` → `src/db`. Never sideways/upward. `src/lib/**` stays `server-only`. |

## 2. Actors

| Actor | Kind | Authority |
| --- | --- | --- |
| **Requester** | human (product, ops, user-reported) | Files the CR; owns acceptance criteria |
| **Triage agent** | AI (any capable coding agent) | Classifies; may **not** approve scope |
| **Architect agent** | AI (senior role prompt) | Writes the change plan / mini-ADR; may **not** merge |
| **Implementation agent** | AI (one per CR, or a fan-out on isolated paths) | Commits on a branch; opens the PR |
| **Verifier agent** | AI (read-only tools only) | Runs typecheck/lint/build/smoke; posts evidence; may **not** weaken checks |
| **Reviewer** | **human** | Approves the PR; merges |
| **Release operator** | **human** | Tags, deploys, flips flags, monitors |
| **RATIH harness** (optional) | this repo | The execution layer when the CR itself is executed by bots: `/api/mcp`, `npm run mcp:stdio`, `radof-tool`, tool approvals |

Agents authenticate to nothing by themselves. Where an agent needs a machine identity it uses a **bot-bound MCP token** (`npm run mcp:token -- --agent-id <id>`, scoped, revocable by rotating `MCP_AUTH_SECRET`) or a short-lived CI token — never a staff session, never another person's credentials.

## 3. The pipeline at a glance

```mermaid
stateDiagram-v2
  [*] --> Intake
  Intake --> Triage: CR filed (issue template)
  Triage --> NeedsInfo: missing context
  NeedsInfo --> Intake: requester answers
  Triage --> Plan: classified (size, risk, domain)
  Plan --> PlanApproval: mini-ADR written
  PlanApproval --> Plan: changes requested
  PlanApproval --> Implementing: human approved the plan (M/L/XL); S skips
  Implementing --> Verifying: PR opened
  Verifying --> Implementing: checks fail (max 3 loops, then escalate)
  Verifying --> HumanReview: evidence attached
  HumanReview --> Implementing: review feedback
  HumanReview --> Merge: approved + required checks green
  Merge --> Release: tag / deploy per release plan
  Release --> Monitor: flags staged, watch audit + /api/health
  Monitor --> [*]: CR closed with summary
  Monitor --> Rollback: anomaly detected
  Rollback --> [*]: reverted, CR reopened
```

Fail-closed is a transition, not an option: at any `Verification failed`, `Policy unclear`, `Secret detected` or `Migration risk` state, the agent **stops** and requests human input instead of proceeding.

## 4. Stages in detail

### Stage 0 — Intake (human)

Every change starts as an issue from [`.github/ISSUE_TEMPLATE/change-request.md`](../.github/ISSUE_TEMPLATE/change-request.md):

- **Context & problem** — who hurts, where, since when; link dashboards, audit rows, `/ai-calls` rows or screenshots.
- **Proposed change** — one paragraph; the *smallest* thing that could work.
- **Domain area**, **size** (`S/M/L/XL`), **risk** (`low/medium/high`), **rollback cost**.
- **Acceptance criteria** — testable, listed.
- **Security impact** — does this touch auth, approvals, webhooks, tokens, flags or the DB deny-list? If yes, say so explicitly.

No issue, no agents. Chat requests to "just fix it" are parked until they become CRs — that is the point.

### Stage 1 — Triage (agent, minutes)

The triage agent reads the CR and posts a classification comment:

```
size: S|M|L|XL · risk: low|medium|high · domain: <context>
paths likely touched: …
flags/migrations likely: yes/no
precedents: <links to similar merged CRs or docs/ guide sections>
verdict: proceed | needs-info (questions below) | decline (out of scope — why)
```

Rules of thumb:

- `S` — ≤ ½ day, no migration, no auth/approvals → fast lane (stage 2 replaced by a one-paragraph plan note).
- `M` — a screen/endpoint/policy change or new non-nullable migration field → standard lane.
- `L` — new table, new capability flag, cross-domain flow, harness/registry change → full plan + explicit human approval before code.
- `XL` — rewrites, auth/session model changes, anything in `src/proxy.ts`, approval crypto, or deny-list membership → XL always needs a written ADR (`docs/adr/<YYYYMMDDTHHMMSSZ>-adr-NNNN-<slug>.md`, see [`docs/document-versioning.md`](document-versioning.md)) and two human approvals.

### Stage 2 — Plan / mini-ADR (architect agent)

Output is a **decision record**, posted in the CR (and, for L/XL, committed under the naming rule in [`docs/document-versioning.md`](document-versioning.md) — plan docs to `docs/change-requests/<YYYYMMDDTHHMMSSZ>-cr-<slug>.md`, prompts to `docs/prompts/<YYYYMMDDTHHMMSSZ>-<slug>.md`, ADRs to `docs/adr/<YYYYMMDDTHHMMSSZ>-adr-NNNN-<slug>.md`), covering:

1. **Problem** restated in domain terms; **explicit non-goals**.
2. **Options considered** (≥ 2 real ones) with trade-offs — consistency vs availability, coupling vs duplication, simplicity vs flexibility. Name what each option **gives up**.
3. **Chosen option + why now**; reversibility assessment (how would we undo this in a day?).
4. **Touch-map**: files, tables, flags, env vars, docs and `/guide` diagrams affected.
5. **Data changes**: new/altered tables, migration name, backfill plan, rollback SQL (additive → drop only in a later CR).
6. **Risk register**: top 3 failure modes and their detectors (metric, audit query, alert).
7. **Verification plan**: exact commands (see §6) and smoke steps.

For L/XL the plan requires **explicit human approval** (a thumbs-up comment or issue approval) before Stage 3. For M, silence for the requester's stated SLA or a single thumbs-up suffices; for S, the note is informational.

### Stage 3 — Implementation (implementation agent)

- Branch from `main`: `feat/cr-<n>-<slug>`, `fix/cr-<n>-<slug>` or `docs/cr-<n>-<slug>`. One CR = one branch = one PR.
- **Conventions taken from this codebase** (match, don't invent):
  - Writes go through server actions in `src/app/actions.ts` or route handlers; domain rules live in `src/lib/<domain>.ts` as pure, testable functions.
  - New persistence: schema edit in `src/db/schema.ts` + `npm run db:generate`; **never** hand-write migration SQL; never edit an applied migration folder.
  - Append-only ledgers (`*_entries`, `*_activity`, `*_events`) — corrections are new rows, never updates/deletes.
  - New flags default off; new capabilities stay behind `TOOL_*`/webhook flags until a human stages them.
  - No secrets in code; new env vars documented in `.env.example` with generation instructions.
  - Validation at every ingress (zod / bounded parsers); authorization re-read server-side, never from the client.
  - `/guide` (`src/components/guide/diagrams.ts` + `GuideView.tsx`) and `README.md` are updated in the same PR when a flow changes.
- Commits reference the CR (`feat(cr-42): …`). History is never force-pushed after review has begun.
- The agent may not: add dependencies without plan justification, touch `.env`, weaken a test, or "fix" unrelated lint errors (separate CR).

### Stage 4 — Verification (verifier agent, read-only)

The verifier starts from a **clean checkout at the PR head** and produces pasted evidence:

```bash
npm ci --ignore-scripts
npm run typecheck     # tsc --noEmit
npm run lint          # eslint .
npm run build         # production build must succeed
npm start &           # boot smoke
curl -fsS localhost:3000/api/health   # {"ok":true}
# plus, when relevant:
npm run db:migrate    # on a scratch DATABASE_URL=file:/tmp/cr-<n>.db
```

Plus a **domain checklist** (pick the rows that apply):

| Domain touched | Extra verification |
| --- | --- |
| Tool harness / registry | Tool still declares risk/approval/timeout/maxResultBytes; deny-list untouched (or plan explicitly amended); `npm run radof-tool -- tools list` renders; idempotency + double-authorize paths reviewed |
| Approvals / crypto | Secrets ≥ 32 chars enforced; bearer only hashed at rest; decision endpoint still CAS + CSRF; 24 h TTL unchanged |
| Auth / sessions (`proxy.ts`) | Public-path list diff reviewed line-by-line; `/` and `/login` smoke; `AUTH_DISABLED` paths still confined to demo mode |
| Schema / migrations | `drizzle-kit generate` output committed; apply + roll-forward on scratch DB; seed/migrate both pass; existing rows backfilled or columns nullable |
| Finance | Integer minor units; no floats; forecast still a range with confidence; totals still CEO/CFO/CTO-only |
| Notifications | Dedupe keys stable; webhook signature path tested (Telegram secret, Discord key, WhatsApp HMAC); delivery logged in `notification_log` |
| Audit | Seven trails still normalize; retention marks but never deletes; CSV export matches page query |
| UI / office | `npm run build` clean; no SSR/hydration warnings; reduced-motion path unaffected |

If verification fails, the agent may iterate **at most 3 times**; after that the CR blocks for a human. Deleting or skipping a failing check converts the CR to "declined — cannot verify", not "merged anyway".

### Stage 5 — Security & policy review (automatic checks + human for sensitive paths)

Automatic: secret scan of the diff, deny-listed file globs (`.env*`, `**/secret*`), lockfile-present check, `npm ci` reproducibility.

**Mandatory human security review** when the diff touches: `src/proxy.ts`, `src/lib/auth/**`, `src/lib/tooling/**`, `src/lib/*webhook*`, `src/lib/notifications/**`, `src/db/schema.ts` (auth/approval tables), `next.config.ts`, `Dockerfile`, `compose.yaml`, `.env.example`, or adds a dependency.

### Stage 6 — Human review & merge (human)

- PR from the [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md); reviewer checks plan conformance, not just code style.
- Required: the `.github/workflows/ci.yml` `ci` workflow is green on the PR head for both `verify (20)` and `verify (22)`, with approving review, no unresolved conversations, and the plan satisfied or re-approved. Creating the workflow does not itself enable branch protection; a GitHub administrator must select the required checks.
- Merge method: **squash** for S/M/L (keeps `main` legible for agents), **merge commit** only if the CR explicitly wants the granular history.
- XL CRs require two approving reviews. The merger is accountable for the merge; agents cannot approve.

### Stage 7 — Release & staged rollout (human, unless explicitly pre-authorised)

- Tag `v<major>.<minor>.<patch>` or deploy the compose image per `compose.yaml`.
- Roll out behind flags where possible; watch for one full business day: `/api/health`, `/audit` trails, `/ai-calls` error categories, `notification_log` failures, Telegram/e-mail approval latency.
- Rollback triggers: health check fail, error category spike, approval ingress failures, or migration surprise → run the plan's rollback section; revert-merge; reopen the CR with an incident note.

### Stage 8 — Close the loop (agent)

- Post the outcome in the CR: verification delta, what shipped, what was descoped.
- Update this workflow, `docs/`, README, `/guide` diagrams if reality drifted.
- Fold recurring findings into a backlog CR (don't fix silently).

## 5. Running this workflow *on RATIH itself* (dogfooding)

The harness is also the execution mechanism, when desired:

| Pipeline step | RATIH primitive |
| --- | --- |
| Machine identity for agents | `npm run mcp:token -- --agent-id <id>` → bearer for `/api/mcp` or `MCP_AGENT_TOKEN` for `mcp:stdio` |
| Read-only inspection during triage/verify | `npm run radof-tool -- health|tools list|requests list|request show|audit show` |
| Approval-gated execution of CR actions (e.g. posting a deploy note, opening a PR via `cli.run`) | write tools stay `approval required`; a human decides once via `/tool-approvals/[requestId]`, e-mail or Telegram |
| Evidence trail | the CR maps 1:1 to harness artifacts: request row → decision → `tool_execution_events`; link them in the PR |
| Change analytics | `/audit` + `/ai-calls` supply cycle-time and failure-mode data for the scorecard in §7 |

Dogfooding is optional, never bypass: the harness executes *requests from authenticated identities with human decisions*, it does not grant agents authority they would not otherwise have.

## 6. Definition of Done

A CR is done when **all** hold:

1. Acceptance criteria demonstrably pass (evidence pasted).
2. `typecheck`, `lint`, `build`, boot smoke green from a clean checkout.
3. Migrations applied + backfilled (if any); `.env.example` updated for new vars.
4. Docs/`/guide` updated; no stale claims; in-repo CR/prompt artifacts named and header-blocked per [`docs/document-versioning.md`](document-versioning.md).
5. Security review signed off when the sensitive-path list applied.
6. Human approved **and** merged; release note or rollback executed per plan.
7. CR closed with outcome; follow-ups filed as their own CRs.

## 7. Scorecard (review quarterly)

| Metric | Target | Source |
| --- | --- | --- |
| CR cycle time (file → merge) | S ≤ 1 d · M ≤ 3 d · L ≤ 10 d | issue timestamps |
| Verification pass rate (first run) | ≥ 80 % | verifier comments |
| Post-merge revert rate | < 5 % | revert-merges |
| CRs with rollback exercised | track | release notes |
| Approval latency (harness) | p50 ≤ 4 h | `tool_execution_requests` |
| Escaped secrets / flag misuse | **0** | audit + secret scan |

## 8. Guardrails — what agents must never do here

- Push to `main`, tag releases, merge PRs, or approve anything a human must approve.
- Edit, rotate or "helpfully improve" secrets, tokens or `.env.example` values beyond documenting placeholders.
- Weaken, skip or delete failing tests/checks, or shrink `maxResultBytes`/timeouts to get green.
- Change the deny-list, approval crypto, session model, or `AUTH_DISABLED` semantics without an approved XL plan.
- Add a dependency, telemetry, or an outbound call without plan justification and human sign-off.
- Run the harness's write tools against production data without a pending, human-decided approval for that exact request.
- Claim success without pasted command output.

## 9. FAQ

**Can the implementing agent also be the reviewer?** No. Same model/session may draft and fix; a different human approves. Self-review is allowed as a *comment*, never a decision.

**Emergency hotfix?** File the CR (even tersely), mark `risk: high/urgent`, follow the same gates with everyone online; no gate is waived, only accelerated. If truly unbuildable in time, revert the offending change instead of hot-patching forwards.

**Where do ADRs live?** `docs/adr/<YYYYMMDDTHHMMSSZ>-adr-NNNN-<slug>.md` for L/XL; the mini-ADR body in the CR for S/M. All in-repo prompt/CR/ADR artifacts carry the UTC datetime-stamp prefix — see [`docs/document-versioning.md`](document-versioning.md). When they conflict, the merged ADR wins and the CR is updated.

**What about dependency bumps?** Batch as a single maintenance CR per month; security patches may jump the queue with `risk` re-scored at triage.

---

*This document is itself subject to the workflow: propose changes to it as a CR.*
