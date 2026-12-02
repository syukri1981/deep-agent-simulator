# CR-2A — Local verification

Node 22.22.3: `npm run typecheck`, `npm run lint`, `npm test` (225 passed), and `git diff --check` passed.

| Criteria | Evidence |
| --- | --- |
| AC-A1 | Loader and Deep Agent core tests pin the ordered 21-tool manifest and metadata; the four additions are `files.read_range`, `files.glob`, `files.grep`, and `files.edit`. |
| AC-A2–A8 | `tests/tooling-files-search.test.mjs` covers line windows, scan caps, literal search, atomic edits, approval queueing and preview, and path confinement. |
| AC-A9 | File-tool tests exercise denial when `TOOL_FILES_ENABLED` is not `1`. |
| AC-A10 | README and AI context document the 21-tool inventory. |

No schema migration, production flag change, or session/policy change in this sub-CR. Node 20 clean-checkout verification remains for CI; Docker, egress and topology were not run locally. Security reviewer, second approver, canary owner and staging environment: TBD.
