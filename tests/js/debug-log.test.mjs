import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import {
  collectTurns, conversationFileName, conversationMarkdown, conversationText, rowsToText
} from "../../extension/conversation-export.mjs";

const stored = {};
const changeListeners = [];
globalThis.browser = {
  storage: {
    local: { get: async defaults => ({ ...defaults, ...stored }) },
    onChanged: { addListener: listener => changeListeners.push(listener) }
  },
  runtime: { getManifest: () => ({ version: "9.9.9" }) },
  quailOverlay: { appendLog: async () => {} }
};
const logModule = await import("../../extension/debug-log.mjs");
const { debugLevel, debugLog, errorInfo, flushDebugLog, initDebugLog, setLogSecrets, setLogSink } = logModule;

const written = [];
const lines = () => written.join("").split("\n").filter(Boolean).map(line => JSON.parse(line));
const setLevel = async value => {
  stored.debug_log = value;
  for (const listener of changeListeners) listener({ debug_log: { newValue: value } }, "local");
  await flushDebugLog();
};

describe("debug log", () => {
  beforeEach(() => {
    written.length = 0;
    setLogSink(async text => { written.push(text); });
    setLogSecrets([]);
  });

  test("is off by default, and records nothing while off", async () => {
    assert.equal(await initDebugLog("chat"), "off");
    debugLog("chat", "question", { chars: 12 }, { text: "secret question" });
    await flushDebugLog();
    assert.deepEqual(written, []);
  });

  test("metadata level records metadata and never content", async () => {
    await setLevel("metadata");
    assert.equal(debugLevel(), "metadata");
    debugLog("search", "done", { rows: 3, indexUsable: true }, { query: "the garden invoice", subjects: ["Invoice"] });
    await flushDebugLog();
    const entries = lines();
    const entry = entries.find(item => item.event === "done");
    assert.deepEqual(entry.data, { rows: 3, indexUsable: true });
    assert.equal(entry.content, undefined);
    assert.equal(entry.area, "search");
    assert.equal(entry.page, "chat");
    assert.match(entry.t, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(!written.join("").includes("garden invoice"));
    assert.ok(entries.some(item => item.event === "level" && item.data.to === "metadata"));
  });

  test("content level also records content", async () => {
    await setLevel("content");
    debugLog("search", "done", { rows: 1 }, { query: "the garden invoice" });
    await flushDebugLog();
    assert.deepEqual(lines().find(item => item.event === "done").content, { query: "the garden invoice" });
  });

  test("credentials are masked at both levels, including configured secrets", async () => {
    setLogSecrets(["super-secret-api-key-123"]);
    for (const level of ["metadata", "content"]) {
      written.length = 0;
      await setLevel(level);
      debugLog("provider", "error", { message: "failed with super-secret-api-key-123" },
        { body: "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789 and password: hunter2hunter2" });
      await flushDebugLog();
      const text = written.join("");
      assert.ok(!text.includes("super-secret-api-key-123"), level);
      assert.ok(!text.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), level);
      assert.ok(!text.includes("hunter2hunter2"), level);
    }
  });

  test("long strings and large lists are truncated", async () => {
    await setLevel("content");
    debugLog("x", "big", { note: "a".repeat(1000), items: Array.from({ length: 80 }, (_, index) => index) },
      { text: "b".repeat(20000) });
    await flushDebugLog();
    const entry = lines().find(item => item.event === "big");
    assert.match(entry.data.note, /… \[700 more characters\]$/);
    assert.equal(entry.data.items.length, 51);
    assert.match(entry.content.text, /more characters\]$/);
  });

  test("errors are recorded with their message, status and a short stack", () => {
    const error = Object.assign(new Error("The chat provider returned HTTP 500."), { status: 500 });
    const info = errorInfo(error);
    assert.equal(info.message, "The chat provider returned HTTP 500.");
    assert.equal(info.status, 500);
    assert.ok(info.stack.split("\n").length <= 6);
  });

  test("the level survives a restart because it is read from storage", async () => {
    stored.debug_log = "metadata";
    assert.equal(await initDebugLog("settings"), "metadata");
    await flushDebugLog();
    const started = lines().find(item => item.event === "started");
    assert.equal(started.data.version, "9.9.9");
    assert.equal(started.page, "settings");
  });

  test("turning the log off still writes the last events, then stops", async () => {
    await setLevel("metadata");
    written.length = 0;
    debugLog("chat", "last", {});
    await setLevel("off");
    assert.ok(lines().some(item => item.event === "last"));
    assert.ok(lines().some(item => item.event === "level" && item.data.to === "off"));
    written.length = 0;
    debugLog("chat", "after", {});
    await flushDebugLog();
    assert.deepEqual(written, []);
  });

  test("a failing write keeps the lines and retries instead of throwing", async () => {
    await setLevel("metadata");
    let failures = 1;
    setLogSink(async text => {
      if (failures-- > 0) throw new Error("disk full");
      written.push(text);
    });
    debugLog("chat", "kept", {});
    await flushDebugLog();
    assert.equal(logModule.debugLogStatus().lastError, "disk full");
    await flushDebugLog();
    assert.ok(lines().some(item => item.event === "kept"));
    assert.equal(logModule.debugLogStatus().lastError, "");
  });
});

describe("conversation export", () => {
  const turn = (role, html) => {
    const body = { dataset: {}, innerText: html };
    return { classList: { contains: name => name === `${role}-turn` }, querySelector: () => body, body };
  };

  test("rowsToText numbers each email and keeps its details", () => {
    const text = rowsToText([
      { subject: "Invoice", from: "Anna <a@x.org>", date: "2026-11-28T10:00:00Z", unread: true, folder: "Inbox" },
      { subject: "", from: "Bob", date: "" }
    ]);
    const [first, second] = text.split("\n");
    assert.match(first, /^\[1\] Invoice · Unread · Anna <a@x\.org> · .+ · Inbox$/);
    assert.equal(second, "[2] (no subject) · Bob");
    assert.equal(rowsToText([{ subject: "Only" }], { numbered: false }), "Only");
  });

  test("collectTurns prefers the raw text of a reply and skips empty turns", () => {
    const user = turn("user", "What is new?");
    const assistant = turn("assistant", "Rendered text");
    assistant.body.dataset.raw = "**Raw** markdown";
    const empty = turn("assistant", "   ");
    const transcript = { querySelectorAll: () => [user, assistant, empty] };
    assert.deepEqual(collectTurns(transcript), [
      { role: "user", text: "What is new?" }, { role: "assistant", text: "**Raw** markdown" }
    ]);
  });

  test("text and Markdown versions", () => {
    const turns = [{ role: "user", text: "Hi" }, { role: "assistant", text: "Hello" }];
    assert.equal(conversationText(turns), "You:\nHi\n\nThunderQuail:\nHello");
    const markdown = conversationMarkdown(turns, new Date(2026, 10, 28, 9, 5));
    assert.match(markdown, /^# ThunderQuail conversation\n\n_.+_\n\n### You\n\nHi\n\n### ThunderQuail\n\nHello\n$/);
    assert.equal(conversationFileName(new Date(2026, 10, 28, 9, 5)), "thunderquail-conversation-2026-11-28-0905.md");
  });
});
