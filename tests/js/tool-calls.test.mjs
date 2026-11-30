import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_PARALLEL_CALLS, collectToolDelta } from "../../extension/mailbox.mjs";

test("pieces of one call are joined", () => {
  const calls = [];
  collectToolDelta(calls, { index: 0, id: "a", type: "function", function: { name: "search_", arguments: '{"q' } });
  collectToolDelta(calls, { index: 0, function: { name: "mail", arguments: 'uery":"x"}' } });
  assert.deepEqual(calls, [{ id: "a", name: "search_mail", arguments: '{"query":"x"}' }]);
});

test("several calls in one reply are collected by index instead of failing", () => {
  const calls = [];
  collectToolDelta(calls, { index: 0, id: "a", function: { name: "first", arguments: "{}" } });
  collectToolDelta(calls, { index: 1, id: "b", function: { name: "second", arguments: "{}" } });
  collectToolDelta(calls, { index: 1, function: { arguments: "" } });
  assert.deepEqual(calls.map(call => [call.id, call.name]), [["a", "first"], ["b", "second"]]);
});

test("a call without an index is the first", () => {
  const calls = [];
  collectToolDelta(calls, { id: "a", function: { name: "only", arguments: "{}" } });
  assert.equal(calls[0].name, "only");
});

test("unsupported tool types and absurd indexes are still refused", () => {
  assert.throws(() => collectToolDelta([], { index: 0, type: "web_search", function: { name: "x" } }), /unsupported/);
  assert.throws(() => collectToolDelta([], { index: MAX_PARALLEL_CALLS, function: { name: "x" } }), /unsupported/);
  assert.throws(() => collectToolDelta([], { index: -1, function: { name: "x" } }), /unsupported/);
  assert.throws(() => collectToolDelta([], { index: "1", function: { name: "x" } }), /unsupported/);
});
