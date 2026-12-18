// The gate's verdict counts, and the wait that must come before them, proved against a board that classifies a tree
// LATE. Row 1264: tools/verify-row-chips.mjs failed two verdict-count checks on runs that had done nothing wrong,
// because its fixture waited for a verdict STRING while a tree could still carry a stale verdict - or had not been
// classified at all - and then judged the bar's arithmetic against a board that was still moving. The gate now waits
// on the classification itself (tools/row-chips-read.mjs waitForSettled), and these tests drive that wait rather than
// describing it:
//
//   1. THE COUNTS. A row that has not finished classifying is in NO verdict count and in the pending count, and the
//      same row classified late moves the counts exactly once - so the reading is of the rows the header was drawn
//      from, not of an earlier picture of them.
//   2. THE WAIT. It is asked of the page's own rows on every animation frame (`page.waitForFunction`) and it returns
//      only when the LAST tree has finished, never after a fixed number of seconds. A tree that never classifies is
//      named by path in the failure, and a board that is short of a row is not "settled" either.
//   3. THE WIRING. The gate asks for the settled board before it reads a single count, and its fixture loop that
//      slept on a clock is gone - a pure wait nothing calls is not a fixture.
//   4. THE READ THE WAIT DEPENDS ON. A stale row's full read is due on the scheduler's mid cadence, which a loaded
//      host can stretch to minutes, so the fixture presses the panel's own per-row read for each tree still
//      classifying (settleRows' nudge) and keeps waiting on the page's state. The press is proved to be what moved
//      the board, and a press that changes nothing still fails by tree name after a bounded number of presses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { GATE_PATH, NUDGE_TRIES, rowFactsInPage, rowsSettled, rowSettled, settleRows, settledDetailInPage, settledInPage, verdictCounts, waitForSettled } from "../tools/row-chips-read.mjs";

const ELLIPSIS = "\u2026";

// The fixture's own shape: the primary checkout standing on main, three branches with no commits of their own, and the
// two of them that are dirty. `pending` is the one whose full read has not finished.
function board() {
  const rows = [
    { path: "/repos/chip-proj", verdict: "ON MAIN", verdictStale: false, dirty: false, untracked: false, mergeable: false },
    { path: "/repos/chip-proj/.worktrees/chip-one-aaaa", verdict: "NO COMMITS", verdictStale: false, dirty: true, untracked: false, mergeable: false },
    { path: "/repos/chip-proj/.worktrees/chip-two-bbbb", verdict: "NO COMMITS", verdictStale: false, dirty: true, untracked: false, mergeable: false },
    { path: "/repos/chip-proj/.worktrees/chip-three-cccc", verdict: ELLIPSIS, verdictStale: true, dirty: false, untracked: false, mergeable: false },
  ];
  return rows;
}

const project = (rows) => new Map(rows.map((r, i) => [`chip-proj::${i}`, { ...r, project: "chip-proj" }]));

// A page whose wait asks the predicate on every poll and hands the board one step forward between polls. No timers:
// the classification happens on a POLL, which is the point - the wait returns on the state, not on elapsed time.
function pageWith({ rows, classifyAfter = 1, budget = 50 } = {}) {
  const list = rows.map((r) => ({ ...r, project: "chip-proj" }));
  globalThis.state = { rows: project(list), projects: new Map([["chip-proj", { name: "chip-proj" }]]) };
  globalThis.state.rows = new Map(list.map((r, i) => [`chip-proj::${i}`, r]));
  const page = {
    polls: 0,
    classified: [],
    async waitForFunction(predicate, arg, { timeout = 0 } = {}) {
      // `timeout` is a POLL budget here: the stub has no clock, so a wait that only passed with enough seconds in it
      // could not pass this test.
      for (let poll = 0; poll < budget; poll += 1) {
        page.polls += 1;
        if (predicate(arg)) return true;
        if (page.polls === classifyAfter) {
          const stuck = list.find((r) => r.verdictStale || r.verdict === ELLIPSIS);
          if (stuck) {
            stuck.verdict = "NO COMMITS";
            stuck.verdictStale = false;
            page.classified.push(stuck.path);
          }
        }
      }
      const err = new Error("page.waitForFunction: timeout");
      err.name = "TimeoutError";
      throw err;
    },
    async evaluate(fn, arg) {
      return fn(arg);
    },
  };
  return page;
}

test("a tree still classifying is in no verdict count, and classifying it late moves the counts exactly once", () => {
  const rows = board();
  const before = verdictCounts(rows);
  assert.deepEqual(before, { rows: 4, merged: 0, noCommits: 2, unmerged: 0, dirty: 2, pending: 1, removable: 0 });
  // The same three verdict counts the gate compares: two classified, one pending, main on base and out of the count.
  assert.equal(before.merged + before.noCommits + before.unmerged, 2);

  rows[3].verdict = "NO COMMITS";
  rows[3].verdictStale = false;
  const after = verdictCounts(rows);
  assert.deepEqual(after, { rows: 4, merged: 0, noCommits: 3, unmerged: 0, dirty: 2, pending: 0, removable: 0 });
  assert.equal(after.merged + after.noCommits + after.unmerged, 3);
  // A stale row whose verdict still carries a word is NOT a count: it is pending, exactly like the page's tally says.
  const inherited = verdictCounts([{ verdict: "MERGED (2 commits)", verdictStale: true, dirty: false }]);
  assert.deepEqual([inherited.merged, inherited.pending], [0, 1]);
});

test("the wait returns only when the last tree has finished classifying, and the counts are then the right ones", async () => {
  const page = pageWith({ rows: board(), classifyAfter: 3 });
  // The board starts with one tree still classifying, so the wait cannot return on its first look. The predicate
  // answers true or false (a report object would be truthy and the wait would return at once).
  assert.equal(settledInPage({ name: "chip-proj", rows: 4 }), false);
  assert.equal(settledDetailInPage({ name: "chip-proj", rows: 4 }).settled, false);
  const waited = await waitForSettled(page, [{ name: "chip-proj", rows: 4 }]);
  assert.equal(waited.ok, true, waited.detail);
  // Proved it waited: it asked more than once, and the tree it was waiting for is the one that moved.
  assert.ok(page.polls > 1, `the wait asked the page ${page.polls} time(s)`);
  assert.deepEqual(page.classified, ["/repos/chip-proj/.worktrees/chip-three-cccc"]);
  // And the counts the gate reads after the wait are the settled ones, read from the same rows.
  const counts = verdictCounts(rowFactsInPage("chip-proj"));
  assert.deepEqual(counts, { rows: 4, merged: 0, noCommits: 3, unmerged: 0, dirty: 2, pending: 0, removable: 0 });
  // The page's predicate and this process's own rule are one rule: a board is settled for both or for neither.
  assert.equal(settledInPage({ name: "chip-proj", rows: 4 }), rowsSettled(rowFactsInPage("chip-proj")));
});

test("a tree that never classifies is named, not slept through", async () => {
  const page = pageWith({ rows: board(), classifyAfter: 999, budget: 6 });
  const waited = await waitForSettled(page, [{ name: "chip-proj", rows: 4 }], { timeout: 6 });
  assert.equal(waited.ok, false);
  assert.match(waited.detail, /chip-three-cccc/);
  assert.match(waited.detail, /never finished classifying/);
  assert.equal(waited.probe.stale.length, 1);
  // The stub had no clock: the answer arrived because the bound ran out, and the reason says which tree.
  assert.equal(page.polls, 6);
});

test("a board that is short of its rows is not settled, however many verdicts it carries", async () => {
  const page = pageWith({ rows: board().slice(0, 3), classifyAfter: 999, budget: 4 });
  const waited = await waitForSettled(page, [{ name: "chip-proj", rows: 4 }], { timeout: 4 });
  assert.equal(waited.ok, false);
  assert.match(waited.detail, /3 of 4 rows on the board/);
  assert.equal(settledInPage({ name: "chip-proj", rows: 4 }), false);
  assert.equal(settledDetailInPage({ name: "chip-proj", rows: 4 }).settled, false);
  assert.equal(rowsSettled([]), false);
  assert.equal(rowsSettled(board().slice(0, 2)), true);
  assert.equal(rowSettled({ verdict: ELLIPSIS, verdictStale: true }), false);
});

test("the fixture asks for the read it is waiting on, then waits on the state that read changes", async () => {
  // Three trees still classifying, and a wait that never returns on its own: the ONLY way this board settles is the
  // fixture pressing the panel for each tree's full read, and the ONLY way that press counts is the page's state
  // changing under the same wait.
  const rows = board();
  for (const r of rows.slice(1)) {
    r.verdict = ELLIPSIS;
    r.verdictStale = true;
  }
  const page = pageWith({ rows, classifyAfter: 999, budget: 1 });
  const pressed = [];
  const waited = await settleRows(page, {
    specs: [{ name: "chip-proj", rows: 4 }],
    timeout: 500,
    round: 50,
    nudge: async (want) => {
      pressed.push(...want.map((r) => r.path));
      for (const r of want) {
        const row = [...globalThis.state.rows.values()].find((x) => x.path === r.path);
        row.verdict = "NO COMMITS";
        row.verdictStale = false;
      }
      return want.map((r) => `${r.project} ${r.path.split("/").pop()}: 200`);
    },
  });
  assert.equal(waited.ok, true, waited.detail);
  // It pressed exactly the three trees that were still classifying, and no more: a settled board is not pressed.
  assert.deepEqual(pressed, ["/repos/chip-proj/.worktrees/chip-one-aaaa", "/repos/chip-proj/.worktrees/chip-two-bbbb", "/repos/chip-proj/.worktrees/chip-three-cccc"]);
  assert.ok(page.polls > 1, `the wait asked the page ${page.polls} time(s)`);
  // The counts the gate reads after the wait are the settled ones, and the read it asked for is recorded, not assumed.
  const counts = verdictCounts(rowFactsInPage("chip-proj"));
  assert.deepEqual(counts, { rows: 4, merged: 0, noCommits: 3, unmerged: 0, dirty: 2, pending: 0, removable: 0 });
  assert.deepEqual(waited.says, [
    "chip-proj chip-one-aaaa: 200",
    "chip-proj chip-two-bbbb: 200",
    "chip-proj chip-three-cccc: 200",
  ]);
});

test("a press that changes nothing still fails by name, after a bounded number of presses", async () => {
  const rows = board();
  for (const r of rows.slice(1)) {
    r.verdict = ELLIPSIS;
    r.verdictStale = true;
  }
  const page = pageWith({ rows, classifyAfter: 999, budget: 4 });
  let presses = 0;
  const waited = await settleRows(page, {
    specs: [{ name: "chip-proj", rows: 4 }],
    timeout: 120,
    round: 10,
    nudge: async (want) => {
      presses += 1;
      return want.map(() => "409");
    },
  });
  assert.equal(waited.ok, false);
  // The failure names the trees, not "the wait failed", and it arrives after the presses gave up rather than looping.
  assert.match(waited.detail, /chip-one-aaaa/);
  assert.match(waited.detail, /never finished classifying/);
  assert.match(waited.detail, /within 120 ms/);
  assert.equal(presses, NUDGE_TRIES);
});

test("the gate waits for the settled board before it reads a count, and its clock loop is gone", () => {
  const gate = readFileSync(GATE_PATH, "utf8");
  assert.match(gate, /settleRows\(page, \{/);
  // The read the wait depends on is the panel's own per-row control, pressed by name for each tree still classifying.
  assert.match(gate, /\/api\/refresh\/row/);
  assert.equal(gate.includes("waitForSettled(page,"), false, "the gate asks for the settled board through settleRows, not a bare wait");
  // The wait's own answer is a check of its own, so a tree that never classifies fails by name instead of quietly
  // leaving the counts to be judged on a moving board.
  assert.match(gate, /ok\("every fixture tree finished classifying before a count was read", classified\.ok/);
  // The loop that read the board once a second for forty five seconds is the defect, not a fallback.
  assert.equal(gate.includes("for (let i = 0; i < 45"), false, "the 45 second poll loop is gone");
  assert.equal(gate.includes("await page.waitForTimeout(1000);\n    seen = await verdictsOf();"), false, "no clock between the reads");
  // The counts are computed in this process from the rows the header was read with, never from the page's own tally.
  assert.match(gate, /page\.evaluate\(headerInPage, project\)/);
  assert.match(gate, /counts: verdictCounts\(h\.rows\)/);
  assert.match(gate, /const verdictCountsBefore = verdictCounts\(flip\.before\)/);
  assert.equal(gate.includes("wtProjectTally"), false, "the gate does not read the page's own arithmetic back");
});
