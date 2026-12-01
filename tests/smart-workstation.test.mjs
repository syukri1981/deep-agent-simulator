import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SMART_WORKSTATION_PREFERENCES,
  isSafeSmartDisplayUrl,
  clampSmartRoomItems,
  moveSmartRoomItem,
  smartRoomItemPlanRotation,
  parseSmartWorkstationPreferences,
} from "@/lib/employee/workstation-preferences";
import {
  employeePasswordPath,
  employeeWorkstationPath,
  parseEmployeeDestination,
} from "@/lib/employee/destination";
import { normalizeDepartment, sameDepartmentScope } from "@/lib/employee/department-scope";
import { canTransitionFallbackTask, parseEmployeeFallbackCreate, parseEmployeeFallbackUpdate } from "@/lib/employee/fallback-tasks";

const EMPLOYEE_ID = "123e4567-e89b-42d3-a456-426614174000";

test("smart workstation defaults include an independently editable display and 3D transform fields", () => {
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.showTasks, true);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.showManagement, true);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.showEmail, true);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.showSwarm, true);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.notificationThreshold, "all");
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.roomSizeMeters, 5);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.fairyCount, 3);
  assert.equal(DEFAULT_SMART_WORKSTATION_PREFERENCES.roomTheme, "mint");
  const monitor = DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems.find((item) => item.type === "monitor");
  assert.equal(monitor.displayContent.kind, "html");
  assert.deepEqual([monitor.y, monitor.rotationX, monitor.rotationY, monitor.rotationZ], [0, 0, 0, 0]);
  assert.ok(DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems.some((item) => item.type === "lamp"));
});

test("preference parser accepts distinct display content and full 3D transforms per item", () => {
  const value = {
    ...DEFAULT_SMART_WORKSTATION_PREFERENCES,
    showTasks: false,
    notificationThreshold: "urgent",
    roomSizeMeters: 6,
    fairyCount: 4,
    roomTheme: "sky",
    roomItems: [
      { id: "monitor-a", type: "monitor", x: 0, y: 1.2, z: -1, rotationX: 0, rotationY: 35, rotationZ: 0, displayContent: { kind: "mermaid", content: "flowchart LR\\n A --> B" } },
      { id: "tv-b", type: "tv", x: 1, y: 0.4, z: 1, rotationX: 10, rotationY: -20, rotationZ: 5, displayContent: { kind: "html", content: "<h1>TV only</h1>" } },
    ],
  };
  assert.deepEqual(parseSmartWorkstationPreferences(value), value);
});

test("all furniture types retain editable floor-facing rotation and URL display content is validated", () => {
  const rotated = DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems.map((item) => ({ ...item, rotationY: 90 }));
  const parsedRotated = parseSmartWorkstationPreferences({ ...DEFAULT_SMART_WORKSTATION_PREFERENCES, roomItems: rotated });
  assert.deepEqual(parsedRotated.roomItems.map((item) => item.rotationY), rotated.map(() => 90));

  const urlContent = { kind: "url", content: "https://example.com/dashboard" };
  assert.equal(isSafeSmartDisplayUrl(urlContent.content), true);
  assert.deepEqual(parseSmartWorkstationPreferences({
    ...DEFAULT_SMART_WORKSTATION_PREFERENCES,
    roomItems: [{ id: "url-tv", type: "tv", x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, displayContent: urlContent }],
  }).roomItems[0].displayContent, urlContent);
  for (const unsafeUrl of ["javascript:alert(1)", "data:text/html,hello", "//example.com", "https://user:secret@example.com", "not a url"]) {
    assert.equal(isSafeSmartDisplayUrl(unsafeUrl), false, unsafeUrl);
    assert.equal(parseSmartWorkstationPreferences({
      ...DEFAULT_SMART_WORKSTATION_PREFERENCES,
      roomItems: [{ id: "url-tv", type: "tv", x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0, displayContent: { kind: "url", content: unsafeUrl } }],
    }), null, unsafeUrl);
  }
});

test("legacy layouts convert quarter-turns and shared screen content to each existing screen", () => {
  const legacyContent = { kind: "mermaid", content: "flowchart LR\\n A --> B" };
  const parsed = parseSmartWorkstationPreferences({
    ...DEFAULT_SMART_WORKSTATION_PREFERENCES,
    roomItems: [
      { id: "desk-old", type: "desk", x: 1, z: -1, rotation: 1 },
      { id: "monitor-old", type: "monitor", x: 0, z: -1, rotation: 3 },
      { id: "tv-old", type: "tv", x: 1, z: 1, rotation: 2 },
    ],
    displayContent: legacyContent,
  });
  assert.deepEqual(parsed.roomItems.map(({ id, rotationY, displayContent }) => ({ id, rotationY, displayContent })), [
    { id: "desk-old", rotationY: 90, displayContent: undefined },
    { id: "monitor-old", rotationY: -90, displayContent: legacyContent },
    { id: "tv-old", rotationY: -180, displayContent: legacyContent }
  ]);
});

test("preference parser rejects malformed, partial, oversized and out-of-range editor state", () => {
  const base = DEFAULT_SMART_WORKSTATION_PREFERENCES;
  const item = { id: "x", type: "desk", x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotationZ: 0 };
  assert.equal(parseSmartWorkstationPreferences(null), null);
  assert.equal(parseSmartWorkstationPreferences([]), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, showTasks: "false" }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, notificationThreshold: "all-but-security" }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, workspaceId: "RWS-ABCDEFGH" }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomSizeMeters: 4 }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, fairyCount: 7 }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomTheme: "neon" }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [{ ...item, type: "script" }] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: Array.from({ length: 5 }, (_, i) => ({ ...item, id: `monitor-${i}`, type: "monitor" })) }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [item, item] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [{ ...item, rotationX: 181 }] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [{ ...item, y: 3.1 }] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [{ ...item, displayContent: { kind: "html", content: "not a display" } }] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, roomItems: [{ ...item, type: "monitor", displayContent: { kind: "script", content: "x" } }] }), null);
  assert.equal(parseSmartWorkstationPreferences({ ...base, displayContent: { kind: "html", content: "x".repeat(20_001) } }), null);
  assert.deepEqual(parseSmartWorkstationPreferences({ ...base, roomItems: [] })?.roomItems, []);
  const clampedDesk = clampSmartRoomItems([{ ...item, x: 8, z: -8, y: 9 }], 5)[0];
  assert.ok(clampedDesk.x <= 0.775 && clampedDesk.z >= -1.825);
  assert.equal(clampedDesk.y, 3);
  assert.equal(parseSmartWorkstationPreferences({ showTasks: true }), null);
});

test("top-down CSS rotation matches Three.js right-handed Y yaw in the Z-down plan", () => {
  assert.equal(smartRoomItemPlanRotation(90), -90);
  assert.equal(smartRoomItemPlanRotation(-90), 90);
  assert.equal(smartRoomItemPlanRotation(0), 0);
  assert.equal(smartRoomItemPlanRotation(Number.NaN), 0);
});

test("top-down floorplan drag translates every furniture type and clamps it within the room", () => {
  for (const item of DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems) {
    const moved = moveSmartRoomItem(item, 0.15, -0.1, 5);
    assert.ok(moved, `${item.type} should be draggable`);
    assert.ok(Number.isFinite(moved.x) && Number.isFinite(moved.z));
    assert.ok(moved.x >= -2.4 && moved.x <= 2.4);
    assert.ok(moved.z >= -2.4 && moved.z <= 2.4);
  }
  assert.equal(moveSmartRoomItem(DEFAULT_SMART_WORKSTATION_PREFERENCES.roomItems[0], Number.NaN, 0, 5), null);
});

test("employee return destinations are a closed allowlist", () => {
  assert.equal(parseEmployeeDestination("smart-workstation"), "smart-workstation");
  assert.equal(parseEmployeeDestination("mod-workspace"), "mod-workspace");
  assert.equal(parseEmployeeDestination("employee"), "employee");
  assert.equal(parseEmployeeDestination("https://attacker.invalid"), "employee");
  assert.equal(parseEmployeeDestination("/staff"), "employee");
  assert.equal(employeePasswordPath(EMPLOYEE_ID, "smart-workstation"), `/employee/${EMPLOYEE_ID}/password?returnTo=smart-workstation`);
  assert.equal(employeeWorkstationPath(EMPLOYEE_ID, "smart-workstation"), "/smart-workstation");
  assert.equal(employeePasswordPath(EMPLOYEE_ID, "mod-workspace"), `/employee/${EMPLOYEE_ID}/password?returnTo=mod-workspace`);
  assert.equal(employeeWorkstationPath(EMPLOYEE_ID, "mod-workspace"), "/mod-workspace");
  assert.equal(employeeWorkstationPath(EMPLOYEE_ID, "employee"), `/employee/${EMPLOYEE_ID}/workstation`);
});

test("local fallback handoff input validation is bounded and rejects unexpected fields", () => {
  assert.deepEqual(parseEmployeeFallbackCreate({ assignedAccountId: 7, title: "Review sprint", details: "Summarize blockers for the team." }), {
    assignedAccountId: 7,
    title: "Review sprint",
    details: "Summarize blockers for the team.",
  });
  assert.equal(parseEmployeeFallbackCreate({ assignedAccountId: 7, title: "x", details: "ok" }), null);
  assert.equal(parseEmployeeFallbackCreate({ assignedAccountId: 7, title: "Valid title", details: "Bounded details", swarmAgentId: "raw-id" }), null);
  assert.deepEqual(parseEmployeeFallbackUpdate({ taskId: 3, status: "acknowledged" }), { taskId: 3, status: "acknowledged", response: "" });
  assert.equal(parseEmployeeFallbackUpdate({ taskId: 3, status: "completed", response: "" }), null);
  assert.equal(parseEmployeeFallbackUpdate({ taskId: 3, status: "completed", response: "Done", arbitrary: true }), null);
});

test("local fallback handoff status transitions are monotonic and acknowledgment-gated", () => {
  assert.equal(canTransitionFallbackTask("pending", "acknowledged"), true);
  assert.equal(canTransitionFallbackTask("acknowledged", "completed"), true);
  assert.equal(canTransitionFallbackTask("pending", "completed"), false);
  assert.equal(canTransitionFallbackTask("completed", "acknowledged"), false);
  assert.equal(canTransitionFallbackTask("acknowledged", "acknowledged"), true);
});

test("department matching is normalized and fail-closed for empty/mismatched departments", () => {
  assert.equal(normalizeDepartment("  Engineering "), "engineering");
  assert.equal(sameDepartmentScope("Engineering", " engineering ", "ENGINEERING"), true);
  assert.equal(sameDepartmentScope("Engineering", "Sales", "Engineering"), false);
  assert.equal(sameDepartmentScope("", "", ""), false);
  assert.equal(sameDepartmentScope("Engineering", "Engineering", ""), false);
});
