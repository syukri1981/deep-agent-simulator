# Change Request: RATIH-local fallback when Agent Swarm is unavailable

Version: 20261127T071833Z
Status: implemented and verified on 2026-11-27 (branch `arena/a26bab92-ratih`)
Supersedes: none
Related approved plan: `20261127T063912Z-cr-smart-workstation.md`

## Request and solution

The requester asked for a fallback feature when Agent Swarm is not active. Add a RATIH-local, department-scoped advisory handoff queue so department managers can assign a bounded task to a human employee while the external runtime is unconfigured/unreachable (or while dispatch remains deliberately disabled). Employees can acknowledge and complete the handoff with a bounded response; managers can see status in their workstation.

This is a safe degraded-mode handoff, **not a substitute agent runtime**: it does not invoke RATIH models, create Agent Swarm tasks, run code, or perform external mutations. The external adapter remains independent. Returning connectivity never silently replays local handoffs to Agent Swarm.

## Security and behavior

- External health state remains explicit: `setup required`, `unavailable`, or `connected`; a failed Agent Swarm check must not hide the local fallback.
- Every create/list operation re-reads the employee session and manager rank from the database. Manager assignments are limited to active employee accounts whose account and linked active bot share the manager's normalized department.
- Employees can only read or update tasks assigned to their own account. State transitions are monotonic: `pending` → `acknowledged` → `completed`; completed items cannot be reopened through this API.
- Bound request bodies, title/details/response lengths, rate limits, and list sizes. Store only the local assignment text and necessary workflow/audit fields; do not copy it to Agent Swarm automatically.
- This queue is independent from the external integration and remains usable with no Agent Swarm URL/key configured. UI copy identifies it as a manual RATIH handoff, not autonomous worker execution.

## Verification

- Unit tests for body/field bounds, state transitions and department normalization.
- Scratch migration and type/lint/test/build checks.
- Smoke the workstation route and verify employee APIs fail closed when unauthenticated. Live manager/employee browser testing remains dependent on seeded credentials.
