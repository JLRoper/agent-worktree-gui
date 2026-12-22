// THE BAR SAYS "RELEASED" ONCE PER BRANCH, IN ONE GREY ROW, AND NEVER EXPLAINS IT (queue row 1390).
//
// MEASURED on this project's real store (2026-12-22, the 3.43.51 tree): agent-worktree-gui names 170 turnover branches,
// 70 of them live and 100 that resolve nowhere. The bar drew those 100 as a folded table of "gone" rows, and the chip's
// title spelled each one out in a 250-character sentence about a lost tip - 28,407 characters, the surface row 1383 cut
// down once and could not finish. A released branch is not a lost branch: its pull request merged and the merge took the
// head branch away. So it gets ONE grey row - the branch, the word, the pull request's page - and the count is said once.
//
// WHAT THIS FILE PINS, each one a way the drawing can look right and be wrong:
//
//   1. ONE ROW, THREE FACTS. A released entry draws exactly once, as a row that carries the branch, the word `released`
//      and a link to its pull request - and prints no sentence anywhere in the bar's text.
//   2. NOT IN THE GONE TABLE. The table row 1383 builds counts and lists only names that vanished, so the two lists can
//      never disagree about what happened to a branch.
//   3. THE COUNT, ONCE. The status line carries `N released` and the chip's title carries it once too, not one line per
//      branch: the names live in the rows, which is the same ruling row 1383 made for the roll-call.
//   4. THE SAVE KEEPS THE STAMP. A released row is not an input, so a save that read only the input rows would drop the
//      entry - and the writer would then have to earn the stamp again. The save carries the name, its key and its stamp.
//
// The page's own source is read and run, like test/turnover-bar-text.test.js: the section is cut by its own `// ----`
// marker and executed against stubs, so the code under test is the code the browser runs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const scaffold = readFileSync(path.join(ROOT, "public", "board-scaffold.js"), "utf8");
const code = sliceRegion(scaffold, "a project's turnover branch");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const AT = "2026-12-17T01:10:10.000Z";
const PR_URL = "https://example.invalid/pull/1294";

function harness(document = { querySelector: () => null, querySelectorAll: () => [] }) {
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    code + "\nreturn { turnoverBarHtml, turnoverLine, turnoverChipHtml, turnoverListing, turnoverReleasedList, turnoverGoneTableHtml, turnoverGoneProjects, turnoverRowsTyped };",
  );
  return {
    state,
    ...factory(
      state,
      esc,
      document,
      { escape: (s) => String(s ?? "") },
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      (name) => state.bars.get(name) || [],
      (name, kind) => {
        const list = state.bars.get(name) || [];
        state.bars.set(name, [...list.filter((k) => k !== kind), kind]);
      },
      () => {},
      () => {},
      () => {},
      () => null,
      () => {},
    ),
  };
}

const textOf = (html) =>
  String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const LIVE = [
  { branch: "20261201_0900_TASK-1_alpha", key: "task 1" },
  { branch: "20261201_0900_TASK-2_beta", key: "task 2" },
];
const released = (n) =>
  Array.from({ length: n }, (_, i) => ({
    branch: `2026120${i % 9}_0${i % 9}00_TASK-${i}_landed`,
    key: i % 2 ? `task ${i}` : null,
    sha: String(i).padStart(4, "0").repeat(10).slice(0, 40),
    releasedAt: AT,
    releasedPr: 1200 + i,
    prUrl: PR_URL,
  }));
const absent = (n) =>
  Array.from({ length: n }, (_, i) => ({
    branch: `gone-${String(i).padStart(4, "0")}`,
    key: null,
    sha: String(i + 7).padStart(4, "0").repeat(10).slice(0, 40),
    at: AT,
    verdict: "dropped",
  }));

function render({ released: rel = released(3), absent: gone = absent(2), open = false } = {}) {
  const h = harness();
  h.state.projects.set("demo", {
    name: "demo",
    baseRefKind: "turnover",
    turnoverPolicy: "free",
    turnoverBranches: LIVE,
    turnoverAbsent: gone,
    turnoverReleased: rel,
  });
  h.state.bars.set("demo", ["turnover"]);
  h.turnoverGoneProjects.clear();
  if (open) h.turnoverGoneProjects.add("demo");
  h.state.turnoverBar = {
    project: "demo",
    busy: false,
    error: false,
    line: h.turnoverLine("demo"),
    entries: [...LIVE, ...rel.map((row) => ({ branch: row.branch, key: row.key || "" })), ...gone.map((row) => ({ branch: row.branch, key: "" }))],
  };
  const html = h.turnoverBarHtml("demo");
  return { html, text: textOf(html), chip: h.turnoverChipHtml("demo"), h };
}

// ---- 1. ONE ROW, THREE FACTS ---------------------------------------------------------------------------------------
test("a released entry draws once, as a row of the branch, the word and the pull request's page", () => {
  const { html, text } = render({ released: released(4), absent: [] });
  for (const row of released(4)) {
    assert.equal(text.split(row.branch).length - 1, 1, `${row.branch} is printed once`);
    assert.equal(text.split(`released`).length - 1, 4 + 1, "the word once per entry, plus the count in the status line");
    assert.ok(html.includes(`href="${PR_URL}"`), "the pull request's number is a page");
    assert.ok(html.includes(`>#${row.releasedPr}</a>`), `#${row.releasedPr} is the link's text`);
    assert.ok(html.includes(`data-turnover-released-row="${row.branch}"`), "the row names its branch, so the save can read it");
  }
  // No sentence of the old shape anywhere in the bar's text.
  assert.doesNotMatch(text, /no longer resolves under refs\/heads/);
  assert.doesNotMatch(text, /last recorded tip/);
  // And it is not an editable row: there is nothing to edit on a branch that no longer exists.
  assert.equal((html.match(/data-turnover-row=/g) || []).length, 2, "only the two live branches have input rows");
  assert.doesNotMatch(html, /data-turnover-released-row="20261200_0000_TASK-0_landed"[^>]*data-turnover-branch/);
});

// ---- 2. NOT IN THE GONE TABLE --------------------------------------------------------------------------------------
test("the gone table counts and lists only the names that vanished, never a released one", () => {
  for (const open of [false, true]) {
    const { html, text } = render({ released: released(6), absent: absent(3), open });
    assert.match(text, /; 3 no longer resolve/, "the gone count is the absent count");
    assert.match(text, /6 released/, "and the released count is its own");
    assert.equal((html.match(/data-turnover-gone-row=/g) || []).length, open ? 3 : 0, "the table draws the absent rows only");
    for (const row of released(6)) assert.doesNotMatch(html, new RegExp(`data-turnover-gone-row="${row.branch}"`), `${row.branch} is not a gone row`);
  }
});

// ---- 3. THE COUNT, ONCE --------------------------------------------------------------------------------------------
test("the status line and the chip say the count once, not one clause per branch", () => {
  const three = render({ released: released(3), absent: [] });
  const nine = render({ released: released(9), absent: [] });
  assert.match(three.text, /; 3 released/);
  assert.match(nine.text, /; 9 released/);
  // The chip's title carries the count once, so its length does not grow with the branches' names: the rows are the names.
  const title = (chip) => /title="([^"]*)"/.exec(chip)?.[1] || "";
  assert.match(title(three.chip), /3 released/);
  assert.match(title(nine.chip), /9 released/);
  const growth = title(nine.chip).length - title(three.chip).length;
  assert.ok(growth < 20, `six more released branches cost the tooltip ${growth} characters: the count moved, the list did not`);
  // A project with none of them says neither word.
  const none = render({ released: [], absent: [] });
  assert.doesNotMatch(none.text, /released/);
  assert.doesNotMatch(none.text, /no longer resolve/);
});

// ---- 4. THE SAVE KEEPS THE STAMP -----------------------------------------------------------------------------------
test("a save carries every released entry with its name, key and stamp", () => {
  // The rows the bar draws, as the DOM answers them: two input rows, no gone table, two released rows.
  const inputs = [
    { branch: "20261201_0900_TASK-1_alpha", key: "task 1", index: "0" },
    { branch: "20261201_0900_TASK-2_beta", key: "task 2", index: "1" },
  ].map((row) => ({
    querySelector: (sel) =>
      sel.includes("data-turnover-branch")
        ? { value: row.branch, dataset: { turnoverIndex: row.index } }
        : { value: row.key },
  }));
  const releasedRows = [
    { branch: "2026_landed_one", key: "task 7", index: "2", at: AT, pr: "1294" },
    { branch: "2026_landed_two", key: "", index: "3", at: AT, pr: "1295" },
  ].map((row) => ({
    dataset: {
      turnoverReleasedRow: row.branch,
      turnoverReleasedProject: "demo",
      turnoverReleasedIndex: row.index,
      turnoverReleasedKey: row.key,
      turnoverReleasedAt: row.at,
      turnoverReleasedPr: row.pr,
    },
  }));
  const document = {
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "[data-turnover-row]" ? inputs : sel === "[data-turnover-released-row]" ? releasedRows : []),
  };
  const h = harness(document);
  assert.deepEqual(h.turnoverRowsTyped("demo"), [
    { branch: "20261201_0900_TASK-1_alpha", key: "task 1" },
    { branch: "20261201_0900_TASK-2_beta", key: "task 2" },
    { branch: "2026_landed_one", key: "task 7", releasedAt: AT, releasedPr: 1294 },
    { branch: "2026_landed_two", releasedAt: AT, releasedPr: 1295 },
  ]);
  // Another project's released rows are not this save's: the attribute the row carries is what tells them apart.
  const other = releasedRows.map((row) => ({ dataset: { ...row.dataset, turnoverReleasedProject: "elsewhere" } }));
  const scoped = harness({
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === "[data-turnover-row]" ? inputs : sel === "[data-turnover-released-row]" ? other : []),
  });
  assert.deepEqual(scoped.turnoverRowsTyped("demo").map((row) => row.branch), ["20261201_0900_TASK-1_alpha", "20261201_0900_TASK-2_beta"]);
});
