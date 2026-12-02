import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewToolRequest, reviewPhaseDecision } from "@/lib/poc-approval-review";

const recommendations = (reviews) => reviews.map(({ recommendation }) => recommendation);
const proceed = "Proceed to human review";
test("tool advisory reviews hold unknown, destructive or incomplete requests", () => {
  for (const risk of [undefined, "destructive"]) assert.deepEqual(recommendations(reviewToolRequest(risk, true)), ["Hold", "Hold"]);
  assert.deepEqual(recommendations(reviewToolRequest("read", false)), ["Hold", "Hold"]);
  assert.deepEqual(recommendations(reviewToolRequest("write", true)), [proceed, "Hold"]);
});
test("phase completion advice checks evidence separately for both roles", () => {
  const evidence = { reviews: 1, reports: 0 };
  assert.deepEqual(recommendations(reviewPhaseDecision("review", "completed", evidence)), [proceed, "Hold"]);
  assert.deepEqual(recommendations(reviewPhaseDecision("pending", "completed", { reviews: 1, reports: 1 })), ["Hold", "Hold"]);
});
