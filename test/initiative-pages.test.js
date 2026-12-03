// THE INITIATIVES LIST'S PAGES (row 888): ten cards a page, over the list the pane is DRAWING.
//
// The facts pinned here are the ones a rewrite could quietly lose:
//
//   1. THE PAGE SIZE IS TEN, and the arithmetic is the module's one rule: the page count, the clamped page, the page a
//      zero-based index falls on, the inclusive range and the slice. An empty list still has one page; a page past the
//      end is pulled back rather than drawn; the last range cannot overrun the list.
//   2. THE PAGER COUNTS THE FILTERED SET. A search or a tag filter narrows the list BEFORE the pages are counted, so
//      24 cards filtered to 12 are two pages, not three, and the second page draws the two the first did not. The
//      pane hands the module `shown` (activeShown or archivedShown), never the store's `list`.
//   3. PREV AND NEXT are the control, both ends stay drawn and disabled at the ends rather than vanishing.
//   4. A REORDER FOLLOWS THE CARD. The move still names the whole active list's 1-based place (row 887 is untouched);
//      the PAGE is the filtered index of the card that landed, so a ctrl move to the top lands on page one and a move
//      off the page's end takes the pane with it and says so in the card's note.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/initiative-pages.js");
await import("../public/core/link-search.js");
const pages = globalThis.wtInitiativePages;
const search = globalThis.wtLinkSearch;
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The pager, cut from the painter so the test runs the code the tab runs.
const pagerSrc = sliceBetween(assistant, "function initPagerHtml(", "\n  // ---- the board's tags");
const initPagerHtml = new Function("esc", "wtInitiativePages", `${pagerSrc}; return initPagerHtml;`)(esc, pages);

const list = (n) => Array.from({ length: n }, (_, i) => ({ id: `init_${i + 1}`, title: `Initiative ${i + 1}` }));

test("ten a page: the count, the clamp, the index's page and the range", () => {
  assert.equal(pages.PAGE_SIZE, 10);
  // The count. An empty list still has the one page the empty block is drawn on.
  assert.equal(pages.pageCount(0), 1);
  assert.equal(pages.pageCount(1), 1);
  assert.equal(pages.pageCount(10), 1);
  assert.equal(pages.pageCount(11), 2);
  assert.equal(pages.pageCount(20), 2);
  assert.equal(pages.pageCount(21), 3);
  assert.equal(pages.pageCount(24), 3);
  // The clamp: a page the list no longer has is pulled back to its last, never drawn past the end.
  assert.equal(pages.clampPage(0, 24), 1);
  assert.equal(pages.clampPage(-3, 24), 1);
  assert.equal(pages.clampPage(2, 24), 2);
  assert.equal(pages.clampPage(9, 24), 3);
  assert.equal(pages.clampPage(9, 0), 1);
  // The index's page: zero-based, and -1 (an id the filtered list does not hold) is page one.
  assert.equal(pages.pageOf(-1), 1);
  assert.equal(pages.pageOf(0), 1);
  assert.equal(pages.pageOf(9), 1);
  assert.equal(pages.pageOf(10), 2);
  assert.equal(pages.pageOf(23), 3);
  // The range, both ends inclusive, and 0-0 for an empty list rather than 1-0.
  assert.deepEqual(pages.pageRange(1, 24), { from: 1, to: 10 });
  assert.deepEqual(pages.pageRange(2, 24), { from: 11, to: 20 });
  assert.deepEqual(pages.pageRange(3, 24), { from: 21, to: 24 });
  assert.deepEqual(pages.pageRange(9, 24), { from: 21, to: 24 }, "a page past the end reads the last page");
  assert.deepEqual(pages.pageRange(1, 0), { from: 0, to: 0 });
  // The slice: the list's own order, and the last page is short rather than padded.
  assert.deepEqual(pages.pageSlice(list(24), 1).map((x) => x.id).slice(0, 2), ["init_1", "init_2"]);
  assert.equal(pages.pageSlice(list(24), 1).length, 10);
  assert.equal(pages.pageSlice(list(24), 2).length, 10);
  assert.deepEqual(pages.pageSlice(list(24), 3).map((x) => x.id), ["init_21", "init_22", "init_23", "init_24"]);
  assert.deepEqual(pages.pageSlice([], 1), []);
  assert.deepEqual(pages.pageSlice(null, 1), [], "a document with no list draws no cards");
});

test("a filter pages its own results, not the whole list", () => {
  // 24 cards, only 12 of them carry the word: under the Links tab's own matcher, the filtered set is two pages.
  const all = list(24).map((row, i) => ({ ...row, title: i < 12 ? `SSO migration ${i + 1}` : `Kafka cleanup ${i + 1}` }));
  const filtered = search.filterRows(all, "sso", ["title", "description", "tags"]);
  assert.equal(filtered.length, 12);
  assert.equal(pages.pageCount(all.length), 3, "the store alone would say three pages");
  assert.equal(pages.pageCount(filtered.length), 2, "the filtered set says two");
  assert.deepEqual(pages.pageRange(2, filtered.length), { from: 11, to: 12 });
  assert.deepEqual(pages.pageSlice(filtered, 2).map((x) => x.id), ["init_11", "init_12"]);
  // A card's page under the filter is its FILTERED index: the 11th SSO card is on page 2 even though it is the 11th
  // card of the filtered set and the 11th card of the store happens to agree here; the 21st store card is not on it.
  assert.equal(pages.pageOf(10), 2);
  assert.equal(pages.pageOf(20), 3, "an index in the unfiltered list is not the answer the pane asks for");
  // THE PANE HANDS THE MODULE THE NARROWED LIST. These are the wiring facts a later repaint could quietly lose.
  assert.ok(assistant.includes("const { list, archivedAll, tagFiltering, findNarrowed, activeShown, activePlaces, archivedShown } = initShownOf();"));
  assert.ok(assistant.includes("const shown = showingArchived ? archivedShown : activeShown;"));
  assert.ok(assistant.includes("wtInitiativePages.pageSlice(shown, initPage)"));
  assert.ok(assistant.includes("initPagerHtml({ page: initPage, total: shown.length })"));
  assert.ok(!assistant.includes("pageSlice(list,"), "the store's whole list is never the thing paged");
  // The one composition the paint and the reorder share: the search composes WITH the tag filter (row 890), it does
  // not replace it, and the archived list takes the same tag filter through its own search.
  const shownOf = sliceBetween(assistant, "function initShownOf(", "  // THE PAGER");
  assert.match(shownOf, /list\.filter\(tagMatch\)\.filter\(findMatch\)/);
  assert.match(shownOf, /initArchivedMatches\(init, initSearch\) && tagMatch\(init\)/);
  assert.match(shownOf, /const activePlaces = new Map\(list\.map\(\(init, at\) => \[init, at\]\)\)/);
});

test("the pager says the page and the range, and both ends are drawn and disabled", () => {
  assert.equal(initPagerHtml({ page: 1, total: 9 }), "", "a list that fits one page draws no pager");
  const first = initPagerHtml({ page: 1, total: 24 });
  assert.ok(first.includes("data-init-pager"));
  assert.ok(first.includes("Page 1 of 3"));
  assert.ok(first.includes("1-10 of 24"));
  assert.ok(first.includes('data-init-page="prev" disabled'), "Prev is drawn and disabled on the first page");
  assert.ok(first.includes('data-init-page="next"'), "Next is drawn on the first page");
  assert.ok(!first.includes('data-init-page="next" disabled'));
  const middle = initPagerHtml({ page: 2, total: 24 });
  assert.ok(middle.includes("Page 2 of 3"));
  assert.ok(middle.includes("11-20 of 24"));
  assert.ok(!middle.includes("disabled"), "neither end is disabled in the middle");
  const last = initPagerHtml({ page: 3, total: 24 });
  assert.ok(last.includes("Page 3 of 3"));
  assert.ok(last.includes("21-24 of 24"));
  assert.ok(last.includes('data-init-page="prev"'));
  assert.ok(last.includes('data-init-page="next" disabled'), "Next is drawn and disabled on the last page");
  // A page past the end reads the last page, and the pager names the set it pages, not the store.
  assert.ok(initPagerHtml({ page: 99, total: 24 }).includes("Page 3 of 3"));
  assert.ok(first.includes("it pages the list the search and the tag filter are showing"));
});

test("the pane wires one page state, resets it on every narrowing and follows a move", () => {
  // The press is one page over the view's own list and clamps a racing poll.
  const press = sliceBetween(assistant, 'closest("[data-init-page]")', "const viewBtn =");
  assert.match(press, /initShownOf\(\)/);
  assert.match(press, /initView === "archived" \? shownNow\.archivedShown : shownNow\.activeShown/);
  assert.match(press, /wtInitiativePages\.clampPage\(initPage \+ step, total\)/);
  assert.match(press, /initPageJump = true/);
  // Every narrowing starts a new list at page one: the two searches, the tag toggle, the tag mode, Clear and the
  // active/archived switch. The page press itself is NOT a reset; it is a step.
  const findInput = sliceBetween(assistant, 'closest("[data-init-find]")', "// THE ARCHIVED SEARCH");
  assert.match(findInput, /initQuery = String\(find\.value \?\? ""\);\s*\n\s*initPage = 1;/);
  const archivedInput = sliceBetween(assistant, 'closest("[data-init-search]")', "if (readWaveField");
  assert.match(archivedInput, /initSearch = String\(search\.value \?\? ""\);\s*\n\s*initPage = 1;/);
  const tagToggle = sliceBetween(assistant, 'const tagToggle = nearTag("[data-init-tagtoggle]");', "const tagModeBtn");
  assert.match(tagToggle, /initTagToggle\(String\(tagToggle\.dataset\.initTagtoggle \|\| ""\)\);\s*\n\s*initPage = 1;/);
  const tagMode = sliceBetween(assistant, 'const tagModeBtn = nearTag("[data-init-tagmode]");', "const tagClear");
  assert.match(tagMode, /initTagMode = [^;]+;\s*\n\s*initPage = 1;/);
  const tagClear = sliceBetween(assistant, 'const tagClear = nearTag("[data-init-tagclear]");', "const tagMgr");
  assert.match(tagClear, /initPage = 1;/);
  const viewSwitch = sliceBetween(assistant, "if (viewBtn) {", "// THE SEARCH'S x");
  assert.match(viewSwitch, /initView = [^;]+;\s*\n\s*initPage = 1;/);
  // A move lands the page on the FILTERED index of the card it moved, and its note says where that is.
  const reorder = sliceBetween(assistant, "async function initReorder(", "// ARCHIVE, AND THE REFUSAL");
  assert.match(reorder, /const view = initShownOf\(\);/);
  assert.match(reorder, /view\.activeShown\.findIndex\(\(row\) => row\.id === id\)/);
  assert.match(reorder, /wtInitiativePages\.pageOf\(landed\)/);
  assert.match(reorder, /initPageJump = onPage !== wasPage/);
  assert.match(reorder, /no page of this view draws it/);
  // The paint clamps every pass, so a poll that shrinks the list cannot leave the pane on a page that is gone.
  const paint = sliceBetween(assistant, "const shown = showingArchived", "const storeLine");
  assert.match(paint, /initPage = wtInitiativePages\.clampPage\(initPage, shown\.length\)/);
  assert.match(paint, /const pageItems = wtInitiativePages\.pageSlice\(shown, initPage\)/);
  // The shell draws the pager directly above the cards, archived or active.
  assert.ok(assistant.indexOf("${pagerHtml}") < assistant.indexOf("pageItems.map((init, at) => initCardHtml"));
});
