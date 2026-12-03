---
name: Change Request
description: Propose a change to KIRIN (feature, fix, chore, security). Required before any agent or human starts work.
title: "CR: "
labels: ["change-request", "triage"]
body:
  - type: markdown
    attributes:
      value: |
        Before filing: skim `README.md` and `docs/agentic-change-request-workflow.md`.
        One CR = one change. Split unrelated problems into separate requests.
        In-repo artifacts this CR produces (plan docs, prompts, ADRs) use the UTC datetime prefix `<YYYYMMDDTHHMMSSZ>-<kebab-slug>.md` per `docs/document-versioning.md`; the issue number stays the CR identifier.
  - type: textarea
    id: context
    attributes:
      label: Context & problem
      description: Who hurts, where, since when. Link audit rows, /ai-calls rows, dashboards, screenshots or logs.
      placeholder: "Finance forecast shows …"
    validations:
      required: true
  - type: textarea
    id: proposal
    attributes:
      label: Proposed change
      description: The smallest thing that could work. Explicit non-goals welcome.
    validations:
      required: true
  - type: dropdown
    id: domain
    attributes:
      label: Domain area
      options:
        - Office / experience (3D office, floorplan, tour, visitors)
        - Agents & chat (roster, personas, skills, sessions, memory, feedback)
        - Tool harness & approvals (registry, orchestrator, MCP, kirin-tool)
        - Delivery / SDLC (projects, tasks, phases, sprints, management views)
        - Finance (budgets, ledgers, forecast)
        - Audit & telemetry (audit trails, ai_calls, retention)
        - Notifications & channels (inbox, Telegram, Discord, WhatsApp, email)
        - Auth & accounts (login, sessions, guest grants, operator)
        - Database schema & migrations (drizzle)
        - Verification (RASQ-Ai ingestion)
        - Infrastructure & packaging (Docker, compose, CI, env)
        - Docs (README, /guide, this workflow)
    validations:
      required: true
  - type: dropdown
    id: size
    attributes:
      label: Estimated size
      options:
        - "S — ≤ ½ day, no migration, no auth/approval paths"
        - "M — screen/endpoint/policy change or one migration field"
        - "L — new table, new capability flag, cross-domain or harness change"
        - "XL — auth/session/approval model, rewrites, deny-list, dependency additions"
    validations:
      required: true
  - type: dropdown
    id: risk
    attributes:
      label: Risk
      options:
        - low
        - medium
        - high
    validations:
      required: true
  - type: textarea
    id: acceptance
    attributes:
      label: Acceptance criteria
      description: Testable statements. The verifier will re-run these from a clean checkout.
      placeholder: |
        - [ ] …
        - [ ] …
    validations:
      required: true
  - type: textarea
    id: security
    attributes:
      label: Security impact
      description: Does this touch auth, sessions, approvals, webhooks, tokens, flags, the DB deny-list or secrets? If yes, describe. If no, write "none".
    validations:
      required: true
  - type: textarea
    id: rollback
    attributes:
      label: Rollback plan
      description: How do we undo this within one day? Revert commit? Flag off? Migration roll-forward note?
    validations:
      required: true
  - type: textarea
    id: verification
    attributes:
      label: Verification plan
      description: Commands and smoke steps beyond the standard gate (typecheck / lint / build / /api/health).
      placeholder: "Scratch DB at /tmp/cr.db; curl …; expect …"
    validations:
      required: false
