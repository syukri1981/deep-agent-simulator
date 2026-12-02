# CR-2C — Local verification

`tests/sdlc-vfs-versioned.test.mjs` runs against a fresh migrated SQLite database:

| Criteria | Evidence |
| --- | --- |
| AC-C1 | Statement spy observed 39 memory INSERTs (including a tombstone) and no memory UPDATE or DELETE. |
| AC-C2–C3 | Manager-written project entries are visible to the manager and CTO, not officers, staff or nonmembers. Unknown projects and an empty department fail closed. |
| AC-C4–C5 | File, historical scope-byte and per-path version limits are enforced. A credential canary was absent from persisted rows and structured events; a credential-shaped path was rejected. |
| AC-C6 | Artifact writes require current project membership and a resolved project code and phase. The audience is captured at write time so later rank changes do not widen access. Legacy rows without an audience fail closed. |
| AC-C7 | Publish transaction tests cover foreign projects, nonmembers, stale hash, repeat publish and exactly one report and activity row with no phase writes. The server action uses `requireStaffAccess` and rejects demo mode; no end-to-end browser session test was run. |
| AC-C8 | Registry remains at 21 tools with no publishing, artifact or memory tool. |

Node 22 typecheck, lint and the full suite passed on the combined CR-2C/2D tree (234 tests). No production flags were enabled. Node 20 and container-dependent evidence were not run locally. Security reviewer, second approver, canary owner and staging environment: TBD.
