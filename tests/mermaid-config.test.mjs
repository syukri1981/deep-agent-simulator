import test from "node:test";
import assert from "node:assert/strict";
import mermaid from "mermaid";
import { buildMermaidConfig } from "@/lib/mermaid-config";

test("buildMermaidConfig uses classic look, dagre layout, root htmlLabels: false, and compact sizing for all variants", () => {
  for (const variant of ["guide-light", "workspace-dark"]) {
    const config = buildMermaidConfig(variant);
    assert.equal(config.startOnLoad, false);
    assert.equal(config.securityLevel, "strict");
    assert.equal(config.look, "classic");
    assert.equal(config.layout, "dagre");
    assert.equal(config.htmlLabels, false);

    mermaid.initialize(config);
    assert.equal(mermaid.mermaidAPI.getConfig().htmlLabels, false);

    assert.equal(config.flowchart?.look, "classic");
    assert.equal(config.flowchart?.layout, "dagre");
    assert.equal(config.flowchart?.htmlLabels, false);
    assert.equal(config.flowchart?.minNodeWidth, 0);
    assert.ok((config.flowchart?.wrappingWidth ?? 0) >= 200);
    assert.ok((config.flowchart?.nodeSpacing ?? 50) <= 30);
    assert.ok((config.flowchart?.rankSpacing ?? 50) <= 36);
    assert.ok((config.flowchart?.padding ?? 15) <= 8);

    assert.equal(config.sequence?.look, "classic");
    assert.ok((config.sequence?.actorMargin ?? 50) <= 30);
    assert.ok((config.sequence?.messageMargin ?? 35) <= 30);
  }

  const light = buildMermaidConfig("guide-light");
  assert.equal(light.theme, "base");
  assert.equal(light.themeVariables?.background, "#ffffff");

  const dark = buildMermaidConfig("workspace-dark");
  assert.equal(dark.theme, "dark");
});
