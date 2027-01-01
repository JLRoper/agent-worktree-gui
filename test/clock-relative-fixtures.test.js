// NO FIXTURE PINS A CALENDAR YEAR THE CODE FILLS FROM THE CLOCK.
//
// THE DEFECT THIS FILE GUARDS (queue row 1836, found by row 1824's landing). `npm run test:changed` is the fast gate
// every landing in this repo runs. On 2027-01-01 it stopped exiting clean, and the reds named files the diff never
// touched. The named case was test/turnover-ask-holds-row.test.js, whose tree-name regex spelled the year and left
// the month, day and minute to wildcards: the panel stamps a cut from `new Date()` (lib/project-turnover.js
// `turnoverNameFor`), so that fixture could only ever match a tree it had NOT just created. One calendar year of
// green, then red for every landing after it - and a gate everyone has learned to call noisy is how a real red gets
// waved through.
//
// WHAT IS PINNED HERE, three ways:
//
//   1. THE TREE ITSELF. Every fixture and fixture helper is scanned for the shape that went red - a literal year
//      completed by a wildcard - and one hit fails the file with its path, line and token.
//   2. THE SCAN CAN BITE. A planted folder holds one fixture that pins a year and one that derives it from the
//      clock; the scan must name the first and pass the second. A guard that cannot fire is not a guard.
//   3. THE DERIVATION IS THE CODE'S OWN. `stampOf` and `stampsBetween` are compared against `turnoverNameFor` at a
//      fixed instant, so the helper cannot drift from the clock the panel actually reads.
//
// The shared code is test/helpers/clock-stamp.mjs, which is scanned here like every other helper.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { turnoverNameFor } from "../lib/project-turnover.js";
import { describePinnedYear, scanFixtures, stampOf, stampsBetween, stampPattern } from "./helpers/clock-stamp.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

test("1. no fixture pins a calendar year that the code fills from the clock", () => {
  const { files, hits } = scanFixtures(HERE);
  assert.ok(files > 400, `the scan read ${files} fixture files, which is the whole suite and not a corner of it`);
  assert.deepEqual(
    hits.map((hit) => `${path.relative(HERE, hit.file).replace(/\\/g, "/")}:${describePinnedYear(hit)}`),
    [],
    "a pinned year is green for one calendar and red for every landing after it: build the expectation with stampPattern",
  );
});

test("2. the scan names a planted pin and passes a stamp derived from the clock", async (t) => {
  const dir = await tempDir(t, "wag-clock-fixtures-");
  // The planted pin is assembled from its parts so that THIS file does not carry the shape it plants - the scan reads
  // text, so a fixture that spelled the shape out would fail its own first check.
  const pinned = ["const branch = \"20270101_0425_ASSISTANT-1_x\";", "assert.match(branch, /2027" + "\\d{4}_\\d{4}_ASSISTANT-1_x/);", ""].join("\n");
  const derived = [
    "const before = Date.now();",
    "const branch = `${stampPattern(before, Date.now())}_ASSISTANT-1_x`;",
    "assert.match(branch, new RegExp(`^${stampPattern(before, Date.now())}_ASSISTANT-1_x$`));",
    "",
  ].join("\n");
  writeFileSync(path.join(dir, "pinned.test.js"), pinned, "utf8");
  writeFileSync(path.join(dir, "derived.test.js"), derived, "utf8");
  mkdirSync(path.join(dir, "helpers"), { recursive: true });
  writeFileSync(path.join(dir, "helpers", "keeps-a-literal-stamp.mjs"), "export const SEED = \"20261201_0140_ASSISTANT-1_x\";\n", "utf8");

  const { files, hits } = scanFixtures(dir);
  assert.equal(files, 3, "both fixtures and the helper are read");
  assert.equal(hits.length, 1, "exactly one pin, and the derived stamp beside it is not one");
  assert.equal(path.basename(hits[0].file), "pinned.test.js");
  assert.equal(hits[0].line, 2, "the line the pin is on");
  assert.deepEqual(hits[0].token, "2027" + "\\d{4}", "the token the scan names is the year and the wildcard that follows it");
});

test("3. the derived stamp is the name the cut makes, so the helper cannot drift from the clock the panel reads", () => {
  const at = new Date(2027, 0, 1, 4, 25, 30);
  const made = turnoverNameFor({ key: "task assistant-1#1", name: "fix the push gate", at });
  assert.equal(made, `${stampOf(at)}_ASSISTANT-1_fixPushGate`, "the helper writes the stamp the code writes");
  assert.equal(made, "20270101_0425_ASSISTANT-1_fixPushGate", "and at a fixed instant that name is one literal");

  // A window is every minute the clock could have been read in, so a cut made at this instant is inside its own
  // window and the minute either side of a boundary is covered too.
  assert.deepEqual(stampsBetween(at.getTime(), at.getTime() + 20_000), ["20270101_0425"], "one minute, one stamp");
  assert.deepEqual(stampsBetween(at.getTime() + 20_000, at.getTime() + 40_000), ["20270101_0425", "20270101_0426"], "a window across the boundary carries both");
  assert.equal(stampPattern(at.getTime(), at.getTime() + 20_000), "(?:20270101_0425)", "the pattern is grouped, so a suffix cannot land inside one alternative");
  assert.match(made, new RegExp(`^${stampPattern(at.getTime(), at.getTime() + 20_000)}_ASSISTANT-1_fixPushGate$`), "and the cut's own name is what the window matches");

  // A window wider than a few minutes is refused rather than widened: an operation that slow is not a clock question.
  assert.throws(() => stampsBetween(at.getTime(), at.getTime() + 6 * 60_000), /the window is 7 minutes/);
});
