import test from "node:test";
import assert from "node:assert/strict";
import {
  STEER_MAX,
  STEER_PRESETS,
  hasNoToolsDirective,
  steerRejection,
} from "@/lib/prompt-layers";

test("hasNoToolsDirective detects 'no tools' case-insensitively across steer, directive, or message", () => {
  assert.equal(hasNoToolsDirective("Answer briefly with no tools."), true);
  assert.equal(hasNoToolsDirective("NO TOOLS please"), true);
  assert.equal(hasNoToolsDirective("Use No Tools for this reply"), true);
  assert.equal(hasNoToolsDirective("Text only, no-tools."), true);
  assert.equal(hasNoToolsDirective("Concise steer", "Standing directive with No Tools"), true);

  assert.equal(hasNoToolsDirective("", null, undefined), false);
  assert.equal(hasNoToolsDirective("Please use tools if needed"), false);
  assert.equal(hasNoToolsDirective("Discuss techno tools in the office"), false);
});

test("all ready-to-use steer presets pass server validation and include a no-tools option", () => {
  assert.ok(STEER_PRESETS.length >= 3);
  for (const preset of STEER_PRESETS) {
    assert.ok(preset.id.length > 0);
    assert.ok(preset.label.length > 0);
    assert.ok(preset.value.length > 0 && preset.value.length <= STEER_MAX);
    assert.equal(steerRejection(preset.value, STEER_MAX), null);
  }
  assert.ok(STEER_PRESETS.some((preset) => hasNoToolsDirective(preset.value)));
});
