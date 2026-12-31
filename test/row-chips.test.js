// The two per-row cards behind their controls: the result's collapsed label, the words the collision diamond says, and
// which of them a row remembers as expanded.
//
// Three things are pinned here, because each of them is a place the controls can lie:
//
//   1. THE LABEL. The result chip reads the first CLAUSE of the run's summary, the run's age and "reviewed" once it
//      has been checked - and it carries no absolute path and no chevron while it is collapsed (the path and the
//      chevron are the expansion's own).
//   2. THE WORDS. The collision row carries ONE diamond and no counts chip, so the tally's two numbers are SPOKEN:
//      `collisionWords` says the state and the count ("2 collisions: 1 open, 1 resolved"), and `collisionDiamondLabel`
//      is the control's accessible name and title. A ruling - the reader's or the panel's automatic pick - and a
//      stand-down are RESOLVED, everything else is OPEN, one row's project only. A ruling stops counting as open the
//      moment it is recorded, which is what applyCollisionRecord writes.
//   3. THE MEMORY. A control starts collapsed; only opening is remembered, per row and per card, so a repaint that
//      rebuilds the row reads the same set and comes back open.
//
// THE PROJECT HEADER'S OWN CHIPS are pinned here too (the last two tests): the four verdict capsules are ONE
// proportional bar whose exact numbers - `N safe to remove` among them - live on its aria-label, its title and its
// hover, and a row whose verdict is still being computed is the bar's OWN last segment (a clear share inside a
// hairline capsule) rather than a separate "N reclassifying" chip. The amber "awaiting approval" span is ONE button
// that appears only when a project waits on a human and says which surface its press opens. The bar is the group's
// LAST element (row 1148), so nothing - the violet panels chip, attention - can draw to its right. Both readings are
// public/core/project-tally.js; the drawing is public/board-scaffold.js and the press is public/app.js's delegated
// block.
//
// The wiring is pinned by slicing the files that draw it - the same approach test/review-lane.test.js takes, because
// a pure function that nothing calls is not a chip.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readStyleSheets } from "./style-sheets.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
// The page's board scripts in load order: the click router came out of public/app.js into
// public/board/click-router.js (step 2.1, row 1518) and the shell loads it immediately before app.js, so a press is
// read from both files wherever it now lives.
const boardScripts = () => `${read("public/board/click-router.js")}\n${read("public/app.js")}`;
function sliceBetween(source, from, to) {
  const a = source.indexOf(from);
  assert.ok(a >= 0, `${from} is in the file`);
  const b = source.indexOf(to, a + from.length);
  assert.ok(b > a, `${to} follows ${from}`);
  return source.slice(a, b);
}

await import("../public/core/row-chips.js");
const chips = globalThis.wtRowChips;
await import("../public/core/project-tally.js");
const tallyBook = globalThis.wtProjectTally;
// The worktree count's one rule (queue row 1457): the same file the page loads and the server imports.
await import("../public/core/worktree-count.js");
const treesBook = globalThis.wtWorktreeCount;
// The branches-with-no-worktree count's one rule (queue row 1783): the function the sweep's COUNTS block prints from and
// the card's chip is fed by, so the strip is driven here with the code the page actually runs.
await import("../public/core/no-tree-count.js");
const noTreeBook = globalThis.wtNoTreeCount;

const result = (over = {}) => ({ summary: "Both cards became chips; the suite is green.", at: "2026-11-20T10:00:00.000Z", report: null, next: [], reviewedAt: null, ...over });
const pair = (over = {}) => ({ key: "k", project: "proj", state: "assistants", ruling: null, stoodDown: [], stoodByTask: [], ...over });

// A drive letter is BUILT here, never written: this tree's own absolute-path gate reads every line for a machine's
// folder, and a fixture that must contain one spells it from parts so the gate keeps reading the words, not a path.
const DRIVE = "C" + ":";

test("the result chip reads the first clause, and never an absolute path", () => {
  assert.equal(chips.firstClause("Both cards became chips; the suite is green."), "Both cards became chips");
  assert.equal(chips.firstClause("Rebuilt the fixture and left the tree clean."), "Rebuilt the fixture and left the tree clean");
  // An absolute path is never part of a collapsed chip: a drive letter is a machine's own directory.
  assert.equal(chips.firstClause(`Moved it from ${DRIVE}/ProjectDevelopment/agent-worktree-gui/x/y.js today.`), "Moved it from today");
  assert.equal(chips.firstClause("Read /usr/local/share/thing.conf first."), "Read first");
  // A relative path is how a run names its report, and it is not an absolute path: it is left to the run's wording.
  assert.match(chips.firstClause("The report is docs/reports/chip.html and it is short."), /docs\/reports\/chip\.html/);
  // One long sentence still yields a chip: capped at a word boundary, with an ellipsis.
  const long = chips.firstClause("This run rebuilt the whole fixture, re-read every row on the board and then checked the chips carefully");
  assert.ok(long.length <= chips.LABEL_CAP + 1, long);
  assert.match(long, /\u2026$/);
  assert.equal(chips.firstClause(""), "");
});

test("the result chip carries the age, and 'reviewed' once it has been checked", () => {
  const awaiting = chips.resultLabel(result(), "12m ago");
  assert.equal(awaiting, "Both cards became chips \u00b7 12m ago");
  const reviewed = chips.resultLabel(result({ reviewedAt: "2026-11-20T11:00:00.000Z" }), "1h ago");
  assert.equal(reviewed, "Both cards became chips \u00b7 1h ago \u00b7 reviewed");
  // No age known: still a chip, and no stray separator.
  assert.equal(chips.resultLabel(result(), ""), "Both cards became chips");
  // The collapsed text is the chip's whole content: no chevron and no report path anywhere in it.
  assert.ok(!/[\u25be\u25b8]/.test(awaiting + reviewed));
  assert.ok(!/[A-Za-z]:[\\/]/.test(chips.resultLabel(result({ summary: `Land it from ${DRIVE}/x/y.js now.` }), "2m ago")));
});

test("the collision tally splits open from resolved, counting rulings and stand-downs as resolved", () => {
  const list = [
    pair({ key: "open-1" }),
    pair({ key: "open-2", state: "reader" }),
    // A reader's ruling is resolved.
    pair({ key: "ruled-1", state: "ruled", ruling: { pick: "a", name: "one" } }),
    // The panel's own automatic pick is resolved too - it is an answer, not a question.
    pair({ key: "ruled-2", state: "ruled", ruling: { pick: "b", name: "two", auto: true, reason: "only one direction merges cleanly" } }),
    // An assistant's resolution: its notice closed and the store kept the reason (forTree's array shape).
    pair({ key: "stood-1", stoodDown: [{ side: "a", taskId: 12, state: "done" }] }),
    // …and the store's own object shape, which a record carries before it is read for a row.
    pair({ key: "stood-2", stoodDown: { b: { at: "2026-11-20T10:00:00.000Z", taskId: 13, state: "parked" } } }),
    // A side whose own queue task finished: the work the collision was about is laid down.
    pair({ key: "stood-3", stoodByTask: [{ side: "a", taskId: 14, state: "done" }] }),
  ];
  assert.deepEqual(chips.tally(list), { open: 2, resolved: 5, total: 7 });
  assert.equal(chips.collisionWords(chips.tally(list)), "7 collisions: 2 open, 5 resolved");
  // Every pair resolved: the diamond goes outlined, and its sentence still carries both numbers.
  const quiet = chips.tally(list.filter((r) => chips.pairResolved(r)));
  assert.deepEqual([quiet.open, quiet.resolved], [0, 5]);
  assert.equal(chips.collisionWords(quiet), "5 collisions, all resolved");
  assert.deepEqual(chips.tally([]), { open: 0, resolved: 0, total: 0 });
});

test("the diamond's words are the count in words, in every shape a row can be in", () => {
  const words = (open, resolved) => chips.collisionWords({ open, resolved });
  assert.equal(words(1, 0), "1 collision, open");
  assert.equal(words(0, 1), "1 collision, resolved");
  assert.equal(words(2, 0), "2 collisions, all open");
  assert.equal(words(1, 1), "2 collisions: 1 open, 1 resolved");
  assert.equal(words(3, 1), "4 collisions: 3 open, 1 resolved");
  assert.equal(words(0, 0), "");
  // Never a numeral drawn as a bare pair of counts: an "N open . M resolved" string is the chip this replaced.
  assert.ok(!/^\d+ open/.test(words(2, 5)));
});

test("the accessible name and the title say the state, the count, and what the press does", () => {
  const collapsed = chips.collisionDiamondLabel({ open: 1, resolved: 1 }, false);
  assert.match(collapsed, /^2 collisions: 1 open, 1 resolved on this worktree/);
  assert.match(collapsed, /press to open every pair/);
  assert.match(collapsed, /both sides, the shared files and the ruling presses/);
  const expanded = chips.collisionDiamondLabel({ open: 1, resolved: 1 }, true);
  assert.match(expanded, /^2 collisions: 1 open, 1 resolved on this worktree/);
  assert.match(expanded, /press to close it/);
  // The state is in WORDS on the resolved side too: a quiet diamond still says it is resolved, not just dimmer.
  assert.match(chips.collisionDiamondLabel({ open: 0, resolved: 3 }, false), /^3 collisions, all resolved/);
  assert.match(chips.collisionDiamondLabel({ open: 0, resolved: 1 }, false), /^1 collision, resolved/);
});

test("a clean merge probe does not settle a pair that still carries detected paths", () => {
  // Two trees writing one file uncommitted sit on identical tips, so merge-tree answers clean with no conflicted path.
  // The paths the detector recorded are the dirty ones, so the pair is still the reader's and the chip must say so.
  const dirty = pair({ key: "dirty", state: "reader", files: ["lib/shared.js"], resolution: { kind: "tree" }, evidence: { ok: true, files: [] } });
  assert.equal(chips.pairResolved(dirty), false);
  assert.deepEqual(chips.tally([dirty]), { open: 1, resolved: 0, total: 1 });
  // A REPORTED pair that named no file, between tips that merge clean, has nothing to press: that one is settled.
  const reported = pair({ key: "reported", state: "reader", files: [], resolution: { kind: "tree" }, evidence: { ok: true, files: [] } });
  assert.equal(chips.pairResolved(reported), true);
});

test("the tally is scoped to the row's own project", () => {
  const list = [pair({ key: "mine" }), pair({ key: "theirs", project: "another-proj" }), pair({ key: "older", project: null })];
  assert.deepEqual(chips.tally(list, "proj"), { open: 2, resolved: 0, total: 2 });
  assert.deepEqual(chips.tally(list), { open: 3, resolved: 0, total: 3 });
});

test("a ruling stops counting as open the moment it is recorded, not when the card is next drawn", () => {
  // What the page holds before the press…
  const before = [pair({ key: "pair-1" })];
  assert.deepEqual(chips.tally(before), { open: 1, resolved: 0, total: 1 });
  // …and the record applyCollisionRecord writes back onto every row that carries the pair, before any repaint: the
  // number the chip draws is read from this state, so the open count moves on the write itself.
  const after = [{ ...before[0], state: "ruled", ruling: { pick: "a", name: "this tree", auto: true } }];
  assert.deepEqual(chips.tally(after), { open: 0, resolved: 1, total: 1 });
  assert.equal(chips.pairResolved(after[0]), true);
  assert.equal(chips.pairResolved(before[0]), false);
});

test("the expansion starts collapsed, and is remembered per row and per card", () => {
  const empty = chips.readOpen(null);
  assert.equal(chips.isOpen(empty, "result", "proj::a/tree"), false, "a row nobody has opened is collapsed");
  assert.equal(chips.isOpen(empty, "collision", "proj::a/tree"), false);

  let open = chips.toggle(empty, "result", "proj::a/tree");
  assert.equal(chips.isOpen(open, "result", "proj::a/tree"), true);
  assert.equal(chips.isOpen(open, "collision", "proj::a/tree"), false, "the other card on the same row stays collapsed");
  assert.equal(chips.isOpen(open, "result", "proj::b/tree"), false, "another row stays collapsed");

  // The stored value round-trips, which is what a reload reads.
  const reread = chips.readOpen(chips.storeValue(open));
  assert.equal(chips.isOpen(reread, "result", "proj::a/tree"), true);
  assert.deepEqual(chips.entries(reread), [{ kind: "result", key: "proj::a/tree" }]);

  // Collapsing forgets it again, so the next paint cannot bring the card back.
  const closed = chips.toggle(open, "result", "proj::a/tree");
  assert.equal(chips.isOpen(closed, "result", "proj::a/tree"), false);
  assert.deepEqual(chips.entries(chips.readOpen(chips.storeValue(closed))), []);

  // A store that is not a list of known kinds reads as empty rather than throwing: the page boots on whatever the
  // last build wrote, and an unknown key in it must not draw a chip nobody can close.
  assert.deepEqual(chips.entries(chips.readOpen("{not json")), []);
  assert.deepEqual(chips.entries(chips.readOpen('["result|a::b","nonsense|a::b","result|",5]')), [{ kind: "result", key: "a::b" }]);
});

test("the row's strip draws the result chip and ONE collision diamond, and the detail draws neither card", () => {
  // rowHtml and the name/extra cells moved to public/board/project-row.js in row 530's cut 2.
  const rowFile = read("public/board/project-row.js");
  const scaffold = read("public/board-scaffold.js");
  // ONE CONTROL PER CELL. The collision diamond rides the name line, where the per-pair marks and the counts chip used
  // to sit; that is the strip that costs no height. The result chip is the chart's `reviewedExtra` column: a cell of
  // its own right after the name, because two review chips in the name line pushed the name into an ellipsis on every
  // row that carried both.
  const nameCell = sliceBetween(rowFile, 'name: `<td class="name"', 'reviewedExtra: `<td class="reviewed-extra"');
  assert.ok(!nameCell.includes("${resultChipHtml(row, delKey)}"), "the result chip left the name cell");
  assert.match(nameCell, /collisionDiamondHtml\(row, delKey\)/, "the one collision diamond is in the name line");
  assert.ok(!nameCell.includes("${collisionChipHtml("), "no counts chip is drawn on the row");
  assert.ok(!nameCell.includes("${collisionRowMarkHtml("), "no per-pair mark is drawn beside it - the diamond replaced both");
  assert.match(nameCell, /reviewRowMarkHtml\(row\)/, "the amber mark and its press stay in the name line");
  const extraCell = sliceBetween(rowFile, 'reviewedExtra: `<td class="reviewed-extra"', "// Same rule for the branch");
  assert.match(extraCell, /resultChipHtml\(row, delKey\)/, "the result chip has a cell of its own");
  assert.ok(!extraCell.includes('class="name"'), "and it is not inside the name cell");
  // Both are buttons with their own state, so a Tab reaches them and Enter presses them.
  const chip = sliceBetween(scaffold, "function resultChipHtml(row, key)", "// The card behind a chip");
  assert.match(chip, /<button type="button" class="rowchip result-chip/);
  assert.match(chip, /aria-expanded="\$\{open \? "true" : "false"\}"/);
  assert.match(chip, /data-rowchip-key="\$\{esc\(key\)\}"/);
  // A collapsed chip carries no chevron: the expansion is the only thing that draws one.
  assert.match(chip, /open \? `<span class="rowchip-chev"/);

  // THE DIAMOND is a real button: the row's own tally, the panel's own words, and a press the existing chip wiring
  // already owns (the same `data-rowchip="collision"` contract), so a click, Enter, Space and Escape all reach it.
  const diamond = sliceBetween(scaffold, "function collisionDiamondHtml(row, key)", "// THE RESULT CHIP");
  assert.match(diamond, /<button type="button" class="collision-mark collision-diamond/);
  assert.match(diamond, /data-rowchip="collision" data-rowchip-key="\$\{esc\(key\)\}"/);
  assert.match(diamond, /aria-expanded="\$\{open \? "true" : "false"\}"/);
  assert.match(diamond, /aria-label="\$\{esc\(say\)\}"/);
  assert.match(diamond, /title="\$\{esc\(say\)\}"/);
  assert.match(diamond, /wtRowChips\.tally\(list, row\.project\)/);
  assert.match(diamond, /const say = rowChipTitle\("collision", row, open\)/);
  // The fill is the state and the OUTLINE is the resolved state: the glyph changes with the count, never colour alone.
  assert.match(diamond, /const glyph = counts\.open \? "\\u25c6" : "\\u25c7"/);
  assert.match(diamond, /const state = counts\.open \? \(waiting \? "is-waiting" : "is-open"\) : "is-resolved"/);
  // ONE per row: the builder takes the row, not one record, and never maps over the pairs.
  assert.ok(!/\.map\(/.test(diamond), "one diamond for the row, not one per pair");

  // The two cards themselves are the popup's content now, and the detail no longer emits them.
  const detail = sliceBetween(scaffold, "function detailHtml(row) {", "// THE COLLISION CARD reads the RECORD");
  assert.ok(!detail.includes("${collisionBlockHtml(row, key)}"), "the collision card left the row's detail");
  assert.ok(!detail.includes("${reviewBlockHtml(row, key)}"), "the result card left the row's detail");
  const pop = sliceBetween(scaffold, "function rowChipInner(kind, row, key)", "// What the popup draws");
  assert.match(pop, /kind === "result" \? reviewBlockHtml\(row, key\) : collisionBlockHtml\(row, key\)/);
});

test("an open card survives a re-render, and Escape closes it", () => {
  const scaffold = read("public/board-scaffold.js");
  // placeRow and renderProjectRows, the two paths that repaint a row's chips, moved to public/board/row-order.js
  // in row 530's cut 3.
  const rowFile = read("public/board/row-order.js");
  // The popup re-anchors onto the row's NEW chip and repaints its body only when the record it draws moved.
  const paint = sliceBetween(scaffold, "function paintRowChipPops(project = null)", "// ARROWS STEP THE POPUP");
  assert.match(paint, /if \(pop\._anchor !== anchor\)/);
  assert.match(paint, /openRowChipPop\(kind, key\)/);
  assert.match(paint, /wtRowChips\.entries\(rowChipStore\(\)\)/);
  assert.match(scaffold, /if \(pop\._sig !== sig\)/);
  // A body redrawn under the reader's caret puts the caret back on the same control.
  assert.match(scaffold, /const at = rowChipFocusables\(pop\)\.indexOf\(document\.activeElement\);/);
  // Every path that replaces a row's chip nodes calls it: placeRow's chip repaint and the project's full rebuild.
  // The full rebuild's call (refreshChips) is cut 1 of row 530, so it is read from the module that carries it now.
  // Both calls name the project whose rows were replaced (queue row 1398): the sweep still closes every popup whose
  // row is gone, but only that project's are re-anchored, so a board repaint does not re-place 132 projects' cards
  // once per project.
  const order = read("public/board/project-order.js");
  assert.match(order, /if \(typeof paintRowChipPops === "function"\) paintRowChipPops\(name\);/);
  assert.match(rowFile, /if \(typeof paintRowChipPops === "function"\) paintRowChipPops\(name\);/);
  // Keyboard: Escape closes and hands the caret back, the arrows step the card's own controls.
  const keys = sliceBetween(scaffold, 'document.addEventListener("keydown"', "// The popup is fixed");
  assert.match(keys, /e\.key === "Escape"/);
  assert.match(keys, /closeRowChipPop\(kind, key, \{ focusChip: true \}\)/);
  assert.match(keys, /e\.key === "ArrowDown" \|\| e\.key === "ArrowUp"/);
  assert.match(keys, /stepRowChipPop\(pop, e\.key === "ArrowDown" \? 1 : -1\)/);
  // The remembered store is the browser's own, and only the open chips are in it.
  assert.match(scaffold, /const ROWCHIP_STORE_KEY = "wm\.openRowChips";/);
  assert.match(scaffold, /localStorage\.setItem\(ROWCHIP_STORE_KEY/);
});

test("the popup is clamped to the window, so neither card is clipped at 768", () => {
  const scaffold = read("public/board-scaffold.js");
  const place = sliceBetween(scaffold, "function placeRowChipPop(pop, anchor)", "function rowChipFocusables");
  assert.match(place, /Math\.min\(ROWCHIP_POP_MAX, vw - gutter \* 2\)/, "never wider than the window minus its gutter");
  assert.match(place, /if \(left \+ width > vw - gutter\) left = vw - gutter - width/);
  assert.match(place, /if \(top \+ height > vh - gutter\) top = Math\.max\(gutter, rect\.top - 6 - height\)/, "flips above the chip");
  // The row chips and their popup came out of chart.css with the board table: board-table.css owns them.
  const css = read("public/board-table.css");
  assert.match(css, /\.rowchip-pop \{[^}]*position: fixed;/);
  assert.match(css, /\.rowchip-pop \{[^}]*overflow: auto;/);
  // The diamond's two inks and its 24x24 box: filled RED while a pair is open (the brighter soft red when the pair waits
  // on the reader), outlined and quieter when every one is resolved, the box the hit target the brief asks for, and the
  // focus ring the keyboard reader needs. The inks moved off violet with queue row 1170: collisions are the panel's
  // danger language, and a violet diamond read as Clarify.
  assert.match(css, /\.collision-diamond\.is-open \{[^}]*color: #ff8f87/);
  assert.match(css, /\.collision-diamond\.is-waiting \{[^}]*color: #ffb4ae/);
  assert.match(css, /\.collision-diamond\.is-resolved \{[^}]*color: #9a8f8c/);
  assert.match(css, /\.collision-diamond \{[^}]*width: 24px;/);
  assert.match(css, /\.collision-diamond \{[^}]*height: 24px;/);
  assert.match(css, /\.collision-diamond:focus-visible \{[^}]*outline: 2px solid #9ec6ff/);
  // The counts chip is gone from the sheet as well as the markup: a rule nobody matches is how the old shape returns.
  assert.ok(!/\.rowchip\.collision-chip/.test(css), "no collision-chip rule survives");
});

test("the row chips open their card popups, and no title promises a card under the row", () => {
  const app = boardScripts();
  const scaffold = read("public/board-scaffold.js");
  // The press is the chip's own: one opener, two kinds of card behind it. The Human rotation used to call the same two
  // functions; it is gone, and nothing in app.js drives a chip any more.
  assert.match(scaffold, /function openRowChipPop\(/);
  assert.match(scaffold, /function setRowChipOpen\(/);
  const popup = sliceBetween(scaffold, "function rowChipInner(kind, row, key)", "// What the popup draws");
  assert.match(popup, /reviewBlockHtml\(row, key\)/);
  assert.match(popup, /collisionBlockHtml\(row, key\)/);
  assert.doesNotMatch(app, /openRowChipPop\(/, "the page no longer lands on a chip from a header rotation");
  // The copy followed the surface: the reader is told about the chip and the card behind it, not a block underneath.
  assert.equal(app.includes("result card under it"), false, "no title promises a card under the row");
});

// THE PAIR CARD IS A SUMMARY OVER FOUR CLOSED SECTIONS. The card's job is to state the decision - which side goes
// first - without the reader scrolling: two trees, the file they share and the two order presses fit above the fold,
// and the prose that used to sit there (the stand-down paragraph, git's own sentences, task numbers) moved into
// sections that are closed until asked for. Each header keeps its one line, so a minimised section still reads.
test("the pair card is a summary over four closed sections", () => {
  const scaffold = read("public/board-scaffold.js");
  const css = readStyleSheets();
  const block = sliceBetween(scaffold, "function collisionBlockHtml(row, key) {", "// The card behind a chip, from the row the board holds now.");
  // ABOVE THE FOLD: the two sides, the shared files and the presses are one summary, drawn BEFORE any section.
  const summary = block.indexOf('class="collision-summary"');
  const sections = block.indexOf('class="collision-accordion"');
  assert.ok(summary > 0 && sections > summary, "the summary is drawn before the sections");
  const above = block.slice(summary, sections);
  assert.match(above, /collisionSideSummaryHtml\(rec, mineSide, true\)/);
  assert.match(above, /collisionSideSummaryHtml\(rec, otherSide, false\)/);
  assert.match(above, /chipsHtml/);
  assert.match(above, /collision-actions/);
  // FOUR sections, in the brief's order: this row, its counterpart, the merge check, the history.
  assert.match(block, /collisionAccordionHtml\(secId\("this-row"\), "This row", sideKeyInfo\(mineSide\)/);
  assert.match(block, /collisionAccordionHtml\(secId\("counterpart"\), "Counterpart", sideKeyInfo\(otherSide\)/);
  assert.match(block, /collisionAccordionHtml\(secId\("merge"\), "Merge check", mergeKey/);
  assert.match(block, /collisionAccordionHtml\(secId\("history"\), "History", historyKey/);
  // EVERY header carries its own one line: the side's task number, assistant and state; git's verdict and the shared
  // file count; the task numbers and their states.
  assert.match(block, /const sideKeyInfo = \(side\) =>/);
  assert.match(block, /const mergeKey = \[/);
  assert.match(block, /const historyKey =/);
  assert.match(block, /\[`#\$\{t\.id\}`, t\.assistant, t\.state\]/);
  assert.match(block, /both directions conflict/);
  // THE PILL IS A WORD, NOT THE PARAGRAPH: the stand-down prose and the superseded sentence are History's now.
  assert.ok(!block.includes("finishedSay"), "the pill no longer prints the stand-down prose");
  assert.match(block, /const stateWord = superseded/);
  assert.match(block, /"stood down"/);
  assert.match(block, /const stood = \[/);
  // The header is a real button, the body is closed by the `hidden` attribute, and the chevrons are real escapes in
  // the source rather than the double-escaped text that once printed a literal `\u25be`.
  const acc = sliceBetween(scaffold, "function collisionAccordionHtml(", "// The press that opens and closes one section.");
  assert.match(acc, /<button type="button" class="collision-acc-head" data-collision-acc-toggle="\$\{esc\(id\)\}"/);
  assert.match(acc, /aria-expanded="\$\{open \? "true" : "false"\}"/);
  assert.match(acc, /aria-controls="cacc-\$\{esc\(id\)\}"/);
  assert.match(acc, /\$\{open \? "" : " hidden"\}/);
  const BS = String.fromCharCode(92);
  assert.ok(!acc.includes(BS + BS + "u25be"), "the chevron is one escape, not two");
  // The press is the section's own: it toggles the attribute and the body, and the row-chip wiring already treats a
  // press inside the card as the card's.
  const toggle = sliceBetween(scaffold, "function toggleCollisionSection(section)", "// A press on a header is the section's own");
  assert.match(toggle, /head\.setAttribute\("aria-expanded", open \? "false" : "true"\)/);
  assert.match(toggle, /body\.hidden = open;/);
  assert.match(scaffold, /const head = e\.target\.closest && e\.target\.closest\("\[data-collision-acc-toggle\]"\)/);
  assert.match(scaffold, /e\.stopPropagation\(\);/);
  // A repaint under an open card reopens the sections the reader had open before it puts the caret back.
  assert.match(scaffold, /const opened = kind === "collision" \? \[\.\.\.pop\.querySelectorAll\("\.collision-block"\)\]/);
  assert.match(scaffold, /toggleCollisionSection\(sec\)/);
  // The styles the card depends on: a closed body is display:none even though it is a flex column, the summary is
  // allowed to shrink below a long branch name, and the header's own focus ring is drawn.
  assert.match(css, /\.collision-acc-body\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.collision-summary \{[^}]*min-width: 0;/);
  assert.match(css, /\.collision-acc-head:focus-visible \{ outline: 2px solid #e5534b/);
  assert.ok(!/\.collision-body \{/.test(css), "the old one-paragraph body rule is gone");
});

// THE PROJECT HEADER'S COUNT CHIPS ARE ONE BAR. The reader said he reads none of the four capsules and reads only the
// violet panels one, so the mix is now a proportional bar: no segment for a zero count, one neutral segment when the
// project has nothing to count, and every exact number - `N safe to remove` with the rest - SPOKEN rather than drawn.
test("the project's four verdict counts are ONE proportional bar, and zero has no segment", () => {
  const T = tallyBook;
  const rows = [
    { verdict: "MERGED (2 commits)", mergeable: true },
    { verdict: "MERGED (1 commit)" },
    { verdict: "MERGED (squash/rebase, 3 commits)" },
    { verdict: "UNMERGED (1 commit)", dirty: true },
    { verdict: "UNMERGED (2 commits)" },
    { verdict: "NO COMMITS", mergeable: true },
    { verdict: "ON MAIN" },
    { verdict: "RELEASED", mergeable: true },
  ];
  const counts = T.counts(rows);
  assert.deepEqual(
    [counts.rows, counts.merged, counts.noCommits, counts.unmerged, counts.dirty, counts.pending, counts.removable],
    [8, 3, 1, 2, 1, 0, 3],
    "the four counts, the pending count and the removable count, from the board's own verdict words",
  );
  // The bar's denominator is the four counts, which include a dirty tree once more than its verdict: ON MAIN and
  // RELEASED are in neither the bar nor the unmerged count.
  assert.equal(T.counted(counts), 7);
  const segs = T.segments(counts);
  assert.deepEqual(
    segs.map((s) => [s.key, s.count]),
    [["merged", 3], ["noCommits", 1], ["unmerged", 2], ["dirty", 1]],
    "one segment per non-zero count, in the bar's order",
  );
  // The widths are the counts' shares: flex weights, so 3 merged in a 7-row bar is drawn three times the width of 1.
  assert.deepEqual(segs.map((s) => s.cls), ["tal-merged", "tal-nocommits", "tal-unmerged", "tal-dirty"]);
  // A ZERO COUNT HAS NO SEGMENT: a sliver is a mark that says nothing, and the reader asked for the mix, not the zeros.
  const mergedOnly = T.segments(T.counts([{ verdict: "MERGED (1 commit)" }, { verdict: "MERGED (2 commits)" }]));
  assert.deepEqual(mergedOnly.map((s) => s.key), ["merged"]);
  assert.equal(mergedOnly[0].count, 2);
  // Nothing counted: one neutral segment, so the strip still carries a bar rather than a gap where a chip used to be.
  const empty = T.counts([{ verdict: "ON MAIN" }, { verdict: "RELEASED" }]);
  assert.equal(T.counted(empty), 0);
  assert.deepEqual(T.segments(empty).map((s) => [s.key, s.neutral]), [["none", true]]);
  assert.deepEqual(T.segments(T.counts([])).map((s) => s.key), ["none"], "and the same for a project with no rows");
});

// A VERDICT STILL BEING COMPUTED IS ITS OWN SEGMENT (row 1159). It used to be a separate "N reclassifying" chip, and
// the row itself fell through `isUnmerged` - so a never-classified "…" painted AMBER, the one ink that says work is
// waiting to merge. It is the bar's last, CLEAR share now, and none of the four counts owns it.
test("a verdict still being computed is the bar's last clear share, in none of the four counts", () => {
  const T = tallyBook;
  const pending = { verdict: "…", verdictStale: true };
  // The tree cache's PLACEHOLDER: lib/store.js `seedCached` gives it verdict "…" plus cached: true, and putRow's fast
  // branch marks it `verdictStale`, so it was ALWAYS inside the set the removed chip counted. Nothing was widened.
  const cachedPlaceholder = { verdict: "…", verdictStale: true, cached: true };
  const counts = T.counts([{ verdict: "MERGED (2 commits)" }, { verdict: "UNMERGED (1 commit)" }, pending, cachedPlaceholder]);
  assert.deepEqual(
    [counts.merged, counts.noCommits, counts.unmerged, counts.dirty, counts.pending],
    [1, 0, 1, 0, 2],
    "the pending rows are counted ONCE, as pending - never as unmerged work",
  );
  // The flag is the set, not the word and not the cache: a cached row that is not stale is not pending.
  assert.equal(T.isPending(cachedPlaceholder), true);
  assert.equal(T.isPending({ verdict: "…", cached: true }), false, "verdictStale is the flag; \"…\" alone and cached alone are not");
  // A never-classified row is in no verdict count at all - the amber fallthrough is what this test exists to stop.
  assert.equal(T.isUnmerged(pending), false, "a pending row is not unmerged: nobody has classified it yet");
  assert.equal(T.isMerged(pending), false);
  assert.equal(T.isNoCommits(pending), false);
  assert.equal(T.isUnmerged({ verdict: "…" }), true, "the old fallthrough is still there for an unflagged \"…\", which is why the flag is read first");
  // LAST, weighted by the pending count, and included in the denominator the hover states.
  const segs = T.segments(counts);
  assert.deepEqual(
    segs.map((s) => [s.key, s.cls, s.count]),
    [["merged", "tal-merged", 1], ["unmerged", "tal-unmerged", 1], ["pending", "tal-pending", 2]],
    "the pending share is drawn last and weighted by its count",
  );
  assert.equal(T.counted(counts), 4, "the pending rows are part of the bar's denominator");
  // AN ALL-PENDING PROJECT IS A HOLLOW PILL: one pending segment, no verdict segment, and no neutral one either.
  const allPending = T.counts([pending, cachedPlaceholder]);
  assert.deepEqual(T.segments(allPending).map((s) => s.key), ["pending"]);
  assert.equal(T.segments(allPending)[0].count, 2);
  assert.equal(T.counted(allPending), 2);
  // DIRT IS NOT A VERDICT: a pending row that is dirty is counted twice - pending and dirty - as a merged dirty row is.
  const dirtyPending = T.counts([{ ...pending, dirty: true }]);
  assert.deepEqual([dirtyPending.pending, dirtyPending.dirty, T.counted(dirtyPending)], [1, 1, 2]);
});

test("the bar says the exact numbers and 'safe to remove' on its accessible name, its title and its hover", () => {
  const T = tallyBook;
  const counts = T.counts([
    { verdict: "MERGED (4 commits)", mergeable: true },
    { verdict: "UNMERGED (1 commit)", dirty: true },
    { verdict: "NO COMMITS" },
  ]);
  const say = T.barSay(counts);
  // The five numbers in the bar's order, the tree total, and the count that used to be a fifth capsule.
  assert.match(say, /^3 worktrees: 1 merged, 1 no commits, 1 unmerged, 1 dirty, 0 still classifying - 1 safe to remove$/);
  assert.match(T.barNote(counts), /each count's share of the 4 counted rows/, "the denominator is stated, because dirty overlaps");
  assert.match(T.barNote(counts), /dirty tree is also counted under its verdict/);
  // THE REMOVED "N RECLASSIFYING" CHIP'S COUNT IS IN THESE TWO SENTENCES (row 1159): the aria-label and title carry
  // `N still classifying`, and the hover states the denominator with the pending share named inside it.
  const somePending = T.counts([{ verdict: "MERGED (4 commits)", mergeable: true }, { verdict: "…", verdictStale: true }]);
  assert.match(T.barSay(somePending), /^2 worktrees: 1 merged, 0 no commits, 0 unmerged, 0 dirty, 1 still classifying - 1 safe to remove$/);
  assert.match(T.barNote(somePending), /each count's share of the 2 counted rows, 1 still classifying/);
  assert.match(T.barNote(somePending), /a pending row is its own share rather than any verdict/);
  // The neutral bar says why it is neutral instead of leaving four zeros unexplained.
  const empty = T.counts([]);
  assert.match(T.barSay(empty), /^0 worktrees in this project - nothing counted/);
  assert.match(T.barSay(empty), /0 safe to remove/);
  assert.match(T.barNote(empty), /neutral until a plain tree shows up/);
  // One worktree is one worktree: no "1 worktrees".
  assert.match(T.barSay(T.counts([{ verdict: "MERGED (1 commit)", mergeable: true }])), /^1 worktree: 1 merged/);
  // AND THE NUMBER IT OPENS WITH IS THE CAPSULE'S NUMBER (queue row 1457). The header passes the one rule's count, so a
  // project whose rows include a container row or the orphan group states 14 worktrees in both places, not 24 in one and
  // 14 in the other. The row count is the fallback only for a caller that supplies nothing.
  const mixedRows = [
    { verdict: "ON MAIN", path: "proj" },
    ...Array.from({ length: 13 }, (_, i) => ({ verdict: "MERGED (1 commit)", path: `proj/.worktrees/tree-${i}` })),
    ...Array.from({ length: 9 }, (_, i) => ({ placeholder: true, path: `turnover:branch-${i}` })),
    { orphanGroup: true, path: "orphans:proj" },
  ];
  const shared = T.counts(mixedRows.filter(treesBook.isWorktree), { worktrees: 14 });
  assert.equal(shared.rows, 14, "the bar is handed the worktree rows, not the chart's");
  assert.equal(shared.worktrees, 14, "and the trees are the caller's one-rule count");
  assert.equal(shared.unmerged, 0, "a container row's empty verdict is not 'unmerged work' any more");
  assert.equal(shared.merged, 13);
  assert.match(T.barSay(shared), /^14 worktrees: 13 merged, 0 no commits, 0 unmerged/);
  assert.match(T.barSay(T.counts(mixedRows)), /^24 worktrees/, "a caller that supplies no count keeps the row count it always used");
  assert.equal(T.counts(mixedRows).unmerged, 10, "the unfiltered list is the defect the header no longer passes it");
});

test("ONE attention chip, only when a human is needed, and it says which surface its press opens", () => {
  const T = tallyBook;
  // Nobody waiting: no chip at all, so the strip cannot say "0" and the chip's presence is the signal.
  assert.equal(T.attention({ approvals: 0, clarifies: 0, project: "proj" }), null);
  assert.equal(T.attention({ project: "proj" }), null);
  // An approval holds a running turn, so it wins the press: the dock is where the answer is.
  const both = T.attention({ approvals: 2, clarifies: 1, project: "proj" });
  assert.equal(both.total, 3);
  assert.equal(both.surface, "approvals");
  assert.equal(both.label, "3 waiting on you");
  assert.match(both.say, /^3 waiting on you in proj: 2 agents parked on a permission request and 1 clarify question waiting for an answer/);
  assert.match(both.say, /press to open the approvals dock$/);
  // Questions only: the press lands on the clarify history, and the sentence says so rather than promising a dock.
  const asks = T.attention({ approvals: 0, clarifies: 2, project: "proj" });
  assert.equal(asks.surface, "clarify");
  assert.equal(asks.label, "2 waiting on you");
  assert.match(asks.say, /^2 waiting on you in proj: 2 clarify questions waiting for an answer - press to open the clarify history$/);
  // One of each reads as one of each.
  const one = T.attention({ approvals: 1, clarifies: 1, project: "proj" });
  assert.match(one.say, /1 agent parked on a permission request and 1 clarify question waiting for an answer/);
  // A count the caller cannot have meant is clamped, not drawn negative.
  assert.equal(T.attention({ approvals: -2, clarifies: 0 }), null);
});

test("the header draws the bar and the one attention button, and keeps worktrees, panels and the other chips", () => {
  const scaffold = read("public/board-scaffold.js");
  const app = boardScripts();
  const html = read("public/index.html");
  const css = readStyleSheets();
  const chips = sliceBetween(scaffold, "function chipsHtml(name) {", "// The mix as ONE capsule");
  // THE FOUR CAPSULES ARE GONE FROM THE HEADER - not merely hidden: no rule may draw "N merged" / "N unmerged" again.
  assert.ok(!/\$\{merged\} merged/.test(chips), "the merged capsule is gone");
  assert.ok(!/\$\{noCommits\} no commits/.test(chips), "the no-commits capsule is gone");
  assert.ok(!/\$\{unmerged\} unmerged/.test(chips), "the unmerged capsule is gone");
  assert.ok(!/\$\{dirty\} dirty/.test(chips), "the dirty capsule is gone");
  assert.ok(!/\$\{removable\} safe to remove/.test(chips), "safe to remove is not a capsule any more");
  assert.ok(!/awaiting approval<\/span>/.test(chips), "the amber span that could not be pressed is gone");
  // …and the bar took their place, from the one reading in public/core/project-tally.js.
  assert.match(chips, /const tally = wtProjectTally\.counts\(rows\.filter\(wtWorktreeCount\.isWorktree\), \{ worktrees: trees\.worktrees \}\);/);
  assert.match(chips, /out\.push\(tallyChipHtml\(tally\)\)/);
  // THE TREE CAPSULE COUNTS WORKTREES (queue row 1457). It drew `rows.length`, and every row the chart holds is not a
  // tree: a turnover CONTAINER row (a branch with no worktree) and the orphan group were counted as trees, which read
  // 24 on ruleset-multi where `git worktree list` named 14. The number is now one rule's reading, taken fresh from the
  // rows on every draw, and the bar's own sentence states that same number.
  assert.match(chips, /const trees = wtWorktreeCount\.read\(rows, \{ at: state\.projects\.get\(name\)\?\.lastScanAt \|\| null, held, topCount \}\);/, "the capsule's number and its sentence are the one rule's reading, the chart's fold included");
  assert.match(chips, /const held = chartHeldChipCount\(name\);/, "the fold is the chart's own number, asked of the chart (public/charts.js) rather than rebuilt here, and it is 0 once that chart is asked for everything");
  assert.match(chips, /const out = \[`<span class="chip" role="img" aria-label="\$\{esc\(trees\.say\)\}" title="\$\{esc\(trees\.say\)\}">\$\{trees\.label\}<\/span>`\];/, "a worktree capsule whose title and accessible name say what it counts");
  // THE FOLD IS THAT SENTENCE'S LAST CLAUSE, NOT A CAPSULE OF ITS OWN (queue row 1388): the reader asked for the
  // "N more hidden" capsule to go, and the fact it carried may not go with it. Asserted on the MARKUP the group emits,
  // not on the word: a comment may name the retired capsule, and the test below drives the function to prove the chip
  // itself is gone.
  assert.ok(!/\$\{held\}[^`]*more hidden/.test(chips), "no capsule's body is a held count any more");
  assert.ok(!/\$\{rows\.length\} worktrees/.test(chips), "the row count is not the tree count any more");
  // THE BRANCHES WITH NO WORKTREE ARE A NAMED CAPSULE, WITH ITS OWN LABEL (queue row 1783): the number is the one
  // counting rule the sweep's COUNTS block prints (public/core/no-tree-count.js), never `trees.containers` - that is the
  // NARROW turnover-only count, handed in as a clause of this chip's sentence instead of being drawn as its number.
  assert.match(chips, /const noTree = wtNoTreeCount\.read\(\{/, "the chip is the one counting function's reading");
  assert.match(chips, /split: state\.projects\.get\(name\)\?\.turnoverRef\?\.split \|\| null/, "fed from the split the panel stamps on the project");
  assert.match(chips, /const sweepBar = sweepBarOf\(name\);/, "the open dry run is read once, by its own accessor");
  assert.match(chips, /sweep: sweepBar\?\.counts \? \{ \.\.\.sweepBar\.counts, at: sweepBar\.at \|\| "" \} : null/, "and, once a dry run answered in this pane, from that plan's own counts");
  assert.match(chips, /if \(noTree\.count\) out\.push\(/, "the chip is drawn from that reading, never added to the tree number");
  assert.match(chips, /if \(trees\.stale\) out\.push\(/, "and so is a row kept for an agent after git stopped listing its tree");
  assert.match(chips, /data-jump-panel=/, "the violet panels chip is untouched");
  assert.match(chips, /const attention = wtProjectTally\.attention\(\{/);
  assert.match(chips, /clarifies: clarifyWaitingFor\(name\)/);
  assert.match(chips, /if \(attention\) out\.push\(attentionChipHtml\(name, attention/);
  // THE BAR IS THE GROUP'S LAST ELEMENT (row 1148): it is the ONE push after every other chip, so nothing - the
  // violet panels chip, attention, or a chip added later - can draw to its right. Read as ORDER,
  // not as an isolated match: a bar pushed third still matches `out.push(tallyChipHtml(tally))`.
  const tallyPush = "out.push(tallyChipHtml(tally))";
  const tallyAt = chips.indexOf(tallyPush);
  const lastPush = Math.max(...[...chips.matchAll(/out\.push\(/g)].map((m) => m.index));
  assert.equal(tallyAt, lastPush, "the bar is the last chip the group emits");
  assert.ok(!/out\.push\(/.test(chips.slice(tallyAt + tallyPush.length)), "nothing is pushed after the bar");
  assert.match(chips.slice(tallyAt + tallyPush.length), /return out\.join\(""\);/, "the bar is pushed, then the group is joined");
  assert.ok(chips.indexOf("data-jump-panel=") < tallyAt, "the violet panels chip is emitted before the bar");
  assert.ok(chips.indexOf("attentionChipHtml(name, attention") < tallyAt, "the attention chip is emitted before the bar");
  // NO "N RECLASSIFYING" CHIP (row 1159): the count is the bar's own pending share now, so the chip group may not
  // count a stale verdict again - not as the span that used to sit here, and not as a span added later under another
  // name. Asserted as the ABSENCE of both the word and the field, because a chip reading `N stale` is the same chip.
  assert.ok(!/reclassifying/.test(chips), "the reclassifying chip is gone from the header");
  assert.ok(!/verdictStale/.test(chips), "and the header no longer counts stale verdicts itself: the bar does");
  // …its count is the bar's LAST segment, weighted by the pending rows, and a never-classified row is kept out of the
  // unmerged count it used to fall into.
  const pendingRows = [
    { verdict: "MERGED (1 commit)" },
    { verdict: "…", verdictStale: true },
    { verdict: "…", verdictStale: true, cached: true },
  ];
  const pendingCounts = tallyBook.counts(pendingRows);
  assert.equal(pendingCounts.unmerged, 0, "a never-classified row is not unmerged, so it cannot paint amber");
  assert.deepEqual(
    tallyBook.segments(pendingCounts).map((s) => [s.key, s.cls, s.count]),
    [["merged", "tal-merged", 1], ["pending", "tal-pending", 2]],
    "the pending share is drawn last and weighted by the pending count",
  );
  assert.equal(tallyBook.counted(pendingCounts), 3, "and it is in the bar's denominator");
  // THE BAR: role=img, the numbers on the accessible name AND the title, and a hover panel with the same words.
  const bar = sliceBetween(scaffold, "function tallyChipHtml(tally) {", "// The clarify half of the attention chip");
  assert.match(bar, /class="chip tally" role="img" aria-label="\$\{esc\(say\)\}" title="\$\{esc\(say\)\}"/);
  assert.match(bar, /<span class="tally-track">\$\{segs\}<\/span>/);
  assert.match(bar, /class="chip-hover" aria-hidden="true"/);
  assert.match(bar, /style="flex-grow:\$\{s\.count\}"/);
  // THE BUTTON: a real button, with the surface and the card it lands on, and the same sentence on its hover.
  const att = sliceBetween(scaffold, "function attentionChipHtml(name, words, approvalIds) {", "// The attention chip's press");
  assert.match(att, /<button type="button" class="chip sig-approval chip-attention" data-jump-attention=/);
  assert.match(att, /data-attention-surface="\$\{esc\(words\.surface\)\}"/);
  assert.match(att, /data-attention-approval="\$\{esc\(first\)\}"/);
  assert.match(att, /aria-label="\$\{esc\(words\.say\)\}" title="\$\{esc\(words\.say\)\}"/);
  assert.match(att, /class="chip-hover" aria-hidden="true"/);
  // THE PRESS is the existing data-jump pattern, in the same delegated block as the panels chip, and it lands on the
  // two surfaces the page already owns rather than on a third invented one.
  const jump = sliceBetween(app, 'const attentionJump = e.target.closest("[data-jump-attention]");', "// The project head's fold");
  assert.match(jump, /jumpToProjectAttention\(attentionJump\.dataset\.jumpAttention/);
  assert.match(jump, /e\.stopPropagation\(\);/, "a press on the chip is not also a fold of its project");
  const gesture = sliceBetween(scaffold, "function jumpToProjectAttention(project,", "// The project headers a clarify count can change");
  assert.match(gesture, /window\.clarifyHistoryOpenProject\(name\)/);
  assert.match(gesture, /localStorage\.setItem\(APPROVALS_FOLDED_KEY, "0"\)/, "the dock unfolds exactly as [data-approval-jump] does");
  assert.match(gesture, /\.approval\[data-approval="\$\{CSS\.escape\(approval\)\}"\]/);
  assert.match(gesture, /scrollIntoView\(\{ block: "nearest", behavior: "smooth" \}\)/);
  // The clarify landing puts the project in the popup's own SCOPE, so the press shows exactly the cards the chip
  // counted (row 1741): the array itself, not a text search that merely matches some rows.
  const clarify = read("public/clarify-history.js");
  const landing = sliceBetween(clarify, "function clarifyHistoryOpenProject(project) {", "// ---- keyboard");
  assert.match(landing, /clarifyHist\.scope = name;/);
  assert.match(landing, /clarifyHist\.scopeRows = clarifyScopeRowsFor\(name\);/);
  assert.match(landing, /clarifyHistoryOpenSearch\(\)/);
  // A clarify count that moves repaints the headers on that read, not on the next board scan.
  assert.match(clarify, /if \(changed && typeof repaintProjectChips === "function"\) repaintProjectChips\(\);/);
  assert.match(scaffold, /function repaintProjectChips\(\)/);
  // THE SHEET: a CLEAR track with a hairline capsule drawn over it, four inks, the clear pending share, the neutral
  // one, the floor that keeps one dirty tree visible, and the hover panel.
  assert.match(css, /\.tally-track \{[^}]*width: 64px;/);
  assert.match(css, /\.tally-track \{[^}]*background: transparent;/, "the track is clear, so the card shows through a pending share");
  assert.ok(!/\.tally-track \{[^}]*background: #1b2430/.test(css), "the dark trough is gone: the gap between segments may not be a dark line");
  assert.match(css, /\.tally-track::after \{[^}]*box-shadow: inset 0 0 0 1px var\(--line\)/, "a hairline capsule outline closes the bar over whatever ink is inside it");
  assert.match(css, /\.tal-merged \{ background: #3fb950; \}/);
  assert.match(css, /\.tal-nocommits \{ background: #6e7681; \}/);
  assert.match(css, /\.tal-unmerged \{ background: #d29922; \}/);
  assert.match(css, /\.tal-dirty \{ background: #f85149; \}/);
  assert.match(css, /\.tal-pending \{ background: transparent; \}/, "the pending share paints nothing, so an all-pending pill is hollow");
  assert.match(css, /\.tally-seg \{[^}]*min-width: 3px;/);
  assert.match(css, /\.chip:hover > \.chip-hover,[\s\S]{0,120}\.chip:focus-visible > \.chip-hover \{ display: block; \}/);
  // The reading is loaded before the file that draws with it.
  const at = (src) => html.indexOf(src);
  assert.ok(at("/core/project-tally.js") > 0 && at("/core/project-tally.js") < at("/board-scaffold.js"), "project-tally.js loads before board-scaffold.js");
  // …and so is the worktree count's one rule (queue row 1457): board-scaffold.js draws the capsule with it, and the
  // server's own record is stamped from the same file (lib/worktree-count.js imports it), so a page that loaded them in
  // the other order would throw on the first header it painted.
  assert.ok(at("/core/worktree-count.js") > 0 && at("/core/worktree-count.js") < at("/board-scaffold.js"), "worktree-count.js loads before board-scaffold.js");
});

// THE CAPSULE THAT REPORTED ON THE CHART IS GONE, AND ITS FACT IS IN THE CAPSULE THAT REPORTS ON THE PROJECT (queue row
// 1388). A project whose chart draws the top N used to grow a second capsule reading "35 more hidden" beside its tree
// count - the only chip in the strip that was about the CHART - and the reader asked for it to go. Deleting the sentence
// with it would have made "4 worktrees" a quiet lie whenever the fold held trees back, so the count is the last clause
// of the tree capsule's own sentence, on its tooltip and on its accessible name.
//
// This DRIVES the shipped `chipsHtml`, sliced out of public/board-scaffold.js and run with the page's own reading of a
// worktree count (public/core/worktree-count.js) and the page's own tally book; only the chart's split and the chip
// builders are handed in. So "no 'more hidden' capsule came back" is a fact about the code the page runs, not about a
// copy of it.
test("the chart's fold rides the tree capsule's sentence, and no capsule reports on the chart", () => {
  const scaffold = read("public/board-scaffold.js");
  const source = sliceBetween(scaffold, "function chipsHtml(name) {", "// The mix as ONE capsule");
  const escHtml = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const rows = [
    { project: "proj", path: "p/main", verdict: "ON MAIN" },
    { project: "proj", path: "p/a", verdict: "MERGED (1 commit)" },
    { project: "proj", path: "p/b", verdict: "MERGED (1 commit)" },
    { project: "proj", path: "p/c", verdict: "UNMERGED (1 commit)" },
  ];
  const page = {
    rows: new Map(rows.map((r) => [r.path, r])),
    projects: new Map([["proj", { name: "proj", lastScanAt: "2026-12-22T00:00:00.000Z" }]]),
    showOldProjects: new Set(),
  };
  // The chart's fold, at a limit of 2: the first two rows are drawn, the other two are held behind the arrow. The
  // strip asks the chart for its number (public/charts.js chartHeldChipCount, queue row 1419), so this hands in that
  // same contract: the held count from the split, or 0 once the reader asked the chart for everything.
  const chartTopLimit = () => 2;
  const chartTopSplit = () => ({ all: rows, top: rows.slice(0, 2), held: rows.slice(2) });
  const chartHeldChipCount = (name) => (page.showOldProjects.has(name) ? 0 : chartTopSplit().held.length);
  const chipsHtml = new Function(
    "state",
    "esc",
    "wtWorktreeCount",
    "wtProjectTally",
    "wtNoTreeCount",
    "chartTopLimit",
    "chartHeldChipCount",
    "agentsFor",
    "convLive",
    "approvalLive",
    "turnLive",
    "clarifyWaitingFor",
    "attentionChipHtml",
    "tallyChipHtml",
    "hermesTitle",
    "sweepBarOf",
    "sweepPressHtml",
    `${source}\nreturn chipsHtml;`,
  )(
    page,
    escHtml,
    treesBook,
    tallyBook,
    noTreeBook,
    chartTopLimit,
    chartHeldChipCount,
    () => [],
    () => false,
    () => false,
    () => false,
    () => 0,
    () => "",
    () => '<span class="chip tally" role="img"></span>',
    (head) => head,
    () => null,
    () => '<button class="btn-sweep"></button>',
  );

  const folded = chipsHtml("proj");
  assert.equal(/more hidden/.test(folded), false, "no capsule says how many rows the chart is holding back");
  assert.equal((folded.match(/>4 worktrees</g) || []).length, 1, `one tree capsule, not two: ${folded}`);
  // The capsule's LABEL is the same number it always was - the fold is not folded into it (see the comment in
  // chipsHtml: three other surfaces on the row state that number, and a "4 of 6" label would put the chart's fold into
  // a number a reader compares with `git worktree list`).
  assert.match(folded, /^<span class="chip" role="img" [^>]*>4 worktrees<\/span>/, folded);
  // …and the sentence it carries is the tree count's, with the fold as its last clause, in the words the retired
  // capsule used. Read out of the markup the page would ship, not from the reading behind it.
  const title = (folded.match(/title="([^"]*)"/) || [])[1] || "";
  assert.match(title, /^4 worktrees git worktree list reports for this project/);
  assert.match(title, /; 2 worktrees below the top 2 - newest activity first, then by name; the arrow at the bottom of the chart shows them in that same order$/);
  const aria = (folded.match(/aria-label="([^"]*)"/) || [])[1] || "";
  assert.equal(aria, title, "the accessible name says the same thing the tooltip does, so a screen reader gets the count too");
  assert.match(folded, /^<span class="chip" role="img" /, "role=img is what makes the sentence a name assistive tech announces");

  // A CHART ASKED FOR EVERYTHING HOLDS NOTHING BACK: the clause leaves the sentence, and it leaves it on the same
  // capsule - no second capsule to hide.
  page.showOldProjects.add("proj");
  const shown = chipsHtml("proj");
  assert.equal(/below the top/.test(shown), false, `an opened chart's capsule states no fold: ${shown}`);
  assert.equal((shown.match(/>4 worktrees</g) || []).length, 1, "and the count is the same four trees it was, on the one capsule");
});
