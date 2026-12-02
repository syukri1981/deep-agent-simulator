## Summary

<!-- What & why. Link the change request: "Closes #<n>". -->

## Domain area & risk

<!-- Domain (see CR) · size: S/M/L/XL · risk: low/medium/high · rollback cost -->

## Plan conformance

<!-- For L/XL: link the approved mini-ADR. List any deviation from the plan and why. -->

## Verification evidence

<!-- Paste from a clean checkout at the PR head. All required unless marked N/A with reason. -->

- [ ] `npm ci --ignore-scripts` — clean install
- [ ] `npm run typecheck` — passes
- [ ] `npm run lint` — passes
- [ ] `npm test` — passes; record top-level and total test counts
- [ ] `ci` workflow — `verify (20)` and `verify (22)` both pass on this PR head
- [ ] `npm run build` — passes
- [ ] `npm start` + `curl localhost:3000/api/health` → `{"ok":true}`
- [ ] Migrations: `npm run db:migrate` on a scratch DB (or N/A — no schema change)
- [ ] Domain-specific checks (see workflow §4, matrix) — list what ran and the output
- [ ] `/` 307→`/login` and `/login` 200 (no unintended auth change)

## Security checklist

- [ ] No secrets, tokens or `.env` values in the diff
- [ ] Sensitive paths touched (auth / proxy / tooling / webhooks / schema / Docker / env): **yes / no** — if yes, human security reviewer requested
- [ ] Tool harness: risk/approval/timeout/maxResultBytes still declared; deny-list unchanged or plan-approved
- [ ] New env vars documented in `.env.example` with generation instructions; capability flags default off
- [ ] Append-only tables untouched by UPDATE/DELETE paths
- [ ] `/guide` diagrams and docs updated if a flow changed
- [ ] In-repo prompt/CR/ADR artifacts use the UTC datetime prefix per `docs/document-versioning.md` (header block: Version / Status / Supersedes)

## Rollback

<!-- Exact steps: revert PR / flag off / migration note. Who executes it. -->

## Agent disclosure

<!-- Which parts were agent-generated (triage/plan/code/tests/docs)? Which human reviewed which part? -->
