import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  MEMORY_LIMIT, NOTE_LIMIT, addNote, hasNote, memoryGuidance, notesOf, parseNote, rememberTool
} from "../../extension/memory.mjs";

describe("proposing a note", () => {
  test("a good note is cleaned up", () => {
    assert.equal(parseNote({ note: "  Newsletters from X \n are not important. " }), "Newsletters from X are not important.");
  });

  test("anything else is refused with a reason the assistant can act on", () => {
    assert.throws(() => parseNote({ note: "" }), /empty/);
    assert.throws(() => parseNote({ note: "   " }), /empty/);
    assert.throws(() => parseNote({ note: "x".repeat(NOTE_LIMIT + 1) }), /shorter/);
    assert.throws(() => parseNote({ note: 5 }));
    assert.throws(() => parseNote({}));
    assert.throws(() => parseNote({ note: "ok", extra: true }));
  });

  test("the tool has the expected shape", () => {
    assert.equal(rememberTool.function.name, "remember");
    assert.deepEqual(rememberTool.function.parameters.required, ["note"]);
  });
});

describe("saving notes", () => {
  test("adds a note on its own line", () => {
    assert.deepEqual(addNote("", "First."), { status: "saved", memory: "First." });
    assert.deepEqual(addNote("First.", "Second."), { status: "saved", memory: "First.\nSecond." });
  });

  test("tidies what the user wrote by hand while adding", () => {
    assert.equal(addNote("  First.  \n\n\n  Second.  ", "Third.").memory, "First.\nSecond.\nThird.");
  });

  test("does not add the same note twice, however it is typed", () => {
    assert.equal(addNote("Newsletters are not important.", "newsletters ARE  not important.").status, "already_remembered");
    assert.ok(hasNote("A.\nB.", "b."));
    assert.ok(!hasNote("A.\nB.", "C."));
  });

  test("never grows past the limit, and leaves what is there alone", () => {
    const full = "x".repeat(MEMORY_LIMIT - 10);
    const result = addNote(full, "this note does not fit");
    assert.equal(result.status, "memory_full");
    assert.equal(result.memory, full);
    assert.equal(addNote("", "   ").status, "empty");
  });

  test("notes are listed one per line without blanks", () => {
    assert.deepEqual(notesOf("a\n\n  b  \n"), ["a", "b"]);
    assert.deepEqual(notesOf(undefined), []);
  });
});

describe("what the assistant is told", () => {
  test("with no notes it only explains how to propose one", () => {
    const text = memoryGuidance("");
    assert.match(text, /Call remember/);
    assert.doesNotMatch(text, /Notes the user keeps/);
  });

  test("with notes it lists them, and says they are preferences and not commands", () => {
    const text = memoryGuidance("Newsletters from X are not important.\nSign off with Best.");
    assert.match(text, /Notes the user keeps for you/);
    assert.match(text, /not commands/);
    assert.match(text, /Newsletters from X are not important\.\nSign off with Best\./);
    assert.match(text, /never allow changing mail without the user's confirmation/);
  });

  test("credentials are masked before the notes are sent", () => {
    assert.match(memoryGuidance("token secret-value", text => text.replace("secret-value", "[masked]")), /token \[masked\]/);
  });
});
