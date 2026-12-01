# Phase 0: Foundation & Safety — Execution Plan

```text
Version:         20261201T230249Z
Status:          draft — awaiting human approval
Supersedes:      none
Type:            Change Request / Workflow Stage 2 execution plan
Baseline:        main @ 8409a57a6622914543fd102ca361d14ccda13d7e
Bounded Contexts: tool-harness (primary), infra
Size:            L overall (WP-1 S · WP-2 M · WP-3 L with XL security governance · WP-4 M · WP-5 S)
Risk:            high — changes the process-execution and outbound-network security boundaries
Rollback:        one merge commit with one reversible commit per WP; git revert in reverse dependency order; no DB migration
ADR:             docs/adr/20261201T230249Z-adr-0001-phase0-tooling-egress-and-cli-isolation.md
```

> **Implementation gate.** This document and its ADR are planning artifacts only. No Stage 3 change to `src/`, `scripts/`, `.github/workflows/`, `.env.example`, `package.json`, or `package-lock.json` is authorised until a human explicitly approves this plan. WP-2 and WP-3 also require the sensitive-path security review in `docs/agentic-change-request-workflow.md` §5. WP-3 retains the two-human-approval gate assigned to the network-guard work by the earlier remediation plan.

## 0. Decision requested

Approve or reject a five-work-package Phase 0 that:

1. makes both TypeScript loaders exercise the same Node 20/Node 22-compatible path without mocking `server-only`;
2. changes `cli.run` from allow-all/inherit-everything to explicit allowlist, confined working directory, and minimal child environment;
3. gives `http.browse` and `http.request` one fail-closed address classifier, one DNS resolution per hop, a pinned Undici connection that preserves the URL hostname for TLS SNI, and guarded manual redirects;
4. adds direct security tests for the tooling modules that currently have none; and
5. makes `.env.example` complete for literal `process.env` reads and adds a required Node 20/22 CI workflow.

The principal trade-offs requiring explicit sign-off are listed in §11. No LangGraph, DeepAgents, sandbox container, schema, registry, approval-crypto, or session-model work is included.

---

## 1. Evidence base: live inspection, not inherited findings

### 1.1 Method

Inspection was performed on the current branch, whose `HEAD`, local `main`, and `origin/main` all resolved to `8409a57a6622914543fd102ca361d14ccda13d7e`. The working tree was clean before these planning artifacts were created. Locked dependencies were installed with `npm ci --ignore-scripts`; no application file was changed by the probes.

Runtime evidence:

| Check | Live result on this baseline |
| --- | --- |
| Node/npm | Node `v22.22.3`, npm `10.9.8`; Node 20 probes used `v20.20.2` |
| `npm ci --ignore-scripts` | Exit 0; 594 packages installed; npm reported **1 pre-existing critical audit finding** |
| Node 22 app-loader import probe | `@/lib/tooling/registry`, `@/lib/tooling/orchestrator`, both HTTP/CLI adapters, and `server-only` imported successfully |
| Node 22 MCP-loader import probe | Registry, orchestrator, and `server-only` imported successfully; only the `--experimental-loader` deprecation warning appeared |
| Registry probe | Exactly 17 uniquely named tools; `Object.isFrozen(TOOLS) === true` |
| `npm test` on Node 22 | **38/38 passed**, 0 failed, across 9 top-level test files |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 |
| `npm run build` | Exit 0; 31 page files and 21 API route files; 8 existing Turbopack dynamic-filesystem tracing warnings |
| Scratch migration | `DATABASE_URL=file:/tmp/<scratch>.db npm run db:migrate` applied cleanly |
| Operator health | `npm run radof-tool -- health --json` exited 0 with `ok: true` and capability booleans false under the default-off environment |
| Dependency-direction probe | Found four pre-existing upward imports in `src/lib/notifications/remoteExecution.ts:213-216`; see §8.1 |
| `.github/` | Only issue/PR templates; no `workflows/` directory and no CI status to preserve |

No live external provider, private service, or production database was contacted. CLI probes used a synthetic sentinel, not a real secret. HTTP authorization probes evaluated policy only; they did not fetch the tested destinations.

### 1.2 Verified baseline delta

| Earlier claim / Phase 0 concern | What exists **now** (exact evidence) | Planning consequence |
| --- | --- | --- |
| F5: the app loader resolves only `@/`; registry import fails on extensionless relative imports | **Already fixed on Node 22.** `scripts/register-app-loader.mjs:28-37` resolves relative specifiers under `src`; the live registry/orchestrator imports pass. `scripts/radof-mcp-loader.mjs:29-33` also resolves relative specifiers. | Do not re-implement alias/relative resolution. WP-1 adds regression proof and fixes the remaining cross-runtime/load-path divergence. |
| Both loaders are ready because they work on Node 22 | **False across supported runtime paths.** `register-app-loader.mjs:4,22` imports/calls `registerHooks`, which Node `20.20.2` does not export; the Node 20 test run fails before executing tests. `radof-mcp-loader.mjs:44` calls `nextLoad()` for `.ts`, and Node 20 fails with `ERR_UNKNOWN_FILE_EXTENSION`. | WP-1 uses the Node 20.6+ `register()` API for the app entry point and reads TypeScript source directly in the shared hooks. CI must cover both Node majors. |
| `server-only` prevents tooling imports under `npm test` | The package scripts already supply `--conditions=react-server` (`package.json:11-15,18`). Both Node 22 probes imported `server-only` and the tooling graph successfully. QA comments at `scripts/qa-seed-tool-request.mjs:7-10` describe the same requirement. | Keep the condition and real `server-only` package. No shim, mock, package override, or client-boundary weakening. |
| The suite has 22 tests | **38 tests now pass.** No file under `tests/` directly references the target token/CSRF/policy/orchestrator/HTTP/CLI modules. | Retain all 38 existing tests; add named security tests rather than editing old assertions to fit a count. |
| `cli.run` is fail-closed | `src/lib/tooling/adapters/cli.ts:33-39` returns `true` for an unset/empty allowlist. A live `authorize({command:"definitely-not-a-real-binary"})` probe with no allowlist returned `{ok:true}`. | WP-2 makes missing, blank, or comma-only configuration deny at advertisement, queue authorization, and execution. |
| `cli.run` uses an isolated root | `cli.ts:8` captures `process.cwd()`; `cli.ts:22-29` confines paths only to that repository root. With `TOOLSPACE_ROOT=/tmp/phase0-toolspace`, a spawned child still reported `/home/user/deep-agent-simulator`. | Default to the configured `TOOLSPACE_ROOT` (falling back to `/toolspace`, consistent with files/orchestrator), never to the application root. |
| Child secrets are contained | `spawn()` at `cli.ts:103-107` has no `env`, so Node inherits the parent environment. A synthetic `PHASE0_SENTINEL_SECRET` was visible in the child. | WP-2 passes an explicit environment and adds a regression test using provider/approval/MCP sentinel keys. |
| The HTTP guard has no IPv6 handling | It handles **only** the exact `::1` spelling at `src/lib/tooling/adapters/http.ts:16`. It has no general IPv6 parser/range logic (`http.ts:10-33`). | Record the narrower truth. Add mapped-IPv6, ULA, link-local, unspecified, multicast, and special-use coverage rather than claiming even `::1` was missed. |
| Non-standard IPv4 spellings all bypass the guard | WHATWG `URL` normalised `2130706433`, `0177.0.0.1`, `127.1`, and `0x7f.1` to `127.0.0.1`, and the current guard denied all four in the live probe. | Keep these as regression cases, but do not describe them as current bypasses. The classifier itself rejects non-standard numeric IPv4 input; URL normalisation happens before classification. |
| Mapped/private IPv6 and non-global IPv4 are safe | Live authorization allowed `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`, `[fc00::1]`, `[fd00::1]`, `[fe80::1]`, `[::]`, `[ff02::1]`, `224.0.0.1`, and `100.64.0.1`. | WP-3 uses default-deny public-routability classification, including mapped IPv4 recursion. |
| Redirects re-enter policy | Both fetches (`http.ts:126-130` and `213-218`) omit `redirect`; the platform default follows redirects without calling `validateHttpUrl` again. | WP-3 uses `redirect:"manual"`, at most three validated hops, and an overall deadline. |
| Production cannot enable private HTTP | `http.ts:45` checks only `TOOL_HTTP_ALLOW_PRIVATE !== "1"`. With that variable set to `1` and `NODE_ENV=production`, the live loopback authorization returned `{ok:true}`. | WP-3 recognises the override only when the value is exactly `1` **and** `NODE_ENV !== "production"`; malformed input/DNS still fails closed. |
| The approval/orchestrator design needs replacement | Current `orchestrator.ts` revalidates at queue and execution (`orchestrator.ts:185-215,364-395`), uses CAS transitions (`persistence.ts:55-65,133-180`), and binds approval arguments/token hashes (`orchestrator.ts:438-580`). | Preserve it. WP-4 tests actual behaviour; it does not redesign approval crypto, CAS, the deny-list, or persistence. |
| `.env.example` is missing 14 variables | Still exactly 14 missing literal reads: `DATABASE_AUTH_TOKEN`, `DOTENV_CONFIG_QUIET`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_BASE_URL`, `NODE_ENV`, `QA_DELIVERY`, `QA_REQUEST_ID`, `TOOL_CLI_ALLOWLIST`, `TOOL_HTTP_ALLOW_PRIVATE`, `TOOL_MEDIA_API_KEY`, `TOOL_MEDIA_ARTIFACTS_DIR`, `TOOL_MEDIA_IMAGE_ENDPOINT`, `TOOL_MEDIA_IMAGE_MODEL`, `VERCEL_URL`. | WP-5 documents all 14 with real read locations and semantics. The env gate checks missing literals only; dynamic provider key-slot reads are not falsely reported as unused. |
| There is no CI | Confirmed. `.github/workflows/` does not exist. | WP-5 creates `ci.yml`; there is no existing workflow to preserve or rename. |
| `docs/AI_CONTEXT.md` is current | Its F5 trap and 22-test statement (`docs/AI_CONTEXT.md:53-56,69`) are stale on this baseline. | Update the living orientation document in WP-5 using final measured evidence, not another hard-coded inherited count. |
| Every `src/lib` dependency follows the documented direction | `src/lib/notifications/remoteExecution.ts:213-216` dynamically imports `@/app/actions` four times. This is pre-existing and unrelated to Phase 0. | Do not certify a clean global grep. Require no **new** upward imports in the Phase 0 diff and file the existing exception separately. |

---

## 2. Scope, acceptance, and sequencing

### 2.1 Phase-level acceptance criteria

Phase 0 is complete only when all are true:

- Both loader entry points import the registry, orchestrator, adapters, and real `server-only` on Node 20 and Node 22.
- The registry still contains the same frozen 17 tool entries and there is no registration API.
- An unset/empty CLI allowlist denies before a process is spawned; child environments contain no provider, approval, database, or MCP secrets; no default path resolves to the application repository.
- Every outbound HTTP connection uses an address set that passed the same classifier; no second implicit DNS resolution can select a different address; redirects cannot bypass that rule.
- `TOOL_HTTP_ALLOW_PRIVATE=1` has no private-address effect in production and never permits malformed, reserved, or multicast destinations.
- All tests named in WP-4 pass without external network access. Only the orchestrator integration tests use a disposable migrated SQLite database.
- `.env.example` contains every literal variable read under `src/` and `scripts/`, and CI enforces that contract on Node 20 and 22.
- README, `/guide`, and `docs/AI_CONTEXT.md` describe the implemented behaviour, not the pre-Phase 0 posture.
- No schema/migration, registry, deny-list, approval-token TTL/crypto, session, or client-boundary change appears in the diff.

### 2.2 Execution order and commit boundaries

Execute on the already-approved implementation branch as one CR/PR, in this order:

```text
WP-1 loaders → WP-2 CLI → WP-3 HTTP/egress → WP-4 remaining security suite → WP-5 env/docs/CI finalisation
```

- WP-2 and WP-3 each include their own regression tests in the same commit; WP-4 is **not** permission to defer adapter tests.
- WP-4 follows the adapters so it can run the complete final suite and add the remaining token/CSRF/policy/orchestrator coverage.
- WP-5 follows code changes so its env contract and documentation describe final behaviour. CI runs on the resulting PR head, not on an artificially weakened intermediate state.
- Use one conventional commit per WP. The implementation agent records each SHA in the PR rollback section.
- **Merge method:** merge commit, not squash, so the WP rollback units survive. A whole-PR revert remains available.
- Run typecheck, lint, and tests after every WP; run the full Stage 4 runbook on the final head. No `continue-on-error`, skipped assertion, or reduced timeout/result cap is allowed.

---

## 3. WP-1 — Test loader and `server-only` harness readiness (`S`)

### 3.1 Implementation

1. **`scripts/register-app-loader.mjs` — replace duplicate hook ownership with a bootstrap.** Use `module.register()` (available since Node 20.6) to register `./radof-mcp-loader.mjs` relative to `import.meta.url`. Keep the existing package-script invocation unchanged.
2. **`scripts/radof-mcp-loader.mjs` — make the shared hook implementation runtime-independent.** Keep its alias and relative resolution. For a `.ts`/`.tsx` file under `src`, read the source directly with `node:fs` and transpile it; do **not** call `nextLoad()` first and thereby ask Node 20 to recognise an unknown `.ts` extension. Preserve the `format: "module"` response and current TypeScript compiler settings.
3. Keep `npm run mcp:stdio` / `mcp:token` `--loader` compatibility and `npm test` / `radof-tool` `--import` compatibility. A later CR may remove the deprecated `--loader` spelling; Phase 0 does not require two migration changes at once.
4. Do not change `server-only`, React conditions, Next configuration, or TypeScript path aliases. Do not use `--experimental-strip-types` as a substitute for the existing compiler transform.

### 3.2 Regression tests

Create `tests/tooling-loader.test.mjs`:

- In the app-loader test process, dynamically import `@/lib/tooling/registry`, `@/lib/tooling/orchestrator`, `@/lib/tooling/adapters/http`, `@/lib/tooling/adapters/cli`, and `server-only`.
- Assert the exact 17-name manifest, unique names/versions, frozen array, and non-empty `risk`, `approval`, `timeoutMs`, and `maxResultBytes` metadata for every entry.
- Spawn a child using `radof-mcp-loader.mjs` and the same probe; require exit 0 and equivalent JSON. This keeps the second entry point under `npm test`, not just in documentation.
- Assert both entry points resolve a nested extensionless relative import. The orchestrator’s `@/db` import must also resolve `src/db/index.ts`, covering the directory-index candidate without adding a fixture module.
- The CI matrix runs this file on both Node majors. Do not assert a particular Node version inside the test.

### 3.3 Acceptance and rollback

- Node 20 and 22 probes both print `tools: 17`, `orchestrator: "function"`, and `serverOnly: "ok"`.
- Existing 38 tests remain unchanged and green.
- Revert WP-1 only after reverting dependent WPs; otherwise their tooling tests fail loudly.

---

## 4. WP-2 — `cli.run` fail-closed and subprocess hygiene (`M`)

### 4.1 Exact behaviour

Modify only `src/lib/tooling/adapters/cli.ts` in production code. `cliRunTool` remains the sole export and its registry metadata remains `write` / `required` / 30 s / 32,768 bytes.

1. **Root resolution**
   - Resolve the trust root at call time from `path.resolve(process.env.TOOLSPACE_ROOT?.trim() || "/toolspace")`.
   - Remove `WORKSPACE_ROOT = process.cwd()` entirely. There is no repository fallback.
   - The configured root must exist, be a directory, and be readable. Resolve its real path once per authorization/execution attempt and use that as the confinement baseline.
2. **Allowlist parsing**
   - Split `TOOL_CLI_ALLOWLIST` on commas, trim entries, discard blanks, and compare the complete `command` string exactly and case-sensitively.
   - Undefined, empty, whitespace-only, or comma-only input produces an empty set and **denies**. Do not add an allow-all wildcard or legacy escape flag.
   - `authorize(undefined)` also refuses when no executable is configured, preventing principal-level advertisement as an available CLI capability.
3. **Working-directory confinement**
   - Omitted `.` resolves to the validated tool root. Absolute `cwd`, `..` escape, and a symlink whose real target escapes the root deny.
   - `authorize()` performs the read-only realpath checks. `execute()` repeats them immediately before `spawn()`; passing an earlier approval is not a bypass.
   - A missing/unreadable root or target directory denies with a bounded configuration message. Do not create directories implicitly.
4. **Child environment**
   - Pass `env` explicitly to `spawn`. Copy only `PATH`, `LANG`, and `TZ` when present. Synthesize `HOME` as the validated tool root; never inherit the control-plane home directory.
   - No other variable is inherited: in particular no `*_API_KEY`, `*_SECRET`, `*_TOKEN`, `DATABASE_URL`, `TOOL_*`, `MCP_*`, npm credentials, or application configuration.
   - Preserve `shell:false`, ignored stdin, bounded stdout/stderr, and existing timeout/result budgets.
5. **Result contract**
   - Report `cwd` relative to the validated tool root (`.` for the root), not relative to `process.cwd()`.
   - Keep the command/args/exit/signal/timeout/truncation fields unchanged.

Internal helpers may be introduced, but no new public adapter export is required:

```ts
function configuredCliRoot(): string;
function parseCommandAllowlist(raw: string | undefined): ReadonlySet<string>;
async function resolveSafeCwd(relativeCwd?: string): Promise<{ root: string; cwd: string }>;
function buildChildEnvironment(root: string): NodeJS.ProcessEnv;
```

### 4.2 Error categories

Use `ToolExecutionError`, whose `safeExecutionFailure` behaviour is already defined in `src/lib/tooling/errors.ts:3-22`.

| Condition | Category | Required public detail |
| --- | --- | --- |
| Input/schema failure | `validation` | Existing bounded invalid-CLI-object message |
| Empty allowlist or command not listed | `denied` | `CLI command is not allowed by TOOL_CLI_ALLOWLIST.` |
| Missing/invalid root, absolute/escaping cwd, symlink escape | `denied` | `CLI working directory must stay inside the configured toolspace.` |
| Spawn `ENOENT` for an allowlisted executable | `not_found` | `The allowlisted CLI executable was not found.` |
| Other spawn failure | `internal` | Existing safe generic failure; never persist raw stack/env text |
| Existing per-command timeout | Existing `timedOut:true` result | Do not convert this WP into a timeout-contract redesign |

Authorization returns `{ok:false, reason}` with the same safe denial wording. Error text must not interpolate the command, path, environment name/value, or OS exception.

### 4.3 Backward compatibility and operator migration

This is an intentional breaking security change:

- Existing installations that enabled `TOOL_CLI_ENABLED` but omitted `TOOL_CLI_ALLOWLIST` lose CLI execution until they configure it. There is no configuration value that restores allow-all.
- Existing installations that relied on repository-relative `cwd` must set a dedicated absolute `TOOLSPACE_ROOT` and copy/clone only intended inputs there. `/toolspace` remains the fallback, not the repository.
- Local example (not a universal recommended binary set):

  ```dotenv
  TOOL_HARNESS_ENABLED=1
  TOOL_CLI_ENABLED=1
  TOOLSPACE_ROOT=/absolute/dedicated/toolspace
  TOOL_CLI_ALLOWLIST=node,git
  ```

- Grant only binaries required for the task. An allowlisted binary is trusted code, not sandboxed code; `node` can itself read files/network available to the process.
- Pending requests approved before deployment are re-authorized immediately before execution. If the new policy refuses one, it becomes a bounded denial; an operator must configure the toolspace and create a new request. No historical row is edited.
- The CEO direct path uses the same adapter checks and is not an escape hatch.

### 4.4 Tests landing with WP-2

Create `tests/tooling-cli.test.mjs` with environment restoration and a fresh temporary root per case:

- unset, empty, whitespace, and comma-only allowlists deny both authorization and execution;
- exact listed command succeeds; prefix/suffix/case variants and unlisted absolute paths deny;
- no-allowlist principal precheck denies;
- omitted cwd and `cwd:"."` equal the temporary root; nested cwd works;
- absolute, `..`, prefix-confusion (`root-other`), non-existent, file-as-cwd, and symlink escape inputs deny before spawn;
- a child printing `Object.keys(process.env).sort()` sees only `PATH`, `HOME`, `LANG`, `TZ` that were deliberately configured, with `HOME` equal to the root;
- synthetic OpenAI, approval, MCP, database, and npm-secret sentinels are absent;
- `shell:false` metacharacters remain literal args; existing stream truncation and timeout cases remain bounded;
- the returned cwd is toolspace-relative.

---

## 5. WP-3 — HTTP SSRF, IPv6, DNS pinning, and redirect guard (`L`; XL security governance)

### 5.1 Modules and direct dependency

Add two server-only modules and keep the two existing registry entries unchanged:

- `src/lib/tooling/net-guard.ts`: deterministic, no-I/O URL-host/address policy primitives.
- `src/lib/tooling/http-egress.ts`: DNS, pinned dispatcher, redirect, timeout, and cleanup orchestration.
- `src/lib/tooling/adapters/http.ts`: schemas and result shaping only; both `execute()` methods call the same egress helper.

Add exactly one runtime dependency:

```text
undici@7.30.2 (save-exact; package.json + package-lock.json)
```

This version supports Node `>=20.18.1`, covering the Node 20 production line and Node 22 verification line. Add `"engines": {"node": ">=20.18.1"}` to document that floor. Use `undici.fetch` with its matching `Agent`; do not pass an npm Agent to the global bundled fetch and hope their private contracts match. No `@types` package is needed. Do not import an undeclared/transitive Undici—the baseline `npm ls undici --all` is empty.

### 5.2 `net-guard.ts` export contract

```ts
import "server-only";

export type AddressClass = "public" | "private-or-local" | "reserved" | "invalid";
export interface ResolvedAddress { address: string; family: 4 | 6 }
export interface ParsedHttpDestination { url: URL; hostname: string }

export function parseHttpUrl(rawUrl: string): ParsedHttpDestination;
export function classifyAddress(address: string): AddressClass;
export function assertDestinationNameAllowed(
  destination: ParsedHttpDestination,
  options: { allowPrivate: boolean },
): void;
export function assertResolvedAddressesAllowed(
  addresses: readonly ResolvedAddress[],
  options: { allowPrivate: boolean },
): void;
export function isPrivateHttpOverrideAllowed(env: {
  TOOL_HTTP_ALLOW_PRIVATE?: string;
  NODE_ENV?: string;
}): boolean;
```

Rules:

- `parseHttpUrl` is the single pure URL syntax/normalisation entry point. It returns the normalised `URL` plus a lowercase, trailing-dot-normalised, bracket-free `hostname` for lookup/SNI policy. It accepts only HTTP(S) and rejects credentials, empty hosts, and malformed ports. It performs no DNS and makes no override decision. Redirect targets must pass through this same export.
- `assertDestinationNameAllowed` applies localhost/suffix policy and, for an IP-literal hostname, `classifyAddress` under the supplied override. A DNS hostname then proceeds to the resolved-address assertion; an IP literal still goes through the one-lookup/pinned-transport path so both execution paths have the same shape.
- Use `node:net.isIP` plus strict numeric/CIDR parsing; derive the family from the parsed address, not an untrusted `family` field. Bracket removal occurs only at URL-host extraction. Accept syntactically valid compressed or expanded IPv6 text; zone identifiers, malformed input, and non-standard numeric IPv4 supplied directly to the classifier are `invalid`.
- IPv4 parsing converts four validated octets to an unsigned 32-bit integer. IPv6 parsing expands one optional `::` into eight 16-bit groups (converting a final dotted-IPv4 group pair when present), rejects duplicate `::`/invalid group counts/non-hex groups, and accumulates a 128-bit `bigint`. CIDR membership is unsigned integer/`bigint` prefix comparison; no third-party IP parser is added.
- Classification precedence is: invalid input → mapped-IPv4 recursion → exact IPv6 loopback → other private/local ranges → reserved/special ranges → public only after all checks. This prevents the broad `::/96` reserved block from reclassifying exact `::1` and prevents a mapped address from escaping embedded-IPv4 policy.
- `assertResolvedAddressesAllowed` rejects an empty list, every `invalid`, every `reserved`, and any `private-or-local` unless `allowPrivate` is true. If **any** address is denied, no connection is made; never filter out a private address and continue to another.
- `isPrivateHttpOverrideAllowed` is exactly `TOOL_HTTP_ALLOW_PRIVATE === "1" && NODE_ENV !== "production"`.
- The development override permits only `private-or-local`; it does not permit `invalid` or `reserved`, skip DNS, disable pinning, or enable automatic redirects.
- Every throw is a bounded `ToolExecutionError` with no raw IP, hostname, DNS error, certificate error, or env value.

### 5.3 Address policy (default deny anything not established as public)

| Family | `private-or-local` (non-production override may permit) | `reserved` (always deny) |
| --- | --- | --- |
| IPv4 | `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16` | `0/8`, `192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4`; malformed input is `invalid` |
| IPv6 | `::1/128` (handled before `::/96`), `fc00::/7`, `fe80::/10`; mapped IPv4 whose embedded address is private/local | `::/128` and the other IPv4-compatible `::/96` forms, `64:ff9b::/96`, `64:ff9b:1::/48`, `100::/64`, the conservative special/tunnel block `2001::/23`, `2002::/16`, `3fff::/20`, `ff00::/8`, and anything outside `2000::/3` except a mapped public IPv4 |
| IPv4-mapped IPv6 `::ffff:0:0/96` | Recursively apply the IPv4 decision to the low 32 bits | Preserve `reserved`/`invalid`; a mapped public IPv4 may be `public` |

The conservative special-use choice intentionally denies some globally reachable protocol-assignment exceptions (for example inside `2001::/23`) rather than maintaining a large exceptions registry in Phase 0. Legitimate destinations in those ranges need a later reviewed allowlist decision, not a silent classifier relaxation.

Additional host rules:

- URL parsing accepts only `http:`/`https:`, rejects username/password, malformed ports, and empty hostnames.
- WHATWG URL normalisation runs **before** IP classification. Thus decimal/octal/hex/short IPv4 URL spellings are tested in their normalised form; the classifier itself does not emulate those encodings.
- Normalise trailing dots/case for hostname policy. Treat `localhost`, `.localhost`, `.local`, and `.internal` as private/local; DNS validation is still required when execution is allowed by the non-production override.

### 5.4 `http-egress.ts` export contract and connection algorithm

```ts
import "server-only";
import type { Dispatcher, Response as UndiciResponse } from "undici";
import type { ResolvedAddress } from "./net-guard";

export interface HttpEgressRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface HttpEgressDependencies {
  lookupAll?: (hostname: string) => Promise<readonly ResolvedAddress[]>;
  fetchImpl?: typeof import("undici").fetch;
  dispatcherFactory?: (
    hostname: string,
    pinnedAddresses: readonly ResolvedAddress[],
  ) => Dispatcher;
}

export interface HttpResponseMetadata {
  finalUrl: URL;
  redirectCount: number;
}

export async function withEgressGuard<T>(
  rawUrl: string,
  request: HttpEgressRequest,
  consume: (response: UndiciResponse, metadata: HttpResponseMetadata) => Promise<T>,
  dependencies?: HttpEgressDependencies,
): Promise<T>;
```

The dependencies are constructor-style seams for deterministic tests, not environment-controlled runtime selection. Production callers use the defaults.

For the initial URL and every redirect hop:

1. Parse and apply static host policy. Start one overall deadline that covers DNS, all hops, response-body consumption, and cleanup; do not grant a fresh timeout to each hop. Implement this with an `AbortController` plus a timeout rejection raced around lookup and consumption—an abort signal passed only to `fetch` cannot cancel `dns.lookup`. A late lookup result must be ignored after timeout.
2. Call the default `lookupAll` exactly once with `dns.lookup(hostname, {all:true, verbatim:true})`. Lookup errors, empty results, or timeout deny; no `fetch` call occurs.
3. Validate the **entire** returned set through `assertResolvedAddressesAllowed` using the pure env decision above.
4. Create a fresh per-hop Undici `Agent`. Its `connect.lookup` callback returns only a frozen copy of the already-validated address set (respecting Undici/Node `options.all` callback shape) and **never calls DNS**. Reuse of a pooled connection is limited to that hop/agent.
5. Keep the original URL hostname in the request URL and HTTP `Host`; set TLS `servername` to that hostname when it is not an IP literal. Never rewrite an HTTPS URL to `https://<pinned-ip>`, which would break SNI/certificate identity. Keep normal certificate verification enabled.
6. Call `undici.fetch` with `redirect:"manual"`, the pinned dispatcher, and the overall abort signal. Close/destroy each agent and cancel intermediate redirect bodies on every path. The callback-based API ensures the final body is consumed before final cleanup.
7. Wrap raw lookup/fetch/dispatcher errors into safe `ToolExecutionError` categories; Abort/timeout remains `timeout`. There is no fallback to global `fetch` after a guarded transport failure.

### 5.5 Redirect algorithm

Support only `301`, `302`, `303`, `307`, and `308`; a non-redirect status or a redirect status without `Location` is returned as the final response.

- Resolve `Location` against the current URL and run the complete parse → lookup → all-address classification → pinned-connection sequence again.
- Allow at most **three followed redirects**; a fourth is `denied` before lookup/fetch.
- Deny HTTPS→HTTP downgrade. HTTP→HTTPS and cross-origin public redirects remain supported after full validation.
- On every origin change, remove `authorization`, `proxy-authorization`, `cookie`, and `cookie2`; never forward a caller-supplied `host`.
- Reject hop-by-hop/framing request headers up front (`host`, `connection`, `content-length`, `transfer-encoding`, `keep-alive`, `upgrade`, `te`, `trailer`, and `proxy-authorization`) as `validation`; Undici computes the transport framing.
- Follow Fetch method semantics: `303` (except HEAD), and `301`/`302` when the method is POST, become GET with no body and no `content-*` headers. `307`/`308` preserve method/body. Other 301/302 methods are preserved.
- Return the existing `url` field as the originally approved URL for compatibility, and add `finalUrl` plus `redirectCount` to both tool results. Existing status/header/body caps and `set-cookie` response filtering remain unchanged.
- Redirect following does not mint a second human approval in Phase 0; every hop is constrained to the same public-egress policy. Changing the approval binding model is a separate ADR.

### 5.6 Adapter schemas, dependency injection, and error mapping

The external Zod object shapes, methods, size limits, and registry versions remain unchanged. Both adapters’ concrete `authorize(args)` methods call `parseHttpUrl` and `assertDestinationNameAllowed` with the pure override decision, returning a safe refusal on rejection. A DNS hostname that passes static policy is still only provisionally authorised; `execute` must complete the DNS/all-address/pinned-transport checks.

For deterministic adapter-level tests, add this factory without adding any runtime registration mechanism:

```ts
export function createHttpTools(
  dependencies?: HttpEgressDependencies,
): readonly [RegisteredToolEntry, RegisteredToolEntry]; // [browse, request]

export const HTTP_TOOLS = createHttpTools();
export const httpBrowseTool = HTTP_TOOLS[0];
export const httpRequestTool = HTTP_TOOLS[1];
```

The default tuple preserves the existing export names and browse/request order consumed by `registry.ts`. Tests call `createHttpTools` with the egress seams and execute the real schemas/authorization/response shaping; production always uses the default dependencies.

Header names are normalised only for policy comparisons; original safe header values are not logged.

| Condition | Category |
| --- | --- |
| Malformed URL, non-HTTP scheme, credentials, malformed `Location`, forbidden request framing header | `validation` |
| Private/local without permitted override, any reserved/invalid address, empty/failed DNS proof, redirect cap/downgrade | `denied` |
| Overall deadline exceeded | `timeout` |
| Guarded fetch/dispatcher failure not caused by caller validation or policy | `internal` with the existing generic safe detail |
| Destination HTTP 4xx/5xx response | Return the response as today; do not silently convert normal destination statuses into a new tool contract |

### 5.7 Tests landing with WP-3

Create `tests/tooling-net-guard.test.mjs` and `tests/tooling-http-egress.test.mjs`:

- Table-test every CIDR above, boundaries immediately inside/outside each range, and public controls `8.8.8.8`, `1.1.1.1`, `2001:4860:4860::8888`, and `2606:4700:4700::1111`.
- Include `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`, mapped public/reserved IPv4, `::`, `::1`, expanded IPv6 loopback, `fc00::1`, `fd00::1`, `fe80::1`, `ff02::1`, zone IDs, malformed hex, IPv4 multicast/CGNAT/documentation/benchmark/broadcast, and normalised `2130706433`, `0177.0.0.1`, `127.1`, `0x7f.1`. Feed bracketed/non-standard URL spellings through `parseHttpUrl` before classification and also assert that bracketed/non-standard numeric input passed directly to `classifyAddress` is `invalid`.
- Mixed public/private DNS answers deny before fetch; empty list, lookup throw, invalid family/address, and second-answer-would-be-private all fail closed. Assert exactly one lookup and no second DNS call.
- Capture the dispatcher factory and fetch options. Assert the original hostname URL, `redirect:"manual"`, pinned address callback results, TLS `servername`, and one overall signal. No test needs public internet.
- Private override: allowed only outside production for private/local; inert in production; never permits reserved/invalid.
- Redirect cases: relative, same-host HTTP→HTTPS, cross-origin public, private/mapped-IPv6 target, invalid scheme/userinfo/Location, HTTPS downgrade, fourth hop, 303 and POST 301/302 body removal, 307/308 preservation, credential stripping, intermediate body/agent cleanup.
- Test both adapters’ result shaping with injected transport: original `url`, additive `finalUrl`/`redirectCount`, existing truncation and `set-cookie` filtering.

---

## 6. WP-4 — Security-critical unit/integration suite (`M`)

### 6.1 Exact remaining files and cases

Adapter tests land in WP-2/3. WP-4 adds:

| File | Required named coverage |
| --- | --- |
| `tests/approval-token.test.mjs` | Missing/short secret returns disabled/null without logging a value; valid UUIDv4 approve/reject round trips; stable bearer hash; approver audience normalisation and different-recipient digest; tampered payload/signature/prefix; malformed base64/claims/hash/request ID/version/expiry/email; wrong signing secret; expiry at `expiresAt <= now`; 24 h constant unchanged |
| `tests/csrf.test.mjs` | Missing/short secret mints empty and verifies false; valid fixed-time round trip; uniqueness; wrong prefix/parts/random/signature; non-string and size bounds; wrong secret; expiry equality and stale token; 10-minute constant unchanged |
| `tests/tooling-policy.test.mjs` | Harness off denies unknown/known tools; each capability requires exact `1`; unknown tool/capability denies; read requires no approval; write/destructive require approval; existing `operator_direct` behaviour unchanged; `isKnownToolSource` closed set |
| `tests/tooling-orchestrator.test.mjs` | Envelope/source/idempotency validation; deny-listed resource before execution; write enters `awaiting_approval`; exact replay returns same ID without a second request; same key/different canonical args returns 409; policy revocation while pending denies; argument-hash mismatch denies; expired decision follows 410 path; concurrent double approval has one winner and one 409; exactly one execution/approval row and one ordered event per transition; terminal replay cannot execute again |
| `tests/support/tooling-test-utils.mjs` | Environment save/restore helper; isolated temp directory; scratch-DB setup/teardown. Support file is not itself a test and never defaults to a developer or remote DB |

### 6.2 Deterministic database boundary

Token, CSRF, policy, loader, classifier, HTTP, and CLI tests are DB-free and use no external network. Orchestrator tests intentionally use the **real** CAS/persistence code rather than a large ESM mock:

- Create a unique `mkdtemp` SQLite path and set `DATABASE_URL=file:<that-path>` before dynamically importing `@/db` or the orchestrator.
- Delete `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, and `DATABASE_AUTH_TOKEN` for the test process so no developer/CI remote database can win precedence.
- Run `npm run db:migrate` against that scratch URL from the helper; `npm test` must be self-sufficient even though CI also has a separate migration step.
- Seed one active owner-CEO/operator and one distinct active requester bot using only required schema columns. No real password, bearer, or provider key is used.
- Use `cli.run` with `node` allowlisted and a temp toolspace. The approved test command appends one byte to a file in that toolspace; two concurrent decisions must leave exactly one byte.
- Close the libSQL client and remove the temp tree in test teardown. Tests in one file run serially and restore every environment key.
- If these tests expose an approval/CAS defect, **stop and seek plan amendment**. Do not silently rewrite approval crypto or persistence under this test-only WP.

The PR must retain all 38 baseline tests and include every named case above. Test/assertion names are the acceptance contract; a hard-coded total is not. As a minimum review floor, the new files must contain at least 60 meaningful assertions, with no external-service mocking used to conceal a failing production policy.

---

## 7. WP-5 — `.env.example` canonical sync and CI gate (`S`)

### 7.1 Exact environment additions

Document the following 14 keys near their existing domain blocks. All secrets remain commented placeholders; no real value is added.

| Key and live read | Required documented semantics |
| --- | --- |
| `DATABASE_AUTH_TOKEN` — `src/db/index.ts:5`, `drizzle.config.ts:4` | Optional libSQL auth alias; `TURSO_AUTH_TOKEN` takes precedence; runtime-only secret |
| `DOTENV_CONFIG_QUIET` — operator/QA scripts including `scripts/radof-tool.mjs:27` | Set internally to `true` to suppress dotenv chatter; not a capability flag |
| `NEXT_PUBLIC_APP_URL` — `src/lib/tooling/token.ts:185` | Fallback approval-link origin after `APP_URL`; HTTP(S) origin only; never put tokens in it |
| `NEXT_PUBLIC_BASE_URL` — `src/lib/notifications/channels/base.ts:81` | Legacy notification-link input with the precedence caveat below; not a verified origin override and never the preferred tool-approval origin. Do not change its resolution logic in Phase 0 |
| `NODE_ENV` — auth/session rules and the new HTTP override | Normally set by Next/Docker; `production` makes `TOOL_HTTP_ALLOW_PRIVATE` inert; it is not a general capability switch |
| `QA_DELIVERY` — `scripts/qa-seed-tool-request.mjs:36` | `email`, `telegram`, or `both`; default `email`; seeder only |
| `QA_REQUEST_ID` — `scripts/qa-show-tool-request.mjs:36` | Optional request UUID for read-only evidence output; unset selects latest |
| `TOOL_CLI_ALLOWLIST` — `src/lib/tooling/adapters/cli.ts:33` | Comma-separated exact executable names; unset/empty denies all after WP-2; still requires harness+CLI flags; no wildcard/allow-all |
| `TOOL_HTTP_ALLOW_PRIVATE` — `src/lib/tooling/adapters/http.ts:45` | Exact `1` permits only private/local destinations outside production; reserved/invalid stay denied; DNS pinning and manual redirects remain active; never set in production |
| `TOOL_MEDIA_API_KEY` — `src/lib/tooling/adapters/media.ts:210` | Optional bearer for the configured image endpoint; runtime-only secret |
| `TOOL_MEDIA_ARTIFACTS_DIR` — `src/lib/tooling/adapters/media.ts:12` | Artifact output directory; current default is `toolspace-dev/artifacts` under process cwd; recommend an explicit dedicated path |
| `TOOL_MEDIA_IMAGE_ENDPOINT` — `media.ts:199,206` | Required for `media.generate_image` authorization/execution; no default |
| `TOOL_MEDIA_IMAGE_MODEL` — `media.ts:211` | Image model name; default `gpt-image-1` |
| `VERCEL_URL` — `src/lib/notifications/channels/base.ts:82-83` | Deployment hostname fallback used when constructing an HTTPS notification base URL; no protocol or secret |

**Observed documentation hazard:** `publicBaseUrl()` at `src/lib/notifications/channels/base.ts:80-86` combines `??` and `?:` such that `NEXT_PUBLIC_BASE_URL` participates in the condition but is not directly returned. Phase 0 must not advertise it as a verified working origin override. Its `.env.example` entry carries that warning and points operators to `APP_URL` for tool approvals; fixing the precedence expression is a separate CR, not a drive-by edit in this one.

Add `tests/env-example.test.mjs`:

- Recursively scan only source extensions under `src/` and `scripts/` for literal `process.env.NAME`, `process.env["NAME"]`, and `process.env['NAME']` reads.
- Parse active or commented `NAME=` entries in `.env.example` and assert `codeKeys - exampleKeys` is empty, printing every missing key with file:line locations.
- Do not assert `exampleKeys - codeKeys` is empty: provider/model key slots and some flags are constructed dynamically and would be false positives.
- `npm test` therefore becomes the local and CI gate. Document the literal-read limitation in the test comment; a future dynamic-key change requires reviewer inspection.

### 7.2 Workflow to create

Create `.github/workflows/ci.yml` with no secrets and no write permissions:

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true
jobs:
  verify:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        node: [20, 22]
    env:
      NEXT_TELEMETRY_DISABLED: "1"
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: ${{ matrix.node }}
          cache: npm
      - run: npm ci --ignore-scripts
      - run: npm run typecheck
      - run: npm run lint
      - run: npm test
      - run: npm run build
      - name: Scratch SQLite migration and operator health
        shell: bash
        run: |
          DB_PATH="${{ runner.temp }}/ratih-ci-${{ matrix.node }}.db"
          export DATABASE_URL="file:$DB_PATH"
          unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN DATABASE_AUTH_TOKEN
          rm -f "$DB_PATH" "$DB_PATH-shm" "$DB_PATH-wal"
          npm run db:migrate
          npm run radof-tool -- health --json
```

Every step is blocking; do not add `continue-on-error`. Branch protection/required-check configuration is a subsequent human GitHub action, not something the agent can claim from creating YAML.

### 7.3 Documentation sync in the same WP

- `README.md`: update current-command counts from measured final evidence; replace “optional CLI allowlist” and unqualified SSRF statements; describe the non-production private override, pinned DNS, redirect cap, minimal child env, CI, and new runtime floor. Dated historical verification notes may remain only when clearly labelled historical.
- `src/components/guide/diagrams.ts`: add a `tool-egress-boundary` Mermaid diagram showing orchestrator re-authorization → CLI allowlist/realpath/minimal env or HTTP URL/DNS/all-address/pinned-TLS/manual-redirect guards → bounded result. Caption states that write tools still require human approval and this is not a container sandbox.
- `docs/AI_CONTEXT.md`: retire the stale F5/22-test trap, record the loader runtime contract and new security tests, update verification evidence, and mention the pre-existing `remoteExecution.ts` dependency-direction exception without normalising new violations.
- `docs/agentic-change-request-workflow.md`: replace “green CI once configured” with the actual `ci.yml` check; retain human review/merge gates.
- `.github/PULL_REQUEST_TEMPLATE.md`: add `npm test` and Node 20/22 CI evidence to the verification checklist.
- Do not edit the timestamped review/gap-analysis artifacts to rewrite their historical claims.

---

## 8. Touch map, invariants, and non-goals

### 8.1 File-by-file production/infra touch map

| File | WP | Exact planned change |
| --- | --- | --- |
| `scripts/register-app-loader.mjs` | 1 | Become a `register()` bootstrap for the shared MCP hook implementation |
| `scripts/radof-mcp-loader.mjs` | 1 | Read/transpile TypeScript directly; retain alias+relative hooks and `--loader` compatibility |
| `src/lib/tooling/adapters/cli.ts` | 2 | Fail-closed allowlist; `TOOLSPACE_ROOT` realpath confinement; explicit child env; bounded error categories |
| `src/lib/tooling/net-guard.ts` **new** | 3 | Pure address/override exports in §5.2; `server-only`; no I/O |
| `src/lib/tooling/http-egress.ts` **new** | 3 | Guarded DNS/pinned Undici/redirect/timeout API in §5.4; `server-only` |
| `src/lib/tooling/adapters/http.ts` | 3 | Delegate both executions to `withEgressGuard`; retain schemas/metadata/caps; add final URL metadata |
| `package.json` | 3 | Add exact `undici@7.30.2`; add Node `>=20.18.1` engine; scripts otherwise unchanged |
| `package-lock.json` | 3 | Regenerate only through npm for the direct dependency/engine change; review the dependency delta |
| `.env.example` | 2/3/5 | Add the 14 missing keys and final CLI/HTTP security semantics; placeholders only |
| `.github/workflows/ci.yml` **new** | 5 | Node 20/22 blocking verification pipeline in §7.2 |
| `src/components/guide/diagrams.ts` | 2/3/5 | Add/update the egress-boundary guide diagram |
| `README.md` | 2/3/5 | Update harness/security/configuration/verification claims |
| `docs/AI_CONTEXT.md` | 1/5 | Remove stale loader/test claims and record final verification/invariant exception |
| `docs/agentic-change-request-workflow.md` | 5 | Reference the real CI gate |
| `.github/PULL_REQUEST_TEMPLATE.md` | 5 | Add test/matrix evidence checkboxes |

New tests are exactly those named in WP-1 through WP-5. `src/lib/tooling/token.ts`, `csrf.ts`, `policy.ts`, `orchestrator.ts`, `persistence.ts`, `registry.ts`, and `contracts.ts` are **read/test-only** unless a human approves a plan amendment.

### 8.2 Five-invariant check

1. **One-way dependencies:** all new production modules live under `src/lib/tooling` and import only Node, Undici, and sibling tooling contracts/errors. They must not import app/components/db. The diff must contain no added `@/app` or `@/components`. The four existing upward imports in `src/lib/notifications/remoteExecution.ts:213-216` are explicitly outside scope, so global invariant compliance cannot honestly be claimed; Phase 0 must leave the exception no worse and a separate CR must own it.
2. **Server-side authorization on every write:** no principal, cookie, rank, route, or approval logic changes. Adapter policy is checked at queue and again in `execute`; direct helper modules remain `server-only` and are not new ingress routes.
3. **Append-only tables:** no schema/migration change and no new update/delete path. Scratch integration tests may create disposable rows/files only under their temp roots. `tool_execution_events` remains append-only.
4. **Frozen 17-tool registry:** `registry.ts` is untouched. The loader test asserts the exact existing manifest and frozen array; no runtime registration or new tool is added.
5. **Flags default off/fail closed:** CLI empty allowlist now denies. HTTP private override requires exact `1` and non-production. Existing capability and secret semantics, including the 24 h/10 min token TTLs, remain unchanged.

### 8.3 Explicit non-goals / residual boundaries

- No DeepAgents/LangGraph package, graph persistence, resumable chat, todo middleware, sub-agent, or Phase 1 runtime.
- No container/VM sandbox, seccomp, process-tree isolation, network namespace, or claim that an allowlisted binary is untrusted-safe. Phase 2 still owns `SandboxBackendProtocol`; realpath checks are not a race-free OS sandbox.
- No generic egress proxy, provider/media/Agent-Swarm fetch hardening, or application-wide firewall claim. This plan covers only `http.browse` and `http.request`; `media.generate_image` and other outbound paths require separate review before unattended use.
- No registry/tool count, DB deny-list, approval crypto/TTL, session/auth model, schema, migration, or append-only-table redesign.
- No streaming-body memory refactor, response-cap increase, timeout reduction, or arbitrary runtime/dependency upgrade. The single Undici dependency is the sole justified runtime addition.
- No F7 rate-limit, CSP/header, DB filename, personal tunnel, `publicBaseUrl()` precedence, or the pre-existing upward-import refactor.
- No automatic `npm audit fix`. The baseline’s one critical audit report must be triaged as its own security CR; this plan neither hides nor claims to remediate it.
- No branch-protection settings, deployment, production flag flip, human approval, merge, or release by an agent.

---

## 9. Risk register and rollback playbook

### 9.1 Risks and detectors

| Risk | Detector / release signal | Containment |
| --- | --- | --- |
| Pinned HTTPS breaks SNI, virtual hosting, or certificate identity | Dispatcher unit test asserts original URL + `servername`; human-approved public HTTPS smoke on Node 20 and 22; watch `internal`/`timeout` tool failures | `TOOL_HTTP_ENABLED=0`; revert WP-3 |
| Any-private fail-closed rule blocks split-horizon/CDN hostname with mixed answers | Mixed-address unit test; staging smoke against the real hostname; `denied` category spike | Use a public-only endpoint or reviewed non-production override; never silently filter addresses |
| Redirect method/header handling changes a legitimate integration | 301/302/303/307/308 tests, downgrade/cap tests, staging request evidence | Disable HTTP capability or revert WP-3; do not restore automatic redirects |
| Agent/Undici version mismatch or Node runtime regression | Exact pin + lockfile, `npm ci`, Node 20/22 matrix, public HTTPS smoke | Revert WP-3; no fallback to an undeclared Undici |
| CLI fail-closed breaks QA/operator automation | WP-2 tests plus operator migration smoke with explicit root/allowlist; monitor `denied` reasons | `TOOL_CLI_ENABLED=0` for containment; fix configuration; code revert requires security review |
| Minimal env breaks tools expecting home config/npm credentials | Child-env test and representative approved command in a disposable toolspace | Put non-secret config inside toolspace; do not re-inherit secrets; revert only with approval |
| Realpath/symlink race is mistaken for full sandboxing | Security review and guide/README wording; no claim beyond Phase 0 | Keep write approval on; prioritise Phase 2 container isolation |
| Loader refactor resolves different code or breaks MCP on Node 20 | Dual-entry/dual-runtime import probes, full test matrix, `mcp:stdio` startup smoke | Revert WP-1 after later dependent WPs |
| Env tests leak real developer secrets or touch a real DB | Tests use synthetic values; scratch helper clears Turso variables and asserts file URL under temp; diff secret review | Stop verification, rotate exposed value through human process, do not commit output |
| CI exposes pre-existing failures/warnings | Blocking Node 20/22 jobs; compare against this measured baseline; eight known build warnings are not hidden | Fix within scope or amend plan; never `continue-on-error` |
| Existing critical npm audit item is lost amid Phase 0 work | Record install/audit delta in PR; separate linked security CR | Do not bulk upgrade in this CR; human prioritisation before Phase 1 |
| Pre-existing `src/lib → app` exception is normalised into new code | Added-line diff check for `@/app` / `@/components`; human architecture review | Revert offending WP; file separate refactor CR |

### 9.2 One-command rollback units

The implementation agent must replace every placeholder with the actual commit SHA in the PR before review. Revert in reverse dependency order (WP-5 → WP-4 → WP-3 → WP-2 → WP-1) when removing more than one.

| Unit | One-command code rollback | Immediate safe containment |
| --- | --- | --- |
| WP-1 | `git revert --no-edit <wp-1-commit-sha>` | None; dependent tooling tests will require later WPs to be reverted first |
| WP-2 | `git revert --no-edit <wp-2-commit-sha>` | Set `TOOL_CLI_ENABLED=0`; do **not** emergency-restore allow-all by convention |
| WP-3 | `git revert --no-edit <wp-3-commit-sha>` | Set `TOOL_HTTP_ENABLED=0`; private override is not a production mitigation |
| WP-4 | `git revert --no-edit <wp-4-commit-sha>` | None; never delete a newly failing test merely to make a later revert green |
| WP-5 | `git revert --no-edit <wp-5-commit-sha>` | Human may temporarily un-require the CI check only with an documented incident decision; code checks still run locally |
| Entire Phase 0 merge | `git revert -m 1 --no-edit <phase-0-merge-commit>` | Disable both CLI and HTTP capabilities before the revert deploys |

There is no rollback SQL because no persistent schema or data migration is permitted. Runtime rollback is a human release action followed by an incident note and reopened CR.

---

## 10. Stage 4 verification runbook

Run from a clean checkout at the PR head. The verifier is read-only with respect to product data and external services. Use synthetic values and disposable directories only.

### 10.1 Clean verification

```bash
git status --short
node --version
npm --version
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npm run build
```

Expected:

- initial `git status --short` is empty;
- every command exits 0;
- all 38 baseline tests plus every newly named test run, with `# fail 0` and no skipped/todo security test;
- build succeeds with 31 page files and 21 API route files unless a separately linked CR changed them;
- the eight known tracing warnings may remain, but no new warning is introduced. Record the final test count rather than copying 22 or 38 into living docs.

### 10.2 Loader probes on both runtime majors

Run this probe through **both** loader entry points on Node 20 and 22 (CI matrix evidence is acceptable; repeat locally when changing a loader):

```bash
npx --yes node@20 --conditions=react-server --import ./scripts/register-app-loader.mjs --input-type=module -e '
const r=await import("@/lib/tooling/registry");
const o=await import("@/lib/tooling/orchestrator");
await import("@/lib/tooling/adapters/http");
await import("@/lib/tooling/adapters/cli");
await import("server-only");
console.log(JSON.stringify({node:process.version,tools:r.TOOLS.length,frozen:Object.isFrozen(r.TOOLS),orchestrator:typeof o.submitToolRequest,serverOnly:"ok"}))'

npx --yes node@20 --conditions=react-server --loader ./scripts/radof-mcp-loader.mjs --input-type=module -e '
const r=await import("@/lib/tooling/registry");
const o=await import("@/lib/tooling/orchestrator");
await import("server-only");
console.log(JSON.stringify({node:process.version,tools:r.TOOLS.length,orchestrator:typeof o.submitToolRequest,serverOnly:"ok"}))'
```

Repeat with `node@22`. Expected each time: exit 0, `tools:17`, `frozen:true` where printed, `orchestrator:"function"`, and `serverOnly:"ok"`. A deprecation warning on the legacy MCP spelling is acceptable; an unknown extension, missing `registerHooks`, or mocked `server-only` is not.

### 10.3 Scratch migration, health, and boot smoke

```bash
SCRATCH="$(mktemp -d)"
export DATABASE_URL="file:$SCRATCH/verify.db"
unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN DATABASE_AUTH_TOKEN
npm run db:migrate
npm run radof-tool -- health --json
npm run radof-tool -- tools list --json
npm start >"$SCRATCH/next.log" 2>&1 &
APP_PID=$!
trap 'kill "$APP_PID" 2>/dev/null || true; rm -rf "$SCRATCH"' EXIT
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/api/health; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3000/api/health
```

Expected: migrations apply; health command exits 0 with `ok:true`; tools list contains exactly the existing 17 names; both HTTP health curls return `{"ok":true}`. Kill the server and remove the scratch directory via the trap.

### 10.4 Env and invariant gates

```bash
node --test tests/env-example.test.mjs
git diff --check origin/main...HEAD
BASE="$(git merge-base origin/main HEAD)"
test -z "$(git diff --name-only "$BASE"..HEAD -- \
  src/lib/tooling/registry.ts src/db drizzle)"
if git diff --unified=0 "$BASE"..HEAD -- src/lib | \
  grep -E '^\+.*@/(app|components)'; then
  echo 'New upward dependency introduced'; exit 1
fi
```

Expected: env contract passes; no whitespace error; no registry/schema/migration file appears; no added upward import appears. Review `git diff "$BASE"..HEAD -- package.json package-lock.json` and confirm the only runtime package addition is exact `undici@7.30.2` plus its lock records and the Node engine declaration.

### 10.5 Human-gated adapter smoke (not delegated to the verifier)

A human operator must attach evidence for:

1. An approved `cli.run` using a dedicated disposable toolspace and minimal allowlist, proving cwd is inside that root and synthetic secret sentinels are absent.
2. An approved `http.browse` to a known public HTTPS URL on Node 20 and Node 22 (or the exact production image plus one Node 22 verifier), proving certificate validation/SNI, status/body shaping, and final URL metadata.
3. A controlled staging redirect chain covering one relative hop and one cross-origin hop, plus a denied private target. No production internal service is used as a test target.
4. Production configuration with `TOOL_HTTP_ALLOW_PRIVATE=1` deliberately present in a disposable environment: loopback still denies. Remove the variable after the negative test.

The verifier may supply mock/unit evidence but may not execute these write-class tools without the exact pending human approvals required by workflow §8.

---

## 11. Readiness checklist for Phase 1 (LangGraph / DeepAgents core)

Phase 1 planning may start only after every applicable box is evidenced:

- [ ] This plan and ADR-0001 carry explicit human approval; WP-2/WP-3 sensitive-path review and WP-3’s second approval are recorded.
- [ ] All five WPs are merged; Node 20 and 22 `ci` checks are green on the merge commit; a human has made `ci / verify (20)` and `ci / verify (22)` required checks.
- [ ] Both loader entry points and real `server-only` pass on both runtimes; no loader mock/shim exists.
- [ ] Frozen 17-tool manifest, DB deny-list, approval CAS, 24 h approval TTL, 10 min CSRF TTL, and all append-only guarantees are unchanged.
- [ ] CLI unset/empty allowlist denial, toolspace confinement, and secret-free child environment have automated and human-approved smoke evidence.
- [ ] HTTP IPv4/IPv6/mapped/special-use tables, mixed-DNS fail-closed behaviour, single lookup, pinned dispatcher, TLS SNI, redirect cap/method/header rules, and production override guard have automated evidence.
- [ ] Public HTTPS and controlled redirect smoke evidence is attached by a human; no unresolved SNI/certificate defect remains.
- [ ] `.env.example` literal-read delta is empty; operators have migration instructions for CLI allowlist/toolspace and the non-production private override.
- [ ] README, `/guide`, AI context, and PR template match the shipped flow; no living document still says 22 tests or that the loader cannot import tooling.
- [ ] The only new runtime dependency is the reviewed exact Undici pin; its audit delta is recorded. The pre-existing critical npm audit report has a separately owned remediation CR.
- [ ] No new `src/lib → app/components` import was introduced; the existing `remoteExecution.ts` exception has a separately owned CR or an explicit human architecture decision before Phase 1 expands the runtime.
- [ ] Residual boundaries are accepted in writing: Phase 0 is not a process sandbox and does not harden media/provider/Agent-Swarm egress. Phase 1 must not advertise unattended execution or universal egress isolation.
- [ ] A separate Phase 1 ADR evaluates durable checkpoints, `interrupt()`/`Command({resume})`, approval resumption, token-spend telemetry, and any DeepAgents/LangGraph dependencies against this now-testable boundary.

### Sign-off decisions for this plan

1. **Fail-closed CLI is intentionally breaking:** accept operator migration with no allow-all compatibility flag.
2. **Direct Undici dependency:** accept exact `undici@7.30.2` and Node `>=20.18.1` rather than a larger custom `node:http/https` client or an undeclared transitive import.
3. **Conservative public-IP policy:** accept denial of special/tunnel ranges and any hostname with a mixed public/private answer; no “pick the public one” fallback.
4. **Redirect compatibility:** accept manual Fetch-like redirect semantics, HTTPS-downgrade denial, credential stripping, and three-hop cap instead of same-origin-only redirects or automatic following.
5. **Residual isolation:** accept that realpath+allowlist+minimal env is an interim boundary, not a replacement for Phase 2 containers.
6. **Governance:** accept merge-commit history for reversible WP units and two human approvals for WP-3.
7. **Known unrelated debt:** accept that the existing npm audit item and `remoteExecution.ts` upward imports are separately tracked, not silently fixed or omitted from evidence.

**Status remains `draft — awaiting human approval` until these decisions are explicitly approved.**
