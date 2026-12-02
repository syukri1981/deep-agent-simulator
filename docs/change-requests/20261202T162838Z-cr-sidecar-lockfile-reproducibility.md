# Maintenance CR: Sidecar lockfile reproducibility check

```text
Version:    20261202T162838Z
Status:     implemented, awaiting human review and merge
Size:       S  (one CI step + one doc; no application, schema, or dependency change)
Domain:     verification / infra (sidecar toolchain)
CR Issue:   comment on #20 — no new issue filed
Baseline:   syukri1981/deep-agent-simulator @ f09aac625f50f163756174c39e9fb614d7b70f90
Branch:     fix/sidecar-lockfile-reproducibility
Workflow:   docs/agentic-change-request-workflow.md · docs/document-versioning.md (§3.2)
```

## 1. Problem

`sidecar-verify` fails on `main` at `f09aac6` (and did on every commit of PR #27) on the
`Lockfile reproducibility` step. The failure is **not** caused by any commit's content: the
`sidecar/` tree is byte-identical between `6811017` (where the check was green, run
`46890489458`) and `f09aac6`.

The step compiled both lockfiles to **fresh paths under `$RUNNER_TEMP`** and diffed them against
the committed ones. `pip-compile` treats an `--output-file` that already exists as a constraint
file: it keeps the existing pins and only re-resolves packages that are new or no longer
satisfiable. Pointing it at an empty path discards every pin, so the step re-resolved the entire
transitive tree against the live index on every run.

Consequence: any unrelated upstream patch release turns the check red on an untouched commit,
with no signal about this repository. On 2026-12-02 that was a single package:
`langsmith` `0.16.4 → 0.16.5` (transitive via `langchain-core` and `deepagents`). Nothing this
repository declares changed; `pydantic`, `fastapi`, `langchain-core` and the other pins were
identical.

The check as written was therefore not testing the property it is named for. A reproducibility
check should answer "do this repo's declared inputs still produce this repo's lockfiles?" — it
was answering "has anything on PyPI moved since the lock was written?", which is true roughly
every day and blocks every future PR, including the CR-3C implementation plan.

## 2. Fix

Compile each lock **into a copy of the committed lock** rather than a fresh path:

```yaml
cp requirements.lock "$RUNNER_TEMP/requirements.lock"
cp requirements-dev.lock "$RUNNER_TEMP/requirements-dev.lock"
python -m piptools compile --no-header --output-file="$RUNNER_TEMP/requirements.lock" pyproject.toml
python -m piptools compile --no-header --allow-unsafe --extra=dev --output-file="$RUNNER_TEMP/requirements-dev.lock" pyproject.toml
diff -u requirements.lock "$RUNNER_TEMP/requirements.lock"
diff -u requirements-dev.lock "$RUNNER_TEMP/requirements-dev.lock"
```

The diff still runs the same way, so a genuinely stale lock still fails. The difference is that
the existing pins are honoured as constraints, so the result depends on this repository's inputs
instead of on the index moving underneath it. Dependency upgrades become deliberate diffs, which
is what the workflow doc already asks for ("batch as a single maintenance CR per month").

Nothing else changes: same tools (`pip-tools==7.7.0` from the dev lock), same flags, same files,
same step name, same position in the job. `pyproject.toml` is untouched. **No lockfile byte
changes** and no dependency versions are altered by this CR.

## 3. What the check still catches — verified, not asserted

Each case was run against a scratch copy with `pip-tools==7.7.0` and the real `pyproject.toml`.
"Diff" is the same `diff -u` the CI step runs.

| # | Injected fault | Lockfile left alone? | Result |
| --- | --- | --- | --- |
| 1 | New dependency `tenacity==9.1.2` added to `pyproject.toml` | yes | diff **non-empty** → caught |
| 2 | Top-level pin bumped `pydantic 2.14.4 → 2.14.3` | yes | diff **non-empty** → caught |
| 3 | One `sha256` hash in `requirements.lock` tampered | n/a | diff **non-empty** → caught |
| 4 | A package block deleted from `requirements.lock` | n/a | diff **non-empty** → caught |
| 5 | **No fault** — committed locks as shipped | — | diff **empty** → passes (both locks) |

Case 5 is the regression this CR fixes. Cases 1–4 are the properties the check exists to
protect, and all four still fail loudly. Case 4 is the one that specifically exercises the
constraint-file behaviour: a deleted block is re-added from `pyproject.toml`, so the diff is
non-empty even though the pin was not "stale".

## 4. Reproducibility command (for the reviewer)

From `sidecar/`, with `pip-tools==7.7.0`:

```bash
cp requirements.lock "${TMPDIR:-/tmp}/requirements.lock"
cp requirements-dev.lock "${TMPDIR:-/tmp}/requirements-dev.lock"
python -m piptools compile --no-header --output-file="${TMPDIR:-/tmp}/requirements.lock" pyproject.toml
python -m piptools compile --no-header --allow-unsafe --extra=dev --output-file="${TMPDIR:-/tmp}/requirements-dev.lock" pyproject.toml
diff -u requirements.lock "${TMPDIR:-/tmp}/requirements.lock"
diff -u requirements-dev.lock "${TMPDIR:-/tmp}/requirements-dev.lock"
```

Both diffs are empty on this branch.

## 5. Scope, risk, rollback

- **Touched:** `.github/workflows/ci.yml` (one step body + comments), this document.
- **Not touched:** `sidecar/**`, `pyproject.toml`, any lockfile byte, application code, flags,
  database, compose, environment files, Node dependencies.
- **Security review:** not required by the workflow doc's trigger list (§ it names
  `src/proxy.ts`, auth, tooling, webhooks, notifications, `schema.ts`, `next.config.ts`,
  `Dockerfile`, `compose.yaml`, `.env.example`, new dependencies). This diff adds no dependency
  and weakens no secret/egress control. It *does* relax one CI property, so the owner should
  confirm the reasoning in §3 — the check is narrower, not weaker, and §3 is the evidence.
- **Risk:** the check no longer detects "an upstream package published a newer patch". That was
  never a property of this repository and was the direct cause of the red build. Upstream
  freshness is now surfaced only when someone deliberately regenerates a lock, which is the
  intended workflow.
- **Rollback:** revert this commit; the previous step body is restored verbatim. No state,
  data, or flag is involved.

## 6. Effect on CR-3C

CR-3C's plan cannot be merged while `main` carries a red required-ish check. With this fix,
`sidecar-verify` is green on `main` again and 3C can proceed. This CR intentionally contains
nothing else: no 3C scaffolding, no schema, no flags — 3C remains gated on its own written ADR,
two human approvals and security review per the phase-3 plan (row 3C, §1.4).

## 7. Follow-up (not done here, deliberately)

Whether to also refresh `langsmith` to `0.16.5` is a **dependency maintenance decision** for the
owner, under the "batch dependency bumps monthly" rule. It is not required for a green check and
is excluded from this CR so the CI fix can be reviewed on its own. If taken later, it is a
one-commit CR whose diff is exactly the two lockfile blocks.
