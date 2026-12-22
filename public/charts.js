// charts.js - the worktree chart's own code, cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js held 22,000 lines and a third of the board's work landed in it, so one file
// was one lane. This is step 3 of the order of work in docs/reports/module-map-2026-11-07.html ("charts.js and
// deliverables.js out of app.js. Self-contained, low risk, and they prove the re-export pattern twice"), moved
// line for line: not one body was rewritten and not one call site was touched. The report's row for this file is
// "the 9 chart* functions" - chartTopLimit, chartTopOrder, chartTopSplit, chartDrawOrder, chartHeaderHtml,
// chartTopStored, chartTopSentence, chartColumnsStored and chartColumnsSentence - and the code each of them heads
// comes with them, because it is the same lane: the top-N collapse and the arrow that offers the rest, the column
// list the header is built from, and the two chart settings rows' readers and painters.
//
// WHAT IS HERE
//
//   the top-N collapse         which rows a chart holds back, and in what order: rowActivityAt, the count
//                              (chartTopLimit, CHART_TOP_DEFAULT), the one order "top" means (chartTopOrder,
//                              chartTopName), the split (chartTopSplit), the drawn order (chartDrawOrder), the
//                              hidden-row tests (rowTopHidden, heldRowCount), and the arrow in the legend that
//                              offers the rest (topToggleTitle, topSlotHtml, paintTopToggle, refreshTopToggle,
//                              toggleShowOld).
//   the chart's columns        CHART_COLUMNS and the floors derived from it (WT_COLS, COL_MIN, COL_GIVE), the
//                              hidden/shown set (hiddenColumnIds, OWNER_COLUMN_ID, ownerMatters, shownColumns),
//                              the colspan (wtColspan) and the header (chartHeaderHtml).
//   the chart's settings rows  the count's reader and sentence (chartTopStored, chartTopSentence), the retired-key
//                              note (legacyAgeNote) and the pair that paints and saves that row (paintTopSetting,
//                              saveTopSetting); the columns' reader and sentence (chartColumnsStored,
//                              chartColumnsSentence) and the pair that paints and saves those switches
//                              (paintChartColumns, saveChartColumns). The listeners those rows bind stay in
//                              public/app.js, with the rest of the page's wiring.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   state                      chartTopLimit, chartDrawOrder, the hidden-row tests, both settings readers and the
//                              two savers read state.settings or state.rows.
//   lifeAtFor                  rowActivityAt folds the row's last life into its activity (this file).
//   applyRowRank               chartDrawOrder asks the board's live ranking for the rows on the chart.
//   saveShowOldProjects,       toggleShowOld writes the reader's choice and repaints the one project it changed,
//   renderProjectRows,         then repaints the arrow it moved.
//   refreshChips
//   projectNode                paintTopToggle and refreshTopToggle find the arrow by its attribute (public/dom.js).
//   esc, $                     the markup and the settings nodes (core/dom-format.js).
//   apiFetch                   the two savers POST the panel's config (core/transport.js).
//   renderAll, showBanner      a save that lands redraws the board and says so.
//   CSS.escape                 the savers' own lookups are by attribute value.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `let` is a binding every other script reads by bare name.
// This file declares, and registers the listeners its own settings rows and its arrow own; nothing in it reads an
// app.js binding while it loads, so sitting before app.js costs nothing and cannot land in a temporal dead zone.
// public/app.js re-exports these names on window.WMApp.charts.

// ---- the top-N collapse: which rows a chart is holding back ------------------------------------
// The newest moment this row's WORK moved: its last commit, its last edited file (the server folds both into
// lastEdit, and keeps lastCommit beside it), the last moment the panel saw it alive, and any event we received
// about one of its agents — an event is a fresh look at the tree, which is why noteEventLife counts it as life too.
function rowActivityAt(row) {
  return Math.max(lifeAtFor(row), Date.parse(row.lastEdit || "") || 0, Date.parse(row.lastCommit || "") || 0);
}

// How many rows a chart draws before the reader opens the rest. 0 (or anything unreadable) means every row is
// drawn — the same reading the server gives the key, so a config.json that says "off" beats a client that thinks
// it read a number.
const CHART_TOP_DEFAULT = 10;
function chartTopLimit() {
  const n = Number(state.settings?.chartTopCount);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : CHART_TOP_DEFAULT;
}

const chartTopName = (row) => String(row?.name || "").trim();

// The ONE order "top" means, and the order the held-back rows are listed in once a chart is opened: last activity,
// newest first, then by name. Deliberately NOT the chart's live ranking (`applyRowRank`): that order is smoothed over
// events and moves as they arrive, so taking the first N of it would draw a different set from one scan to the next.
// This is a total order over the rows as they stand — activity, then name, then path — so the same rows always give
// the same top N whatever order the scan (or a fixture) happened to hand them over in.
function chartTopOrder(rows) {
  // The activity is read ONCE PER ROW, not once per comparison (queue row 1376): a comparator called rowActivityAt on
  // both sides of every comparison, so the same row's date was parsed O(n log n) times - 18.9 ms self in one scroll
  // window, plus 4.1 ms in the comparator itself. The order is identical: the decorate/sort/undecorate only moves
  // when the answer is computed, never which answer wins.
  const keyed = [...rows].map((row) => ({ row, at: rowActivityAt(row) }));
  keyed.sort((a, b) => {
    const byActivity = b.at - a.at;
    if (byActivity) return byActivity;
    const byName = chartTopName(a.row).localeCompare(chartTopName(b.row), undefined, { sensitivity: "base" });
    if (byName) return byName;
    return String(a.row.path || "").localeCompare(String(b.row.path || ""));
  });
  return keyed.map((e) => e.row);
}

// One project's rows, split the way its chart draws them: `top` is the first N of chartTopOrder, `held` the rest in
// that same order, and `all` the whole list. The sort comes BEFORE the slice on purpose — a slice of the array the
// server happened to send is the bug this shape exists to prevent.
//
// A TURNOVER CONTAINER AND ITS SUBTREE ARE NEVER HELD BACK, and they do not spend one of the N slots: the container is
// the shape of its group (its children hang under it, so a held container would leave them floating at the top level),
// and the N is the reader's count of worktrees to look at, not a cap on the chart's structure. `turnoverKeepsRow`
// (public/render-projects.js) is the one answer, asked through `typeof` so a page whose grouping module has not
// parsed yet draws the plain top N instead of throwing.
function chartTopSplit(rows) {
  const all = chartTopOrder(rows);
  const limit = chartTopLimit();
  if (!limit) return { all, top: all, held: [] };
  const keptKeys = typeof turnoverKeptKeys === "function" && all.length ? turnoverKeptKeys(all[0].project) : new Set();
  const kept = keptKeys.size ? all.filter((r) => keptKeys.has(keyOf(r.project, r.path))) : [];
  const rest = kept.length ? all.filter((r) => !kept.includes(r)) : all;
  const head = rest.slice(0, limit);
  return { all, top: [...kept, ...head], held: rest.slice(limit) };
}

// A row this project's chart is holding back, unless the reader asked that chart for everything. Measured from
// ACTIVITY, never from when the directory was created: a tree cut months ago that somebody is working in right now
// has the newest activity there is, so it is the first row drawn rather than a row held back.
function rowTopHidden(row) {
  if (!row?.project || state.showOldProjects.has(row.project)) return false;
  return chartHeldKeys(row.project).has(keyOf(row.project, row.path));
}

// ---- one pass's answer, worked out once (queue rows 1395 and 1419) --------------------------------
// A PAINT ASKS THE SAME QUESTION ABOUT EVERY ROW OF A TABLE, and the answer for one row is the WHOLE project's chart
// split - so the per-key filter rebuilt the same split once per key: 69 keys meant 69 sorts over the project's rows,
// 14.4 to 22.9 ms of a 14.8 to 26.3 ms reconcile. The split is a pure function of state.rows and the chart's
// settings, and a pass is one synchronous step, so one split per project per pass is the same answer as 69 of them.
// The pass is opened by the caller that loops (public/board/row-window.js's rowWindowPlan asks tableHidesRow once per
// key); OUTSIDE a pass nothing is cached, so a single-row repaint, a chart on its own and a test asking once all read
// a freshly worked-out split.
//
// THE PASS CARRIES THE WHOLE SPLIT, NOT ONLY THE HELD KEYS (queue row 1419). One project's split answer is asked for
// five times between a full rebuild's first write and its last: the project header's chip count (chipsHtml), the rows'
// draw order (chartDrawOrder), the table's drawable filter (chartHeldKeys through rowTopHidden), the frame signature's
// order (chartDrawOrder again) and the legend arrow's label (heldRowCount). Each worked the same split out for itself
// - five sorts of the project's rows for one paint, measured at 0.8 to 1.3 ms inside a 15.2 to 23.9 ms rebuild on a
// 70 row table. They are one answer asked five times, so the pass keeps the split itself and every question reads it.
// One placeRow asks the same project's split four times about its own row, and pays the same way unless its own body
// is the pass.
//
// A PASS IS OPEN ONLY WHERE NOTHING WRITES state.rows. A rebuild and a single row's repaint qualify, and so does
// rowWindowPlan's filter loop. A BATCH of rows does not: each placeRow installs its own row's activity, so the next
// row's answer has to see it - a split cached across a batch would answer a row from a ranking an earlier row had
// already changed, which is the drawn set moving. placeRow therefore opens a pass around its OWN body: a batch of N
// changed rows pays N splits, each one worked out after its own row was written, exactly as before.
let chartHeldPassDepth = 0;
let chartHeldPass = null;

// Open one pass. A DEPTH rather than a flag: a plan reached from inside another pass (a rebuild that plans a table
// while a sweep is planning it) must not close the pass the outer caller opened.
function beginChartHeldPass() {
  chartHeldPassDepth += 1;
  if (!chartHeldPass) chartHeldPass = new Map();
}

function endChartHeldPass() {
  if (chartHeldPassDepth) chartHeldPassDepth -= 1;
  if (!chartHeldPassDepth) chartHeldPass = null;
}

// Run one synchronous step as a chart pass. The callers that own a rebuild or a row repaint use this rather than the
// two calls, so a throw inside the step still closes the pass: a pass left open would keep answering from a split the
// next write had already invalidated.
function withChartPass(fn) {
  beginChartHeldPass();
  try {
    return fn();
  } finally {
    endChartHeldPass();
  }
}

// One project's split, worked out once per pass: the split every chart and table question about that project reads,
// and the held keys as a set (what rowTopHidden asks). Inside a pass it is built on the first question about the
// project and every later question is a Map lookup; outside one it is built for the call and dropped. The split is
// the same chartTopSplit every caller read before - the list it sorts is the same state.rows filtered by project, in
// the same order - so the drawn set cannot move, only how often it is worked out.
function chartSplitOf(project) {
  const open = chartHeldPassDepth > 0 ? chartHeldPass : null;
  if (open && open.has(project)) return open.get(project);
  const mine = [...state.rows.values()].filter((r) => r.project === project);
  const split = chartTopSplit(mine);
  const answer = { split, held: new Set(split.held.map((r) => keyOf(r.project, r.path))) };
  if (open) open.set(project, answer);
  return answer;
}

// The row keys one project's chart is holding back, as a set. The set comes from the same chartTopSplit every other
// caller reads, so the drawn set cannot move - only how often it is worked out.
function chartHeldKeys(project) {
  return chartSplitOf(project).held;
}

// How many of a project's rows are below its chart's top N, whether or not that chart is currently showing them.
function heldRowCount(project) {
  return chartSplitOf(project).split.held.length;
}

// The number the project's strip prints for that fold: how many rows sit below the chart's top N, or 0 the moment the
// reader has asked that chart for everything. It is the same chartTopSplit answer heldRowCount reads (so a pass pays
// for it once, whatever asks first) with the reader's "show the rest" choice applied - the choice, not the split, is
// what flips it to 0. public/board-scaffold.js chipsHtml is the caller: the capsule's sentence carries this number.
function chartHeldChipCount(project) {
  return state.showOldProjects.has(project) ? 0 : chartSplitOf(project).split.held.length;
}

// The rows one project's chart draws, in the order it draws them: the top N in the chart's usual live ranking, then —
// once the reader has opened the chart — the held-back remainder in chartTopOrder itself, so "show the rest" lists
// them the way they were chosen (newest activity first, then by name) rather than in scan order.
function chartDrawOrder(project) {
  const split = chartSplitOf(project).split;
  const head = applyRowRank(split.top);
  return state.showOldProjects.has(project) ? [...head, ...split.held] : head;
}

function topToggleTitle(project, count, held, showing) {
  const n = `${held} worktree${held === 1 ? "" : "s"}`;
  if (!count) return "every worktree is drawn: no count limit is set (Settings → Top worktrees per chart)";
  if (showing) {
    return held
      ? `hold back the ${n} below the top ${count} again`
      : `nothing here is below the top ${count} — this chart is showing every worktree`;
  }
  return held
    ? `show the ${n} below the top ${count} — newest activity first, then by name`
    : `nothing here is below the top ${count} — every worktree is on the chart`;
}

// The chart's arrow: the same little chip the console uses to jump back to its newest line, sitting at the bottom of
// the worktree chart, pointing down when it will show you more rows and up once it is showing them. Its label carries
// the real number — "show 15 more" is what says how much is behind it — so it is a pill rather than a circle
// (public/style.css `.wt-age-labeled`). It lives in the legend line rather than in the chart box itself because that
// line is the one box under the chart that neither scrolls sideways nor clips its children — the chart does both the
// moment the card is narrower than its columns — so the arrow stays on the chart's bottom edge at every width. It is
// invisible unless the pointer is over the chart (public/style.css), and it is not rendered at all while the count is
// off.
function topSlotHtml(project) {
  const count = chartTopLimit();
  if (!count) return "";
  const showing = state.showOldProjects.has(project);
  const held = heldRowCount(project);
  // Nothing held back and nothing shown: there is no choice to offer here, so this chart draws no arrow at all.
  if (!showing && !held) return "";
  const label = showing ? `↑ show top ${count}` : `↓ show ${held} more`;
  return `<button type="button" class="tail-chip wt-age-toggle wt-age-labeled${showing ? " is-on" : ""}" data-age-toggle="${esc(project)}" aria-pressed="${showing ? "true" : "false"}" title="${esc(topToggleTitle(project, count, held, showing))}">${label}</button>`;
}

// The arrow's own state, in place. The rows are re-rendered by the caller, and this is the button that asked for
// it: keeping the same node means the pointer does not fall off a control that just moved under it.
function paintTopToggle(project) {
  const btn = projectNode("data-age-toggle", project);
  if (!btn) return;
  const count = chartTopLimit();
  const showing = state.showOldProjects.has(project);
  const held = heldRowCount(project);
  btn.classList.toggle("is-on", showing);
  btn.setAttribute("aria-pressed", showing ? "true" : "false");
  btn.textContent = showing ? `↑ show top ${count}` : `↓ show ${held} more`;
  btn.title = topToggleTitle(project, count, held, showing);
}

// The legend is built ONCE, when the section's markup is created - before the first snapshot's rows are in
// `state`, so a count taken then is always zero and a button decided then would never appear. The arrow is
// therefore filled into this slot on every rows change instead (refreshChips below calls straight through): the
// chart draws an arrow exactly while it has something held back or is showing everything, and none otherwise.
function refreshTopToggle(project) {
  const slot = projectNode("data-age-slot", project);
  if (!slot) return;
  const want = topSlotHtml(project);
  if (!want) {
    if (slot.firstElementChild) slot.innerHTML = "";
    return;
  }
  // Same button: keep the node so the pointer does not fall off a control that just moved under it.
  if (!slot.firstElementChild) slot.innerHTML = want;
  else paintTopToggle(project);
}

// One chart, shown in full or held back again. The choice is this project's alone and it is remembered.
function toggleShowOld(project) {
  if (!project) return;
  if (state.showOldProjects.has(project)) state.showOldProjects.delete(project);
  else state.showOldProjects.add(project);
  saveShowOldProjects();
  refreshTopToggle(project);
  renderProjectRows(project);
  refreshChips(project);
}

// ---- chart columns: which of the table's eleven the reader keeps ------------------------------------------
// Eleven columns on every row is a lot of chart, and a reader chasing one fact (which trees are merged, which are
// behind) does not need the other ten on screen. Hiding a column is a settings choice stored in this panel's
// config.json (`hiddenColumns`, POST /api/settings/columns), and the column set is DATA here rather than eleven
// hand-written cells: the header, every row, the two column-spanning rows and the width measurement all read this
// list, so a hidden column is one absent <td> everywhere instead of a table whose cells disagree with its headers.
// The ids are the server's too (lib/chart-columns.js validates them); test/chart-columns.test.js asserts the two
// lists are the same, because a typo on either side hides nothing and looks like a broken button.
//
// Each column carries its own width floor and its own readiness to give room back. The table is `table-layout: fixed`
// on purpose (auto layout let one long branch grow it past its card), so every column width is a number somebody has
// to choose. Percentages chose badly: the verdict column held 12.6% of the row to show "NO COMMITS", and the
// worktree column held 28% to carry a name, a rename ✎ and the agent chips - exactly what the name alone used up, so
// the chips were the part that got clipped while the far side of the row sat empty. The split is now measured: each
// column asks for its widest cell, the columns that read the same at any width give their room up first when the
// table is narrower than that, and the spare room goes to the two text columns. A drag on the edge between two
// headers sets those two by hand (remembered in this browser, shared by every project table); a double-click on any
// edge hands the board back to the measurement.
//
// A FLOOR IS A HEADER'S MINIMUM AS WELL AS ITS CELL'S. The 2.6.3 audit found six headers rendering as
// "OWN...", "AHEA...", "NEXT RE..." and "KI..." at 1440: the floors below were sized from the widest CELL, and the
// header label is often wider than the value under it. Every floor is now
// `max(cell floor, label width + the cell's 20px of padding)`, measured at the board header's own 10px/.07em
// uppercase in the real page (tools/verify-board-header.mjs prints the pair). Owner 80 (label 60), Remote
// 112 (the widest count pair is 111; its label measures 43, so the floor is the CELL's and the rename moved no
// width), Next read 82 (79), Kind 50 (47), Cherry 64 (61), Initiative 78 (75) and Reviewed (extra) 120 (119)
// are those numbers; the Verdict floor is 186 because the widest real count's chip - "UNMERGED (99 commits)" and its
// roll-up marker - needs a 162px border box and the cell's insets are 22px, so 186 is the first floor with a cushion
// (two pixels); row 1007 has the measurement and the 152/158 it replaced.
//
// WHAT HAPPENS WHEN THE FLOORS DO NOT FIT. They add up to 1602px, more than a 1440px window leaves a card, so the
// chart no longer scales every column below its floor (which is what produced the clipped headers); `.wt-scroll`
// becomes a real horizontal scroller with the table at exactly its floors (public/board/columns.js `fitTarget` and
// `columnPlan`, public/settings.js `applyFitMode`). Every header keeps its whole label at every width, and the
// horizontal scrollbar is how the rest of the row is reached. Hiding a column in Settings takes its floor with it,
// so a reader who hides the four low-value columns can get the chart under the card again.
const CHART_COLUMNS = [
  // The worktree column's floor is the NAME's, not its buttons'. It was 170 while the collision counts chip sat in the
  // same line: 170 held the ▶, the lock, the ✎, the marks, the ✓ Reviewed press and the chip, and the name lived off
  // whatever was left. The chip is gone, but the line still carries those controls plus the 24px diamond and the ∅
  // parent-gap mark, so the name needs the room the pillar used to hold. 368 is that, measured at 1440x900 on the
  // row-chips fixture: the rest of the line - the lead, ▶, the ∅, the diamond, the amber mark and the ✓ Reviewed press,
  // with their gaps - takes 265.5px of the 345px the cell's padding leaves, and 368 keeps 80px of name inside the
  // floor: the gate's 60px readable-prefix bar with room to spare. At 320 the same line left the name 45px of its
  // 91px and read "…". A longer name still ellipsises, and the count of pairs no longer moves this number.
  // ROW 1172 TOOK THE ✎ AND THE LOCK OUT OF THE LINE (they are in the row-actions strip now) - about 60px of controls
  // and gaps - so the floor comes down by 46 to 322: the name keeps its 80px of visible room, the gate's 320px bar
  // stays met with 2px to spare, and the 46px this hands back pays for the actions floor's own rise below. The
  // chart's floors therefore add up to what they did before this change, and no row scrolls further to reach them.
  { id: "name", label: "Worktree", min: 322, give: 0.35 },
  // THE SECOND REVIEW CELL (see CHART_CHIPS below for the first). A row can carry two review chips, and both in the
  // name line crowded the name out: this one - the row's result chip, `resultChipHtml` in public/board-scaffold.js,
  // printing the delivery's first clause, its age and "reviewed" - owns a CELL of its own, immediately to the right of
  // the name, so the name line never has to make room for it. It is a real column on purpose: the switch in Settings
  // can then take the header and the cell away together, which is what leaves no empty cell behind when it is off.
  // The amber mark beside the name is a different chip with its own switch (CHART_CHIPS `reviewed`): either one can be
  // off while the other stays drawn, and neither reads the other's state.
  {
    id: "reviewedExtra",
    label: "Reviewed (extra)",
    min: 120,
    give: 0.6,
    title:
      "the row's result chip - the delivery's first clause, how long ago it landed and the word reviewed - in its own cell beside the name, so the two review chips no longer crowd the name out. The chip is the press that opens the result card (the whole summary, the report link and the next steps). Off means the header and the cell are not emitted on any row, so nothing is left of it - no empty cell, no gap - while the amber mark and its ✓ Reviewed press in the name line, the review lane, the counts and the card keep working. The amber chip has its own switch, Reviewed, at the end of this same list. Saved in config.json with the columns.",
  },
  { id: "branch", label: "Branch", min: 110, give: 0.45 },
  {
    id: "assistant",
    label: "Owner",
    min: 80,
    give: 1,
    title:
      "the assistant that controls this worktree, as a compact tag: M1 = Manager 1, M2 = Manager 2, A1 = Assistant #1. The cell's tooltip carries the assistant's own name and the role it runs (\"Assistant #2 — Manager\"), and the same fact is a line in the row's detail: \"Controlled by: Assistant #2 — Manager\". The column hides ITSELF while every row is on Assistant #1 and no second assistant exists, because it would be a column of identical tags; it comes back on its own the moment a tree is reassigned or a second assistant is created. Stored per tree and DISPLAY ONLY: it does not change who wakes, who runs, or who answers. Switch it off in Settings → Display → Chart columns.",
  },
  {
    id: "initiative",
    label: "Initiative",
    min: 78,
    give: 0.6,
    title:
      "the big pieces of work this worktree is behind, as chips. One initiative may span several projects and several assistants, and a tree may be in more than one, so the cell can carry more than one chip. A dash means none: nothing about an initiative is enforced, and the Initiatives tab beside Role counts the board's unfiled trees and filters the table to them in one press. The membership lives in the panel's initiatives store, keyed by tree path, so a rescan cannot lose it; add or remove a tree in the Initiatives tab, where a move asks you first. Switch it off in Settings -> Display -> Chart columns.",
  },
  { id: "tip", label: "Tip", min: 70, give: 1 },
  {
    id: "ahead",
    label: "Remote",
    min: 112,
    give: 1,
    title:
      "the branch against its own copy on the remote: ↑ commits this branch has that the copy does not (not pushed yet). ↓ commits the copy has that this tree does not (not pulled). gone: the copy was deleted on the remote. —: never pushed. A dotted count with a ? is as of the last fetch that worked, because the latest one failed. The count against the row's base branch is in the verdict's tooltip.",
  },
  { id: "cherry", label: "Cherry", min: 64, give: 1.1 },
  { id: "pr", label: "PR", min: 62, give: 1.1 },
  { id: "dirty", label: "Dirty", min: 64, give: 1 },
  {
    id: "life",
    label: "Life",
    min: 76,
    give: 0.6,
    title:
      "time since this worktree was last seen alive (any evidence firing) · chips are the evidence: ⧉ hermes session · ● board PID · :port dev server · ✎ files edited. The next-read ring and its countdown are the column beside this one.",
  },
  {
    id: "nextread",
    label: "Next read",
    min: 82,
    give: 0.5,
    title: "the ring fills up to green as the row becomes due for its next read · the cell beside it is the figure only: \"4s\" while the read is owed, and the lateness in amber once it is past · hover for the sentence, or click the ring to read this worktree now",
  },
  // THE KIND A CUT RECORDED, or what an upgraded tree BEHAVES AS, in a cell of its own immediately left of the verdict
  // (public/render-projects.js `kindMarkHtml`). It used to sit INSIDE the verdict cell, before the badge, and the cell
  // clipped the words the reader needs: the badge is what says ON MAIN or MERGED, and the mark must not be the thing
  // that pushes it out.
  // The floor is the mark's own box plus the cell's insets - 12px left, 10px right. It was measured at 22.1px for the
  // widest mark that ever existed here (a lifted R carrying its tick, in tools/verify-branch-kind.mjs); every mark is
  // one letter now, and the floor is left at 46 with the border and a pixel to spare rather than shaving the chart
  // again. The column gives its room up readily (give 1.2) because a one-letter cell reads the same squeezed.
  //
  // WHAT PAYS FOR IT. At 1440 the chart's floors already fill the card's 1324px, so a floor this size on its own
  // tips `columnPlan` into its scale branch (public/app.js), which shaves about 4% off EVERY column - and the verdict
  // then loses the pixel that showed "MERGED (1..." and shows "MERGED (...". The three short-count columns beside it
  // (Initiative, Life, Next read) hold a chip, a "0s" or a ring, and each gives up 16px of floor, which is exactly
  // what keeps the rest of the chart - the verdict included - at the width it had before the mark existed.
  {
    id: "kind",
    label: "Kind",
    min: 50,
    give: 1.2,
    title:
      "the kind a cut recorded for this tree: T for a turnover tree (the feature container - research and implementation trees are cut from it, and an implementation tree's work merges back into it locally), R for a research tree (local only - commits, is copied out and released), I for an implementation tree (local only - always a child of its turnover branch, and merges into it). A push or a landing from R or I is REFUSED by name where the panel is asked: only a turnover tree may be granted one. Press R or I to lift that tree's local-only kind - a tree YOU lifted reads T, because it behaves as a turnover tree, and its tooltip names the kind it was. A tree the panel's SPAWN pre-lifted keeps its own R or I: a panel pre-lift is not the reader's grant, so an implementation child cut by the panel still reads I. An empty cell means no record was written, which is the normal case for a tree cut before the kind rule. The mark lives here rather than in the Verdict cell so the branch status keeps its whole words. Off means the header and the cell are not emitted on any row; the Verdict cell is untouched either way. Switch it off in Settings -> Board -> Chart columns.",
  },
  // THE FLOOR FITS THE WIDEST REAL COUNT, MARKER INCLUDED (row 1007). It was 176, sized from "UNMERGED (1 commit)"
  // at 147px, and one digit is the only case that ever read whole: the chip's content box at 176 is 156px, which
  // gives the chip 152px after its border, and the measured needs are 154 at 2 and 5 commits, 158 at 12 and 160 at
  // 99 - so every count from two digits up lost its trailing marker to the cell's ellipsis. The cell's insets are
  // 22px (12 left, 10 right), so 186 gives the chip a 164px content box against the 162 its widest measured count
  // asks for - two pixels of cushion, where 184 gave it none - and the widest count on the live board today is 69.
  // The marker no longer depends on the floor either: the chip is a flex row (board-table.css
  // `td.verdict .badge.merge-start`) and the marker is a fixed item, so a count past the floor ellipsizes the words
  // and keeps the affordance. The 10px comes from the columns that give room up readily (`give`), and the chart
  // already scrolls at 1440 - the floors' sum goes from 1522 to 1532.
  { id: "verdict", label: "Verdict", min: 186, give: 0.5 },
  {
    id: "actions",
    // 136, not 90: the floor is the same thing it always was - the column's own content - and that content grew
    // again in row 1172, when the ✎ (rename) and the worktree padlock moved in from the name line. Five controls are
    // measured at 134px (tools/verify-worktree-row-actions.mjs section 1, the cell's own scrollWidth), plus the 4px
    // inset and the 10px gutter the closing rule needs (board-table.css `td.row-actions`), and the column is that 136.
    // Under the floor the row's last control hangs past the table's edge and is drawn on top of the closing rule.
    label: "",
    min: 136,
    give: 0.15,
    title: "rename this worktree, lock it, cut a child worktree, reconcile this one, remove it (sent to the Recycle Bin)",
  },
];

// THE CHIP TOGGLES: marks drawn INSIDE a cell, switched on and off in the SAME Settings row as the columns, because
// that is where a reader looks for "what the chart shows". A chip is not a column - it has no header, no cell and no
// width to hand back - so it is declared here rather than in CHART_COLUMNS, where every entry is measured for a
// table layout. The switch is the same checkbox, the same label and the same stored list (config.json
// `hiddenColumns`); the only difference is what turning it off removes: the chip's own element, nowhere else.
//
// The reviewed chip is the amber ▣ and its "✓ Reviewed" press in the row's name line (public/render-projects.js
// `reviewRowMarkHtml`), and the row's amber left edge with it. Off means the element is not emitted at all - not
// hidden by opacity, not clipped, and not leaving a cell behind: the name line is simply shorter.
//
// It is NOT the row's other review chip. The result chip ("Landed - 12m ago - reviewed", public/board-scaffold.js
// `resultChipHtml`) moved out of the name line into a column of its own, `reviewedExtra` in CHART_COLUMNS above, so
// this list stays the marks that ride a cell somebody else sized. The two switches are independent: this one takes
// the amber mark and the press, `reviewedExtra` takes the result chip and its cell, and each leaves the other drawn.
const CHART_CHIPS = [
  {
    id: "reviewed",
    label: "Reviewed",
    title:
      "the amber ▣ and its ✓ Reviewed press on a row whose last run left a result to check, plus the row's amber left edge. The mark is what says \"this row has a delivery you have not looked at yet\": press ✓ Reviewed and it leaves, while the result card stays in the row's detail. Switching this off removes the mark and the press from every row - the card, the header count and the H rotation are untouched - and the name line closes up with no gap. Saved in config.json with the columns, so it applies to every browser and survives a restart.",
  },
];
const WT_COLS = CHART_COLUMNS.length;
// Floors, measured off the real cell text at the panel's own font sizes: the hash, `0 / 0`, `+0/−0`, `none`,
// `clean`/`3 +1?`, `0s` with the ring and one chip, `NO COMMITS` and the row's ⟳ then ✕ each fit whole at these numbers.
// A long branch or a long `MERGED (squash/rebase, 3 commits)` still ellipsizes - that is the cheapest thing to lose.
const COL_MIN = CHART_COLUMNS.map((c) => c.min);
// How readily a column gives width back when the content is wider than the table, per column: 1 is a column that
// says little at any width (`+0/−0`, `none`), 0.15 is one that must not move (the row's ✕). A column only ever gives
// up its own slack above its floor, so the numbers decide how the squeeze is shared, not who is cut to the bone.
const COL_GIVE = CHART_COLUMNS.map((c) => c.give);

// The columns the chart hides. Read from the panel's config.json on every render rather than cached, so the row
// that arrives on the next scan and the header rebuilt by a `project` event agree with the switch the reader moved.
// Compared WITHOUT case: this list also names `reviewedExtra`, a compound id written as its label reads, while every id
// stored before it was lowercased - and a config can be hand-edited either way. The server normalises the same way
// (lib/chart-columns.js `toggleKey`) and rewrites the list in the chart's own order and spelling on the next save.
function hiddenColumnIds() {
  const raw = state.settings?.hiddenColumns;
  return new Set((Array.isArray(raw) ? raw : []).map((x) => String(x || "").toLowerCase()));
}

// Whether one chip is drawn. A chip has no column of its own, so the row renderer asks THIS at paint time (rather
// than rebuilding anything): the same `hiddenColumns` entry the switch writes is the one answer, which is what keeps
// the switch, a reload and a re-render from disagreeing.
function chartChipShown(id) {
  return !hiddenColumnIds().has(String(id || "").toLowerCase());
}

// The columns actually drawn, as indexes into CHART_COLUMNS, in the table's own order. At least one always
// survives: an empty table is not a narrower chart, and the last column carries the row's ⟳ and ✕. The server keeps
// the same floor (lib/chart-columns.js), so a config that hides everything still draws that cell after a restart.
//
// The owner column is the one column that hides ITSELF, on top of the reader's switch: with every row on Assistant
// #1 and no second assistant on the board it is a column of identical tags that costs a whole column of the chart
// nothing but width. It returns the moment it can say something — a tree moved to another assistant, a stored owner
// that is gone (drawn as the fallback), or a second assistant existing anywhere on the board. The switch in Settings
// still turns it OFF for good; this rule can only take it away while it says nothing, and `chartColumnsSentence`
// says so beside the switches so a ticked box over a missing column is explained rather than read as a bug.
function ownerMatters(rows = state.rows, assistants = state.assistant?.assistants) {
  if (Array.isArray(assistants) && assistants.length > 1) return true;
  const list = typeof rows?.values === "function" ? [...rows.values()] : Array.isArray(rows) ? rows : [];
  for (const row of list) {
    const a = row?.assistant;
    if (!a) continue;
    if (String(a.stored || "").trim()) return true;
    const id = String(a.id || "").trim();
    if (id && id !== "assistant-1") return true;
  }
  return false;
}

const OWNER_COLUMN_ID = "assistant";

function shownColumns(forceOwner = false) {
  const hidden = hiddenColumnIds();
  const shown = CHART_COLUMNS.map((_, i) => i).filter((i) => !hidden.has(String(CHART_COLUMNS[i].id).toLowerCase()));
  const ownerAt = shown.findIndex((i) => CHART_COLUMNS[i].id === OWNER_COLUMN_ID);
  if (ownerAt >= 0 && !forceOwner && !ownerMatters()) shown.splice(ownerAt, 1);
  return shown.length ? shown : [WT_COLS - 1];
}

// How many cells a column-spanning row needs: an expanded worktree, a delete question, a lock refusal, a rename
// offer. It used to be the literal 10 in five places, which is exactly how a hidden column leaves a bare strip of
// panel at the right edge (or a cell one column short, silently dropping the last one).
function wtColspan() {
  return shownColumns().length;
}

function chartHeaderHtml(forceOwner = false, helpFor = "") {
  const cols = shownColumns(forceOwner);
  return cols
    .map((i, p) => {
      const c = CHART_COLUMNS[i];
      const attrs = `data-col-id="${esc(c.id)}"${c.title ? ` title="${esc(c.title)}"` : ""}`;
      // THE GLOSSARY FROM THE HEADER. The chart's words live in the legend strip at the foot of the card; this ? on
      // the first label is the second entrance the 2.6.3 audit asked for, at the top of the chart where a reader
      // looks for a key. It is drawn only for the board's own tables (`helpFor` is the project name there), never in
      // the Assistant pane's worktree list, which has no legend to open. public/board/project-order.js owns the
      // button's words, the panel it opens and the press that toggles it.
      const help = p === 0 && helpFor && typeof chartHelpButtonHtml === "function" ? chartHelpButtonHtml(helpFor) : "";
      return `<th ${attrs}>${esc(c.label)}${help}</th>`;
    })
    .join("");
}
// ---- end chart columns

// ---- how many worktrees a chart draws before its arrow shows the rest -----------------------------
// The count lives in this panel's config.json (POST /api/settings/chart-top), like the refresh mode above: one
// number for every browser, and it survives a restart. The per-chart "show all" arrow is the one half of this that
// is per-browser (state.showOldProjects). Moving the number redraws the board, because rows leave and come back the
// instant the count moves - waiting for the next scan would show the change one project at a time.
const CHART_TOP_MAX_UI = 5000;

function chartTopStored() {
  const n = Number(state.settings?.chartTopCount);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : CHART_TOP_DEFAULT;
}

function chartTopSentence(count) {
  return count > 0
    ? `draw the top ${count} worktree${count === 1 ? "" : "s"} of every chart — last activity newest first, then by name`
    : "draw every worktree of every chart — no count limit";
}

// A config.json that still carries the retired age threshold is ignored, never read as "0" (which would draw every
// tree) and never a crash: the count above is what the chart obeys. The sentence says so, with the key's own name,
// because the leftover key is the one thing a reader can delete.
function legacyAgeNote() {
  return state.settings?.hideOlderDaysIgnored
    ? " · config.json still carries hideOlderThanDays, which is ignored now — delete it when convenient"
    : "";
}

function paintTopSetting(note = "", bad = false) {
  const stored = chartTopStored();
  const input = $("chart-top-count");
  // A rejected save leaves what was typed in the box: snapping back to the stored number reads as "it saved that",
  // when the save is exactly what failed.
  if (input && !bad && document.activeElement !== input) input.value = String(stored);
  for (const btn of document.querySelectorAll("[data-top-set]")) {
    btn.classList.toggle("on", Number(btn.dataset.topSet) === stored);
  }
  const preview = $("chart-top-preview");
  if (preview) {
    const live = input && document.activeElement === input ? Math.round(Number(input.value)) : stored;
    const count = Number.isFinite(live) && live >= 0 ? live : stored;
    const bits = [
      `${chartTopSentence(count)} · set in config.json, so it applies to every browser and survives a restart`,
      "the arrow at the bottom of a chart shows the rest, in that same order",
    ];
    preview.textContent = bad
      ? `NOT SAVED - ${note}. config.json still says: ${chartTopSentence(stored)}.`
      : `${note ? `${note} - ` : ""}${bits.join(" · ")}${legacyAgeNote()}`;
    preview.classList.toggle("bad", bad);
  }
}

async function saveTopSetting(count) {
  const stored = chartTopStored();
  const want = Number(count);
  const n = Number.isFinite(want) ? Math.max(0, Math.min(CHART_TOP_MAX_UI, Math.round(want))) : stored;
  const preview = $("chart-top-preview");
  if (preview) {
    preview.textContent = "saving…";
    preview.classList.remove("bad");
  }
  try {
    const r = await apiFetch(
      "/api/settings/chart-top",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: n }),
      },
      { timeoutMs: 10000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings.chartTopCount = Number.isFinite(Number(d.count)) ? Number(d.count) : n;
    // The line moved, so which rows every chart draws moved with it: rebuild the board rather than let the next
    // scan trickle it in one project at a time.
    renderAll();
    paintTopSetting(chartTopSentence(state.settings.chartTopCount));
    showBanner(chartTopSentence(state.settings.chartTopCount));
  } catch (err) {
    paintTopSetting(String((err && err.message) || err), true);
  }
}

$("chart-top-count")?.addEventListener("change", (e) => void saveTopSetting(e.target.value));
// Enter is this box's other way out, the same bargain every other number row in Settings makes (banner-seconds,
// stream-words, stream-lines, reorder-every, rank-window): the reader who types a number and presses Enter means
// "save this", and without this handler the field can only be left by a click somewhere else. The blur is half of
// the gesture, not tidying after it — the save is async, so the field holds the focus until it is given up, and
// paintTopSetting deliberately leaves a focused box's value alone.
$("chart-top-count")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  void saveTopSetting(e.target.value);
  e.target.blur();
});
for (const btn of document.querySelectorAll("[data-top-set]")) {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const input = $("chart-top-count");
    if (input) input.value = btn.dataset.topSet;
    void saveTopSetting(btn.dataset.topSet);
  });
}

// ---- chart column switches: what the reader keeps, and the write that survives a slow panel ------
// Every switch in this row, in the order they are drawn: the columns first, then the chips. This is also the order
// the saved list is normalised to, and the server's `CHART_TOGGLE_IDS` is the same list - a typo on either side hides
// nothing and reports success.
function chartToggleIds() {
  return [...CHART_COLUMNS.map((c) => c.id), ...CHART_CHIPS.map((c) => c.id)];
}
// The choice lives in this panel's config.json (POST /api/settings/columns, `hiddenColumns`), like the refresh mode
// and the age threshold above: one answer for every browser, and it survives a restart. The switches are BUILT from
// CHART_COLUMNS and CHART_CHIPS, so a column - or a chip - cannot be added to the chart and left out of Settings, or
// named one thing in the table and another in the row.
function chartColumnsStored() {
  const raw = state.settings?.hiddenColumns;
  const hidden = new Set((Array.isArray(raw) ? raw : []).map((x) => String(x || "").toLowerCase()));
  return chartToggleIds().filter((id) => hidden.has(String(id).toLowerCase()));
}

// The list a save in flight is trying to write. While it is set, the switches and the counter show THIS list rather
// than the file's: a panel busy enough to miss the reply used to repaint the boxes from config.json a moment later,
// so the reader watched the switch snap back, pressed it again, and the file kept the old list while two writes
// queued behind the same slow loop. Only the server's answer (or a real, final failure) clears it - never a repaint.
function chartColumnsPending() {
  const pending = state.chartColsPending;
  return Array.isArray(pending) ? pending.slice() : null;
}

// The owner column can be ON in the file and absent from the chart: it hides itself while it would be a column of
// identical tags (ownerMatters). A sentence that counted it as drawn would make a ticked box over a missing column
// read as a bug, so the reason travels with the count — unless the reader hid that column themselves, in which case
// the list already says it.
//
// The count is COLUMNS only. A chip is not a column, so a hidden chip must not turn "14 of 14 columns" into
// "13 of 14" - it gets its own clause instead, saying which chip is off.
function chartColumnsSentence(hidden = chartColumnsStored()) {
  const columnIds = new Set(CHART_COLUMNS.map((c) => String(c.id).toLowerCase()));
  const hiddenColumns = hidden.filter((id) => columnIds.has(String(id).toLowerCase()));
  const shown = CHART_COLUMNS.length - hiddenColumns.length;
  const head = hiddenColumns.length
    ? `${shown} of ${CHART_COLUMNS.length} columns on the chart · hidden: ${hiddenColumns.join(", ")}`
    : `every column is on the chart (${CHART_COLUMNS.length})`;
  const idle = !hiddenColumns.includes(OWNER_COLUMN_ID) && !ownerMatters();
  const chipsOff = CHART_CHIPS.filter((c) => hidden.includes(c.id)).map((c) => c.label.toLowerCase());
  const chipSaid = chipsOff.length
    ? ` · the ${chipsOff.join(", ")} chip ${chipsOff.length === 1 ? "is" : "are"} off, so ${chipsOff.length === 1 ? "it is" : "they are"} not drawn on any row`
    : "";
  return `${idle ? `${head} · the Owner column hides itself while every tree is on Assistant #1 and there is no second assistant` : head}${chipSaid}`;
}

function paintChartColumns(note = "", bad = false) {
  const stored = chartColumnsStored();
  const pending = chartColumnsPending();
  // A save in flight is drawn from the list it is writing, not from the file it is about to replace.
  const shown = pending || stored;
  const hidden = new Set(shown.map((id) => String(id).toLowerCase()));
  const holder = $("chart-cols");
  if (holder) {
    if (!holder.childElementCount) {
      // One label per column, then one per chip: the chip entries sit LAST, in the same box, with the same checkbox
      // and the same styling, because the reader asked for them where the columns are switched. `data-chart-chip`
      // is a test hook only - the input carries `data-chart-col` like every other switch, so the change handler, the
      // "show all" press and the stored list treat a chip as one more entry with no second code path.
      const label = (c, isChip) =>
        `<label${isChip ? ` data-chart-chip="${esc(c.id)}"` : ""} title="${esc(c.title || `${c.label} - the chart's ${c.label || "actions"} column`)}"><input type="checkbox" data-chart-col="${esc(c.id)}"> ${esc(c.label || "Actions")}</label>`;
      holder.innerHTML = `${CHART_COLUMNS.map((c) => label(c, false)).join("")}${CHART_CHIPS.map((c) => label(c, true)).join("")}`;
    }
    for (const box of holder.querySelectorAll("[data-chart-col]")) box.checked = !hidden.has(String(box.dataset.chartCol).toLowerCase());
  }
  const count = $("chart-cols-count");
  if (count) count.textContent = `${CHART_COLUMNS.filter((c) => !hidden.has(String(c.id).toLowerCase())).length}/${CHART_COLUMNS.length}`;
  const preview = $("chart-cols-preview");
  if (preview) {
    preview.textContent = bad
      ? `NOT SAVED - ${note}. config.json still says: ${chartColumnsSentence(stored)}.`
      : pending
        ? `${note} - the switch keeps the value you set; config.json is written when the panel answers`
        : note
          ? `${note} - set in config.json, so it applies to every browser and survives a restart`
          : `${chartColumnsSentence(stored)} · set in config.json, so it applies to every browser and survives a restart`;
    preview.classList.toggle("bad", bad);
  }
}

// How long ONE attempt may take, and how long the row keeps trying before it reports a real failure. The route is a
// single config write, so an answer that takes longer than this is the panel being busy with something else - project
// discovery, a full scan, a bundle re-read - not the write being slow.
const COLUMN_WRITE_TIMEOUT_MS = 8000;
const COLUMN_WRITE_BUDGET_MS = 90000;
// Wall clock spent waiting BEFORE each attempt: 0, 1, 3, 7, 15, 30, 45 and 60 s after the first press. The last
// attempt starts a minute after the first, which is the "retry for at least a minute" this row promises; the budget
// leaves room for its own deadline. An attempt that has STARTED is always allowed to finish.
const COLUMN_WRITE_WAITS_MS = [0, 1000, 2000, 4000, 8000, 15000, 15000, 15000];

// One attempt. A 2xx answer is the reconciled list; a 4xx is the panel ANSWERING and refusing (a hidden list it
// cannot read, a write it will not make), which another try cannot change; anything else - the deadline, a killed
// socket, a 5xx from a half-written config.json - is worth another try.
async function postChartColumns(want) {
  const r = await apiFetch(
    "/api/settings/columns",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: want }) },
    { timeoutMs: COLUMN_WRITE_TIMEOUT_MS },
  );
  const d = await r.json().catch(() => ({}));
  if (r.status >= 400 && r.status < 500) {
    throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { final: true });
  }
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return Array.isArray(d.hidden) ? d.hidden.slice() : want;
}

// The retry loop. Every clock is a parameter so a test can drive it without waiting a minute, and `superseded` lets
// a newer press own the write: a retry for a switch the reader has already moved must not land after the newer one.
async function writeChartColumns(want, {
  send = postChartColumns,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  waits = COLUMN_WRITE_WAITS_MS,
  budgetMs = COLUMN_WRITE_BUDGET_MS,
  onAttempt = () => {},
  superseded = () => false,
} = {}) {
  const startedAt = now();
  let attempts = 0;
  let lastErr = null;
  for (let i = 0; i < waits.length; i += 1) {
    if (superseded()) return { superseded: true, attempts };
    if (i) await sleep(waits[i]);
    if (i && now() - startedAt > budgetMs) break;
    attempts += 1;
    onAttempt(attempts);
    try {
      return { hidden: await send(want), attempts };
    } catch (err) {
      lastErr = err;
      if (err && err.final) break;
    }
  }
  const seconds = Math.max(1, Math.round((now() - startedAt) / 1000));
  throw Object.assign(
    new Error(`the panel did not save it after ${attempts} tries over ${seconds}s: ${String((lastErr && lastErr.message) || lastErr || "no answer")}`),
    { attempts, lastErr },
  );
}

async function saveChartColumns(hidden, opts = {}) {
  // Canonical order, so the file does not depend on the order the reader clicked the switches - and every switch
  // (the chip's included) is in the list, so a save never drops the chip's own entry.
  const ids = chartToggleIds();
  const want = ids.filter((id) => hidden.includes(id));
  // Every press owns a number: a retry loop for an older press must not overwrite a switch the reader moved while
  // it waited, and its answer must not repaint the row the newer press is holding.
  const mine = (state.chartColsSaveSeq || 0) + 1;
  state.chartColsSaveSeq = mine;
  state.chartColsPending = want.slice();
  paintChartColumns("saving…");
  try {
    const out = await writeChartColumns(want, {
      ...opts,
      superseded: () => state.chartColsSaveSeq !== mine,
      onAttempt: (n) => {
        if (n > 1) paintChartColumns(`still trying (attempt ${n})…`);
      },
    });
    // A switch moved while this attempt was in flight belongs to the newer press: its answer, and this one, must not
    // land on the row the newer press is holding. `superseded` is only tested between attempts, so the press that
    // was already waiting on the socket is caught here, on the way out.
    if (out.superseded || state.chartColsSaveSeq !== mine) return;
    // The server's answer is the truth, not the list the page asked for: the route normalises the ids, their order
    // and the action floor, so the boxes and the chart agree with what the next boot will read.
    state.settings.hiddenColumns = out.hidden;
    state.chartColsPending = null;
    // The chart is a TABLE: a hidden column is one missing cell in the header and in every row of every project, so
    // the board is rebuilt rather than patched. The column fit is scheduled by that rebuild.
    renderAll();
    paintChartColumns();
    showBanner(chartColumnsSentence(state.settings.hiddenColumns));
  } catch (err) {
    if (state.chartColsSaveSeq !== mine) return;
    // A genuine failure: the switch goes back to the file's list, and the row says what actually happened.
    state.chartColsPending = null;
    paintChartColumns(String((err && err.message) || err), true);
  }
}
// ---- end chart column switches

$("chart-cols")?.addEventListener("change", () => {
  const holder = $("chart-cols");
  if (!holder) return;
  const hidden = [...holder.querySelectorAll("[data-chart-col]")].filter((b) => !b.checked).map((b) => b.dataset.chartCol);
  void saveChartColumns(hidden);
});
$("btn-cols-all")?.addEventListener("click", (e) => {
  e.preventDefault();
  const holder = $("chart-cols");
  if (holder) for (const box of holder.querySelectorAll("[data-chart-col]")) box.checked = true;
  void saveChartColumns([]);
});

// The chart's own arrow: one press shows this project every tree, or holds the stale ones back again.
document.addEventListener("click", (e) => {
  const btn = e.target.closest ? e.target.closest("[data-age-toggle]") : null;
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  toggleShowOld(btn.dataset.ageToggle);
});
