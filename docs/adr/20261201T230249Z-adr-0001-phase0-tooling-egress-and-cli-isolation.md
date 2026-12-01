# ADR-0001: Phase 0 Tooling Egress and CLI Isolation

```text
Version:         20261201T230249Z
Status:          draft — awaiting human approval
Supersedes:      none
ADR:             0001
Decision date:   not decided — 20261201T230249Z is the artifact creation stamp
Bounded Contexts: tool-harness, infra
Related CR:      docs/change-requests/20261201T230249Z-cr-phase0-foundation-and-safety-plan.md
Baseline:        main @ 8409a57a6622914543fd102ca361d14ccda13d7e
```

## 1. Status and approval gate

This is a **proposed** decision, not an approved one. It becomes `accepted` only through explicit human approval recorded in the CR/PR. Implementation of `src/lib/tooling/**`, the direct Undici dependency, or the CI/runtime contract before that approval would violate Workflow Stage 2.

The decision covers:

- `cli.run` executable admission, working-directory trust root, and child-process environment;
- `http.browse` / `http.request` destination classification, DNS-to-connection binding, TLS identity, redirects, and the development-only private-network override;
- the single runtime dependency and test seams required to make those guarantees executable.

It does not replace RATIH’s approval chain, registry, persistence model, or future container sandbox.

## 2. Context and verified forces

The tool harness is RATIH’s only intended path from a bot to external effects. Human approval is necessary but not sufficient: an approver reviews a command/URL and its arguments, while the current adapter can execute with authority that is not visible in those arguments.

Live inspection at the baseline established:

1. **CLI default authority exceeds the approved command.** `src/lib/tooling/adapters/cli.ts:8,22-29` roots `cwd` at `process.cwd()`, `:33-39` returns true for an unset allowlist, and `:103-107` omits `env`, causing inheritance. A synthetic probe confirmed an unset allowlist authorized an unknown binary, the child ran in the repository despite `TOOLSPACE_ROOT` pointing elsewhere, and a synthetic secret reached the child.
2. **HTTP string checks do not establish the destination address.** `src/lib/tooling/adapters/http.ts:10-33` recognises selected IPv4 ranges and exact `::1`, but not mapped IPv6, ULA, link-local, multicast, or other special-use addresses. Live policy probes allowed `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`, `[fc00::1]`, `[fd00::1]`, `[fe80::1]`, `[::]`, `[ff02::1]`, `224.0.0.1`, and `100.64.0.1`.
3. **A DNS check without connection pinning would be incomplete.** Resolving once and then passing the original hostname to an ordinary fetch permits a second resolver decision inside the networking stack. The security property must cover the address used by the socket, not only an earlier predicate result.
4. **Redirects currently bypass policy.** Both fetch calls (`http.ts:126-130,213-218`) use the default automatic redirect mode and do not revalidate each target.
5. **The private-network escape hatch works in production.** `http.ts:45` has no `NODE_ENV` check; a live probe with `TOOL_HTTP_ALLOW_PRIVATE=1` and `NODE_ENV=production` allowed loopback.
6. **The tests can now reach the module graph on Node 22, but runtime coverage diverges.** Both loaders passed Node 22 import probes and `npm test` passed 38/38. On Node `20.20.2`, the app loader failed because `registerHooks` is unavailable and the MCP loader failed by delegating `.ts` to Node’s unknown-extension handler. Docker uses Node 20 (`Dockerfile:12,20,30`), so Node-22-only evidence is insufficient.
7. **No direct Undici dependency exists.** `npm ls undici --all` is empty. The global Fetch implementation does not expose a supported constructor for a pinned dispatcher; importing a transitive or private copy would be unstable.

Forces pulling in different directions:

- close SSRF/rebinding and subprocess-secret paths before adding long-running agents;
- preserve legitimate HTTPS SNI, virtual hosting, and standard redirect behaviour;
- avoid a large custom HTTP client or a new egress service in Phase 0;
- preserve the frozen 17-tool registry and existing human-approval/CAS model;
- keep tests deterministic, DB-free except for real orchestrator CAS tests, and free of external network dependencies;
- retain Node 20 production and Node 22 development/verification compatibility;
- make each security change reversible without leaving a configuration-based allow-all escape.

## 3. Options considered

### Option A — Extend the existing hostname predicate only

Add more string/regex cases to `isPrivateOrLocalHost`, leave normal Fetch and spawn behaviour otherwise intact.

- **Benefits:** smallest diff; no dependency; easy to understand locally.
- **Costs:** cannot prove which address the socket uses; leaves DNS rebinding and redirect bypass; string matching continues to chase parser/address-family edge cases; does nothing for CLI authority.
- **Decision:** rejected. It fixes examples rather than the boundary.

### Option B — Validate DNS, then use global `fetch` with an advisory dispatcher-like object

Resolve and classify addresses, but rely on global Fetch/private Node internals or an undeclared dispatcher implementation for the actual connection.

- **Benefits:** appears to avoid a direct dependency and keeps current fetch calls superficially similar.
- **Costs:** no supported way in this repository to construct the global implementation’s Agent; private/transitive compatibility can differ by Node release; a mock-shaped dispatcher is not a security boundary. DNS validation without a guaranteed pinned socket is still rebinding-prone.
- **Decision:** rejected as unreliable and unverifiable across Node 20/22.

### Option C — Build the transport directly on `node:http` / `node:https`

Implement requests, bounded bodies, redirects, TLS, cookies/headers, timeouts, and response semantics with core modules and a custom `lookup`.

- **Benefits:** no new runtime package; explicit socket lookup; full control over connection setup.
- **Costs:** recreates a substantial Fetch/HTTP implementation in security-critical code; easy to mishandle method/body redirects, framing, decompression, response streams, timeouts, and errors; larger long-term audit surface than a focused dispatcher.
- **Decision:** rejected for Phase 0. Core modules remain an option if the direct dependency later proves incompatible, but only through a new ADR and equivalent conformance tests.

### Option D — Direct Undici Fetch + per-hop pinned Agent — **chosen**

Use exact `undici@7.30.2`, its matching `fetch` and `Agent`, a pure IP classifier, one `dns.lookup(..., {all:true})` per hop, and a custom Agent lookup that returns only the validated addresses. Use manual redirects and preserve the original URL hostname for HTTP Host/TLS SNI.

- **Benefits:** supported dispatcher contract; Fetch-compatible semantics; direct binding between validated DNS answers and connection candidates; no URL-to-IP rewrite; deterministic injection seams; Node 20.18.1+ and Node 22 support.
- **Costs:** one new runtime dependency and lockfile delta; per-hop Agent/lookup complexity; conservative address rules can block unusual but legitimate special-use endpoints; redirect semantics need explicit conformance tests.
- **Decision:** selected for proposal because it is the smallest supported mechanism that closes both validation and connection binding without building an HTTP stack.

### Option E — Dedicated egress proxy/network policy only

Route tools through a separately deployed proxy with domain/IP allowlists and network-enforced egress.

- **Benefits:** stronger defence in depth and central policy independent of application code.
- **Costs:** new service, credentials, deployment topology, monitoring, failure modes, and operator burden; still needs safe application redirect/header behaviour; not the smallest reversible Phase 0 step.
- **Decision:** deferred to Phase 2/enterprise deployment hardening, not rejected permanently.

## 4. Decision: CLI execution boundary

### 4.1 Admission and root

`cli.run` remains the same registered `write`, `approval:"required"` tool, but:

1. `TOOL_CLI_ALLOWLIST` is a comma-separated exact executable-name allowlist. Missing, blank, whitespace-only, or comma-only configuration yields an empty set and denies at principal precheck, concrete authorization, and execution.
2. There is no wildcard, implicit allow-all, or production compatibility flag. Re-enabling a command requires an operator to name it explicitly.
3. The only default root is `path.resolve(TOOLSPACE_ROOT || "/toolspace")`; `process.cwd()` is removed. The root and requested cwd must exist as directories.
4. Both authorization and execution resolve real paths and require the target to be the root or its descendant. Absolute paths, lexical `..` escapes, and symlink targets outside the root deny. Execution repeats the check after any human wait.
5. The existing `shell:false`, stdio limits, timeout, and output caps remain unchanged.

Realpath confinement is deliberately not described as a complete sandbox. A local race or an allowlisted executable can still exercise the OS permissions of the RATIH process. Container isolation remains a Phase 2 requirement.

### 4.2 Child environment

The child receives an explicit environment only:

| Key | Source |
| --- | --- |
| `PATH` | Copied when present so an allowlisted executable name can resolve |
| `HOME` | Synthesized as the validated tool root, never inherited from the control plane |
| `LANG` | Copied when present |
| `TZ` | Copied when present |

Every other key is absent. This includes API keys, signing secrets, MCP tokens, database URLs/tokens, npm credentials, and `TOOL_*` configuration. The allowlisted process remains trusted code; stripping environment variables removes one secret channel but does not make that process incapable of reading files or opening sockets.

New denials use `ToolExecutionError("denied", ...)`; invalid inputs use `validation`, a missing allowlisted executable uses `not_found`, and unexpected spawn errors use the existing safe `internal` mapping. Messages never include raw paths, command text, env values, or OS exception bodies.

### 4.3 Compatibility decision

The breaking change is accepted deliberately:

- an enabled CLI with no allowlist stops executing until configured;
- repository-relative working directories must migrate to a dedicated toolspace;
- pending approvals are subject to the new pre-execution authorization and may deny rather than run under obsolete assumptions;
- no emergency environment variable restores the old behaviour. Code rollback requires human review, while `TOOL_CLI_ENABLED=0` is the immediate safe containment.

## 5. Decision: HTTP public-egress boundary

### 5.1 One policy pipeline for both tools

New `server-only` modules:

- `net-guard.ts`: pure `parseHttpUrl`, `classifyAddress`, `assertDestinationNameAllowed`, `assertResolvedAddressesAllowed`, and `isPrivateHttpOverrideAllowed` functions. URL syntax/normalisation returns both the URL and a lowercase, trailing-dot-normalised, bracket-free lookup/SNI hostname; static hostname/IP-literal policy is a separate pure assertion, so normalisation can be tested independently of an allow/deny result;
- `http-egress.ts`: `withEgressGuard`, which owns DNS, Agents, redirects, timeout, and cleanup;
- `adapters/http.ts`: retains the two schemas and response shaping and delegates both tools to that one pipeline. A `createHttpTools(dependencies?)` factory supplies the same browse/request tuple with test-only injected DNS/dispatcher/fetch seams; the existing default exports and registry composition remain unchanged and no runtime registration API is introduced.

Concrete `authorize(args)` must apply `parseHttpUrl` and `assertDestinationNameAllowed`, so malformed and statically blocked destinations fail before entering the human queue. Execution is still authoritative and performs asynchronous DNS proof for hostnames and the full resolved-address check for every destination. Passing queue authorization or human approval never skips execution-time policy.

### 5.2 Address classification

The classifier uses strict parsing and CIDR arithmetic, not regexes over possible IP spellings. It returns:

- `public`: an address the reviewed policy establishes as globally routable;
- `private-or-local`: loopback, RFC1918, link-local, ULA, shared/CGNAT, and their mapped equivalents;
- `reserved`: unspecified, multicast, documentation, benchmarking, special/tunnel, or otherwise non-public ranges;
- `invalid`: malformed or zoned input, non-standard numeric IPv4 supplied directly to the classifier, or inconsistent family/address data. Syntactically valid compressed and expanded IPv6 forms are both accepted.

Classification precedence is invalid → mapped-IPv4 recursion → exact IPv6 loopback → other private/local → reserved/special → public. Exact `::1` therefore remains private/local even though it also falls inside the broad reserved `::/96` block.

For implementation parity, IPv4 becomes an unsigned 32-bit integer from four validated octets. IPv6 expands one optional `::` into eight 16-bit groups (including a final dotted-IPv4 pair when present) and becomes a 128-bit `bigint`; duplicate compression markers, invalid group counts, and non-hex groups fail. CIDR checks are unsigned prefix comparisons. No third-party IP parser is introduced.

The complete range table and boundary cases are normative in CR §5.3. Key rules are:

- IPv4: deny private/local plus `0/8`, protocol/documentation/benchmark ranges, `224/4`, and `240/4`; public controls such as `8.8.8.8` remain allowed.
- IPv6: deny `::1`, `fc00::/7`, `fe80::/10`, unspecified/compatible forms, NAT64/discard/special-tunnel ranges, multicast, and non-`2000::/3` forms except mapped public IPv4. The conservative `2001::/23`, `2002::/16`, and `3fff::/20` special-use denials are intentional.
- `::ffff:0:0/96` recursively applies IPv4 policy to the embedded low 32 bits. A mapped private/reserved address cannot become public by changing address family.
- WHATWG URL parsing normalises decimal/octal/hex/short IPv4 URL spellings before classification. The classifier does not independently accept those non-standard numeric IPv4 spellings.
- Empty DNS answers, invalid addresses, any reserved address, and any private/local address without a valid override deny the **whole** connection. The implementation never selects a public subset from a mixed answer set.

This deliberately gives up some special-use legitimate destinations and split-horizon convenience in exchange for a small, auditable default-deny policy. A future destination allowlist requires a separate decision; it must not be introduced as an unreviewed exception list.

### 5.3 DNS proof is bound to the socket

For each URL hop:

1. Extract a bracket-free, normalised hostname and perform exactly one `dns.lookup(hostname, {all:true, verbatim:true})`.
2. Validate all returned addresses before creating a request.
3. Construct a fresh Undici `Agent` for that hop. Its `connect.lookup` returns a frozen copy of the already-approved set, respecting the callback’s single-address versus `all` shape. It performs no DNS call.
4. Pass that Agent to the matching `undici.fetch`. There is no ordinary/global-fetch fallback.
5. Keep the URL’s original hostname for HTTP Host and set TLS `servername` to it for DNS hostnames. Never replace the URL host with an IP. Normal TLS certificate verification remains on.
6. Close/destroy the Agent after the response body is consumed or the attempt fails; cancel intermediate redirect bodies.

Consequently, a second resolver answer cannot silently replace the reviewed address set, while HTTPS still authenticates the intended hostname rather than the pinned IP.

### 5.4 Redirects and headers

Automatic redirect following is prohibited. `redirect:"manual"` is used for every request.

- Only 301, 302, 303, 307, and 308 with `Location` enter the redirect path.
- Resolve relative targets against the current URL and rerun the complete policy/DNS/pinning pipeline.
- Follow at most three redirects; deny a fourth and all HTTPS→HTTP downgrades.
- Permit cross-origin public redirects so normal CDN/HTTPS migrations keep working, but strip `authorization`, `proxy-authorization`, `cookie`, and `cookie2` on origin changes.
- Reject caller-controlled Host/framing/hop-by-hop headers before the first request.
- Apply Fetch-like method rules: 303 (except HEAD) and POST 301/302 become bodyless GET with `content-*` removed; 307/308 preserve method/body.
- Use one overall deadline across DNS, redirects, and response consumption rather than three independent timeout budgets. An `AbortController` plus timeout rejection is raced around DNS/body consumption as well as passed to Fetch, because `dns.lookup` does not accept the Fetch signal; late lookup answers are ignored.

Both adapters keep their existing input schemas, registry versions, output caps, and response `set-cookie` filtering. Their result retains original `url` and adds `finalUrl`/`redirectCount` for observability. A redirect does not obtain a new human approval in Phase 0; it is confined to the same public-egress policy. Argument-edit/re-approval semantics belong to a separate approval-model ADR.

### 5.5 Private override

```text
privateOverride = TOOL_HTTP_ALLOW_PRIVATE === "1" && NODE_ENV !== "production"
```

When true, it permits only `private-or-local` addresses for local QA. It does not permit `reserved` or `invalid`, skip DNS, disable pinning, relax TLS, or enable automatic redirects. In production it has no private-address effect. This mirrors the repository’s existing exact-`1`, fail-closed flag discipline.

Errors are safe and categorised as `validation` for malformed caller input, `denied` for an unproven/blocked destination or redirect policy, `timeout` for the overall deadline, and `internal` for an unexpected guarded transport failure. Destination HTTP error statuses remain response data as they are today.

## 6. Dependency and runtime decision

Add only:

```json
{
  "engines": { "node": ">=20.18.1" },
  "dependencies": { "undici": "7.30.2" }
}
```

The actual edit must merge these fields into the existing object, not replace other dependencies. `package-lock.json` is regenerated with npm and reviewed. Undici 7 is selected instead of the newer Node-22-only major because the production image remains Node 20. No other runtime package, test framework, LangGraph, or DeepAgents dependency is approved here.

The dependency is justified by three properties that core/global Fetch does not expose cleanly in this baseline: a supported Agent constructor, a custom connection `lookup`, and a matching Fetch implementation whose dispatcher contract can be tested on both supported Node lines.

## 7. Verification decision

Approval requires automated evidence, not only code review:

- Node 20/22 loader probes import registry, orchestrator, adapters, and real `server-only`; the 17-tool array remains frozen.
- Pure address tables cover every accepted/denied CIDR, range boundaries, mapped addresses, malformed encodings, and public controls.
- Injected DNS/transport tests prove one lookup, any-address denial, no fetch on denial, pinned callback answers, original TLS server name, manual redirect options, and cleanup.
- Redirect tests cover every supported status, relative/cross-origin/private targets, cap, downgrade, method/body transitions, and credential stripping.
- CLI tests prove fail-closed configuration, realpath/symlink containment, exact executable matching, toolspace-relative cwd, and absence of synthetic secret keys.
- Existing token/CSRF/policy tests and scratch-SQLite orchestrator tests prove that this decision did not weaken approval/CAS behaviour. The scratch helper clears remote DB variables and cannot default to a real database.
- Node 20 and 22 CI runs install, typecheck, lint, tests, build, scratch migration, and read-only operator health as blocking steps.
- A human attaches approved public HTTPS and controlled redirect smoke evidence; a read-only verifier does not execute write-class tools independently.

The complete commands and expected results are normative in CR §10.

## 8. Consequences

### Positive

- CLI enablement no longer implies arbitrary executable admission, repository cwd, or secret inheritance.
- Both HTTP tools share one testable definition of public egress that covers the socket address and every redirect.
- HTTPS hostname identity survives IP pinning.
- Production cannot enable the private-network development escape hatch.
- The test loader and CI can enforce these properties on the production Node major and the active Node 22 development line.
- The approval model, registry, append-only tables, and tool contracts remain stable.

### Negative / operational cost

- Operators must explicitly configure CLI binaries and a dedicated toolspace; some existing QA commands will deny until migrated.
- Conservative IP rules can deny mixed-DNS, NAT64, Teredo/6to4, documentation, benchmarking, and protocol-assignment destinations that an operator might consider legitimate.
- Per-hop Agents and manual redirect handling add code and require disciplined cleanup.
- Undici becomes a security-sensitive direct dependency requiring patch review and Node-engine compatibility checks.
- Cross-origin redirects remain supported, so conformance tests must prevent accidental credential forwarding.

### Residual risk

- This is not OS/process isolation; allowlisted binaries and approved HTTP responses remain untrusted inputs to subsequent agent reasoning.
- Realpath checks do not eliminate all filesystem races; process trees, resource exhaustion, and kernel/container boundaries are not solved.
- Other outbound adapters/providers are outside this decision. Phase 0 must not be summarised as “all RATIH egress is safe.”
- Human approval still binds the original request, not every redirect as a separate approval artifact.
- The baseline has a separately owned critical npm audit report and pre-existing `src/lib/notifications/remoteExecution.ts:213-216` upward imports; neither is claimed as fixed here.

## 9. Rollback

No schema or data migration exists. Each WP is a separate commit inside a merge-commit PR.

- Immediate HTTP containment: human sets `TOOL_HTTP_ENABLED=0`.
- Immediate CLI containment: human sets `TOOL_CLI_ENABLED=0`.
- HTTP code rollback: `git revert --no-edit <wp-3-commit-sha>`.
- CLI code rollback: `git revert --no-edit <wp-2-commit-sha>`.
- Whole decision rollback after merge: `git revert -m 1 --no-edit <phase-0-merge-commit>`.

Dependent WPs are reverted first. Restoring the prior code is a security-relevant human decision, not an agent’s first response to a failing test; tests must not be weakened to make rollback green.

## 10. Approval record required

The human approver must explicitly acknowledge:

- [ ] Intentional CLI breaking change with no allow-all environment escape.
- [ ] Exact direct Undici 7.30.2 dependency and Node >=20.18.1 floor.
- [ ] Conservative any-private/special-use address denial, including mixed DNS answers.
- [ ] Manual cross-origin redirects with credential stripping, downgrade denial, and a three-hop cap.
- [ ] Non-production-only private override with reserved/invalid destinations still denied.
- [ ] Phase 0 is not a container sandbox and does not cover all outbound adapters.
- [ ] Merge-commit rollback units and the WP-3 two-human security-approval gate.

```text
Approver 1 (plan/security): __________________  Date/UTC: __________  Decision: __________
Approver 2 (WP-3 security): _________________  Date/UTC: __________  Decision: __________
Changes requested / conditions: ______________________________________________________
```
