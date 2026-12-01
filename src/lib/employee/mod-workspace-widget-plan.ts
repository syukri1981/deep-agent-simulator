import { MOD_WORKSPACE_WORKFLOWS, type ModWorkspaceWorkflowId } from "@/lib/employee/mod-workspace-format";

export type ModWorkspaceWidgetKind = "process" | "agent" | "report" | "map" | "custom";
export type ModWorkspaceWidgetRenderMode = "plain" | "html" | "url" | "svg" | "mermaid";
export type ModWorkspaceWidgetAgent = "linked" | "unassigned";
export const MAX_MOD_WORKSPACE_WIDGET_CONTENT = 20_000;

export interface ModWorkspaceWidget {
  id: string;
  kind: ModWorkspaceWidgetKind;
  renderMode: ModWorkspaceWidgetRenderMode;
  workflow: ModWorkspaceWorkflowId;
  title: string;
  content: string;
  agent: ModWorkspaceWidgetAgent;
}

export const MAX_MOD_WORKSPACE_WIDGETS = 8;
const KINDS = new Set<ModWorkspaceWidgetKind>(["process", "agent", "report", "map", "custom"]);
const RENDER_MODES = new Set<ModWorkspaceWidgetRenderMode>(["plain", "html", "url", "svg", "mermaid"]);
const WORKFLOWS = new Set<string>(MOD_WORKSPACE_WORKFLOWS.map(({ id }) => id));
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const hasForbiddenControls = (value: string) => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);

export function createDefaultModWorkspacePlan(): ModWorkspaceWidget[] {
  return MOD_WORKSPACE_WORKFLOWS.map((workflow) => ({
    id: `widget-${workflow.id}`,
    kind: "process",
    renderMode: "plain",
    workflow: workflow.id,
    title: workflow.label,
    content: "Recorded process telemetry · click to raise this widget.",
    agent: "linked",
  }));
}

/** Strictly parse browser-stored widget configuration; never trust it as markup or code. */
export function parseModWorkspacePlan(value: unknown): ModWorkspaceWidget[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_MOD_WORKSPACE_WIDGETS) return null;
  const ids = new Set<string>();
  const plan: ModWorkspaceWidget[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id) || ids.has(item.id)) return null;
    if (typeof item.kind !== "string" || !KINDS.has(item.kind as ModWorkspaceWidgetKind)) return null;
    const kind = item.kind as ModWorkspaceWidgetKind;
    const renderMode = item.renderMode === undefined ? (kind === "custom" ? "html" : "plain") : item.renderMode;
    if (typeof renderMode !== "string" || !RENDER_MODES.has(renderMode as ModWorkspaceWidgetRenderMode)) return null;
    if ((kind === "custom") === (renderMode === "plain")) return null;
    if (typeof item.workflow !== "string" || !WORKFLOWS.has(item.workflow)) return null;
    if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 48 || hasForbiddenControls(item.title) || /[\r\n\t]/.test(item.title)) return null;
    const maxContent = kind === "custom" ? MAX_MOD_WORKSPACE_WIDGET_CONTENT : 180;
    if (typeof item.content !== "string" || item.content.length > maxContent || hasForbiddenControls(item.content)) return null;
    if (item.agent !== "linked" && item.agent !== "unassigned") return null;
    ids.add(item.id);
    plan.push({
      id: item.id,
      kind,
      renderMode: renderMode as ModWorkspaceWidgetRenderMode,
      workflow: item.workflow as ModWorkspaceWorkflowId,
      title: item.title.trim(),
      content: kind === "custom" ? item.content : item.content.replace(/\s+/g, " ").trim(),
      agent: item.agent,
    });
  }
  return plan;
}
