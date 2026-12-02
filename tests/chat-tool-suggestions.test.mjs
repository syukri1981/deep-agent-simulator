import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHAT_SUGGESTED_TOOLS,
  preferredToolPromptHint,
  suggestChatTools,
  toolSuggestionPromptHint,
} from "@/lib/tooling/chat-tool-suggestions";

const SAMPLE_TOOLS = [
  { name: "files.list", capability: "files", risk: "read", description: "List files inside toolspace" },
  { name: "files.read", capability: "files", risk: "read", description: "Read a file inside toolspace" },
  { name: "files.create", capability: "files", risk: "write", description: "Create a file inside toolspace" },
  { name: "files.read_range", capability: "files", risk: "read", description: "Read a line range from a file in toolspace" },
  { name: "files.glob", capability: "files", risk: "read", description: "Find toolspace files matching a glob pattern" },
  { name: "files.grep", capability: "files", risk: "read", description: "Search toolspace file contents for a literal string" },
  { name: "files.edit", capability: "files", risk: "write", description: "Surgically edit a file in toolspace" },
  { name: "db.projects.list", capability: "database", risk: "read", description: "List projects" },
  { name: "db.tasks.create", capability: "database", risk: "write", description: "Create a task" },
  { name: "http.browse", capability: "http", risk: "write", description: "Browse a webpage" },
  { name: "cli.run", capability: "cli", risk: "write", description: "Run a CLI command" },
  { name: "media.render_chart", capability: "media", risk: "write", description: "Render a chart SVG" },
];

test("conversational messages without tool intent return no spurious suggestions", () => {
  const suggestions = suggestChatTools({
    message: "Good morning! How are you doing today?",
    reply: "Good morning! Everything is calm in the office today.",
    availableTools: SAMPLE_TOOLS,
  });
  assert.deepEqual(suggestions, []);
});

test("file-related chat messages suggest matching read/list file tools ranked first", () => {
  const suggestions = suggestChatTools({
    message: "Can you list the files in toolspace and read notes.txt?",
    reply: "I can inspect the toolspace directory and read notes.txt if you run a file tool.",
    availableTools: SAMPLE_TOOLS,
  });
  assert.ok(suggestions.length >= 2);
  assert.ok(suggestions.length <= MAX_CHAT_SUGGESTED_TOOLS);
  const topNames = suggestions.slice(0, 2).map((item) => item.name);
  assert.ok(topNames.includes("files.list"));
  assert.ok(topNames.includes("files.read"));
});

test("URLs and chart requests suggest http.browse and media.render_chart", () => {
  const httpSuggestions = suggestChatTools({
    message: "Summarize https://example.com/status please",
    availableTools: SAMPLE_TOOLS,
  });
  assert.equal(httpSuggestions[0]?.name, "http.browse");

  const chartSuggestions = suggestChatTools({
    message: "Plot a bar chart of our sprint velocity",
    availableTools: SAMPLE_TOOLS,
  });
  assert.equal(chartSuggestions[0]?.name, "media.render_chart");
});

test("direct tool-name mention boosts the exact tool to the top", () => {
  const suggestions = suggestChatTools({
    message: "Please check this with db.tasks.create",
    availableTools: SAMPLE_TOOLS,
  });
  assert.equal(suggestions[0]?.name, "db.tasks.create");
});

test("returns empty suggestions when agent has no available tools", () => {
  const suggestions = suggestChatTools({
    message: "List files in toolspace",
    availableTools: [],
  });
  assert.deepEqual(suggestions, []);
});

test("Phase 2 CR-2A search and surgical-edit tools are suggested for matching intent", () => {
  const grep = suggestChatTools({
    message: "Search the toolspace files for the text TODO",
    availableTools: SAMPLE_TOOLS,
  });
  assert.ok(grep.some((item) => item.name === "files.grep"));

  const glob = suggestChatTools({
    message: "Find files matching the pattern *.md",
    availableTools: SAMPLE_TOOLS,
  });
  assert.ok(glob.some((item) => item.name === "files.glob"));

  const range = suggestChatTools({
    message: "Read the line range of the toolspace file starting at offset 40",
    availableTools: SAMPLE_TOOLS,
  });
  assert.ok(range.some((item) => item.name === "files.read_range"));

  const edit = suggestChatTools({
    message: "Make a surgical patch text change to the toolspace file",
    availableTools: SAMPLE_TOOLS,
  });
  assert.ok(edit.some((item) => item.name === "files.edit"));
});

test("prompt hints reflect text-first mode and preferred tool opt-in", () => {
  assert.equal(toolSuggestionPromptHint([]), "");
  const hint = toolSuggestionPromptHint(SAMPLE_TOOLS.slice(0, 2));
  assert.match(hint, /text-first/i);
  assert.match(hint, /files\.list/);
  assert.match(hint, /files\.read/);

  assert.equal(preferredToolPromptHint("  "), "");
  assert.match(preferredToolPromptHint("files.read"), /files\.read/);
});
