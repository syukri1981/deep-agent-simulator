# AI_CONTEXT — Orientation for Agents and New Contributors

Version: 20261130T221204Z · Status: draft · Supersedes: none · Type: living orientation document

> **Why this file exists.** `README.md` is 39 KB of product surface, and `docs/agentic-change-request-workflow.md` is a governance manual. Neither answers the question an agent or a new engineer asks first: *"Where do I change things, what must I not break, and how do I know I didn't?"* This document is that answer. It is deliberately short and deliberately falsifiable — every claim here should be checkable with a command in §6.

---

## 1. What this system is, in one paragraph

A **single-workspace, self-hosted operations console** where AI bot-employees run a simulated enterprise through a seven-phase SDLC. Bots chat, hold meetings, move projects, and record finance/audit rows — all inside a SQLite database. The only path by which a bot may affect the *outside* world is the **controlled tool harness** in `src/lib/tooling/`, and every write-class tool stops at an authenticated human. If you remember nothing else: **the harness is the security boundary, and everything else is domain simulation.**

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
| Infra | `Dockerfile`, `compose.yaml`, `next.config.ts`, `.env.example` | n/a |

## 3. The five invariants that actually matter

Violating one of these is a bug even if `typecheck` and `lint` pass.

1. **Dependency direction is one-way:** `src/components` → `src/app` → `src/lib` → `src/db`. `src/lib/**` is `server-only`; it never imports `src/app` or `src/components`. *Check:* `grep -rn "@/app\|@/components" src/lib`.
2. **Authorization is re-read server-side on every write.** The `radof-project-role` cookie selects a *view*, never an identity. Rank rules live in `project-policy.ts` and `hierarchy.ts`, not in the client.
3. **Append-only tables stay append-only.** Corrections are new rows. The marked tables (`†` in README) have no UPDATE/DELETE path.
4. **The tool registry is code-owned.** 17 tools in `src/lib/tooling/registry.ts`, `Object.freeze`d, no runtime registration API. Adding a tool is a code change plus a risk/approval declaration — never configuration.
5. **Capability flags default off and fail closed.** A flag that is not exactly `"1"` has zero side effects; a secret under 32 chars disables its capability rather than degrading it.

## 4. Where to make a change

| I want to… | Change this | Do **not** touch |
| --- | --- | --- |
| Add a staff-console write | a server action in `src/app/actions.ts` | the component's local state as a source of truth |
| Add a domain rule | a pure function in `src/lib/<domain>.ts` | `actions.ts` inline logic |
| Add a table/column | `src/db/schema.ts` → `npm run db:generate` | hand-written migration SQL |
| Add a harness tool | adapter in `src/lib/tooling/adapters/` + register in `registry.ts` | the deny-list without an approved XL plan |
| Add a public route | add to `isPublicPath()` in `src/proxy.ts` **and** self-guard the page | assuming the middleware still covers it |
| Change a flow | code **and** `src/components/guide/diagrams.ts` **and** README | leaving `/guide` stale |

## 5. Traps that have already bitten reviewers

These are real, reproduced on 2026-11-30 at `3c11f0a`:

- **`npm test` cannot import most of `src/lib`.** The loader (`scripts/register-app-loader.mjs`) resolves only the `@/` alias, but 269 relative imports in `src/lib` are extensionless (`from "./errors"`). Importing `@/lib/tooling/registry` fails with `ERR_MODULE_NOT_FOUND`. Consequence: the test suite covers only *leaf* modules that import nothing relative (as a rule of thumb). See backlog finding **F5**.
- **README verification numbers are stale.** README says "26 pages, 17 API routes" and "16 tests pass"; the tree actually builds **31 pages + 21 API routes** and runs **22 tests**. If you paste README numbers into a PR, you are pasting evidence that is wrong.
- **`.env.example` is not the canonical reference it claims to be.** 14 variables read by code are absent from it, including `TOOL_CLI_ALLOWLIST` and `TOOL_HTTP_ALLOW_PRIVATE` — two security controls. See **F9**.
- **The DB filename differs by layer:** `.env.example` says `file:./ratih-ai.db`; `src/db/index.ts` and `drizzle.config.ts` default to `file:./ratih.db`. Env wins, so it is harmless — and permanently confusing.
- **Money is whole rupiah in a column named `*_minor`.** IDR has no circulating minor unit, so the value is correct and the *name* lies. Never divide by 100.

## 6. Verification, the commands that tell the truth

Run these from a clean checkout and paste the output (workflow P4 — evidence over confidence):

```bash
npm ci --ignore-scripts
npm run typecheck      # tsc --noEmit
npm run lint           # eslint .
npm test               # 22 tests today; see F5 for why the number is low
npm run build          # 31 pages + 21 API routes today
DATABASE_URL=file:/tmp/scratch.db npm run db:migrate   # must apply clean
npm run radof-tool -- health                            # read-only operator CLI
```

Known-good baseline on 2026-11-30 (Node v22.22.3, npm 10.9.8): all of the above pass.

## 7. When this file is wrong

This is a living policy document (exempt from timestamping per `docs/document-versioning.md` §4). If a claim in §3, §5 or §6 stops being true, fixing this file is part of the PR that broke it — the same rule the repo already applies to `/guide`.
