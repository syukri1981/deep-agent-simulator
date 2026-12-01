import test from "node:test";
import assert from "node:assert/strict";
import { createDefaultModWorkspacePlan, parseModWorkspacePlan } from "@/lib/employee/mod-workspace-widget-plan";

test("default widget plan includes all standard process widgets assigned to the linked agent", () => {
  const plan = createDefaultModWorkspacePlan();
  assert.equal(plan.length, 6);
  assert.ok(plan.every((widget) => widget.kind === "process" && widget.agent === "linked"));
  assert.ok(plan.every((widget) => parseModWorkspacePlan([widget])?.[0]?.id === widget.id));
});

test("widget plan accepts bounded user content and preserves chosen kinds and managers", () => {
  const input = [
    { id: "my-report", kind: "report", workflow: "employee_chat", title: "Daily pulse", content: "Summarize today's assistant activity.", agent: "linked" },
    { id: "map-1", kind: "map", workflow: "tools", title: "Map view", content: "Jakarta team center", agent: "unassigned" },
  ];
  assert.deepEqual(parseModWorkspacePlan(input), input.map((widget) => ({ ...widget, renderMode: "plain" })));
  assert.equal(parseModWorkspacePlan([{ ...input[0], content: "Line one\nLine two" }])[0].content, "Line one Line two");
});

test("custom widget plan accepts bounded HTML, URL, SVG, and Mermaid sources", () => {
  const base = { id: "custom-1", kind: "custom", workflow: "employee_chat", title: "Diagram", content: "flowchart LR\n A --> B", agent: "linked" };
  for (const renderMode of ["html", "url", "svg", "mermaid"]) {
    const parsed = parseModWorkspacePlan([{ ...base, renderMode }]);
    assert.equal(parsed?.[0]?.renderMode, renderMode);
  }
  assert.equal(parseModWorkspacePlan([{ ...base, renderMode: "mermaid", content: "x".repeat(20_001) }]), null);
  assert.equal(parseModWorkspacePlan([{ ...base, renderMode: "plain" }]), null);
});

test("widget plan fails closed on excessive size, duplicate IDs, controls, or unknown kinds", () => {
  const defaults = createDefaultModWorkspacePlan();
  assert.equal(parseModWorkspacePlan([...defaults, ...defaults.slice(0, 3)]), null);
  assert.equal(parseModWorkspacePlan([defaults[0], { ...defaults[1], id: defaults[0].id }]), null);
  assert.equal(parseModWorkspacePlan([{ ...defaults[0], title: "Bad\nTitle" }]), null);
  assert.equal(parseModWorkspacePlan([{ ...defaults[0], kind: "script" }]), null);
  assert.equal(parseModWorkspacePlan("not a plan"), null);
});
