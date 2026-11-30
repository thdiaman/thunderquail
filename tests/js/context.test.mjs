import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  CONTEXT_BUDGET, DEFAULT_HISTORY_TURNS, MIN_BUDGET, exchangesOf, fitContext, historyTurnsFrom, messagesSize, sendFitted,
  windowHistory
} from "../../extension/context.mjs";

const user = text => ({ role: "user", content: text });
const assistant = text => ({ role: "assistant", content: text });
const exchanges = count => Array.from({ length: count }, (_, index) => [user(`question ${index + 1}`), assistant(`answer ${index + 1}`)]).flat();

describe("the earlier-exchanges setting", () => {
  test("is a whole number from 0 to 20, with 6 when it makes no sense", () => {
    assert.equal(historyTurnsFrom("6"), 6);
    assert.equal(historyTurnsFrom("0"), 0);
    assert.equal(historyTurnsFrom("3.9"), 3);
    assert.equal(historyTurnsFrom("500"), 20);
    assert.equal(historyTurnsFrom("-4"), 0);
    for (const bad of ["", "abc", undefined, null]) assert.equal(historyTurnsFrom(bad), DEFAULT_HISTORY_TURNS);
  });
});

describe("the history window", () => {
  test("keeps the last N exchanges, in order", () => {
    const window = windowHistory(exchanges(10), 3);
    assert.deepEqual(window.filter(message => message.role === "user").map(message => message.content),
      ["question 8", "question 9", "question 10"]);
    assert.equal(window.length, 6);
  });

  test("0 sends no history, and a short chat is sent whole", () => {
    assert.deepEqual(windowHistory(exchanges(4), 0), []);
    assert.equal(windowHistory(exchanges(2), 6).length, 4);
    assert.deepEqual(windowHistory([], 6), []);
  });

  test("older long answers are shortened, and the newest stays whole", () => {
    const long = "x".repeat(3000);
    const history = [user("a"), assistant(long), user("b"), assistant(long), user("c"), assistant(long)];
    const window = windowHistory(history, 6);
    assert.ok(window[1].content.length < 700 && window[1].content.endsWith("[shortened]"));
    assert.ok(window[3].content.length < 700);
    assert.equal(window[5].content, long);
    assert.equal(history[1].content, long, "the original is not changed");
  });

  test("groups a question with everything that answers it", () => {
    const grouped = exchangesOf([user("a"), assistant("1"), assistant("2"), user("b"), assistant("3")]);
    assert.deepEqual(grouped.map(group => group.length), [3, 2]);
    assert.deepEqual(exchangesOf([assistant("orphan"), user("a")]).map(group => group.length), [1, 1]);
  });
});

describe("keeping a request within the budget", () => {
  const system = { role: "system", content: "s".repeat(4000) };
  const question = user("What now?");

  test("sends everything when it fits", () => {
    const fitted = fitContext({ system, history: exchanges(3), user: question });
    assert.equal(fitted.droppedExchanges, 0);
    assert.equal(fitted.messages.length, 8);
    assert.equal(fitted.messages[0], system);
    assert.equal(fitted.messages.at(-1), question);
    assert.equal(fitted.size, messagesSize(fitted.messages));
  });

  test("drops the oldest exchanges first, and never the system prompt or the question", () => {
    const big = Array.from({ length: 6 }, (_, index) => [user(`q${index}`), assistant("a".repeat(5000))]).flat();
    const fitted = fitContext({ system, history: big, user: question }, 20_000);
    assert.ok(fitted.size <= 20_000);
    assert.ok(fitted.droppedExchanges >= 2);
    assert.deepEqual(fitted.messages.filter(message => message.role === "user").map(message => message.content).slice(-2), ["q5", "What now?"]);
    assert.equal(fitted.messages[0], system);
  });

  test("shortens a huge tool result after the history is gone, and says so", () => {
    const rounds = [{ role: "assistant", content: null, tool_calls: [{ id: "1" }] }, { role: "tool", tool_call_id: "1", content: "e".repeat(60_000) }];
    const fitted = fitContext({ system, history: exchanges(2), user: question, rounds }, CONTEXT_BUDGET);
    assert.equal(fitted.droppedExchanges, 2);
    assert.ok(fitted.size <= CONTEXT_BUDGET);
    assert.equal(fitted.shortenedResults, 1);
    assert.ok(fitted.messages.at(-1).content.endsWith("[shortened]"));
    assert.equal(rounds[1].content.length, 60_000, "the original is not changed");
  });

  test("older tool results are shortened before the latest one", () => {
    const rounds = [
      { role: "tool", tool_call_id: "1", content: "o".repeat(30_000) },
      { role: "tool", tool_call_id: "2", content: "n".repeat(20_000) }
    ];
    const fitted = fitContext({ system, user: question, rounds }, 40_000);
    assert.ok(fitted.messages.at(-2).content.length < 5000);
    assert.equal(fitted.messages.at(-1).content.length, 20_000);
  });

  test("reports where the characters went, without any content", () => {
    const fitted = fitContext({ system, history: exchanges(1), user: question });
    assert.deepEqual(Object.keys(fitted.breakdown), ["system", "history", "question", "toolResults"]);
    assert.equal(fitted.breakdown.system, 4000);
  });
});

describe("retrying when the provider says the request is too big", () => {
  const system = { role: "system", content: "s".repeat(4000) };
  const history = Array.from({ length: 5 }, (_, index) => [user(`q${index}`), assistant("a".repeat(4000))]).flat();
  const tooBig = limit => async messages => {
    if (messagesSize(messages) > limit) throw Object.assign(new Error("too large"), { status: 400 });
    return "answer";
  };

  test("a request that fits is sent once", async () => {
    let calls = 0;
    const { result } = await sendFitted({ system, user: user("hi") }, { call: async () => { calls++; return "ok"; } });
    assert.equal(result, "ok");
    assert.equal(calls, 1);
  });

  test("a refused request is retried with about half the context, and the smaller limit is kept", async () => {
    const retries = [];
    const { result, limit } = await sendFitted({ system, history, user: user("hi") }, {
      limit: 40_000, call: tooBig(15_000), onRetry: retry => retries.push(retry)
    });
    assert.equal(result, "answer");
    assert.ok(retries.length >= 1 && retries[0].status === 400);
    assert.ok(limit < 40_000 && limit >= MIN_BUDGET);
  });

  test("other errors are not retried", async () => {
    let calls = 0;
    await assert.rejects(sendFitted({ system, history, user: user("hi") }, {
      call: async () => { calls++; throw Object.assign(new Error("down"), { status: 500 }); }
    }));
    assert.equal(calls, 1);
  });

  test("a small request is not retried, because its size is not the problem", async () => {
    let calls = 0;
    await assert.rejects(sendFitted({ system: { role: "system", content: "short" }, user: user("hi") }, {
      call: async () => { calls++; throw Object.assign(new Error("tools?"), { status: 400 }); }
    }));
    assert.equal(calls, 1);
  });

  test("it gives up after two retries and does not loop", async () => {
    let calls = 0;
    await assert.rejects(sendFitted({ system, history, user: user("hi") }, {
      call: async () => { calls++; throw Object.assign(new Error("no"), { status: 413 }); }
    }));
    assert.ok(calls <= 3);
  });

  test("it does not retry once text has started streaming", async () => {
    let calls = 0;
    await assert.rejects(sendFitted({ system, history, user: user("hi") }, {
      canRetry: () => false, call: async () => { calls++; throw Object.assign(new Error("late"), { status: 400 }); }
    }));
    assert.equal(calls, 1);
  });
});
