import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = name => readFileSync(new URL(`../../extension/overlay/${name}`, import.meta.url), "utf8");

test("every function in the Experiment API schema is implemented, and nothing else is", () => {
  const schema = JSON.parse(read("schema.json"));
  const declared = schema[0].functions.map(item => item.name).sort();
  const source = read("implementation.js");
  const api = source.slice(source.indexOf("quailOverlay: {", source.indexOf("getAPI(context)")));
  const implemented = [...api.matchAll(/^ {8}(\w+): async/gm)].map(match => match[1]).sort();
  assert.deepEqual(implemented, declared);
});

test("the debug log is the agreed file, in the local profile folder", () => {
  const source = read("implementation.js");
  assert.match(source, /const LOG_NAME = "thunderquail-debug\.jsonl";/);
  assert.match(source, /const LOG_ROTATED = "thunderquail-debug\.1\.jsonl";/);
  assert.match(source, /Services\.dirsvc\.get\("ProfLD", Ci\.nsIFile\)/);
});

test("rotation moves a copy, because moveTo changes the file object it is called on", () => {
  // Learned in a real Thunderbird: moving the file object itself sends the next write to the rotated file.
  const source = read("implementation.js");
  assert.match(source, /file\.clone\(\)\.moveTo\(null, LOG_ROTATED\)/);
  assert.doesNotMatch(source, /[^.]file\.moveTo\(/);
});

test("the launcher icon is mirrored horizontally", () => {
  assert.match(read("implementation.js"), /icon\.style\.transform = "scaleX\(-1\)"/);
});

test("a log read tolerates a tail that starts inside a multi-byte character", () => {
  const source = read("implementation.js");
  assert.match(source, /DEFAULT_REPLACEMENT_CHARACTER/);
});
