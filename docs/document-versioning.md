# Document Versioning Standard — Prompts & Change Requests

Status: adopted 2026-11-26 · Applies to: every prompt document and every Change Request (CR) artifact kept in this repository · Living policy document (not itself timestamped).

Prompts and change requests are **decision artifacts**: they get cited in PRs, issues and audits months later. A name that only makes sense inside one PR evaporates. This standard makes every such artifact **chronologically sortable, uniquely named and supersedable without rewriting history** — the same properties we demand from `drizzle/` migration folders (`<timestamp>_<name>`) and from append-only tables.

## 1. The rule

Every prompt or Change Request document stored in this repository is named:

```
<YYYYMMDDTHHMMSSZ>-<kebab-slug>.md
```

Examples:

```
docs/prompts/20261126T090650Z-employee-view.md
docs/change-requests/20261130T141203Z-sqlite-wal-mode.md
docs/adr/20261130T150033Z-adr-0007-employee-principal-tables.md
```

| Element | Spec |
| --- | --- |
| `YYYYMMDDTHHMMSSZ` | UTC creation timestamp, to the second, `Z` suffix. No local time, no offsets, no fractional seconds. |
| `-` | Single ASCII hyphen separating stamp and slug. |
| `<kebab-slug>` | Lowercase ASCII, words joined by hyphens, ≤ 60 chars, no dates inside the slug (the stamp already dates it). |
| Folders | Prompts → `docs/prompts/`; CR plan docs / specs → `docs/change-requests/`; formal ADRs → `docs/adr/` with an `adr-NNNN` segment (`<stamp>-adr-0007-<slug>.md`). |

## 2. Why a date-time prefix (and not a version number)

- **Sortable for free** — `ls`, the file explorer and git history read chronologically; the newest revision of any topic is always last.
- **Unique by construction** — two authors cannot fork `v3`; two artifacts created the same second differ by slug and are caught in review.
- **Immutable history** — a revision is a **new file with a new stamp**, never an overwrite. Anyone auditing the repo sees what was decided *when*, not what was decided *last*.
- **Citable** — PRs, issues and approvals reference `docs/prompts/20261126T090650Z-employee-view.md`; the citation is stable forever.

## 3. Lifecycle rules

1. **Creation** — stamp is the UTC time the document is first committed. Inside the file, record the same stamp:
   ```
   Version: 20261126T090650Z
   Status: draft | approved | implemented in #<PR> | superseded by <file> | declined
   Supersedes: <file or "none">
   ```
2. **Revision** — never edit a committed artifact's meaning. Create `<new-stamp>-<same-slug>.md` with `Supersedes: <old-file>`, set the old file's `Status: superseded by <new-file>`, and link both in the PR that does it. Typo/formatting-only fixes may be edited in place.
3. **Never** rename a stamped document once it is merged, and never reuse a stamp.
4. **Declined** artifacts stay in the tree with `Status: declined` — a rejected plan is audit history, not clutter.
5. Git history is the authoritative log of *when*; the stamp in the filename must match the file's first commit in practice (within the same minute). Don't backdate.

## 4. What is exempt

Living policy documents are **not** timestamped — they describe current intent and are dated by git:

- `README.md`, `docs/agentic-change-request-workflow.md`, this document, `LICENSE`
- `/guide` sources (`src/components/guide/*`) and other code-embedded docs
- GitHub issue/PR templates under `.github/`
- Change requests **filed as GitHub issues** — the issue number is the identifier; stamp the *plan/prompt docs* they spawn, not the issue itself. In-issue text may quote the artifact filename.

## 5. Quick checklist (for authors and reviewers)

- [ ] Filename matches `<YYYYMMDDTHHMMSSZ>-<kebab-slug>.md`, UTC, second precision
- [ ] Placed in `docs/prompts/`, `docs/change-requests/` or `docs/adr/`
- [ ] Internal header block carries `Version`, `Status`, `Supersedes`
- [ ] Referenced by exact filename from the CR/PR; supersession links both files
- [ ] No dates embedded in the slug
- [ ] Timestamped artifacts are never renamed after merge
