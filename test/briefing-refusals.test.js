// THE DIGEST AGES ITS REFUSALS OUT (queue row 1087).
//
// The defect: the three blocks that carry a line the panel refused or dropped never forgot anything. Neither the
// command audit store nor the journal ages an entry out, and each block took the tail of its list, so a refusal from
// four days ago stayed in the newest slots for ever while the one refusal that mattered that morning arrived under
// it. Measured on the live board at 16:29Z on 2026-12-14, "Spawn attempts that FAILED" carried 97h 33m, 97h 19m and
// 70h 36m, and "SPAWN LINES THE PANEL REFUSED" carried 68h 35m, 68h 34m and then 1h 46m.
//
// What this file pins, on the digest the assistant actually reads (never on the helper):
//
//   1. one fresh refusal plus five stale ones: the fresh one is printed IN FULL with its remedy sentence, the two
//      stale ones the window still carries are printed, the rest collapse into one counted line naming the oldest
//      age carried, and a 100h-old refusal is gone from the digest entirely;
//   2. three fresh refusals are all three printed, with no counted line;
//   3. the newest refusal of a block is printed even when it is older than the window - the exception the rule
//      exists for, since an old refusal nobody can see is the same as no refusal;
//   4. the same age-out reaches "Command lines the panel did NOT carry out", because one rule for three blocks is
//      the point of the change.
//
// The clock is injected, so "5m ago" is a fact about the fixture rather than about when the suite ran.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";

const T = Date.parse("2026-12-14T16:00:00Z");
const ago = (ms) => new Date(T - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-briefing-refusals-"));
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      defaultCwd: dir,
      assistantFile: path.join(dir, "assistant.json"),
      charterFile: path.join(dir, "assistant-charter.md"),
    },
    jobs: {
      list: () => [],
      get: () => null,
      firstOfThread: () => null,
      busyFor: () => ({ held: false, where: null, by: [] }),
    },
    getProjects: () => [],
    onEvent: () => {},
    onLog: () => {},
    now: () => T,
  });
  t.after(async () => {
    clearTimeout(assistant.persistTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    await rm(dir, { recursive: true, force: true });
  });
  return assistant;
}

// One audit entry, journalled the way the harvest journals it: the store, not a hand-built line.
function refused(assistant, { turn, at, showed, remedyLine = null, remedy = null }) {
  return assistant.commandAudit.journal({
    turn,
    assistantId: "assistant-1",
    thread: `thread-${turn}`,
    verb: "spawn",
    raw: `SPAWN demo | ${showed}`,
    at,
    state: "refused",
    showed,
    reason: showed,
    remedy,
    remedyLine,
  });
}

function missingTodo(assistant, { turn, at, raw }) {
  return assistant.commandAudit.journal({
    turn,
    assistantId: "assistant-1",
    thread: `thread-${turn}`,
    verb: "todo",
    raw,
    at,
    state: "MISSING",
    showed: "the store holds no change",
    field: "todo",
  });
}

// One block's own lines, head included: the digest is a text the assistant reads, so the assertions count lines in
// it rather than trusting that a helper was called.
function blockOf(digest, head) {
  const lines = digest.split("\n");
  const at = lines.findIndex((line) => line.startsWith(head));
  if (at < 0) return [];
  const out = [lines[at]];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("- ")) break;
    out.push(line);
  }
  return out;
}

test("one fresh refusal and five stale ones: fresh in full with its remedy, stale counted, 100h gone", async (t) => {
  const assistant = await board(t);
  const remedyLine = "SPAWN KIND research demo | write the docs";
  // Journalled OLDEST FIRST, the way the harvest journals them: the audit store is insertion-ordered, so a fixture
  // that wrote the fresh one first would hand the block a list the panel never builds.
  refused(assistant, { turn: "stale-100h", at: ago(100 * HOUR), showed: "STALE-HUNDRED-HOURS the row or the tree is still held" });
  refused(assistant, { turn: "stale-40h", at: ago(40 * HOUR), showed: "STALE-FORTY-HOURS the row or the tree is still held" });
  refused(assistant, { turn: "stale-30h", at: ago(30 * HOUR), showed: "STALE-THIRTY-HOURS the row or the tree is still held" });
  refused(assistant, { turn: "stale-10h", at: ago(10 * HOUR), showed: "STALE-TEN-HOURS the row or the tree is still held" });
  refused(assistant, { turn: "stale-2h", at: ago(2 * HOUR), showed: "STALE-TWO-HOURS the row or the tree is still held" });
  refused(assistant, { turn: "fresh", at: ago(5 * MIN), showed: "the SPAWN states no KIND", remedyLine, remedy: "every SPAWN names its KIND" });

  const digest = assistant.digest();
  const block = blockOf(digest, "SPAWN LINES THE PANEL REFUSED");
  assert.equal(block.length, 5, `the block is its head, three carried refusals and one counted line: ${JSON.stringify(block)}`);

  // 1. THE FRESH ONE IS FIRST, in full, with the remedy sentence the entry carries.
  assert.match(block[1], /^- 5m ago: the SPAWN states no KIND/);
  assert.match(block[1], /write instead: SPAWN KIND research demo \| write the docs/, "the remedy is not dropped: " + block[1]);

  // 2. The two stale refusals the window still carries are printed, oldest of the three last.
  assert.match(block[2], /^- 2h 0m ago: STALE-TWO-HOURS/);
  assert.match(block[3], /^- 10h 0m ago: STALE-TEN-HOURS/);

  // 3. The rest collapse into ONE counted line naming the oldest age carried.
  assert.match(block[4], /^- and 2 older refusals, the oldest 40h 0m ago$/);
  assert.equal(digest.includes("STALE-THIRTY-HOURS"), false, "a collapsed refusal is not printed in full");
  assert.equal(digest.includes("STALE-FORTY-HOURS"), false, "and neither is the oldest of the collapsed ones");

  // 4. Nothing past 72h is carried at all.
  assert.equal(digest.includes("STALE-HUNDRED-HOURS"), false, "the 100h refusal is gone");
});

test("three fresh refusals: all three are printed, with no counted line", async (t) => {
  const assistant = await board(t);
  refused(assistant, { turn: "c", at: ago(20 * MIN), showed: "FRESH-THREE no KIND", remedyLine: "SPAWN KIND research demo | three" });
  refused(assistant, { turn: "b", at: ago(5 * MIN), showed: "FRESH-TWO no KIND", remedyLine: "SPAWN KIND research demo | two" });
  refused(assistant, { turn: "a", at: ago(1 * MIN), showed: "FRESH-ONE no KIND", remedyLine: "SPAWN KIND research demo | one" });

  const block = blockOf(assistant.digest(), "SPAWN LINES THE PANEL REFUSED");
  assert.equal(block.length, 4, `the head and three refusals, nothing else: ${JSON.stringify(block)}`);
  assert.match(block[1], /FRESH-ONE/);
  assert.match(block[2], /FRESH-TWO/);
  assert.match(block[3], /FRESH-THREE/);
  for (const line of block.slice(1)) assert.match(line, /write instead: SPAWN KIND research demo/, "each keeps its own remedy");
  assert.equal(/older refusal/.test(block.join("\n")), false, "three fresh ones are not counted down");
});

test("the newest refusal of a block survives the window even when it is old", async (t) => {
  const assistant = await board(t);
  refused(assistant, { turn: "older", at: ago(120 * HOUR), showed: "MUCH-OLDER the row is held" });
  refused(assistant, { turn: "only", at: ago(100 * HOUR), showed: "ONLY-OLD no KIND", remedyLine: "SPAWN KIND research demo | later" });

  const block = blockOf(assistant.digest(), "SPAWN LINES THE PANEL REFUSED");
  assert.equal(block.length, 2, `the head and the one refusal it always shows: ${JSON.stringify(block)}`);
  assert.match(block[1], /^- 100h 0m ago: ONLY-OLD/);
  assert.match(block[1], /write instead: SPAWN KIND research demo \| later/, "and its remedy, which is the only actionable half");
  assert.equal(block.join("\n").includes("MUCH-OLDER"), false, "every older one is gone, not counted");
});

test("the same age-out reaches the command lines the panel did NOT carry out", async (t) => {
  const assistant = await board(t);
  missingTodo(assistant, { turn: "t5", at: ago(100 * HOUR), raw: "TODO [e] GONE-LINE-E" });
  missingTodo(assistant, { turn: "t4", at: ago(6 * HOUR), raw: "TODO [d] STALE-LINE-D" });
  missingTodo(assistant, { turn: "t3", at: ago(5 * HOUR), raw: "TODO [c] STALE-LINE-C" });
  missingTodo(assistant, { turn: "t2", at: ago(4 * HOUR), raw: "TODO [b] STALE-LINE-B" });
  missingTodo(assistant, { turn: "t1", at: ago(3 * MIN), raw: "TODO [a] FRESH-LINE-A" });

  const digest = assistant.digest();
  const block = blockOf(digest, "Command lines the panel did NOT carry out");
  assert.equal(block.length, 5, `head, three lines and one counted line: ${JSON.stringify(block)}`);
  assert.match(block[1], /^- 3m ago: your turn wrote TODO \[a\] FRESH-LINE-A and the store holds no change - re-issue it or correct it$/);
  assert.match(block[4], /^- and 1 older line, the oldest 6h 0m ago$/);
  assert.equal(digest.includes("GONE-LINE-E"), false, "a line past the window is not carried");
});
