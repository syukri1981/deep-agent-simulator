# CR-2B — Local verification

Node 22: `npm run typecheck`, `npm run lint`, `npm run qa:vfs`, `npm test` (228 passing), and `git diff --check` passed. The VFS test suite applies all migrations to an isolated local SQLite database. The only schema change is the additive `agent_scratch_files` migration; rollback is disabling the VFS flags, not dropping data.

| Criteria | Evidence and limits |
| --- | --- |
| AC-B1–B3 | VFS tests check literal master gating, exact mount segments, and path normalization and rejection. `%2e%2e` remains an inert literal, per §4.4; NFC-equivalent paths are canonicalized. The disabled branch returns before importing the database; a query-counting wrapper was not run. |
| AC-B4–B5 | Scratch test exercises thread isolation, writes, hash-checked edits, file/path/thread-byte quotas, expiry invisibility and a 64-row sweep. |
| AC-B6 | Staff, manager and CTO fixtures exercise context read, grep and glob authorization. |
| AC-B7–B9 | Scratch toolspace checks confined reads, symlink and wrong-root refusal, mutation refusal and unchanged content. The router has no execute or delete method; dispatch refuses these, with toolspace delete directed to governed tools. |
| AC-B10 | Existing loader and Deep Agent tests pin the unchanged 21-tool registry. |
| AC-B11–B12 | Tests cover unknown/retired agents, invalid rank and empty thread. Thread identity is a trusted server-caller precondition, not a database-verified membership relation in this CR. Refusals use fixed text rather than raw exceptions. |
| AC-B13 | `npm run qa:vfs` checks three active mounts and verifies that the three future mounts fail closed. Full six-mount functional evidence depends on CR-2C/2D. |

VFS feature gates default off; no production activation or Phase 0/1 policy change. Node 20, container, egress and topology evidence were not run locally. Security reviewer, second approver, canary owner and staging environment: TBD.
