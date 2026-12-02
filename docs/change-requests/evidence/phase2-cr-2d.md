# CR-2D — Local verification

| Criteria | Evidence |
| --- | --- |
| AC-D1 | Generated migration contains five nullable column additions and a unique index, with no table rebuild or row rewrite. Scratch-database migration and full regression suite passed. |
| AC-D2 | `tests/sdlc-skills.test.mjs` verifies normalization, idempotent backfill and collisions left `NULL`. |
| AC-D3–D4 | Prompt fixture checks unchanged output by default, rank-invisible omission and pointer-only disclosure. Per-seeded-bot prompt snapshots were not run. |
| AC-D5 | VFS fixture covers assigned/rank-visible access, direct read, list, glob and grep isolation, and the server-only pointer projection. |
| AC-D6–D7 | Strict frontmatter tests reject unauthorized keys, unknown tools/phases, aliases, invalid slugs and over-limit descriptions/bodies. Conflict tests verify DB precedence, bounded force reason and preservation of existing audience and definition. |
| AC-D8 | `npm run skills:sync -- --check` validates the repository bundle, and CI now runs this command. Runtime tests use DB rows rather than repository bundles. A separate run with the bundle directory deleted was not performed. |

Node 22 typecheck, lint and all 234 tests passed. The CLI declares the already locked YAML parser directly rather than relying on an incidental transitive dependency. No production flags were enabled. Node 20 and container-dependent evidence were not run locally. Security reviewer, second approver, canary owner and staging environment: TBD.
