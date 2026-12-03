/**
 * Mermaid sources used by the guide.
 *
 * These are static strings authored in this repository — never user input. The guide
 * renders them with Mermaid's `securityLevel: "strict"` (see `MermaidDiagram.tsx`), so
 * labels stay plain text and no click handlers or HTML labels are emitted.
 */
export interface GuideDiagram {
  key: string;
  title: string;
  caption: string;
  chart: string;
}

export const GUIDE_DIAGRAMS: GuideDiagram[] = [
  {
    key: "data-flow",
    title: "Where the data comes from",
    caption: "Pages read one workspace DTO; writes only happen through server actions that re-check the rules.",
    chart: `flowchart TD
  A["Browser<br/>office, boards, consoles"] --> B["Next.js pages<br/>server components"]
  B --> C["data.ts: getWorkspace()"]
  C --> D[("SQLite / libSQL<br/>Drizzle schema")]
  C --> E["seed.ts<br/>demo records + SDLC backfill"]
  E --> D
  A --> F["Server actions<br/>src/app/actions.ts"]
  F --> G{"project-policy.ts<br/>role and load rules"}
  G -->|allowed| D
  G -->|refused| H["Error returned to the UI<br/>nothing is written"]
  F --> I["project_activity<br/>audit trail"]
  I --> D`,
  },
  {
    key: "clean-enterprise",
    title: "Starting a clean enterprise",
    caption: "A CEO-confirmed, atomic transition archives rather than deletes history and gates only demo backfills; project lifecycle and skills remain available.",
    chart: `flowchart TD
  A[CEO console: choose scope + type CLEAN START] --> B{"Server validates CEO, scope, phrase and active work"}
  B -->|invalid / nothing to do| C["Specific error; no write"]
  B -->|valid| D["SQLite transaction"]
  D --> E["Archive active projects and chats; dismiss inbox; check out visitors"]
  D --> F["audit_runs + capped audit_archive_marks"]
  D --> G["enterprise_resets with actor-name snapshot"]
  D --> H{"clean_enterprise?"}
  H -->|yes| I["Soft-retire staff; preserve history, models, skills and office slots"]
  H -->|no| J["Keep the team"]
  I --> K["enterprise-mode = clean"]
  J --> K
  K --> L["Suppress demo/context/sprint/finance backfills"]
  K --> M["Keep seven-phase lifecycle and skills active"]`,
  },
  {
    key: "context-assembly",
    title: "How shared and rank-scoped context reach a model",
    caption:
      "The shared context is composed from live records on every call; rank-scoped documents are filtered against the speaking bot's rung, so a junior bot never receives a senior note.",
    chart: `flowchart TD
  A["Chat, stand-up, meeting or SDLC report"] --> B["getWorkspace()"]
  B --> C["context_documents<br/>audience = most junior rank"]
  B --> D["assistant_settings<br/>shared_context"]
  B --> E["projects, project_activity, meetings"]
  B --> O["active agents + organization units<br/>CEO, roster and reporting lines"]
  D --> F["composeSharedContext()<br/>Markdown with authoritative org facts + live sections"]
  E --> F
  O --> F
  F --> G["getContextPrompt(rank)"]
  C --> H{"audience level<br/>>= speaking bot level?"}
  H -->|yes| G
  H -->|no| I["Withheld from this bot"]
  G --> J["System prompt<br/>Markdown context block"]
  K["skills.definition<br/>edited on /skills"] --> J
  J --> L["callProvider()"]
  L -->|no key or failure| M["Local assistant from records"]`,
  },
  {
    key: "chat-skills",
    title: "A chat turn, including skills and the local fallback",
    caption:
      "Assigned skills and their definitions are part of the system prompt, so a bot answers from its specialism. With no key or a failed provider call, the local assistant answers from records instead. The stored reply is rendered as escaped text: page buttons come from a code-owned catalogue, record-specific markers are verified against live rows, and safe bare or labelled URLs are linked. Votes and clicks become separate append-only validation events, not audit or AI-call rows. For the owner-CEO, one verified marker may render a decision button, but only a second confirmation posts to the existing harness route.",
    chart: `flowchart TD
  U["Owner asks a bot a question"] --> L["Load the last turns<br/>+ rolling session memory"]
  L --> P["buildSystemPrompt()<br/>master prompt, role, persona,<br/>assigned skills, relevant records"]
  P --> K{"resolveKey(model)<br/>is a key configured?"}
  K -->|yes| M["Provider call<br/>OpenAI / Anthropic / Gemini / OpenCode"]
  M -->|reply| S["Save reply with the model label"]
  M -->|error| F["localAnswer() from workspace records"]
  K -->|no| F
  F --> S2["Save reply labelled local assistant"]
  S --> D["resolveChatDeepLinks()<br/>live project rows + owner/bot sessions"]
  S2 --> D
  D --> V["parseChatContent()<br/>text, safe links, verified chips"]
  V --> R["Shown in the chat panel<br/>optimistic local votes and clicks"]
  R -->|"POST /api/chat/feedback<br/>server-resolved owner + message"| FB[("chat_feedback<br/>append-only votes and redacted clicks")]
  FB --> SUM["Owner-CEO /chats summary<br/>180-day archive-only rule"]
  V --> DEC["Owner-CEO only: one verified<br/>decide marker -> typed button"]
  DEC --> CONF["First press: confirmation card<br/>tool name + requestor only"]
  CONF -->|"second press + CSRF"| HARNESS["POST /api/tool-approvals/:id<br/>the one harness executor"]
  HARNESS --> ONCE["Policy + challenge + CAS<br/>runs at most once, own audit event"]`,
  },
  {
    key: "meetings",
    title: "How a bot-to-bot meeting is authorised and written",
    caption:
      "A revocable staff session resolves the shared account, then the server re-reads its linked active owner-CEO and re-runs checkInvite. Every participant's skills and open tasks feed the transcript.",
    chart: `flowchart TD
  R["staff session + auth_users.is_operator<br/>re-read and validated"] --> C["Server-resolved owner-CEO<br/>not a request field"]
  C --> K{"Meeting kind"}
  K -->|discussion| D1["Invitee junior or on the same rung"]
  K -->|urgent summon| D2["Operator is GM or above<br/>invitee is in the operator's own team"]
  K -->|small talk| D3["Every invitee is strictly junior"]
  D1 -->|invites upward| NO["Refused server-side<br/>no meeting is stored"]
  D2 -->|peer or other team| NO
  D3 -->|peer invited| NO
  D1 --> OK["checkInvite authorises"]
  D2 --> OK
  D3 --> OK
  OK --> T["Operator's model writes the transcript<br/>from participants' skills and open tasks"]
  T -->|no key or provider error| L["localDiscussion() from verified records"]
  T --> S["Stored in meetings"]
  L --> S
  S --> V["Shown on the org chart and in the office"]
  S --> B["The invited bots walk to the booked room"]`,
  },
  {
    key: "delegation-fanout",
    title: "How delegated work is verified, bounded and kept advisory",
    caption:
      "CR-3B runs sub-agent work synchronously and only when the gates are exactly true. Every child is re-verified from the database before any child runs, so one unverified child refuses the whole batch. A meeting fans out only when all attendees share one active project; a phase review only when its reviewers do. Only validated findings reach the artifact or transcript, and no model output can approve or complete a phase.",
    chart: `flowchart TD
  G{"SDLC_DELEGATION_ENABLED<br/>exactly true?"}
  G -->|no| OFF["Typed disabled refusal<br/>zero database reads<br/>legacy path unchanged"]
  G -->|yes| S{"SDLC_FANOUT_PHASE_ARTIFACTS_ENABLED<br/>exactly true?"}
  S -->|no| LEG["Legacy single-author review + report"]
  G -->|yes| MF{"Meeting: SDLC_FANOUT_MEETINGS_ENABLED<br/>and one common active project?"}
  MF -->|no| MLEG["localDiscussion transcript<br/>legacy path, byte for byte"]
  MF -->|yes| MC["One bounded inference per guest<br/>identity from the database<br/>transcript built only from findings"]
  MC --> MW["Stored in meetings<br/>source: model, label: Sub-agent panel"]
  MLEG --> MW
  S -->|yes| A["Admission: gate, shape,<br/>recursion guard, rank direction"]
  A --> M{"Every child in<br/>agents x project_members x active projects?"}
  M -->|one fails| REF["Whole batch refused<br/>no child runs, nothing written"]
  M -->|all pass| C["One bounded inference per child<br/>own model slot and own identity<br/>cap 8, concurrency 2, 45 s bound"]
  C --> P["parseDelegationFindings<br/>strict schema, size caps, redaction"]
  P --> K{"Any validated finding?"}
  K -->|no| LEG
  K -->|yes| R["Review: advisory sections quoted as data<br/>source: model, fixed composite label"]
  R --> H["Staff action publishes<br/>requireStaffAccess"]
  LEG --> H
  H --> W["project_reports written only here"]`,
  },
  {
    key: "phase-gates",
    title: "How a phase gate keeps authority human and evidence-bound",
    caption:
      "CR-3D evaluates gates only when the exact flag is true. Evidence and reviewer separation are re-resolved inside one write-serialized transaction; an approved staff decision is mandatory, bounded risk acceptance can cover only an emitted deterministic/RASQ finding, and advisory output never changes eligibility.",
    chart: `flowchart TD
  F{"SDLC_PHASE_GATES_ENABLED<br/>exactly true?"}
  F -->|no| LEG["Legacy lifecycle writer<br/>no gate reads or writes"]
  F -->|yes| E["Collect bounded evidence<br/>artifacts, reports, RASQ links/snapshots/runs"]
  E --> V["Evaluate all seven verdicts<br/>336h freshness and provenance"]
  V --> R{"Independent reviewer<br/>agent + configured model slot?"}
  R -->|no| B["Blocked: reviewer separation"]
  R -->|yes| D{"Approved staff decision<br/>exact project/phase/digest?"}
  D -->|no| B2["Blocked: decision required"]
  D -->|yes| K{"Every blocking finding covered?<br/>risk acceptance exact + unexpired"}
  K -->|no| B3["Blocked: evidence or risk"]
  K -->|yes| W["Conditional completed write<br/>BEGIN IMMEDIATE transaction"]
  W --> N["Next phase starts in the same transaction<br/>activity and status requests"]
  A["Local / fan-out / model review<br/>Advisory — not approval"] -.-> V`,
  },
  {
    key: "sdlc-styles",
    title: "Seven SDLC phases, five management styles",
    caption:
      "The lifecycle never forks. A style only regroups the same seven phases into stages, names the gates and picks the management chart.",
    chart: `flowchart LR
  subgraph SDLC["Seven SDLC phases, identical on every project"]
    direction LR
    P1["1 Planning"] --> P2["2 Analysis"] --> P3["3 Design"] --> P4["4 Coding"] --> P5["5 Testing"] --> P6["6 Deployment"] --> P7["7 Maintenance"]
  end
  PR["PRINCE2<br/>6 stages, board gates"] -.-> SDLC
  WF["PMBOK / Waterfall<br/>sequential baselines"] -.-> SDLC
  AG["Agile / Scrum<br/>two-week sprints"] -.-> SDLC
  HY["Hybrid<br/>waterfall gates + sprints"] -.-> SDLC
  KB["Lean / Kanban<br/>WIP-limited flow"] -.-> SDLC`,
  },
  {
    key: "governance",
    title: "Who may change the project board",
    caption: "The kirin-project-role cookie selects a simulated view, not an identity. Every rule is re-read server-side.",
    chart: `flowchart TD
  A["Operator view<br/>kirin-project-role cookie"] --> B{"CTO view?"}
  B -->|yes| C["Open or archive any project<br/>including priority 1 and 2"]
  C --> D["Ask IT Management for a status update"]
  B -->|no| E["IT Management<br/>Manager, GM and VP"]
  E --> F["Open or archive priority 3 to 5<br/>or any bug fix / patch"]
  E --> G["Staff the team and move the SDLC phase"]
  D --> H["project_status_requests row"]
  H --> G
  E --> I["A bot is on at most N active projects<br/>CEO-configurable limit"]
  G --> J["project_activity entry"]`,
  },
  {
    key: "bot-communication",
    title: "Bot communication and skills, end to end",
    caption:
      "Skills reach a bot two ways: its own system prompt and the facts about the people and projects it is asked about.",
    chart: `sequenceDiagram
  participant O as Owner
  participant UI as Office chat
  participant API as /api/chat
  participant W as Workspace records
  participant B as Bot model
  O->>UI: What are you working on?
  UI->>API: agentId, sessionId, message
  API->>W: history, memory, roster, skills, tasks
  API->>B: system prompt with role, persona and skills
  alt model key configured
    B-->>API: reply
  else no key or provider error
    API-->>API: localAnswer from records
  end
  API->>UI: reply plus source label
  UI-->>O: answer labelled model or local assistant`,
  },
  {
    key: "tool-approval-loop",
    title: "A tool call from chat to a decision",
    caption:
      "Agent chat runs plain text inference first, then suggests available tools if the bot can use any. Once opted in, reads run inside the turn and writes stop at a human, who decides once through an authenticated POST.",
    chart: `flowchart TD
  A["User message"] --> B{"Opted into tools (useTools)<br/>or confirmation token?"}
  B -->|no| C["Text inference first<br/>no tools advertised"]
  C --> C2{"Agent has available tools?"}
  C2 -->|yes| C3["Suggest matching tools<br/>user may opt in next"]
  C2 -->|no| G["Plain text reply"]
  B -->|yes| B2{"Harness + AI tool flags on?<br/>provider speaks tools?"}
  B2 -->|no| C
  B2 -->|yes| D["Advertise only granted tools<br/>built from the static registry"]
  D --> E["Provider round<br/>native tool calls"]
  E --> F{"Native call envelope?"}
  F -->|no, prose only| G2["Treat as the final answer"]
  F -->|yes| H{"Arguments valid<br/>and tool known?"}
  H -->|no| I["Failed call, bounded reason<br/>returned to the model"]
  H -->|yes| J{"Tool risk"}
  J -->|read| K["Orchestrator runs it inline<br/>result ≤ 50,000 bytes"]
  K --> L["Result fed back to the same turn"]
  J -->|write| M["Persisted awaiting_approval<br/>nothing executed"]
  M --> N["Signed 24h challenge<br/>only its hash stored"]
  N --> O["Approval mail to TOOL_APPROVER_EMAILS"]
  O --> P["GET review page<br/>no state change"]
  P --> Q["POST: session + CSRF + bearer"]
  Q --> R{"Bearer, audience, hash,<br/>policy and status still valid?"}
  R -->|no| S["Fail closed: 401 / 403 / 409 / 410"]
  R -->|yes| T["Compare-and-set approved"]
  T --> U["Runs exactly once<br/>succeeded or failed"]
  L --> E`,
  },
  {
    key: "tool-egress-boundary",
    title: "The CLI and HTTP execution boundaries",
    caption:
      "The orchestrator re-authorizes immediately before execution. Write tools still require a human approval decision. These checks bound the built-in CLI and HTTP tools; they are not a container sandbox, process isolation boundary, or application-wide egress firewall.",
    chart: `flowchart TD
  A["Approved request or read call"] --> B["Orchestrator re-authorizes<br/>arguments, policy and tool predicate"]
  B --> C{"Registered adapter"}
  C -->|"cli.run"| D["Exact case-sensitive allowlist<br/>unset or blank denies all"]
  D --> E["Real toolspace and cwd realpath<br/>absolute, escaping and symlink escapes denied"]
  E --> F["Spawn without a shell<br/>stdin ignored; bounded streams and timeout"]
  F --> G["Child environment only<br/>PATH · synthesized HOME · LANG · TZ"]
  C -->|"http.browse / http.request"| H["Normalize HTTP(S) URL<br/>classify numeric IPv4 and IPv6"]
  H --> I["One DNS lookup per hop<br/>validate every returned address"]
  I --> J["Fresh pinned Undici agent<br/>original Host, HTTPS SNI and certificates"]
  J --> K["Manual redirect handling<br/>three hops; deny downgrade; strip credentials"]
  K -->|"next validated hop"| H
  G --> L["Bounded tool result<br/>safe error category and audit event"]
  K -->|"final response"| L
  M["Non-production override only<br/>private/local, never reserved or invalid"] -.-> I`,
  },

];

GUIDE_DIAGRAMS.push(
  {
    key: "notifications",
    title: "How an event becomes a notification",
    caption:
      "Only real events write notifications. Recipients come from the hierarchy and audience rules the rest of the app already uses, and each bot gets at most one row per event.",
    chart: `flowchart TD
  E["Event happens<br/>status request, blocker, sprint close, gate, summons, context publish"] --> S["Server action or route handler"]
  S --> R["Recipient rule<br/>hierarchy.ts + project-policy.ts + contexts.ts"]
  R --> D{"dedupe key<br/>(bot, category:source)"}
  D -->|new| I["notifications row<br/>readAt, dismissedAt"]
  D -->|seen| X["Nothing written"]
  I --> P["/notifications<br/>filter by state"]
  P --> N["Navigation badge<br/>unread count"]
  P --> M["Mark read · mark all (bounded) · dismiss"]`,
  },
  {
    key: "audit",
    title: "Seven trails, one read-only list",
    caption:
      "The audit log reads append-only records, normalises them and filters in memory. Actors are keyed by id where the trail stores one, so names never merge two bots. The only write is an archive run, which marks rows and never deletes one; the CSV is generated server-side from the same query.",
    chart: `flowchart LR
  A["project_activity"] --> N["normaliser<br/>src/lib/audit.ts"]
  B["project_status_requests"] --> N
  C["scrum_notes"] --> N
  D["meetings"] --> N
  E["context_documents"] --> N
  F["finance_entries"] --> N
  F2["revenue_entries"] --> N
  N --> G["getAuditEntries<br/>cap 1,000 per trail"]
  G --> H["filter: project, actor, trail, state, dates"]
  H --> I["/audit<br/>25 rows per page"]
  H --> J["/api/audit/export<br/>CSV of the same filter"]
  I --> A2["/audit/actor/id-7<br/>or name-Juno"]
  A2 -->|"same normaliser<br/>same cap"| H
  K["retention window<br/>assistant_settings"] --> L["archive run"]
  O["authenticated shared account<br/>linked owner-CEO"] -->|"actor attribution"| L
  L --> M[("audit_runs<br/>+ audit_archive_marks")]
  M -->|"marks hide rows"| H
  M --> N
  L -.->|"never deletes"| A`,
  },
  {
    key: "ai-call-instrumentation",
    title: "How one AI call becomes a recorded row",
    caption:
      "Every attempt passes through one boundary: callProvider() records it with recordAiCall, which redacts headers, reads the provider's own usage and applies the CEO's opt-in body cap before a single row lands in ai_calls. The audit trail and /ai-calls both read that table — neither ever re-runs the call.",
    chart: `flowchart TD
  A["Call site<br/>chat · stand-up · meeting · SDLC report"] -->|"workflow, actorId, actorName<br/>prompt component sizes"| B["ai.ts · callProvider()<br/>the one shared boundary"]
  B --> C{"Provider attempt"}
  C -->|"success · http error · timeout<br/>malformed · empty"| D["recordAiCall()<br/>src/lib/ai-calls.ts"]
  C -.->|"no key for this model"| N["recordNoKeyAiCall()<br/>nothing sent, latency 0"]
  D --> R["redactHeaders()<br/>only allowlisted values survive"]
  D --> U["extractUsage()<br/>provider-reported, else missing"]
  D --> T{"captureBodies?"} 
  T -->|"off (default)"| H["hash + byte size only"]
  T -->|"on · CEO confirmed"| W["truncateBody(maxBodyChars)<br/>marked truncated when cut"]
  R --> DB[("ai_calls<br/>one append-only row per attempt")]
  U --> DB
  H --> DB
  W --> DB
  N --> DB
  DB --> P["/ai-calls<br/>filters · aggregate GROUP BY · one-call detail"]
  DB --> AU["/audit<br/>ai_call trail, capped"]
  P -->|"archiveAiCalls()"| M["archived_at stamp<br/>hidden, never deleted"]
  M --> DB
  G["resolveCeo()<br/>active owner + rank = ceo"] -->|"AI-call settings + telemetry archive"| P`,
  },
  {
    key: "finance",
    title: "Where every finance figure comes from",
    caption:
      "Budgets, the cost ledger and revenue actuals are recorded; labour is derived from recorded sprints. The forecast is computed by src/lib/forecast.ts from the recorded ledgers — always a range with confidence, never a single figure, never a recorded fact.",
    chart: `flowchart TD
  B["project_budgets<br/>approved amount + rate"] --> L["financeLine()"]
  S["project_sprints<br/>recorded delivered points"] --> L
  E["finance_entries<br/>append-only cost ledger"] --> L
  L --> C["Actual spend<br/>labour + ledger"]
  L --> K["Committed spend<br/>open points × rate"]
  L --> V["Variance<br/>budget − actual"]
  L --> P["Cost per delivered point"]
  R["revenue_entries<br/>append-only revenue ledger"] --> FC
  E --> FC["forecast.ts<br/>least-squares ± 1σ"]
  FC --> G["Forecast: 6 months<br/>range + confidence"]
  FC --> Y["YoY vs prior calendar year<br/>actual or projected"]
  C --> T["Portfolio totals<br/>CEO / CFO / CTO only"]
  K --> T
  V --> T
  G --> F
  Y --> F["/finance"]
  M["Manager view<br/>own projects, read-only"] --> L`,
  },
  {
    key: "sdlc-vfs",
    title: "Internal SDLC virtual filesystem",
    caption: "The server-side mounts are default-off and are not model tools. Artifact publication is a separate staff action. Sandbox execution is not available: only request validation and authentication primitives exist.",
    chart: `flowchart TD
  P["Server-resolved acting identity"] --> G["Master and mount gates"]
  G --> S["Scratch: principal and thread"]
  G --> M["Memories: scope and audience"]
  G --> C["Contexts and skills: rank-filtered reads"]
  G --> A["Artifacts: project membership and audience"]
  G --> T["Toolspace: confined reads only"]
  H["Authenticated staff"] --> R["Publish reviewed artifact version"]
  A --> R`,
  },
  {
    key: "sdlc-cr-dogfood",
    title: "CR-workflow dogfooding graph (default off)",
    caption:
      "When SDLC_CR_DOGFOOD_ENABLED=true, triage, plan drafting, and spawn-free verification evidence run under subordinate 3A child identities with an append-only status ledger. Implementation remains human/branch-based (P-2 boundary), and every governance decision (scope, Plan Approval, PR merge, release, risk acceptance) stays strictly human.",
    chart: `flowchart TD
  F{"SDLC_CR_DOGFOOD_ENABLED<br/>exactly true?"}
  F -->|no| Z["Fail closed: disabled<br/>zero DB reads"]
  F -->|yes| T["Stage 1: Read-only triage<br/>3A child + risk==='read'<br/>advisory draft only"]
  T --> HG1["Human Gate: review & post triage"]
  HG1 --> P["Stage 2: Plan draft<br/>UTC naming + Status: Draft<br/>queued files.create v1"]
  P --> HG2["Human Gate: Plan Approval<br/>pinned to exact plan SHA-256"]
  HG2 --> I["Stage 3: Human branch implementation<br/>(no autonomous code execution — P-2)"]
  I --> V["Stage 4: Spawn-free verify.ts<br/>frozen 9-check §8 manifest<br/><=3 repairs -> escalated_human"]
  V -->|fail <=3| I
  V -->|fail >3| ESC["escalated_human"]
  V -->|pass| HG3["Human Gate: Security review,<br/>PR merge, release & close"]
  T -.-> L[("cr_workflow_events<br/>append-only ledger")]
  P -.-> L
  V -.-> L
  HG1 -.-> L
  HG2 -.-> L
  HG3 -.-> L`,
  },
);
