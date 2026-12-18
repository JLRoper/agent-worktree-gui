// The REMOTE cell (the ahead / behind counts, public/board/merge.js "ahead / behind cell") as the page draws it: the
// server's `row.sync` becomes ↑N ↓M, the side with work to do lit, a stale count dotted with a `?`, and a page newer
// than its server draws the old numbers labelled for what they count. Read out of the page and run with no browser,
// like test/branch-cell.test.js. The header reads REMOTE (row 1206) and the label is pinned below so it cannot drift
// back to the old name; the counts are against the branch's own copy on the remote, never against main.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceRegion } from "../tools/panel-testkit.mjs";

// The cells and the merge control were cut out of app.js into public/board/merge.js (cut 5 of the eight in
// docs/reports/module-separation-2026-11-28.html), so both regions are read from the file that carries them.
const src = readFileSync(new URL("../public/board/merge.js", import.meta.url), "utf8");
// The chart's columns moved to public/charts.js in step 3 of docs/reports/module-map-2026-11-07.html's order of
// work, so the section pin below reads the file that carries it now; the row's cells moved to
// public/render-projects.js in step 7, and on to public/board/project-row.js in row 530's cut 2, which is
// where the one-cell-per-column map is read.
const charts = readFileSync(new URL("../public/charts.js", import.meta.url), "utf8");
const projects = readFileSync(new URL("../public/board/project-row.js", import.meta.url), "utf8");
const code = sliceRegion(src, "ahead / behind cell");
// The two pins at the bottom of this file are pins on a SECTION, cut the way every other slice in test/ is cut: a
// `// ---- name … // ---- end name` pair travels as one, so an anchor cannot end up outside the section whose closer
// it is glued to. The hand-rolled form they replace — src.slice(src.indexOf(anchor), src.indexOf("// ---- end
// <section>")) — has no begin marker: a vertical cut that carries the pinned text into the neighbouring section
// leaves both markers where they were and only GROWS the window over that section's code, so every assertion still
// passes on a slice that is no longer the section it names. Cut from the region and the text is simply absent.
const chartColumns = sliceRegion(charts, "chart columns");
const mergeControl = sliceRegion(src, "merge control");
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const { aheadBehindCellHtml, vsMainLine } = new Function("esc", `${code}; return { aheadBehindCellHtml, vsMainLine };`)(esc);

const text = (html) => html.replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const title = (html) => /title="([^"]*)"/.exec(html)[1];
const row = (sync, over = {}) => ({ ahead: 2, behind: 2, baseRef: "origin/main", sync, ...over });
const counted = (state, ahead, behind, extra = {}) => ({ state, ahead, behind, ref: "origin/wtgui/foo", stale: false, why: `why-${state}`, ...extra });

test("level draws ↑0 ↓0 dim, with the counts on data attributes for a harness", () => {
  const html = aheadBehindCellHtml(row(counted("level", 0, 0)));
  assert.equal(text(html), "↑0 ↓0");
  assert.match(html, /data-sync="level" data-ahead="0" data-behind="0"/);
  assert.doesNotMatch(html, /class="dirty/);
  assert.doesNotMatch(html, /ab-down/);
  assert.equal((html.match(/class="dimmer"/g) || []).length, 2);
});

test("ahead lights the ↑ with the warm class and leaves ↓ dim; behind lights the ↓ blue and leaves ↑ dim", () => {
  const ahead = aheadBehindCellHtml(row(counted("ahead", 2, 0)));
  assert.equal(text(ahead), "↑2 ↓0");
  assert.match(ahead, /<span class="dirty ab-up">↑2<\/span> <span class="dimmer">↓0<\/span>/);

  const behind = aheadBehindCellHtml(row(counted("behind", 0, 3)));
  assert.equal(text(behind), "↑0 ↓3");
  assert.match(behind, /<span class="dimmer">↑0<\/span> <span class="ab-down">↓3<\/span>/);

  const both = aheadBehindCellHtml(row(counted("diverged", 1, 4)));
  assert.equal(text(both), "↑1 ↓4");
  assert.match(both, /class="dirty ab-up">↑1.*class="ab-down">↓4/);
});

test("the tooltip is the server's sentence, then the count against main", () => {
  const t = title(aheadBehindCellHtml(row(counted("ahead", 2, 0))));
  assert.equal(
    t,
    "why-ahead Against origin/main: 2 commits here that it does not have, 2 on it that this branch does not have (the verdict is built from this).",
  );
});

test("gone, untracked and none are words, not numbers, and carry no counts", () => {
  const gone = aheadBehindCellHtml(row({ state: "gone", ahead: null, behind: null, ref: "origin/x", stale: false, why: "w" }));
  assert.equal(text(gone), "gone");
  assert.match(gone, /data-sync="gone"/);
  assert.doesNotMatch(gone, /data-ahead/);

  const untracked = aheadBehindCellHtml(row({ state: "untracked", ahead: null, behind: null, ref: null, stale: false, why: "w" }));
  assert.equal(text(untracked), "?");

  const none = aheadBehindCellHtml(row({ state: "none", ahead: null, behind: null, ref: null, stale: false, why: "never pushed" }));
  assert.equal(text(none), "—");
  assert.match(none, /data-sync="none"/);
  assert.match(title(none), /^never pushed Against origin\/main/);
});

test("a stale count is dotted and carries a ?; staleness on a word-state draws nothing extra", () => {
  const stale = aheadBehindCellHtml(row(counted("ahead", 1, 0, { stale: true })));
  assert.match(stale, /class="ab ab-stale"/);
  assert.match(stale, /<span class="ab-q" aria-label="stale">\?<\/span>/);
  assert.equal(text(stale), "↑1 ↓0?");

  const fresh = aheadBehindCellHtml(row(counted("ahead", 1, 0)));
  assert.doesNotMatch(fresh, /ab-stale|ab-q/);

  const word = aheadBehindCellHtml(row({ state: "none", ahead: null, behind: null, ref: null, stale: true, why: "w" }));
  assert.doesNotMatch(word, /ab-stale|ab-q/);
});

test("a page newer than its server (no row.sync) draws the old numbers, labelled, with how to get the new ones", () => {
  const html = aheadBehindCellHtml({ ahead: 2, behind: 3, baseRef: "origin/main" });
  assert.equal(text(html), "2 / 3");
  assert.match(html, /data-sync="legacy"/);
  assert.match(title(html), /Against origin\/main: 2 commits here/);
  assert.match(title(html), /server is older than this page.*restart the board/);

  assert.equal(text(aheadBehindCellHtml({ ahead: null, behind: null })), "—");
  assert.equal(text(aheadBehindCellHtml({ ahead: 0, behind: 0, baseRef: "origin/main" })), "0 / 0");
});

test("nothing from the server is trusted as markup", () => {
  const html = aheadBehindCellHtml(row(counted("ahead", 1, 0, { why: 'a "quoted" <script>alert(1)</script> & more' })));
  assert.doesNotMatch(html, /<script>/);
  assert.match(title(html), /&lt;script&gt;/);
  assert.doesNotMatch(html.replace(/title="[^"]*"/, ""), /quoted/);
});

test("vsMainLine: singular and plural, and nothing when there is no base to count against", () => {
  assert.match(vsMainLine({ ahead: 1, behind: 1, baseRef: "origin/main" }), /1 commit here that it does not have, 1 on it/);
  assert.match(vsMainLine({ ahead: 0, behind: 5, baseRef: "origin/dev" }), /Against origin\/dev: 0 commits here that it does not have, 5 on it/);
  assert.equal(vsMainLine({ ahead: null, behind: null, baseRef: "origin/main" }), "");
  assert.equal(vsMainLine({ ahead: 1, behind: 1 }), "");
  assert.equal(vsMainLine(null), "");
});

test("the column header explains the arrows, and the verdict carries the count against main", () => {
  // The header is built from CHART_COLUMNS now (the reader can hide a column), so the explanation lives on the
  // column's own entry and reaches the <th> through chartHeaderHtml() — the test reads the entry, not the markup.
  // Each fact is read from the section that owns it, and the section is named first: a cut that carries the list (or
  // verdictHtml) into a neighbour drains the slice instead of quietly widening it over that neighbour's code.
  assert.match(chartColumns, /const CHART_COLUMNS = \[/, "CHART_COLUMNS is not in the chart columns section");
  // THE HEADER READS REMOTE (queue row 1206), and this pin is what keeps it: the old name must not come back, because
  // the column counts the branch against its own copy on the remote and a reader read "Ahead / Behind" as a count
  // against main. The tooltip still carries the arrows' meaning, against that copy.
  assert.match(chartColumns, /label: "Remote"/);
  assert.doesNotMatch(chartColumns, /label: "Ahead \/ Behind"/);
  assert.match(
    chartColumns,
    /title:\s*\n?\s*"the branch against its own copy on the remote: ↑ commits this branch has that the copy does not[^"]*"/,
  );
  assert.match(chartColumns, /id: "ahead"/);
  // The ahead cell reads the section that owns it; a CONTAINER ROW (a turnover branch with no worktree) draws the
  // chart's dash instead, because there is no copy on the remote to count against. The ORPHAN GROUP (queue row 1175)
  // is not a tree either - it gathers the branches that exist only on the remote - so it draws the same dash.
  assert.match(projects, /ahead: `<td class="mono nowrap ahead">\$\{container \|\| group \?/);
  assert.match(projects, /: aheadBehindCellHtml\(row\)\}<\/td>`/);
  // verdictHtml keeps the sentence inline so tools/verify-merge-chip.mjs can read its region on its own.
  assert.match(mergeControl, /function verdictHtml\(row\) \{/, "verdictHtml is not in the merge control section");
  assert.match(mergeControl, /Against \$\{row\.baseRef\}: \$\{Number\(row\.ahead\) \|\| 0\} ahead, \$\{Number\(row\.behind\) \|\| 0\} behind\./);
  assert.equal((mergeControl.match(/withVs\(/g) || []).length, 3, "the merging, dirty and chooser titles all end with it");
});
