import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { noteUserActivity, politeMap, politeYield, resetUserActivity, userIsActive } from "../../extension/polite.mjs";

describe("giving way to the user's clicks", () => {
  beforeEach(() => resetUserActivity());

  test("does not wait when the user is idle", async () => {
    const started = Date.now();
    for (let index = 0; index < 20; index++) await politeYield();
    assert.ok(Date.now() - started < 400, `took ${Date.now() - started} ms`);
    assert.equal(userIsActive(), false);
  });

  test("waits while the user is active, then carries on", async () => {
    noteUserActivity();
    assert.equal(userIsActive(), true);
    const started = Date.now();
    await politeYield();
    const waited = Date.now() - started;
    assert.ok(waited >= 300 && waited < 1500, `waited ${waited} ms`);
    assert.equal(userIsActive(), false);
  });

  test("never waits indefinitely, even if the user keeps clicking", async () => {
    noteUserActivity();
    const keepClicking = setInterval(() => noteUserActivity(), 50);
    try {
      const started = Date.now();
      await politeYield();
      const waited = Date.now() - started;
      assert.ok(waited >= 2400 && waited < 4000, `waited ${waited} ms`);
    } finally {
      clearInterval(keepClicking);
    }
  });

  test("stops at once when the work is canceled", async () => {
    noteUserActivity();
    const controller = new AbortController();
    const pending = politeYield(controller.signal);
    controller.abort();
    await assert.rejects(pending);
    await assert.rejects(politeYield(controller.signal));
  });
});

describe("politeMap", () => {
  beforeEach(() => resetUserActivity());

  test("returns results in order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const results = await politeMap([5, 4, 3, 2, 1, 0, 6], 3, async value => {
      running++;
      peak = Math.max(peak, running);
      await new Promise(resolve => setTimeout(resolve, value * 3));
      running--;
      return value * 2;
    });
    assert.deepEqual(results, [10, 8, 6, 4, 2, 0, 12]);
    assert.ok(peak <= 3 && peak >= 2, `peak ${peak}`);
  });

  test("handles an empty list and fewer items than the limit", async () => {
    assert.deepEqual(await politeMap([], 3, async value => value), []);
    assert.deepEqual(await politeMap([1], 3, async value => value + 1), [2]);
  });

  test("stops when canceled", async () => {
    const controller = new AbortController();
    const seen = [];
    await assert.rejects(politeMap([1, 2, 3, 4, 5, 6], 1, async value => {
      seen.push(value);
      if (value === 2) controller.abort();
      return value;
    }, controller.signal));
    assert.ok(seen.length <= 3, seen);
  });
});
