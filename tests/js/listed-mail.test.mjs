import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { citedNumbers } from "../../extension/citations.mjs";
import {
  PAGE_CHARS, compressNumbers, describeMarkAction, listedPage, listedRowText, listedText, markListedTool, parseMarkArguments,
  readListedTool, senderName
} from "../../extension/listed-mail.mjs";

const rows = Array.from({ length: 10 }, (_, index) => ({
  id: index + 1, identity: `m${index + 1}`, subject: `Subject ${index + 1}`, from: `Person ${index + 1} <p${index + 1}@x.org>`,
  date: `2026-11-2${index % 10}T10:30:00Z`, unread: index % 2 === 0
}));

describe("the list the assistant reads", () => {
  test("every line carries the number shown on screen", () => {
    const line = listedRowText(rows[2], 3);
    assert.match(line, /^\[3\] Subject 3 · Person 3 · 2026-11-22 10:30 · unread$/);
    assert.equal(senderName("Anna <a@x.org>"), "Anna");
    assert.equal(senderName("a@x.org"), "a@x.org");
  });

  test("excluded emails and emails without an ID are left out, and the others keep their numbers", () => {
    const withoutId = rows.map(row => ({ ...row }));
    delete withoutId[1].identity;
    const result = listedText(withoutId, { excluded: new Map([["m4", "x"]]) });
    assert.equal(result.count, 8);
    assert.equal(result.omitted, 2);
    const numbers = result.text.split("\n").map(line => Number(line.match(/^\[(\d+)\]/)[1]));
    assert.deepEqual(numbers, [1, 3, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(result.lines.map(line => line.number), numbers);
  });

  test("a long list comes in pages that together hold every email exactly once", () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({ ...rows[0], identity: `n${index}`, subject: `Subject ${index + 1} ${"y".repeat(60)}` }));
    const { lines } = listedText(many);
    const seen = [];
    let from = 1;
    let pages = 0;
    for (;;) {
      const page = listedPage(lines, from);
      pages++;
      assert.ok(page.text.length <= PAGE_CHARS, `page ${pages} has ${page.text.length} characters`);
      assert.equal(page.from, from);
      seen.push(...page.text.split("\n").map(line => Number(line.match(/^\[(\d+)\]/)[1])));
      if (!page.nextFrom) break;
      assert.equal(page.nextFrom, page.to + 1);
      from = page.nextFrom;
    }
    assert.ok(pages > 1);
    assert.deepEqual(seen, Array.from({ length: 1000 }, (_, index) => index + 1));
  });

  test("a short list is one page with nothing after it, and a page can start in the middle", () => {
    const { lines } = listedText(rows);
    const whole = listedPage(lines);
    assert.equal(whole.count, 10);
    assert.equal(whole.nextFrom, undefined);
    const middle = listedPage(lines, 7);
    assert.deepEqual([middle.from, middle.to, middle.count], [7, 10, 4]);
    assert.equal(listedPage(lines, 99).count, 0);
  });

  test("a page always holds at least one email, however small the limit", () => {
    const { lines } = listedText(rows);
    const page = listedPage(lines, 1, 5);
    assert.equal(page.count, 1);
    assert.equal(page.nextFrom, 2);
  });

  test("long subjects are shortened and credentials can be masked", () => {
    const long = listedRowText({ ...rows[0], subject: "x".repeat(500) }, 1);
    assert.ok(long.length < 260);
    assert.match(listedRowText({ ...rows[0], subject: "token abc" }, 1, text => text.replace("abc", "[masked]")), /token \[masked\]/);
  });

  test("the two tools have the expected shape", () => {
    assert.equal(readListedTool.function.name, "read_listed_emails");
    assert.deepEqual(Object.keys(readListedTool.function.parameters.properties), ["from"]);
    assert.equal(readListedTool.function.parameters.required, undefined);
    assert.equal(markListedTool.function.name, "mark_listed_mail");
    assert.deepEqual(markListedTool.function.parameters.required, ["read"]);
    assert.equal(markListedTool.function.parameters.properties.numbers.type, "array");
  });
});

describe("marking emails", () => {
  test("numbers are validated, sorted and de-duplicated", () => {
    assert.deepEqual(parseMarkArguments({ numbers: [5, 3, 3, 10], read: true }, 10), { numbers: [3, 5, 10], read: true });
    assert.deepEqual(parseMarkArguments({ all: true, read: false }, 3), { numbers: [1, 2, 3], read: false });
  });

  test("anything unclear is refused, so nothing is changed by guesswork", () => {
    const refused = (parameters, count = 10) => assert.throws(() => parseMarkArguments(parameters, count));
    refused({ numbers: [11], read: true });
    refused({ numbers: [0], read: true });
    refused({ numbers: [1.5], read: true });
    refused({ numbers: ["2"], read: true });
    refused({ numbers: [], read: true });
    refused({ read: true });
    refused({ numbers: [1] });
    refused({ numbers: [1], all: true, read: true });
    refused({ numbers: [1], read: true, extra: 1 });
    refused({ all: true, read: true }, 0);
  });

  test("the confirmation names every email that will change, with the on-screen numbers", () => {
    const plan = describeMarkAction(rows, [3, 5, 6], true);
    // Rows 3 and 5 are unread (even indexes), row 6 is already read.
    assert.deepEqual(plan.targets.map(target => target.number), [3, 5]);
    assert.equal(plan.description.split("\n")[0], "Mark 2 emails as read:");
    assert.equal(plan.description.split("\n").length, 3);
    assert.match(plan.description, /• \[3\] Subject 3 · Person 3/);
    assert.doesNotMatch(plan.description, /unread/);
    assert.match(plan.warning, /2 of the 10 listed emails \(3, 5\)\. 1 already read was left alone\./);
  });

  test("it never shows fewer emails than it changes, even for a long list", () => {
    const many = Array.from({ length: 349 }, (_, index) => ({ ...rows[0], identity: `n${index}`, subject: `S${index}`, unread: true }));
    const plan = describeMarkAction(many, many.map((_, index) => index + 1), true);
    assert.equal(plan.targets.length, 349);
    assert.equal(plan.description.split("\n").length, 350);
    assert.equal(plan.warning, "");
  });

  test("marking as unread works the other way, and nothing to do is said plainly", () => {
    const plan = describeMarkAction(rows, [2, 4], false);
    assert.deepEqual(plan.targets.map(target => target.number), [2, 4]);
    assert.match(plan.description, /^Mark 2 emails as unread:/);
    const none = describeMarkAction(rows, [1, 3], false);
    assert.equal(none.targets.length, 0);
    assert.equal(none.description, "All 2 of these emails are already unread.");
  });

  test("numbers are shown as ranges", () => {
    assert.equal(compressNumbers([1, 2, 3, 5, 7, 8, 10]), "1–3, 5, 7, 8, 10");
    assert.equal(compressNumbers([4]), "4");
    assert.equal(compressNumbers([]), "");
  });
});

test("citations are found in both forms", () => {
  assert.deepEqual(citedNumbers("See [3], [Mail 12] and [3] again, but not [x] or [1234567]."), [3, 12]);
});
