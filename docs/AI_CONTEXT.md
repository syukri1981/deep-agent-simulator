# AI_CONTEXT — Orientation for Agents and New Contributors

Version: 20261201T230249Z · Status: draft · Supersedes: 20261130T221204Z · Type: living orientation document

> **Why this file exists.** `README.md` describes the product surface, and `docs/agentic-change-request-workflow.md` is the governance manual. Neither answers the question an agent or a new engineer asks first: *"Where do I change things, what must I not break, and how do I know I didn't?"* This document is that answer. It is deliberately short and deliberately falsifiable—every claim here should be checkable with a command in §6.

---

## 1. What this system is, in one paragraph

A **single-workspace, self-hosted operations console** where AI bot-employees run a simulated enterprise through a seven-phase SDLC. Bots chat, hold meetings, move projects, and record finance/audit rows—all inside a SQLite database. The **controlled tool harness** in `src/lib/tooling/` governs built-in tool effects, and every queued write-class tool stops at an authenticated human. If you remember nothing else: **the harness and its server-side authorization are security boundaries; the enterprise organization around them is a simulation.**

## 2. Bounded contexts (name these in every CR)

The workflow (P6) requires naming the context you touch. The real map:

| Context | Primary code | Write surface |
| --- | --- | --- |
| Identity & access | `src/lib/auth/**`, `src/proxy.ts` | `src/app/auth-actions.ts` |
| Employee principal | `src/lib/employee/**` | `src/app/employee/actions.ts` |
| Delivery / SDLC | `src/lib/sdlc.ts`, `management*.ts`, `project-policy.ts`, `hierarchy.ts` | `src/app/actions.ts` |
| Finance | `src/lib/finance.ts`, `forecast.ts` | `src/app/actions.ts` |
| Chat / knowledge | `src/lib/assistant.ts`, `ai.ts`, `prompt-layers.ts`, `contexts.ts` | `src/app/api/chat/route.ts` |
| Notifications | `src/lib/notify.ts`, `notifications/**` | `src/app/api/notify/*` |
| **Tool harness** | `src/lib/tooling/**` | `src/app/api/tools`, `/api/mcp`, `/api/tool-approvals/[requestId]` |
| Audit & telemetry | `src/lib/audit.ts`, `ai-calls.ts` | append-only writes only |
| Office / experience | `src/components/office/**`, `src/lib/office-*.ts` | none (read model) |
| Infra | `Dockerfile`, `compose.yaml`, `next.config.ts`, `.env.example`, `.github/workflows/ci.yml` | n/a |

## 3. The five invariants that actually matter

Violating one of these is a bug even if `typecheck` and `lint` pass.

1. **Dependency direction is one-way:** `src/components` → `src/app` → `src/lib` → `src/db`. `src/lib/**` is `server-only`; it must not import `src/app` or `src/components`. *Check:* `grep -rn "@/app\|@/components" src/lib`. The four pre-existing hits at `src/lib/notifications/remoteExecution.ts:213-216` are a known exception owned by separate work, not a clean bill of health or permission to add more.
2. **Authorization is re-read server-side on every write.** The `kirin-project-role` cookie selects a *view*, never an identity. Rank rules live in `project-policy.ts` and `hierarchy.ts`, not in the client. Tool predicates run at queue entry and again immediately before execution.
3. **Append-only tables stay append-only.** Corrections are new rows. The marked tables (`†` in README) have no UPDATE/DELETE path. Tool state transitions use CAS and append ordered events; scratch tests never touch a developer or remote database.
4. **The tool registry is code-owned.** 21 tools in `src/lib/tooling/registry.ts` (versioned inventory; Phase 2 CR-2A added `files.read_range/glob/grep/edit`), `Object.freeze`d, no runtime registration API. Adding a tool is a code change plus a risk/approval declaration—never configuration.
5. **Capability flags default off and fail closed.** A flag that is not exactly `"1"` has zero side effects; a secret under 32 chars disables its capability. An unset/blank CLI allowlist denies every command. The HTTP private override is exact, non-production-only, and never permits reserved/invalid addresses.

## 4. Where to make a change

| I want to… | Change this | Do **not** touch |
| --- | --- | --- |
| Add a staff-console write | a server action in `src/app/actions.ts` | the component's local state as a source of truth |
| Add a domain rule | a pure function in `src/lib/<domain>.ts` | `actions.ts` inline logic |
| Add a table/column | `src/db/schema.ts` → `npm run db:generate` | hand-written migration SQL |
| Add a harness tool | adapter in `src/lib/tooling/adapters/` + register in `registry.ts` | the deny-list without an approved XL plan |
| Add a public route | add to `isPublicPath()` in `src/proxy.ts` **and** self-guard the page | assuming the middleware still covers it |
| Change a flow | code **and** `src/components/guide/diagrams.ts` **and** README | leaving `/guide` stale |

## 5. Current contracts and traps for reviewers

- **Both loader entry points are supported.** `register-app-loader.mjs` bootstraps shared hooks through `module.register()`; `kirin-mcp-loader.mjs` reads/transpiles TypeScript directly instead of delegating unknown `.ts` files to Node. Both resolve `@/`, nested extensionless relative imports, and directory indexes on Node 20/22. Package scripts supply `--conditions=react-server`; tests use the real `server-only` package, never a shim.
- **Security tests exercise production controls.** Loader/registry, CLI, address classifier, HTTP transport/adapters, approval token, CSRF, and policy tests need no database or public network. Orchestrator tests migrate a unique scratch SQLite file, clear all remote database aliases, seed synthetic owner/requester rows, and prove real CAS/idempotency/one-execution behavior. Do not replace this with a developer database or a large ESM mock.
- **`.env.example` has an automated but bounded gate.** `tests/env-example.test.mjs` scans literal `process.env.NAME` and bracket-string reads under `src/` and `scripts/`. Dynamic provider key slots and computed flags still require human review; extra documented entries are allowed.
- **Phase 0 egress is deliberately narrow.** DNS/all-address/pinned-transport/manual-redirect guards cover `http.browse` and `http.request`, not media, provider, or Agent-Swarm egress. CLI realpath checks and a minimal child environment are not a container sandbox, and an allowlisted binary remains trusted code.
- **The DB filename differs by layer:** `.env.example` says `file:./kirin-ai.db`; `src/db/index.ts` and `drizzle.config.ts` default to `file:./kirin.db`. Env wins, so it is harmless—and permanently confusing.
- **Money is whole rupiah in a column named `*_minor`.** IDR has no circulating minor unit, so the value is correct and the *name* lies. Never divide by 100.
- **Historical verification notes are not current evidence.** Dated README sections retain their original route/test counts. Use the final PR head and the Node 20/22 workflow for current claims. The pre-existing critical npm audit item is separately owned; Phase 0 does not claim to remediate it.

## 6. Verification, the commands that tell the truth

Run these from a clean checkout and paste the output (workflow P4—evidence over confidence):

```bash
npm ci --ignore-scripts
npm run typecheck      # tsc --noEmit
npm run lint           # eslint .
npm test               # 89 top-level tests / 196 total test cases on the Phase 0 head
npm run build          # 31 pages + 21 API routes on the Phase 0 head
export DATABASE_URL="file:/tmp/kirin-agent-scratch.db" # use a new path
unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN DATABASE_AUTH_TOKEN
npm run db:migrate
npm run kirin-tool -- health --json
```

`.github/workflows/ci.yml` runs this blocking matrix on Node 20 and 22. The `ci` workflow must be green on the PR head; a successful health command does not prove that default-disabled capabilities are on or that production approval/CI/review gates have been satisfied.

## 7. When this file is wrong

This is a living policy document (exempt from timestamping per `docs/document-versioning.md` §4). If a claim in §3, §5 or §6 stops being true, fixing this file is part of the PR that broke it—the same rule the repo already applies to `/guide`.

## Phase 2 trust boundaries

- Internal VFS requires `SDLC_VFS_ENABLED` and the relevant mount gate, each
  exactly `true`. Scratch is bound to principal/thread; memories to scope and
  audience; contexts and assigned skills to rank; artifacts to current project
  membership and audience. Publication is a separate authenticated staff action.
- Toolspace is read-only through VFS and still requires the confined root and
  `TOOL_FILES_ENABLED=1`. No VFS or sandbox tool is registered. CTO and COO POC
  recommendations do not decide approvals, execute tools, or change phases.
- Sandbox request validation and authentication are implemented, but no worker
  endpoints, runner, deployment profile, or topology proof exist. Do not treat
  the `sandbox-verify` CI job as evidence of execution, cleanup or egress denial.
