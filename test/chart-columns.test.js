// Choosing which of the worktree chart's columns are drawn.
//
// Five facts, each driven rather than read off the source:
//
//   1. the server's normaliser keeps only the ids the panel knows, in canonical order, and never hides every column —
//      an empty table has no row to bring the columns back from;
//   2. the page's column list and the server's are the SAME list, in the same order. A typo on either side hides
//      nothing and reports success, which is indistinguishable from a switch that does not work;
//   3. the header and the column-spanning rows are built from the shown set, so hiding a column leaves a table whose
//      header and every row still agree (colspan 12 → 9, not a bare strip of panel at the right edge);
//   4. the OWNER column is the one the page decides for itself: it hides while every row is on Assistant #1 and no
//      second assistant exists — a column of identical tags — and comes back on its own for a reassigned tree or a
//      second assistant, without the reader moving a switch. `DEFAULT_HIDDEN_COLUMNS` is empty because of it: a
//      default that hid the column would hide the one thing that makes it useful;
//   5. POST /api/settings/columns writes the panel's own config.json, the answer carries the stored list back, and the
//      choice survives a restart of the process that never saw the browser;
//   6. the WRITE survives a panel slow enough to miss its deadline: the switches and the counter hold the list the
//      reader asked for while the request is retried with backoff for at least a minute, the server's answer is what
//      the page and the file then agree on, and only a real, final failure puts the switch back with the reason.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";

import { CHART_CHIP_IDS, CHART_COLUMN_IDS, CHART_TOGGLE_IDS, DEFAULT_HIDDEN_COLUMNS, REQUIRED_COLUMN_ID, chartColumnsFrom, shownChartColumns } from "../lib/chart-columns.js";
import { boot, post, sliceRegion, stopBootedPanels } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
// The chart's own code moved out of public/app.js into public/charts.js in step 3 of
// docs/reports/module-map-2026-11-07.html's order of work. The column region is read from the file that carries it
// now; `src` stays public/app.js for the colspan pins at the bottom, because the rows that span the table are still
// built there.
const charts = readFileSync(new URL("../public/charts.js", import.meta.url), "utf8");
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The page's own region, run with a stub `state`: the same function the browser calls, with no board under it. The
// owner column is decided from `state.rows` and `state.assistant.assistants`, so both are part of the stub.
const region = sliceRegion(charts, "chart columns");
const page = (settings = {}, extra = {}) =>
  new Function("state", "esc", `${region}; return { CHART_COLUMNS, CHART_CHIPS, chartChipShown, shownColumns, wtColspan, chartHeaderHtml, ownerMatters };`)(
    { settings, rows: new Map(), assistant: null, ...extra },
    esc,
  );

// ---- the switch row and its write, driven with no browser -----------------------------------------
// `saveChartColumns` lives in its own marked region; here it runs against a fake switch row, a fake clock and a
// `send` the test owns, which is how a 60 s retry budget is exercised in milliseconds.
const switchesSrc = sliceRegion(charts, "chart column switches");

function switchRow({ stored = [], on = {}, fresh = false } = {}) {
  // One box per SWITCH - every column and then the chips - because that is what the page builds: the chip is one
  // more entry in this row, not a second control.
  const boxes = [...CHART_COLUMNS_STUB(), ...CHART_CHIPS_STUB()].map((c) => ({
    dataset: { chartCol: c.id },
    checked: !stored.includes(c.id),
  }));
  const holder = {
    // `fresh` is a row that has never been painted: the page builds its labels then, and the test can read the markup
    // it builds instead of the boxes it would have ticked.
    childElementCount: fresh ? 0 : boxes.length,
    innerHTML: "",
    querySelectorAll: (sel) => (sel === "[data-chart-col]" && !fresh ? boxes : []),
  };
  const count = { textContent: "" };
  const preview = { textContent: "", classes: new Set(), classList: { toggle: (c, on2) => (on2 ? preview.classes.add(c) : preview.classes.delete(c)) } };
  const nodes = { "chart-cols": holder, "chart-cols-count": count, "chart-cols-preview": preview };
  const state = { settings: { hiddenColumns: stored.slice() }, rows: new Map(), assistant: null, ...on };
  const api = new Function(
    "state", "$", "esc", "apiFetch", "renderAll", "showBanner", "CHART_COLUMNS", "CHART_CHIPS", "chartToggleIds", "OWNER_COLUMN_ID", "ownerMatters",
    `${switchesSrc}; return { chartColumnsStored, chartColumnsPending, chartColumnsSentence, paintChartColumns, saveChartColumns, writeChartColumns, postChartColumns, chartToggleIds, COLUMN_WRITE_TIMEOUT_MS, COLUMN_WRITE_BUDGET_MS, COLUMN_WRITE_WAITS_MS };`,
  )(
    state,
    (id) => nodes[id] || null,
    esc,
    async () => {
      throw new Error("no apiFetch in this stub");
    },
    () => {},
    () => {},
    CHART_COLUMNS_STUB(),
    CHART_CHIPS_STUB(),
    CHART_TOGGLE_STUB(),
    "assistant",
    () => false,
  );
  return {
    api,
    state,
    boxes,
    count,
    preview,
    holder,
    box: (id) => boxes.find((b) => b.dataset.chartCol === id),
    checkedIds: () => boxes.filter((b) => b.checked).map((b) => b.dataset.chartCol),
    hiddenIds: () => boxes.filter((b) => !b.checked).map((b) => b.dataset.chartCol),
  };
}

// The page's column list, read once from the region under test so the stub cannot drift from the page.
let COLUMNS_CACHE = null;
const CHART_COLUMNS_STUB = () => (COLUMNS_CACHE ||= page().CHART_COLUMNS);
// The page's CHIP list, and the one list of every switch (columns, then chips) - read from the same region, for the
// same reason: the test must not keep its own copy of what the reader is offered.
let CHIPS_CACHE = null;
let TOGGLES_CACHE = null;
const CHART_CHIPS_STUB = () => (CHIPS_CACHE ||= page().CHART_CHIPS);
// The one list of every switch, columns then chips - spelled with the same spread the page's `chartToggleIds` uses,
// because that function lives in the switches region (there is exactly one definition; see the test below).
const CHART_TOGGLE_STUB = () => (TOGGLES_CACHE ||= [...CHART_COLUMNS_STUB().map((c) => c.id), ...CHART_CHIPS_STUB().map((c) => c.id)]);
// A board with one assistant and every tree on it: the owner column has nothing to say.
const idle = () => ({ rows: new Map([["a::C:/x", { assistant: { id: "assistant-1", name: "Assistant #1", label: "Manager 1" } }]]), assistant: { assistants: [{ id: "assistant-1" }] } });
// The same board after the reader cut a second assistant: the column has something to say on every row.
const second = () => ({ rows: new Map(), assistant: { assistants: [{ id: "assistant-1" }, { id: "assistant-2" }] } });
// A tree moved to the second assistant: the column has something to say on THAT row.
const reassigned = () => ({
  rows: new Map([["a::C:/x", { assistant: { id: "assistant-2", name: "Assistant #2", label: "Manager 2" } }]]),
  assistant: { assistants: [{ id: "assistant-1" }] },
});

test("the server keeps only the ids it knows, in the chart's own order", () => {
  assert.deepEqual(chartColumnsFrom(["cherry", "tip"]), ["tip", "cherry"]);
  assert.deepEqual(chartColumnsFrom(["CHERRY", " tip ", "cherry"]), ["tip", "cherry"]);
  // A hand-edited config (or a page from a later build) naming something this server cannot draw is dropped rather
  // than stored: the alternative is a config that reads as "hide the branch column" and hides nothing.
  assert.deepEqual(chartColumnsFrom(["nope", 7, null, "pr"]), ["pr"]);
  assert.deepEqual(chartColumnsFrom("tip"), []);
  assert.deepEqual(chartColumnsFrom(undefined), []);
});

test("hiding every column keeps the actions cell, so the chart is never empty", () => {
  const all = chartColumnsFrom(CHART_COLUMN_IDS);
  assert.deepEqual(all, CHART_COLUMN_IDS.filter((id) => id !== REQUIRED_COLUMN_ID));
  assert.deepEqual(shownChartColumns(CHART_COLUMN_IDS), [REQUIRED_COLUMN_ID]);
});

test("the page's columns are the server's columns, in the same order", () => {
  const { CHART_COLUMNS } = page();
  assert.deepEqual(
    CHART_COLUMNS.map((c) => c.id),
    CHART_COLUMN_IDS,
  );
  // A switch with no label is unreadable in Settings, and an empty one is the actions column whose header is blank
  // in the table on purpose.
  for (const c of CHART_COLUMNS) assert.equal(typeof c.label, "string", `${c.id} carries a label`);
});

test("the reviewed chip is one more entry in the same switch list, after every column, and never a column", () => {
  const { CHART_COLUMNS, CHART_CHIPS, chartChipShown } = page();
  // The switch list is defined ONCE, in the region the switches are built from, so there is no second copy to drift.
  const toggles = switchRow().api.chartToggleIds;
  // One chip today: the amber ▣ the reader asked to be able to switch off where the columns are switched.
  assert.deepEqual(CHART_CHIPS.map((c) => c.id), CHART_CHIP_IDS);
  assert.deepEqual(CHART_CHIP_IDS, ["reviewed"]);
  // The list the page draws and the list the server normalises to are the SAME list, in the same order: columns
  // first, then the chip - which is what puts the chip's box last in the control the columns live in.
  assert.deepEqual(toggles(), CHART_TOGGLE_IDS);
  assert.equal(toggles().at(-1), "reviewed");
  // A chip has no header and no cell of its own, so the table's arithmetic cannot see it: it is a mark inside the
  // name line, and `CHART_COLUMNS` is what a <th>, a colspan and a width are counted from.
  assert.equal(CHART_COLUMNS.some((c) => c.id === "reviewed"), false);
  // One reader answers both the switch and the row: on unless the stored list names it.
  assert.equal(chartChipShown("reviewed"), true);
  assert.equal(page({ hiddenColumns: ["reviewed"] }).chartChipShown("reviewed"), false);
  assert.equal(page({ hiddenColumns: ["reviewed"] }).chartChipShown("nonsense"), true, "an id it does not know is not the chip");
  // Same label styling, and an explanation of its own: the switch has to say what it turns off.
  assert.equal(typeof CHART_CHIPS[0].label, "string");
  assert.ok(CHART_CHIPS[0].title.length > 40);
});

test("the second review chip is a column of its own, and its switch takes the whole cell back", () => {
  const { CHART_COLUMNS, CHART_CHIPS, chartChipShown, shownColumns, chartHeaderHtml, wtColspan } = page();
  // A REAL column - a header, a cell and a width - immediately after the name, because that is where the row's result
  // chip is drawn (public/render-projects.js `reviewedExtra`). Two review chips in the name line crowded the name out:
  // the amber mark keeps the name line, the result chip gets this cell.
  const at = CHART_COLUMNS.findIndex((c) => c.id === "reviewedExtra");
  assert.equal(at, CHART_COLUMNS.findIndex((c) => c.id === "name") + 1, "immediately after the name");
  assert.equal(CHART_COLUMNS[at].label, "Reviewed (extra)");
  assert.ok(CHART_COLUMNS[at].title.length > 40, "the switch says what it turns off");
  // It is NOT one of the chip toggles: the amber chip keeps that list to itself, and the server's column list has it.
  assert.equal(CHART_CHIPS.some((c) => c.id === "reviewedExtra"), false);
  assert.deepEqual(chartColumnsFrom(["reviewedExtra"]), ["reviewedExtra"], "the panel knows the id, spelled as the label reads");
  assert.deepEqual(shownChartColumns(["reviewedExtra"]), CHART_COLUMN_IDS.filter((id) => id !== "reviewedExtra"));
  // ON by default: no stored list draws the column, its header and its cell.
  assert.ok(shownColumns().includes(at), "a default the reader has not expressed draws the column");
  assert.match(chartHeaderHtml(), /data-col-id="reviewedExtra"[^>]*>Reviewed \(extra\)<\/th>/);
  // OFF: header and cells are not emitted at all, and the colspan follows them - no empty cell is left where the column
  // was, which is the difference between a column and a chip that rides somebody else's cell.
  const off = page({ hiddenColumns: ["reviewedExtra"] });
  assert.ok(!off.shownColumns().includes(at));
  assert.doesNotMatch(off.chartHeaderHtml(), /data-col-id="reviewedExtra"/);
  assert.equal(off.wtColspan(), shownColumns().length - 1, "one cell fewer everywhere, including the spanning rows");
  // The two review switches are independent: either one off leaves the other on.
  assert.equal(off.chartChipShown("reviewed"), true, "the amber chip is not the extra column's switch");
  const chipOff = page({ hiddenColumns: ["reviewed"] });
  assert.ok(chipOff.shownColumns().includes(at), "the amber chip's switch does not take the result cell");
  assert.match(chipOff.chartHeaderHtml(), /data-col-id="reviewedExtra"/);
  assert.equal(chipOff.chartChipShown("reviewed"), false);
  // And both at once: two ids in one list, each doing its own half.
  const both = page({ hiddenColumns: ["reviewed", "reviewedExtra"] });
  assert.ok(!both.shownColumns().includes(at));
  assert.equal(both.chartChipShown("reviewed"), false);

  // The box is built into the columns' own holder, with the columns' own checkbox - its label is what the reader sees.
  const dom = switchRow({ fresh: true });
  dom.api.paintChartColumns();
  assert.match(dom.holder.innerHTML, /<input type="checkbox" data-chart-col="reviewedExtra"> Reviewed \(extra\)/);
  assert.ok(!/data-chart-chip="reviewedExtra"/.test(dom.holder.innerHTML), "a column entry, not a chip entry");
});

test("the chip's box is built into the columns' own holder, with the columns' own checkbox", () => {
  const dom = switchRow({ fresh: true });
  dom.api.paintChartColumns();
  const markup = dom.holder.innerHTML;
  const reviewedAt = markup.indexOf('data-chart-col="reviewed"');
  assert.ok(reviewedAt > 0, "the chip has a box in the column control");
  assert.ok(reviewedAt > markup.lastIndexOf('data-chart-col="actions"'), "and it comes after every column");
  assert.match(markup, /data-chart-chip="reviewed"/, "the entry says it is a chip, for the test hook");
  assert.match(markup, /<input type="checkbox" data-chart-col="reviewed"> Reviewed/, "same tick, same label as a column");
  // No second menu: every switch on the page is a box in this one holder.
  assert.equal((markup.match(/<input type="checkbox"/g) || []).length, CHART_TOGGLE_IDS.length);
  assert.equal((markup.match(/<label/g) || []).length, CHART_TOGGLE_IDS.length);
});

test("nothing hidden draws every header the column can speak for — and the owner column is silent on an idle board", () => {
  const { chartHeaderHtml, shownColumns, wtColspan } = page({}, idle());
  assert.equal(shownColumns().length, CHART_COLUMN_IDS.length - 1, "one fewer than the chart has: the owner column hides itself");
  assert.equal(wtColspan(), CHART_COLUMN_IDS.length - 1);
  assert.doesNotMatch(chartHeaderHtml(), /data-col-id="assistant"/);
  const html = chartHeaderHtml();
  for (const id of CHART_COLUMN_IDS.filter((x) => x !== "assistant")) assert.match(html, new RegExp(`data-col-id="${id}"`));
  // The ahead column's header reads REMOTE (queue row 1206): the counts are against the branch's own copy on the
  // remote, and the old "Ahead / Behind" name must not come back through the rebuilt header.
  assert.match(html, /<th data-col-id="ahead"[^>]*>Remote<\/th>/);
  assert.doesNotMatch(html, /Ahead \/ Behind/);
  // Life and Next read are two columns now: the age and its chips, the ring and its countdown. Each keeps its own
  // header and its own explanation, and the Life id is unchanged so a stored hiddenColumns entry still lands on it.
  assert.match(html, /<th data-col-id="life"[^>]*>Life<\/th>/);
  assert.match(html, /<th data-col-id="nextread"[^>]*>Next read<\/th>/);
  // The two long explanations stay on their own headers rather than being lost with the hand-written markup.
  assert.match(html, /data-col-id="ahead" title="/);
  assert.match(html, /data-col-id="life" title="[^"]*time since this worktree was last seen alive/);
  assert.match(html, /data-col-id="nextread" title="[^"]*the ring fills up to green/);
  assert.doesNotMatch(html, /Life \/ next read/);
});

test("the owner column comes back on its own for a second assistant, or for one reassigned tree", () => {
  for (const [why, board] of [
    ["a second assistant exists", second()],
    ["a tree was moved to another assistant", reassigned()],
  ]) {
    const { chartHeaderHtml, shownColumns } = page({}, board);
    assert.equal(shownColumns().length, CHART_COLUMN_IDS.length, `every column with ${why}`);
    assert.match(chartHeaderHtml(), /data-col-id="assistant"/, `the header returns with ${why}`);
  }
  // A stored owner that is gone still says something: the cell draws the fallback's owner, and the tooltip why.
  const gone = { rows: new Map([["a::C:/x", { assistant: { id: "assistant-1", stored: "assistant-9" } }]]), assistant: { assistants: [{ id: "assistant-1" }] } };
  assert.equal(page({}, gone).shownColumns().length, CHART_COLUMN_IDS.length, "a stored owner keeps the column up");
});

test("the reader's own switch still wins over the column's self-hide", () => {
  const { shownColumns, chartHeaderHtml } = page({ hiddenColumns: ["assistant"] }, second());
  assert.equal(shownColumns().length, CHART_COLUMN_IDS.length - 1);
  assert.doesNotMatch(chartHeaderHtml(), /data-col-id="assistant"/);
  // …and the reader hiding everything else leaves the owner column alone on the chart — not an empty table, and not
  // the actions cell, which is the survivor only when EVERY column (the owner's included) is hidden.
  const only = page({ hiddenColumns: CHART_COLUMN_IDS.filter((id) => id !== "assistant") }, second());
  assert.deepEqual(only.shownColumns(), [CHART_COLUMN_IDS.indexOf("assistant")]);
  const none = page({ hiddenColumns: [...CHART_COLUMN_IDS] }, second());
  assert.deepEqual(none.shownColumns(), [CHART_COLUMN_IDS.length - 1]);
});

test("a hidden column leaves the header, the colspan and the order consistent", () => {
  // The owner column is drawn here because a second assistant exists (see the tests above); the three named columns
  // are the reader's own hidden list. The expected set is spelled out rather than counted, so a NEW column has to be
  // added here on purpose - a count alone would let one arrive unnoticed in the middle of the row.
  const { chartHeaderHtml, shownColumns, wtColspan } = page({ hiddenColumns: ["tip", "cherry", "life"] }, second());
  const expected = ["name", "reviewedExtra", "branch", "assistant", "initiative", "ahead", "pr", "dirty", "nextread", "kind", "verdict", "actions"];
  assert.equal(wtColspan(), expected.length);
  assert.deepEqual(shownColumns().map((i) => CHART_COLUMN_IDS[i]), expected);
  const html = chartHeaderHtml();
  assert.equal((html.match(/<th /g) || []).length, expected.length);
  assert.doesNotMatch(html, /data-col-id="tip"/);
  assert.doesNotMatch(html, /data-col-id="cherry"/);
  assert.doesNotMatch(html, /data-col-id="life"/);
  // Keeping the id means an entry a reader stored before the split still hides Life — and only Life: the ring's new
  // column is not swept up by it.
  assert.match(html, /data-col-id="nextread"/);
  assert.ok(html.indexOf('data-col-id="branch"') < html.indexOf('data-col-id="ahead"'), "table order survives");
});

test("the Kind column's help names the reader's lift and a pre-lifted child's own letter", () => {
  // The header's title is the reader's one sentence for the mark (public/charts.js), so it has to name the same
  // behaviour the cell draws: a tree the READER lifted reads T, and the tooltip carries the kind it was; a tree the
  // panel's SPAWN pre-lifted keeps its own R or I, because a pre-lift is not the reader's grant.
  const { CHART_COLUMNS } = page();
  const kind = CHART_COLUMNS.find((c) => c.id === "kind");
  assert.ok(kind?.title, "the Kind column carries its help");
  assert.match(kind.title, /T for a turnover tree/, "the container keeps its letter");
  assert.match(kind.title, /R for a research tree/);
  assert.match(kind.title, /I for an implementation tree/);
  assert.match(kind.title, /a tree YOU lifted reads T, because it behaves as a turnover tree/, "the reader's lift is named as behaviour");
  assert.match(kind.title, /A tree the panel's SPAWN pre-lifted keeps its own R or I/, "and a pre-lift keeps its letter");
  assert.match(kind.title, /a panel pre-lift is not the reader's grant/, "with the reason it does not upgrade");
  assert.doesNotMatch(kind.title, /tick/, "no letter with a tick survives in the help");
});

test("a config that hides every column still draws one, and it is the actions cell", () => {
  const { shownColumns, wtColspan, chartHeaderHtml } = page({ hiddenColumns: [...CHART_COLUMN_IDS] }, second());
  assert.deepEqual(shownColumns(), [CHART_COLUMN_IDS.length - 1]);
  assert.equal(wtColspan(), 1);
  assert.match(chartHeaderHtml(), /data-col-id="actions"/);
});

test("every column-spanning row asks for the shown count, never a literal 10", () => {
  // Six rows widen to the whole table: the delete question, the lock refusal, the refresh offer, an expanded
  // worktree's detail, the kind's lift question, and the container's turnover-branch delete question that row 1478
  // added in public/board/worktrees.js (showContainerBranchConfirm). A literal there is what leaves one of them short
  // of the last column.
  //
  // The rows are built in TWO files now: the split that moved the board's scaffolding into public/board-scaffold.js
  // took the detail row and the refresh offer with it, and this pin kept reading public/app.js alone — so it counted
  // 2 of 4 and failed on a page whose four rows were all correct. Read the file that carries each row.
  const board = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");
  // Three of the six are the delete confirm, the lock and the cut dialog, which moved to
  // public/board/worktrees.js in cut 4 of docs/reports/module-separation-2026-11-28.html.
  const trees = readFileSync(new URL("../public/board/worktrees.js", import.meta.url), "utf8");
  const spanning = `${src}\n${board}\n${trees}`;
  assert.equal((spanning.match(/colspan="10"/g) || []).length, 0);
  assert.equal((spanning.match(/colspan="\$\{wtColspan\(\)\}"/g) || []).length, 6);
});

test("POST /api/settings/columns stores the choice in config.json and survives a restart", async (t) => {
  const panel = await boot({ keep: true });
  // A sandbox config carries no `hiddenColumns` key: no preference has ever been expressed, so the panel serves the
  // read-time default — EMPTY, because the owner column hides itself from the rows rather than from a config — and
  // NOTHING was written to the file for it.
  const fresh = await (await fetch(`${panel.base}/api/config`)).json();
  assert.deepEqual(fresh.hiddenColumns, DEFAULT_HIDDEN_COLUMNS);
  assert.deepEqual(DEFAULT_HIDDEN_COLUMNS, [], "no column starts hidden: the owner column hides itself from the rows");
  assert.equal("hiddenColumns" in JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8")), false, "the default is not a written record");

  const first = await post(panel.base, "/api/settings/columns", { body: { hidden: ["cherry", "tip", "nonsense"] } });
  assert.equal(first.status, 200, first.text);
  assert.deepEqual(first.json.hidden, ["tip", "cherry"]);
  assert.deepEqual(first.json.settings.hiddenColumns, ["tip", "cherry"]);

  // What is in FORCE and what was WRITTEN are two different reads: the route answers with the first, and the file on
  // disk is what the next boot believes.
  const cfg = JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8"));
  assert.deepEqual(cfg.hiddenColumns, ["tip", "cherry"]);
  const live = await (await fetch(`${panel.base}/api/config`)).json();
  assert.deepEqual(live.hiddenColumns, ["tip", "cherry"]);
  await panel.stop();

  // A restart with no browser attached: the setting is the panel's, not the tab's.
  const again = await boot({ dir: panel.dir, keep: false, reuseConfig: true });
  t.after(() => again.stop());
  const after = await (await fetch(`${again.base}/api/config`)).json();
  assert.deepEqual(after.hiddenColumns, ["tip", "cherry"]);

  // And "show all" is an empty list, not a missing key.
  const cleared = await post(again.base, "/api/settings/columns", { body: { hidden: [] } });
  assert.equal(cleared.status, 200, cleared.text);
  assert.deepEqual(cleared.json.hidden, []);
  assert.deepEqual(JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8")).hiddenColumns, []);
});

test("POST /api/settings/columns stores the chip beside the columns, and a restart reads it back", async (t) => {
  const panel = await boot({ keep: true });
  const first = await post(panel.base, "/api/settings/columns", { body: { hidden: ["reviewed", "nonsense"] } });
  assert.equal(first.status, 200, first.text);
  assert.deepEqual(first.json.hidden, ["reviewed"], "the chip is an id this panel knows, and nothing else is stored");
  assert.deepEqual(JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8")).hiddenColumns, ["reviewed"]);
  await panel.stop();

  // A restart with no browser attached: the chip's choice is the panel's, like the columns'.
  const again = await boot({ dir: panel.dir, keep: true, reuseConfig: true });
  t.after(() => again.stop());
  assert.deepEqual((await (await fetch(`${again.base}/api/config`)).json()).hiddenColumns, ["reviewed"]);
  // And a chip and a column can be off together without either one being lost.
  const both = await post(again.base, "/api/settings/columns", { body: { hidden: ["reviewed", "tip"] } });
  assert.equal(both.status, 200, both.text);
  assert.deepEqual(both.json.hidden, ["tip", "reviewed"], "the file keeps the chart's order, columns then chips");

  // The SECOND review switch is a column, and it lives in this same list: one id, stored among the columns, read back
  // by whatever process boots next - the reader is never asked to remember which of the two lists a switch went to.
  const extra = await post(again.base, "/api/settings/columns", { body: { hidden: ["reviewedExtra", "reviewed", "nonsense"] } });
  assert.equal(extra.status, 200, extra.text);
  assert.deepEqual(extra.json.hidden, ["reviewedExtra", "reviewed"], "columns first, then the chip");
  assert.deepEqual(JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8")).hiddenColumns, ["reviewedExtra", "reviewed"]);
  await again.stop();
  const third = await boot({ dir: panel.dir, keep: false, reuseConfig: true });
  t.after(() => third.stop());
  assert.deepEqual((await (await fetch(`${third.base}/api/config`)).json()).hiddenColumns, ["reviewedExtra", "reviewed"]);
});

// ---- the write that has to survive a panel slow enough to miss its deadline ----------------------

test("the retry schedule waits at least a minute in growing steps, with the budget to finish", () => {
  const { api } = switchRow();
  const waits = api.COLUMN_WRITE_WAITS_MS;
  const total = waits.reduce((a, b) => a + b, 0);
  assert.equal(waits[0], 0, "the first attempt is immediate");
  assert.ok(total >= 60_000, `the waits add up to ${total}ms, which has to be a minute or more`);
  assert.ok(api.COLUMN_WRITE_BUDGET_MS > total, "the budget has to leave room for the last attempt's own deadline");
  for (let i = 1; i < waits.length; i += 1) assert.ok(waits[i] > 0, `wait ${i} is a real wait`);
  assert.ok(api.COLUMN_WRITE_TIMEOUT_MS < 10_000, "one attempt is shorter than the client deadline this row replaced");
});

test("a write that times out twice still lands, and the switch holds the value while it tries", async () => {
  const dom = switchRow();
  let calls = 0;
  const send = async () => {
    calls += 1;
    if (calls < 3) throw new Error("the panel server did not answer within 8s - it may be restarting; try again");
    return ["life"];
  };
  const saving = dom.api.saveChartColumns(["life"], { send, waits: [0, 0, 0], sleep: async () => {} });
  // The first paint happens synchronously, before any attempt is answered: the switch is the PENDING list already.
  assert.equal(dom.box("life").checked, false, "the Life switch stays where the reader put it");
  assert.equal(dom.count.textContent, `${CHART_COLUMN_IDS.length - 1}/${CHART_COLUMN_IDS.length}`, "and the counter counts the pending value");
  assert.deepEqual(dom.hiddenIds(), ["life"]);
  assert.match(dom.preview.textContent, /the switch keeps the value you set/);
  assert.equal(dom.state.settings.hiddenColumns.length, 0, "the file's list is untouched until the panel answers");

  await saving;
  assert.equal(calls, 3, "two timeouts, then the answer");
  assert.deepEqual(dom.state.settings.hiddenColumns, ["life"], "the answer reconciles the page");
  assert.equal(dom.state.chartColsPending, null, "the pending list is cleared by the answer");
  assert.equal(dom.box("life").checked, false, "and the switch still reads the saved value");
  assert.equal(dom.count.textContent, `${CHART_COLUMN_IDS.length - 1}/${CHART_COLUMN_IDS.length}`);
  assert.doesNotMatch(dom.preview.textContent, /NOT SAVED/);
  assert.match(dom.preview.textContent, new RegExp(`${CHART_COLUMN_IDS.length - 1} of ${CHART_COLUMN_IDS.length} columns on the chart · hidden: life`));
});

test("the server's answer wins over the list the page asked for", async () => {
  const dom = switchRow();
  const send = async () => ["tip"];
  await dom.api.saveChartColumns(["life"], { send, waits: [0], sleep: async () => {} });
  assert.deepEqual(dom.state.settings.hiddenColumns, ["tip"], "the stored list is the server's, not the page's");
  assert.deepEqual(dom.hiddenIds(), ["tip"], "and the boxes follow it");
});

test("a refusal is not retried, and the switch goes back with the panel's own reason", async () => {
  const dom = switchRow();
  let calls = 0;
  const send = async () => {
    calls += 1;
    throw Object.assign(new Error("hidden must be an array of column ids"), { final: true });
  };
  await assert.rejects(
    () => dom.api.writeChartColumns(["life"], { send, waits: [0, 0, 0], sleep: async () => {} }),
    (err) => /did not save it after 1 tries/.test(err.message) && /hidden must be an array of column ids/.test(err.message),
  );
  assert.equal(calls, 1, "a 4xx is the panel answering: another try cannot change it");
  // The row the reader actually sees, driven through the press handler's own entry point.
  await dom.api.saveChartColumns(["life"], { send, waits: [0, 0, 0], sleep: async () => {} });
  assert.equal(dom.state.chartColsPending, null);
  assert.equal(dom.box("life").checked, true, "the switch goes back to what config.json holds");
  assert.equal(dom.preview.classes.has("bad"), true);
  assert.match(dom.preview.textContent, /^NOT SAVED - the panel did not save it after 1 tries over 1s: hidden must be an array of column ids/);
  assert.match(dom.preview.textContent, /config\.json still says: every column is on the chart/);
});

test("a genuine timeout failure is reported and the row stops showing the pending value", async () => {
  const dom = switchRow({ stored: ["tip"] });
  const send = async () => {
    throw new Error("the panel server did not answer within 8s - it may be restarting; try again");
  };
  await assert.rejects(
    () => dom.api.writeChartColumns(["tip", "life"], { send, waits: [0, 0, 0], sleep: async () => {} }),
    /did not save it after 3 tries/,
  );
  await dom.api.saveChartColumns(["tip", "life"], { send, waits: [0, 0, 0], sleep: async () => {} });
  assert.deepEqual(dom.state.settings.hiddenColumns, ["tip"], "the file's list never moved");
  assert.deepEqual(dom.hiddenIds(), ["tip"], "and the row reads back that list");
  assert.equal(dom.count.textContent, `${CHART_COLUMN_IDS.length - 1}/${CHART_COLUMN_IDS.length}`);
  assert.match(dom.preview.textContent, /^NOT SAVED - the panel did not save it after 3 tries/);
});

test("a newer press owns the write: the older retry cannot overwrite it when its answer finally lands", async () => {
  const dom = switchRow();
  let release;
  const slow = () => new Promise((resolve) => { release = () => resolve(["tip"]); });
  const first = dom.api.saveChartColumns(["tip"], { send: slow, waits: [0, 0], sleep: async () => {} });
  const second = dom.api.saveChartColumns(["tip", "life"], { send: async () => ["tip", "life"], waits: [0], sleep: async () => {} });
  await second;
  assert.deepEqual(dom.state.settings.hiddenColumns, ["tip", "life"]);
  release();
  await first;
  assert.deepEqual(dom.state.settings.hiddenColumns, ["tip", "life"], "the older answer is dropped");
  assert.deepEqual(dom.hiddenIds(), ["tip", "life"]);
});

test("switching the chip off writes its own id, keeps every column's state, and reads back after a reload", async () => {
  const dom = switchRow();
  // The reader unticks the LAST box, which is the chip's, and presses nothing else.
  dom.box("reviewed").checked = false;
  await dom.api.saveChartColumns(dom.hiddenIds(), { send: async (want) => want, waits: [0], sleep: async () => {} });
  assert.deepEqual(dom.state.settings.hiddenColumns, ["reviewed"], "the chip's id is what the panel receives and stores");
  assert.equal(dom.box("reviewed").checked, false, "the box follows the stored list");
  // Every column is still on: a chip is not a column, so it never moves a column's own state.
  assert.equal(dom.checkedIds().length, CHART_COLUMN_IDS.length);
  assert.deepEqual(dom.checkedIds(), CHART_COLUMN_IDS);
  // The counter beside the row is a count of COLUMNS, and the sentence says which chip is off instead of counting it.
  assert.equal(dom.count.textContent, `${CHART_COLUMN_IDS.length}/${CHART_COLUMN_IDS.length}`);
  assert.match(dom.preview.textContent, /every column is on the chart/);
  assert.match(dom.preview.textContent, /the reviewed chip is off, so it is not drawn on any row/);
  // A reload is the same reader over the stored list: the chip comes back off, the columns come back on.
  const again = switchRow({ stored: ["reviewed"] });
  assert.equal(again.box("reviewed").checked, false);
  assert.deepEqual(again.checkedIds(), CHART_COLUMN_IDS);
  // And "show all" is the empty list, which turns the chip back on with the columns.
  await again.api.saveChartColumns([], { send: async () => [], waits: [0], sleep: async () => {} });
  assert.deepEqual(again.state.settings.hiddenColumns, []);
  assert.equal(again.box("reviewed").checked, true);
});

test("the one attempt classifies the answer: 2xx reconciles, 4xx is final, 5xx is worth another try", async () => {
  const dom = switchRow();
  const answer = (status, body) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const api = (status, body) =>
    new Function(
      "state", "$", "esc", "apiFetch", "renderAll", "showBanner", "CHART_COLUMNS", "CHART_CHIPS", "chartToggleIds", "OWNER_COLUMN_ID", "ownerMatters",
      `${switchesSrc}; return { postChartColumns };`,
    )(dom.state, () => null, esc, answer(status, body), () => {}, () => {}, CHART_COLUMNS_STUB(), CHART_CHIPS_STUB(), CHART_TOGGLE_STUB(), "assistant", () => false).postChartColumns;

  assert.deepEqual(await api(200, { hidden: ["tip"] })(["life"]), ["tip"], "the stored list comes back");
  await assert.rejects(() => api(400, { error: "hidden must be an array" })(["life"]), (e) => e.final === true && /hidden must be an array/.test(e.message));
  await assert.rejects(() => api(500, { error: "config.json is locked" })(["life"]), (e) => e.final === undefined && /config\.json is locked/.test(e.message));
});
