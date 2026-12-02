import type { ToolRisk } from "./contracts.ts";

/**
 * Pure, dependency-free tool suggestion rules for agent chat.
 *
 * Agent chat runs plain text inference first (`callProvider`) without advertising tools to the
 * provider. Only when the bot has available tools does the server compute bounded suggestions
 * for the UI/caller, and the tool loop runs only on an explicit opt-in (`useTools: true`) or
 * a verified one-time challenge token.
 */

export const MAX_CHAT_SUGGESTED_TOOLS = 4;

export interface ChatAvailableTool {
  name: string;
  capability: string;
  risk: ToolRisk;
  description: string;
}

export interface ChatSuggestedTool extends ChatAvailableTool {
  score: number;
  reason: string;
}

interface ToolRule {
  keywords: readonly string[];
  reason: string;
  urlBoost?: boolean;
}

const CAPABILITY_RULES: Record<string, ToolRule> = {
  files: {
    keywords: [
      "file",
      "files",
      "folder",
      "directory",
      "dir",
      "toolspace",
      "document",
      "txt",
      "csv",
      "json",
      "markdown",
      "readme",
      "path",
    ],
    reason: "Matches file or toolspace workspace context",
  },
  database: {
    keywords: [
      "project",
      "projects",
      "task",
      "tasks",
      "ticket",
      "phase",
      "phases",
      "sdlc",
      "sprint",
      "backlog",
      "milestone",
      "record",
      "database",
    ],
    reason: "Matches workspace project, task, or phase records",
  },
  http: {
    keywords: [
      "http",
      "https",
      "url",
      "website",
      "webpage",
      "web",
      "page",
      "browse",
      "fetch",
      "scrape",
      "endpoint",
      "webhook",
      "rest",
      "api",
    ],
    reason: "Matches web page or HTTP request intent",
    urlBoost: true,
  },
  cli: {
    keywords: [
      "cli",
      "command",
      "terminal",
      "shell",
      "exec",
      "script",
      "git",
      "npm",
      "node",
      "lint",
      "typecheck",
      "build",
      "test",
    ],
    reason: "Matches workspace command or CLI check",
  },
  media: {
    keywords: [
      "chart",
      "graph",
      "plot",
      "diagram",
      "visual",
      "visualize",
      "visualise",
      "image",
      "picture",
      "illustration",
      "artwork",
      "poster",
      "svg",
    ],
    reason: "Matches chart or visual media generation",
  },
};

const TOOL_SPECIFIC_KEYWORDS: Record<string, { keywords: readonly string[]; reason: string }> = {
  "files.list": { keywords: ["list", "show", "ls", "browse", "inspect", "what files", "tree"], reason: "Lists files inside toolspace" },
  "files.read": { keywords: ["read", "open", "view", "cat", "contents", "show me", "inspect"], reason: "Reads a file inside toolspace" },
  "files.create": { keywords: ["create", "write", "new file", "save", "draft"], reason: "Creates a new file in toolspace" },
  "files.update": { keywords: ["update", "edit", "modify", "change", "append", "replace"], reason: "Updates an existing file in toolspace" },
  "files.move": { keywords: ["move", "rename"], reason: "Moves or renames a file in toolspace" },
  "files.archive": { keywords: ["archive", "delete", "remove"], reason: "Archives a file in toolspace" },
  "files.read_range": { keywords: ["line range", "read range", "lines", "offset", "section of"], reason: "Reads a line range from a file in toolspace" },
  "files.glob": { keywords: ["glob", "pattern", "find files", "match files"], reason: "Finds files by pattern in toolspace" },
  "files.grep": { keywords: ["grep", "search", "find text", "contains"], reason: "Searches file contents in toolspace" },
  "files.edit": { keywords: ["surgical", "patch text", "replace text", "edit text"], reason: "Surgically edits a file in toolspace" },
  "db.projects.list": { keywords: ["list", "all projects", "portfolio", "active projects"], reason: "Lists live workspace projects" },
  "db.projects.get": { keywords: ["detail", "details", "inspect", "code", "status"], reason: "Reads full details for one project" },
  "db.tasks.list": { keywords: ["list", "open tasks", "blocked", "assigned", "tasks"], reason: "Lists workspace tasks" },
  "db.tasks.create": { keywords: ["create", "add", "new task", "open task"], reason: "Creates a new workspace task" },
  "db.tasks.update": { keywords: ["update", "assign", "move", "complete", "block", "status"], reason: "Updates an existing task" },
  "db.phases.update": { keywords: ["phase", "sdlc", "advance", "complete phase"], reason: "Updates an SDLC project phase" },
  "http.browse": { keywords: ["browse", "read", "summarize", "summarise", "webpage", "article", "page"], reason: "Fetches readable text from a web page" },
  "http.request": { keywords: ["post", "put", "patch", "delete", "header", "json", "rest", "api"], reason: "Sends a bounded HTTP/REST request" },
  "cli.run": { keywords: ["run", "execute", "git", "npm", "command", "terminal", "stdout"], reason: "Runs an allowlisted CLI command" },
  "media.render_chart": { keywords: ["chart", "bar", "line", "graph", "plot", "metric", "metrics"], reason: "Renders a bar or line chart SVG" },
  "media.generate_image": { keywords: ["image", "picture", "photo", "illustration", "logo", "poster", "draw"], reason: "Generates an image artifact" },
};

const HTTP_URL_RE = /https?:\/\/[^\s]+/i;

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9._-]+/)
      .map((token) => token.trim())
      .filter((token) => token.length >= 2),
  );
}

function countKeywordHits(textLower: string, tokens: ReadonlySet<string>, keywords: readonly string[]): number {
  let hits = 0;
  for (const keyword of keywords) {
    if (keyword.includes(" ")) {
      if (textLower.includes(keyword)) hits += 1;
    } else if (tokens.has(keyword)) {
      hits += 1;
    }
  }
  return hits;
}

/**
 * Ranks available tools that are relevant to this conversation turn.
 * Pure greetings or general chat without tool intent return an empty list so suggestions
 * stay quiet unless a tool is genuinely applicable (callers can still expose `availableTools`
 * as a secondary option).
 */
export function suggestChatTools(input: {
  message: string;
  reply?: string;
  availableTools: readonly ChatAvailableTool[];
  maxSuggestions?: number;
}): ChatSuggestedTool[] {
  const { message, reply = "", availableTools } = input;
  if (!availableTools.length) return [];

  const maxSuggestions = Math.max(1, Math.min(input.maxSuggestions ?? MAX_CHAT_SUGGESTED_TOOLS, 10));
  const msgLower = message.toLowerCase();
  const replyLower = reply.toLowerCase();
  const msgTokens = tokenize(message);
  const replyTokens = tokenize(reply);
  const hasUrl = HTTP_URL_RE.test(message) || HTTP_URL_RE.test(reply);

  const scored: { tool: ChatAvailableTool; index: number; score: number; reason: string }[] = [];

  availableTools.forEach((tool, index) => {
    let score = 0;
    let reason = "";

    // Direct tool-name mention in either the user prompt or the text-first reply.
    if (msgLower.includes(tool.name.toLowerCase())) {
      score += 10;
      reason = `Mentioned ${tool.name} in your message`;
    } else if (replyLower.includes(tool.name.toLowerCase())) {
      score += 6;
      reason = `Referenced ${tool.name} in the reply`;
    }

    const capRule = CAPABILITY_RULES[tool.capability];
    if (capRule) {
      const msgHits = countKeywordHits(msgLower, msgTokens, capRule.keywords);
      const replyHits = countKeywordHits(replyLower, replyTokens, capRule.keywords);
      const capScore = msgHits * 2 + replyHits;
      if (capScore > 0) {
        score += capScore;
        if (!reason) reason = capRule.reason;
      }
      if (capRule.urlBoost && hasUrl) {
        score += 4;
        if (!reason) reason = capRule.reason;
      }
    }

    const specific = TOOL_SPECIFIC_KEYWORDS[tool.name];
    if (specific && (score > 0 || tool.capability === "media")) {
      const specMsgHits = countKeywordHits(msgLower, msgTokens, specific.keywords);
      const specReplyHits = countKeywordHits(replyLower, replyTokens, specific.keywords);
      const specScore = specMsgHits * 2 + specReplyHits;
      if (specScore > 0) {
        score += specScore;
        reason = specific.reason;
      }
    }

    if (score > 0) {
      scored.push({
        tool,
        index,
        score,
        reason: reason || `Can assist with ${tool.capability}`,
      });
    }
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.tool.risk !== b.tool.risk) {
      if (a.tool.risk === "read") return -1;
      if (b.tool.risk === "read") return 1;
    }
    return a.index - b.index;
  });

  return scored.slice(0, maxSuggestions).map((entry) => ({
    ...entry.tool,
    score: entry.score,
    reason: entry.reason,
  }));
}

/**
 * Added to the system prompt during text-first inference when the bot has available tools.
 * Keeps the reply grounded in plain text while letting the model honestly acknowledge
 * what tools could be run next if the user opts in.
 */
export function toolSuggestionPromptHint(availableTools: readonly ChatAvailableTool[]): string {
  if (!availableTools.length) return "";
  const list = availableTools.map((tool) => tool.name).join(", ");
  return (
    `TOOL MODE (text-first): Tools are NOT attached for this reply, so answer in plain text from the conversation and workspace records first. ` +
    `Never claim you already ran a tool and never invent tool outputs. ` +
    `If the request needs live execution or an external action that one of your available tools can perform (${list}), briefly say what could be checked or done so the user can choose a suggested tool below.`
  );
}

/**
 * Added to the system prompt when the user explicitly opted in to tool execution (`useTools: true`)
 * and picked a specific suggested tool.
 */
export function preferredToolPromptHint(preferredTool: string): string {
  const clean = preferredTool.trim();
  if (!clean) return "";
  return `The user explicitly enabled tools for this turn and suggested using \`${clean}\` if appropriate.`;
}
