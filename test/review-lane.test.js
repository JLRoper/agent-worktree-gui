// The REVIEW LANE's client half: one reading of `row.review`, the header count and the table filter.
//
// The lane has three surfaces and they must agree:
//
//   1. the amber ▣ on the row and the ✓ Reviewed beside it (public/board/project-row.js `reviewRowMarkHtml`, cut 2
//      of row 530);
//   2. the result card under the row - summary, report anchor, next-step chips (public/board-scaffold.js);
//   3. the header count that filters the table (public/board/header-badges.js `paintReviewChip` / `tableHidesRow`).
//
// This file pins the ARITHMETIC (public/core/review-lane.js) directly, and the wiring of those three surfaces by
// slicing the files that draw them - the same approach test/clarify-reask.test.js takes for a shared rule, because a
// shared predicate that nothing calls is not a lane.
//
// THE COUNT IS THE HEADER'S ONLY ONE. The Human control that used to carry a second count of these rows is gone;
// `#btn-review` is where a reader sees how many results are waiting, and its press filters the table to exactly them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readStyleSheets } from "./style-sheets.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
// The text between two markers, so a test asserts about ONE function rather than about a file that happens to
// contain the string somewhere.
function sliceBetween(source, from, to) {
  const a = source.indexOf(from);
  assert.ok(a >= 0, `${from} is in the file`);
  const b = source.indexOf(to, a + from.length);
  assert.ok(b > a, `${to} follows ${from}`);
  return source.slice(a, b);
}

await import("../public/core/review-lane.js");
const lane = globalThis.wtReviewLane;

const row = (over = {}) => ({
  project: "proj",
  path: "p/tree",
  ...over,
  review: { summary: "a result", report: null, next: [], at: "2026-11-18T10:00:00.000Z", reviewedAt: null, ...(over.review || {}) },
});
const reviewed = () => row({ review: { reviewedAt: "2026-11-18T11:00:00.000Z" } });

// ---- 1. the one predicate -------------------------------------------------------------------------------------

test("a delivery is awaiting until it is stamped, and absence is not a delivery", () => {
  assert.equal(lane.awaiting(row()), true);
  assert.equal(lane.awaiting(reviewed()), false, "the amber mark is the ABSENCE of the stamp");
  assert.equal(lane.awaiting({ path: "x" }), false, "a row with no delivery is not in the lane");
  assert.equal(lane.awaiting(null), false);
  assert.equal(lane.awaiting({ review: { reviewedAt: null } }), false, "a record with no summary is not a delivery");
});

test("count is over ROWS, so a stale entry for a gone tree cannot inflate the badge", () => {
  const rows = new Map([
    ["a", row()],
    ["b", reviewed()],
    ["c", row({ path: "p/other" })],
    ["d", { path: "p/plain" }],
  ]);
  assert.equal(lane.count(rows.values()), 2);
  assert.equal(lane.count([]), 0);
  assert.equal(lane.count(null), 0);
  // The rows the app's filter keeps are exactly the rows the count counted: `tableHidesRow` asks the same predicate.
  const kept = [...rows.values()].filter((r) => !lane.awaiting(r));
  assert.equal(rows.size - kept.length, lane.count(rows.values()));
});

test("since reads the delivery stamp, and an undated record sorts last rather than first", () => {
  assert.equal(lane.since(row()), Date.parse("2026-11-18T10:00:00.000Z"));
  assert.equal(lane.since({ review: {} }), Number.MAX_SAFE_INTEGER);
  assert.equal(lane.since({}), Number.MAX_SAFE_INTEGER);
});

test("the module exports the marker and count arithmetic, and no rotation arithmetic", () => {
  assert.deepEqual(Object.keys(lane).sort(), ["awaiting", "awaitingCollisions", "collisionTitle", "count", "landOrderOf", "markerTitle", "since"]);
  for (const gone of ["sortHuman", "badge", "split", "keepKinds", "kindKey", "rank", "title", "keeps", "collisions"]) {
    assert.equal(lane[gone], undefined, `${gone} belonged to the removed rotation`);
  }
});

test("the marker's tooltip names the summary, the report and the step count", () => {
  const say = lane.markerTitle(row({ review: { report: "docs/reports/x.html", next: ["one", "two"] } }));
  assert.match(say, /result to review/);
  assert.match(say, /a result/);
  assert.match(say, /docs\/reports\/x\.html/);
  assert.match(say, /2 next steps/);
  assert.equal(lane.markerTitle({ path: "x" }), "");
});

// ---- 1b. the collision lane reads the book's verdict -------------------------------------------------------------
//
// THE STRIPE IS THE ONE THE READER LOOKS AT (queue row 1316). lib/collision-book.js answers "is a person owed a
// decision" per record and puts it on every view as `waiting`, computed by `waitingOf`: the state AND the six
// suppression rules. The lane read the state alone, so a bare note - state `reader`, waiting false - striped its row
// as a live collision and titled its lane "yours to rule on" while the book it reads from said nothing was owed.
// This case names the defect in its own name and in every message, so a lane that goes back to filtering on `state`
// fails here rather than on the board.
const VIEW = (over = {}) => ({ key: "k", state: "reader", waiting: false, a: { name: "coll-a" }, b: null, files: [], ...over });

test("the lane reads the book's waiting verdict, not the record's state alone (queue row 1316)", () => {
  // One view per rule the book suppresses with, each exactly as the book writes it: `waiting: false` plus, for the
  // five that become verdicts, the rule id and the evidence sentence in `absent`.
  const cleared = [
    ["note-not-detection", VIEW({ source: "reported", b: null, absent: null }), /a note is not a detection/],
    ["same-head", VIEW({ absent: { how: "same-head", why: "both trees stand on abc1234: git compared nothing" } }), /both trees stand on abc1234/],
    ["parent-branch", VIEW({ absent: { how: "parent-branch", why: "coll-a is on feature/roll-up, which coll-b's parent branch" } }), /parent branch/],
    ["nothing-ahead", VIEW({ absent: { how: "nothing-ahead", why: "neither tree carries a commit of its own ahead of main" } }), /nothing-ahead/],
    ["project-root", VIEW({ absent: { how: "project-root", why: "the project root is a checkout, not a second worker" } }), /project-root/],
    ["behind-main", VIEW({ absent: { how: "behind-main", why: "package.json 3.2.3 and 3.2.4 against main's 3.32.18" } }), /behind-main/],
  ];
  for (const [rule, view, why] of cleared) {
    assert.deepEqual(
      lane.awaitingCollisions({ path: "p/tree", collisions: [view] }),
      [],
      `${rule}: the lane striped a record the book answers waiting false - it is filtering on state alone (queue row 1316)`,
    );
    const title = lane.collisionTitle(view);
    assert.doesNotMatch(title, /yours to rule on/, `${rule}: the marker still claims a decision is owed`);
    assert.match(title, new RegExp(rule), `${rule}: the marker names the rule that cleared it`);
    assert.match(title, why, `${rule}: and the book's own evidence sentence`);
  }

  // THE CANARY: a pair the book still calls the reader's - two heads, a commit of its own on each side - stripes, and
  // its marker still says the decision is his. Nothing about reading the verdict may swallow a real pair.
  const canary = VIEW({
    key: "canary",
    waiting: true,
    absent: null,
    b: { name: "coll-b" },
    other: { name: "coll-b" },
    files: ["lib/shared.js"],
  });
  const striped = lane.awaitingCollisions({ path: "p/tree", collisions: [canary] });
  assert.equal(striped.length, 1, "the canary pair must still stripe: reading the verdict must not eat a live pair");
  assert.match(lane.collisionTitle(canary), /yours to rule on/, "and its marker still says the ruling is the reader's");

  // AN UNANSWERED RECORD STAYS THE READER'S. A view that carries no `waiting` field at all (an older server, a fixture)
  // is not the book saying false, so the lane keeps the conservative reading rather than silently dropping it.
  assert.equal(lane.awaitingCollisions({ collisions: [{ state: "reader", a: { name: "coll-a" } }] }).length, 1);
  // A side whose own work finished is not waiting, whatever the state says - unchanged by this row.
  assert.deepEqual(lane.awaitingCollisions({ collisions: [VIEW({ waiting: true, stoodByTask: [{ tree: "coll-a", state: "done" }] })] }), []);
});

// ---- 2. the surfaces are wired --------------------------------------------------------------------------------

const app = read("public/app.js");
// The painters and the two presses moved out of app.js at cut 10 of row 1361; what stayed there is the four
// press registrations and the three prose constants, so a slice of a declaration is a slice of the module.
const badges = read("public/board/header-badges.js");
const rowsSrc = `${read("public/board/project-row.js")}\n${read("public/board/row-order.js")}\n${read("public/render-projects.js")}`;
const scaffold = read("public/board-scaffold.js");
const html = read("public/index.html");
const settings = read("public/settings.js");
const css = readStyleSheets();

test("the header draws the count and the bulk press, and the page loads the lane's arithmetic", () => {
  assert.match(html, /id="btn-review"/);
  assert.match(html, /id="review-badge"/);
  assert.match(html, /id="btn-review-all"/);
  assert.match(html, /<script src="\/core\/review-lane\.js"><\/script>/);
  const paint = sliceBetween(badges, "function paintReviewChip()", "function paintReviewTable()");
  assert.match(paint, /wtReviewLane\.count\(state\.rows\.values\(\)\)/, "the count is over the rows, not the store");
  assert.match(paint, /badge\.hidden = n === 0/, "zero is the quiet state");
  assert.match(paint, /all\.hidden = !headerButtonOn\("btn-review-all"\) \|\| !\(on && n > 0\)/, "the bulk press is offered only where it can act and only while its switch is on");
  assert.match(paint, /btn\.hidden = !headerButtonOn\("btn-review"\)/, "the Review button itself follows its General switch");
});

test("the Review control is the header's ONE count of these rows, and its copy says so", () => {
  // The button's own title: it counts, it filters, and it does not promise a key that no longer exists.
  const tag = html.match(/<button id="btn-review"[^>]*>/)[0];
  assert.match(tag, /whose result you have not checked yet/, "the title says what it counts");
  assert.match(tag, /filter the table to exactly those rows/, "the title says what the press does");
  assert.doesNotMatch(tag, /Press H|press H|H steps/, "the H rotation is gone and no title may promise it");
  assert.doesNotMatch(tag, /Human/, "and it does not point at a control that no longer exists");
  // Nothing else in the page carries a count of the same rows.
  assert.equal((html.match(/id="review-badge"/g) || []).length, 1, "one review count on the page");
  assert.doesNotMatch(app, /paintHumanButton|humanQuestions|humanStep|reviewRotationRows/, "the rotation's code is gone");
});

test("the count filters the table, and the filter overrides the chart's hold and focus mode", () => {
  const hides = sliceBetween(app, "function tableHidesRow(row)", "// Is this row DRAWN open?");
  assert.match(hides, /if \(reviewModeOn\(\)\) return !wtReviewLane\.awaiting\(row\);/);
  assert.match(hides, /return rowTopHidden\(row\) \|\| focusHidesRow\(row\);/);
  // Both row builders ask the one answer: an incremental paint and a full rebuild cannot disagree. Since queue row
  // 1342 the incremental paint asks it beside the viewport window's own answer, and either one is a reason not to
  // build the row - so the two are read together and neither can be dropped without this test saying so.
  assert.match(rowsSrc, /const windowHides = typeof rowWindowHides === "function" && rowWindowHides\(project, key\);/);
  assert.match(rowsSrc, /if \(tableHidesRow\(row\) \|\| windowHides\) \{/);
  assert.match(rowsSrc, /const laneOrder = reviewModeOn\(\)/);
  assert.match(rowsSrc, /\.filter\(\(r\) => r\.project === name && typeof wtReviewLane !== "undefined" && wtReviewLane && wtReviewLane\.awaiting\(r\)\)/);
  // And a lane project is drawn open, so a folded project cannot hide a row the count promised.
  assert.match(app, /projectDrawsOpen\(name\)[\s\S]{0,200}reviewModeOn\(\) && projectHasReviewRow\(name\)/);
});

test("the row carries an amber mark and a Reviewed press, distinct from the lock and the other marks", () => {
  const mark = sliceBetween(rowsSrc, "function reviewRowMarkHtml(row)", "// ---- end reviewed chip");
  assert.match(mark, /class="review-mark"/, "its own class, not the lock's and not the collision diamond's");
  assert.match(mark, /data-review-done=/, "the press lives on the row");
  assert.match(mark, /\\u25a3/, "an amber filled square - not the padlock and not the collision diamond");
  assert.doesNotMatch(mark, /1F512|25c6|25c7/, "it does not borrow either other marker's glyph");
  // It is drawn after the row's one collision diamond in the name line, so the two never overwrite one another. The
  // turnover mark used to be the first of the three and is gone (row 1172): the blue name says that fact now.
  const name = sliceBetween(rowsSrc, 'name: `<td class="name"', "// Same rule for the branch");
  const at = (needle) => name.indexOf(needle);
  assert.equal(at("turnoverRowMarkHtml(row)"), -1, "no turnover mark is drawn in the name line any more");
  assert.ok(at("collisionDiamondHtml(row, delKey)") > 0, "the collision diamond is in the name line");
  assert.ok(at("reviewRowMarkHtml(row)") > at("collisionDiamondHtml(row, delKey)"), "and the amber mark follows the diamond");
  // The row's own <tr> says it too, at rest, without a tooltip being opened - and only while the chip's own switch
  // is on (Settings > Board > Chart columns, "Reviewed"): a switched-off chip leaves no amber edge behind.
  assert.match(rowsSrc, /const reviewOn = reviewChipShown\(\);/);
  assert.match(rowsSrc, /reviewOn && !container && !group && typeof wtReviewLane !== "undefined" && wtReviewLane\.awaiting\(row\) \? " has-review" : ""/);
  assert.match(css, /tr\.row\.has-review \{/);
});

test("with its switch off the chip is not rendered at all, and with it on the press is unchanged", () => {
  // The region is run on its own, with the one predicate it asks about stubbed: this is the chart's paint, not a
  // browser, so "not rendered" means the string a row is built from carries no element - not a class that hides one.
  const region = sliceBetween(rowsSrc, "// ---- reviewed chip", "// ---- end reviewed chip");
  const build = (shown) =>
    new Function("esc", "keyOf", "wtReviewLane", "chartChipShown", `${region}; return { reviewRowMarkHtml, reviewChipShown };`)(
      (s) => String(s),
      (p, w) => `${p}::${w}`,
      { awaiting: () => true, markerTitle: () => "a result to review" },
      () => shown,
    );
  const row = { project: "proj", path: "p/tree", review: { summary: "a result", reviewedAt: null } };
  assert.equal(build(false).reviewChipShown(), false);
  assert.equal(build(false).reviewRowMarkHtml(row), "", "off emits nothing: no span, no button, no placeholder");
  // On is exactly what the row draws today: the mark, its sentence, and the one press that clears it.
  const on = build(true).reviewRowMarkHtml(row);
  assert.match(on, /class="review-mark"/);
  assert.match(on, /data-review-done="proj::p\/tree"/);
  assert.match(on, /✓ Reviewed/);
  // A row with nothing to review is empty either way - the switch only decides which of the two reasons applies.
  assert.equal(build(true).reviewRowMarkHtml({ project: "p", path: "w", review: { reviewedAt: "x" } }), "");
  assert.equal(build(true).reviewRowMarkHtml({ project: "p", path: "w" }), "");
});

test("the result card is drawn by the panel from the stored delivery: anchor through open-file, chips beneath", () => {
  const card = sliceBetween(scaffold, "function reviewBlockHtml(row, key)", "// ---- THE SAME TWO CARDS AS ONE-LINE CHIPS");
  // A REAL anchor through the existing route, with the TREE as its base: a report path is relative to the worktree.
  assert.match(card, /fileAnchor\(rec\.report, \{/);
  assert.match(card, /base: row\.path/);
  assert.match(card, /class="review-chips"/);
  assert.match(card, /class="review-chip"/);
  // No report and no steps still draw a card that says so, rather than a blank space.
  assert.match(card, /no report path - the summary above is the whole of what this run left/);
  assert.match(card, /no next steps were named/);
  // It is drawn from the row's stored record - not by the run and not on a timer - as the body of the result CHIP's
  // popup. The card left the row's detail (it was a paragraph of height under a row the reader had already opened),
  // and `rowChipInner` is the one place that says which card a chip stands for.
  const popup = sliceBetween(scaffold, "function rowChipInner(kind, row, key)", "// What the popup draws");
  assert.match(popup, /reviewBlockHtml\(row, key\)/);
  // The chip itself rides the row's name line: public/board/project-row.js is where that is asserted.
  assert.ok(!scaffold.includes("${reviewBlockHtml(row, key)}"), "the card no longer costs the row a paragraph");
});

test("a press paints from the answer as well as from the snapshot, and a refused press stays pressable", () => {
  const press = sliceBetween(badges, "async function reviewPress(", "async function collisionPress(");
  assert.match(press, /apiFetch\("\/api\/review"/);
  assert.match(press, /placeRow\(project, \{ \.\.\.d\.row/);
  // The press re-arms itself on a refusal; the row is still awaiting, and the answer may have been a store error.
  const click = app.slice(app.indexOf('const done = e.target.closest("[data-review-done]")'));
  assert.match(click.slice(0, 900), /if \(!ok && done\.isConnected\) done\.disabled = false;/);
  assert.match(app, /await reviewPress\(\{ op: "review-all" \}\)/);
  assert.match(app, /reviewPress\(\{ op: "reviewed", path, project, key \}\)/);
  // A snapshot repaints the count too, so a delivery in another tab reaches this one without a press.
  assert.match(settings, /if \(typeof reviewModeOn === "function" && reviewModeOn\(\)\) paintReviewTable\(\);/);
});
