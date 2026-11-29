// The charter's append path: one entry written as it was handed, once.
//
// The bug this file is the contract against: an append rewrote the changelog instead of adding to it.
// Measured on a live charter, the changelog held the same entry three times verbatim, and the next append
// produced no new line at all. Two defects make that shape:
//
//   · `appendEntry` never asked whether the text was already there, so a retried append (a turn harvested
//     twice, a rule moved twice) wrote a second and third copy of one line;
//   · `pruneCharter` dropped entries oldest-first with nothing protecting the entry just appended, so at the
//     20,000-character cap it could drop the NEW line and still report the write as done - the one entry the
//     assistant actually wrote was the one lost.
//
// What is asserted here, in the order the brief names them:
//
//   1. an append adds exactly one line;
//   2. an append of text already present adds none and does not rewrite the last line;
//   3. three duplicate entries collapse to one;
//   4. a charter at 19,990 characters accepts an append by pruning and keeps the new line;
//   5. a charter whose last entry is the duplicate does not lose the text passed in;
//   6. a charter whose prose alone is at the cap refuses the append whole rather than dropping the new line;
//   7. a retried append through the file writer leaves one copy and says `duplicate`.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { appendCharterEntry } from "../lib/assistant/charter-file.js";
import { CHARTER_HEADING, CHARTER_MAX_CHARS, appendEntry } from "../lib/charter.js";

const AT = new Date("2026-11-29T12:00:00Z");
const HEAD = "# Charter\n\n";
const ENTRY = (day, text) => `- 2026-11-${day} · entry: ${text}`;

// The changelog's non-empty lines, which is what an entry count is.
const changelog = (text) => {
  const i = String(text).indexOf(CHARTER_HEADING);
  assert.notEqual(i, -1, "the fixture has a changelog heading");
  return String(text).slice(i + CHARTER_HEADING.length).split("\n").filter((l) => l.trim());
};

// A charter of exactly `total` characters: real prose above, the heading, then the entries. No padding
// spaces, because a blank tail line is not an entry and would make the measurement a lie.
function exactAt(total, entries) {
  const tail = `\n${CHARTER_HEADING}\n${entries.join("\n")}\n`;
  const fill = total - HEAD.length - tail.length;
  assert.ok(fill > 0, `${total} characters leaves no room for prose`);
  return `${HEAD}${"p".repeat(fill)}${tail}`;
}

test("an append adds exactly one line", () => {
  const before = `${HEAD}prose\n\n${CHARTER_HEADING}\n${ENTRY("01", "first")}\n${ENTRY("02", "second")}\n`;
  const text = "the third thing";
  const after = appendEntry(before, text, { at: AT, kind: "entry" });
  const lines = changelog(after);
  assert.equal(lines.length, changelog(before).length + 1, "exactly one line was added");
  assert.equal(lines.filter((l) => l.includes(text)).length, 1, "the text is written once");
  assert.equal(lines.at(-1), `- 2026-11-29 · entry: ${text}`, "and it is the last line, dated");
});

test("an append of text already present adds none and does not rewrite the last line", () => {
  const before = `${HEAD}prose\n\n${CHARTER_HEADING}\n${ENTRY("01", "first")}\n${ENTRY("02", "already said")}\n`;
  const after = appendEntry(before, "already said", { at: AT, kind: "entry" });
  assert.equal(after, before, "the file is byte-identical: no second line, no rewrite of the last one");
});

test("three duplicate entries collapse to one", () => {
  const before = `${HEAD}prose\n\n${CHARTER_HEADING}\n${ENTRY("01", "one")}\n${ENTRY("02", "same line")}\n${ENTRY("03", "same line")}\n${ENTRY("04", "same line")}\n`;
  const after = appendEntry(before, "something new", { at: AT, kind: "entry" });
  const lines = changelog(after);
  assert.equal(lines.filter((l) => l.includes("same line")).length, 1, "the three copies are collapsed to one");
  assert.equal(lines.filter((l) => l.includes("something new")).length, 1, "the new entry is there");
  assert.equal(lines.length, 3, "one entry each: the first, the collapsed duplicate, the new line");
  assert.ok(!lines.some((l) => l.includes("..")), "no placeholder was invented to fill a dropped line");
  const prose = (t) => t.slice(0, t.indexOf(CHARTER_HEADING));
  assert.equal(prose(after), prose(before), "the sections above the changelog are copied through byte for byte");
});

test("a charter at 19,990 characters accepts an append by pruning and keeps the new line", () => {
  const oldest = ENTRY("01", "o".repeat(100));
  const newer = ENTRY("02", "n".repeat(100));
  const before = exactAt(19_990, [oldest, newer]);
  assert.equal(before.length, 19_990, "the fixture is the size the brief measured");
  const text = "the line the assistant actually wrote";
  const after = appendEntry(before, text, { at: AT, kind: "entry" });
  assert.ok(after.length <= CHARTER_MAX_CHARS, `inside the cap (${after.length})`);
  const lines = changelog(after);
  assert.ok(lines.some((l) => l.includes(text)), "the new line is in the file");
  assert.equal(lines.some((l) => l.includes("o".repeat(100))), false, "the OLDEST entry was pruned");
  assert.ok(lines.some((l) => l.includes("n".repeat(100))), "the newer old entry survives");
});

test("a charter whose last entry is the duplicate does not lose the text passed in", () => {
  const before = `${HEAD}prose\n\n${CHARTER_HEADING}\n${ENTRY("01", "one")}\n${ENTRY("02", "repeated")}\n${ENTRY("03", "repeated")}\n`;
  const text = "the text passed in";
  const after = appendEntry(before, text, { at: AT, kind: "entry" });
  const lines = changelog(after);
  assert.equal(lines.at(-1), `- 2026-11-29 · entry: ${text}`, "the last line is the text that was passed in");
  assert.equal(lines.filter((l) => l.includes(text)).length, 1, "written once");
  assert.equal(lines.filter((l) => l.includes("repeated")).length, 1, "the duplicate beside it is collapsed too");
});

test("a charter whose prose is at the cap refuses the append whole rather than dropping the new line", () => {
  const before = exactAt(19_990, [ENTRY("01", "x".repeat(80))]);
  const text = `the entry that must not be lost ${"y".repeat(160)}`;
  const after = appendEntry(before, text, { at: AT, kind: "entry" });
  assert.ok(
    after === before || changelog(after).some((l) => l.includes("the entry that must not be lost")),
    "the append either lands with the new line, or is refused with the file untouched - never a pruned file that lost it",
  );
  assert.ok(after.length <= CHARTER_MAX_CHARS, "and whatever it returns is inside the cap");
});

test("a retried append through the file writer leaves one copy and says duplicate", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-charter-append-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "charter.md");
  const before = `${HEAD}prose\n\n${CHARTER_HEADING}\n${ENTRY("01", "first")}\n`;
  const text = "a retried append";
  const once = appendCharterEntry(file, before, text, { by: "assistant", kind: "entry" });
  assert.equal(once.written, true, "the first append writes");
  const written = await readFile(file, "utf8");
  assert.equal(changelog(written).filter((l) => l.includes(text)).length, 1, "one line after one append");

  const twice = appendCharterEntry(file, written, text, { by: "assistant", kind: "entry" });
  assert.equal(twice.written, false, "the retry writes nothing");
  assert.equal(twice.reason, "duplicate", "and says why: the text is already there");
  assert.equal(twice.duplicate, true, "the caller can settle the line as already present");
  assert.equal(await readFile(file, "utf8"), written, "the file is byte-identical after the retry");
});
