// board-scaffold.js - the board's shared scaffolding: the element builders every surface still draws with, and the
// panel wiring that keeps each of them current in place. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is 17,689 lines and one file is one lane: every row repaint, every card
// repaint and every settings applier lands in it. docs/reports/module-map-2026-11-08.html names this cut as item 2
// of "The remaining lane" - "public/app.js's board scaffolding: the element builders and the panel wiring that
// every remaining surface still shares. It is the dom.js cut repeated on what dom.js left behind." That is what
// this file is: the row's chip strip and its agent badge, the project header's counts and its host strip, the
// row's expanded detail block with its TODO strip, the refresh offer card, and the panel map and liveness reads
// all of them ask. 45 declarations moved line for line - every body is byte identical to its text in app.js at
// 4829d3c, compared after CRLF normalisation - and not one call site was touched. What render-projects.js and
// render-jobs.js already carry was not re-cut: the row template and the project section stay in the first, the
// job card and its turns in the second.
//
// WHAT IS HERE
//
//   the panel map        panelMapCache, panelMap, invalidatePanelMap, agentsByPathCache, threadRowKeyCache,
//                        agentsByPath, agentsFor and knownThreads: which panel agents belong to which worktree,
//                        memoized per job change because a row asks on every paint
//   the liveness reads   LIVE_STATUS, turnLive, approvalLive, convLive, agentsRunning, isAgentRunning, panelFor and
//                        isRowLive: the two questions every chip, badge and row asks - is this turn live, and is
//                        this row live
//   the row's evidence   hermesTitle, sigChips, paintRowChips, livenessLines, agentBadgeHtml and repaintAgentState:
//                        the chip strip in a row's age cell, the tooltip naming the session behind each chip, the
//                        liveness evidence block, the panel badge, and the one painter an event and an answer both
//                        call
//   the project header   headTitle, chipsHtml, hostChipHtml, hostPanelHtml, repaintHostPanel, proposeHostMapping and
//                        saveHostMapping: the title's tooltip, the counts strip, the host chip, and the Discover
//                        strip that proposes a mapping and writes one only when the reader presses
//   the rules            rulesChipHtml, refreshRulesChip, rulesFor, projectBarsHtml, repaintBars, repaintBar,
//                        barsOf, openBar, closeBar, proposeHostMapping's bar half, rulesBarHtml, ruleRowHtml,
//                        toggleRulesBar, closeRulesBar, addRule, editRule, moveRule, deleteRule and saveProjectRules:
//                        the chip beside the host chip, the grey strip's STACK of bars, and the editor in the rules
//                        bar that adds, edits, reorders and deletes a project's one-line rules
//   the turnover         turnoverChipHtml, refreshTurnoverChip, turnoverFor, turnoverKindSentence, turnoverBarHtml,
//                        turnoverPairSentence, toggleTurnoverBar, closeTurnoverBar, saveProjectTurnover,
//                        saveProjectTurnoverPolicy, and the gone branches' fold (turnoverGoneTableHtml,
//                        turnoverGoneVerdict, toggleTurnoverGone): the head line's fourth chip, and the bar that names
//                        the branch a tree cut for this project starts from and rolls back into, beside the base it is
//                        read from and the policy that decides a new one is added - each control's sentence is drawn
//                        from the stored base and from the route's own labels, never from whether the branch field is
//                        full. The bar COUNTS its branches and folds the ones that no longer resolve into one row each
//                        (queue row 1383); the names and keys are the rows, never a sentence above them.
//   the gate             gateChipHtml, refreshGateChip, gateBarHtml, gateBarOpen, gateSummary, gateLine,
//                        toggleGateBar, closeGateBar, addGateVerify, dropGateVerify, gateVerifyTyped and
//                        saveProjectGate: the head line's fifth chip, and the bar that records the fast command, the
//                        verify list and the full-suite policy this project's workers are briefed with - the candidates
//                        come from the route's own read of the checkout, and nothing in the bar runs anything
//   the landing          landingChipHtml, refreshLandingChip, landingBarHtml, landingOf, landingSummary, landingLine,
//                        landingModes, landingModeLabel, landingSentence, toggleLandingBar, closeLandingBar and
//                        saveProjectLanding: the chip beside the gate's, showing the mode IN FORCE for this project's
//                        turnover containers (pr-only parks the row on the reviewer, self-merge lands the PR), and the
//                        one-select bar that writes it through POST /api/project-landing - the record the prompt
//                        composer reads, and nothing in the bar runs anything
//   the row's detail     gitSubHtml (one folded file strip), DESC_SENTENCE_BREAK and descLines (the description as
//                        bullets), refreshClock (the refresh journal's wall clock) and detailHtml, the whole
//                        tr.detail block: merge state, description, TODO, liveness, the agent slots and the idle
//                        sessions the row offers to revive
//   the TODO strip       TODO_GLYPH, todoAge, todoOldest, todoLine, todoItemsOf, todoJournalOf, todoPeekFor,
//                        repaintTodoBlock and todoBlockHtml: folded it reads the oldest open item (the row's own
//                        `oldest` from the snapshot, or the items when the page holds them), unfolded every item with
//                        its facts and its controls - the items themselves read per worktree by app.js loadTodoList
//   the refresh offer    refreshOfferHtml, paintRefreshOffer, paintRefreshOffers and clearRefreshOffer: the card the
//                        row's own refresh opens, placed under its row and repainted after a project rebuild
//   the two chips        resultChipHtml, collisionDiamondHtml, rowChipInner, toggleRowChip, paintRowChipMarkers and
//                        paintRowChipPops: the result card as a ONE-LINE chip in the name strip, and the collision card
//                        behind the row's ONE diamond - a real 24x24 button that says the state and the count in words
//                        and opens the card listing every pair on that worktree. The expansion is remembered per row
//                        and per card in the browser's own store, so a repaint does not slam a card shut
//   the frame's age      frameMarkerOf and frameStampOf: the marker the boot frame carries (snapshotFrame) read off
//                        the payload's first bytes without parsing it, and the words the header draws for it - the
//                        cached frame's age, "age unknown" when it cannot be measured, and the line that replaces it
//                        once this process assembles its own frame
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   state                the page's state literal: rows, jobs, projects, hosts, hostPanel, bars, rulesBar,
//                        refreshOffers, todoOpen, todoDraft, todoFactsOpen, gitOpen, gitSubOpen, liveOpen, openDescs,
//                        expandedProjects
//   the formatters       esc, keyOf, relTime and fmtAgo (public/core/dom-format.js)
//   the record reads     conversations and panelAgentsByPath, chartTopLimit, chartTopSplit and wtColspan
//                        (public/charts.js), orderedAgents and markUnder (public/render-projects.js)
//   the builders that    addAgentBarHtml, ownerDetailHtml and pushControlsHtml, which stay in app.js
//   stay in app.js
//   the writers          apiFetch and resync (public/core/transport.js), showBanner
//   the repaint targets  paintAgentBadges (public/render-jobs.js), refreshChips and reorderProjects
//                        (public/render-projects.js)
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `const` or `let` is a binding every other script reads by
// bare name. This file DECLARES, with two exceptions, only: no top-level statement, no listener and no read of an
// app.js binding while it loads (panelMapCache, agentsByPathCache, threadRowKeyCache, LIVE_STATUS,
// DESC_SENTENCE_BREAK, TODO_GLYPH and ROWCHIP_STORE_KEY are literal initialisers). The exceptions are the CHIPS'
// OWN WIRING at the end of their block: a document-level click, keydown and scroll handler and a window resize
// handler for the two cards behind the row's chips, registered beside the markup that draws them so the chips are
// one file's feature rather than three files' shared secret. They read `state` and the page's helpers only when
// they fire, never while this file loads, so being loaded before app.js still costs nothing.
// public/app.js re-exports these names on window.WMApp.scaffold.

// The panel map: which panel agents belong to which worktree, and the liveness reads every chip and row asks.
// The panel's own agents are the freshest evidence there is — we are literally driving the process
// — so the chip and the row's liveness must follow the job list, not the last git scan. The map is
// memoized per job change because sigChips runs once per row.
let panelMapCache = null;

function panelMap() {
  if (!panelMapCache) panelMapCache = panelAgentsByPath();
  return panelMapCache;
}

function invalidatePanelMap() {
  panelMapCache = null;
  agentsByPathCache = null;
  threadRowKeyCache = null;
}

// Agents grouped by the worktree that OWNS them (set when the agent was created), so a row can
// list its own agents. Conversations with no owner are "homeless" and stay in the Agents panel.
let agentsByPathCache = null;

// thread -> worktree row key, for turning an event into life on a row. Rebuilt with the panel maps.
let threadRowKeyCache = null;

function agentsByPath() {
  if (agentsByPathCache) return agentsByPathCache;
  const map = new Map();
  for (const c of conversations()) {
    const owner = c.latest.ownerPath || c.first.ownerPath || null;
    if (!owner) continue;
    const k = normPath(owner).toLowerCase();
    const list = map.get(k) || [];
    list.push(c);
    map.set(k, list);
  }
  agentsByPathCache = map;
  return map;
}

function agentsFor(row) {
  return agentsByPath().get(normPath(row.path).toLowerCase()) || [];
}

// Threads that already have a card somewhere on the board, so a session the row reports is never
// offered for revival when it is already there.
function knownThreads() {
  return new Set([...state.jobs.values()].map((j) => j.thread || j.id));
}

// A turn is live while it runs - and a turn parked on an approval is still live: the agent is inside the turn,
// waiting on the reader, not finished with it. Counting a parked turn as done is what let a worktree badge say
// "2 awaiting approval" and show no running count at all. A turn HELD on the gateway's 429 cap is live for the
// same reason in the other direction: it has no run id yet, but it owns its thread and its worktree, so it must
// not read as a finished turn (the reply queue and the "is this thread busy" checks both ask this).
const LIVE_STATUS = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);

// The statuses the panel RECORDED as the end of a turn. A terminal status outvotes every lingering record: a settled
// run whose question or approval was left behind (closed, or cleared by the settle) still read "running 182m3s" over a
// body that already said the result was ready, because a question record alone was enough to keep it live. The one
// deliberate exception is `interrupted`: the gateway can still be inside a turn whose stream died, so an interrupted
// turn parked on an open question stays live - that is the comment below, and it still holds.
const TERMINAL_STATUS = new Set(["done", "failed", "cancelled"]);

function turnLive(t) {
  if (!t) return false;
  if (t.status && TERMINAL_STATUS.has(String(t.status))) return false;
  if (t.status && LIVE_STATUS.has(String(t.status))) return true;
  // A run parked on a question is live for the same reason a parked approval is: the agent is inside the turn,
  // waiting on the reader, not finished with it. It matters twice over here - the card's question block is drawn
  // only for a live turn, so a status this list does not name (an `interrupted` turn whose stream was lost while the
  // gateway still holds its prompt) would drop the question off the card entirely.
  if (t.question && !t.questionDone) return true;
  return Boolean(t.approval && !t.approvalDone);
}

// An approval is only a question while the gateway is still holding it. The window is the gateway's own
// (`approvals.timeout`, carried on the request when it arrives): past it the gateway denies the command by itself
// and moves the turn on, so every place that says "waiting on you" asks this first. An approval with no window at
// all (an older panel record, restored from the store) is left alone rather than guessed at.
function approvalLive(a) {
  if (!a) return false;
  const deadline = Number(a.deadline);
  return !Number.isFinite(deadline) || Date.now() < deadline;
}

// A conversation is live if any of its turns is - not just the newest one. A parked turn can sit behind a newer
// finished one, and asking only `latest` reported such an agent as not running.
function convLive(c) {
  if (!c) return false;
  if (turnLive(c.latest)) return true;
  return (c.turns || []).some(turnLive);
}

function agentsRunning(list) {
  return list.filter(convLive).length;
}

function isAgentRunning(conv) {
  return convLive(conv);
}

function panelFor(row) {
  return panelMap().get(normPath(row.path).toLowerCase()) || null;
}

// A row is live if a signal fired OR one of our agents is running in it right now.
function isRowLive(row) {
  return Boolean(row.live) || Boolean(panelFor(row)?.running);
}

// The row's evidence: the chip strip, its tooltip, the liveness block, the badge and the one painter.
// The chip's tooltip: what the evidence is, then which sessions it is — numbered, one per line. A native
// tooltip honors the newlines, so the list reads as a list instead of one long run-on line.
function hermesTitle(head, titles) {
  const list = (titles || []).map((x) => String(x || "").trim()).filter(Boolean);
  if (!list.length) return head;
  const numbered = list.map((x, i) => `${i + 1}. ${x}`).join("\n");
  return `${head}\n\n${numbered}`;
}

function sigChips(row) {
  const s = row.signals || {};
  const out = [];
  // The label says only WHO the evidence is (a Hermes session external to this panel). Whether it is
  // working right now lives in the tooltip: "hermes running" read as a second kind of chip.
  if (s.hermes?.on) {
    const head = s.hermes.running
      ? "A Hermes agent external to this application is actively taking turns in this worktree."
      : `Hermes session open here${s.hermes.matched === "work" ? " — placed by its newest tool calls, not its start directory" : ""}.`;
    out.push(`<span class="sig sig-hermes" title="${esc(hermesTitle(head, s.hermes.titles))}">⧉ hermes</span>`);
  }
  if (s.claude?.on) {
    const head = s.claude.running
      ? "A Claude Code session external to this application is actively taking turns in this worktree."
      : `Claude Code session open here${s.claude.matched === "work" ? " — placed by its newest tool calls, not its start directory" : ""}.`;
    out.push(`<span class="sig sig-claude" title="${esc(hermesTitle(head, s.claude.titles))}">⧉ claude</span>`);
  }
  if (s.board?.on) out.push(`<span class="sig sig-board" title="board entry, PID alive now: ${esc((s.board.entries || []).map((e) => e.pid).join(', '))}">● board</span>`);
  if (s.ports?.on) out.push(`<span class="sig sig-port" title="dev server listening: ${esc((s.ports.listening || []).join(', '))}">:${esc((s.ports.listening || []).join(' :'))}</span>`);
  if (s.files?.on) out.push(`<span class="sig sig-files" title="files edited ${relTime(s.files.at)} ago">✎ files</span>`);
  // The row's panel agents are already drawn as the ⧉ badge beside its name — same count, same running
  // state — so a second "⧉ panel" chip here just said it twice. The badge opens the row and its agents.
  return out.join("");
}

// Repaint only the chip strip of one row, so a turn starting/finishing lands instantly instead of
// waiting for that row's next scan (which can be 45-90s away).
function paintRowChips(row) {
  const cell = document.querySelector(`td.age[data-key="${CSS.escape(keyOf(row.project, row.path))}"]`);
  const holder = cell?.querySelector(".sigs");
  if (!holder) return;
  const html = sigChips(row);
  if (holder.innerHTML !== html) holder.innerHTML = html;
}

function livenessLines(row) {
  const s = row.signals || {};
  const lines = [];
  if (s.hermes?.on)
    lines.push(
      `Hermes session active here${s.hermes.running ? " (a turn is executing right now)" : ""}: ${(s.hermes.titles || []).map((t) => `"${t}"`).join(" · ")}` +
        (s.hermes.matched === "work" ? " — placed by its newest tool calls, not its start directory" : ""),
    );
  else if (s.hermes?.idle) lines.push(`Hermes session open here but idle (${s.hermes.idle})`);
  if (s.claude?.on)
    lines.push(
      `Claude Code session active here${s.claude.running ? " (a turn is executing right now)" : ""}: ${(s.claude.titles || []).map((t) => `"${t}"`).join(" · ")}` +
        (s.claude.matched === "work" ? " — placed by its newest tool calls, not its start directory" : ""),
    );
  else if (s.claude?.idle) lines.push(`Claude Code session open here but idle (${s.claude.idle})`);
  if (s.board?.on) lines.push(`Board: PID ${(s.board.entries || []).map((e) => e.pid).join(", ")} — alive now`);
  else if (s.board?.dead) lines.push(`Board: ${s.board.dead} entr${s.board.dead === 1 ? "y" : "ies"}, none with a live PID`);
  if (s.ports?.on) lines.push(`Dev server: :${(s.ports.listening || []).join(", ")} listening`);
  else if (s.ports?.declared?.length) lines.push(`Dev server: declared :${(s.ports.declared || []).join(", ")} — nothing listening`);
  if (s.files?.on) lines.push(`Files edited ${relTime(s.files.at)} ago`);
  lines.push(row.live ? `Verdict: live via ${row.liveWhy || "?"}` : "Verdict: not live — no session, board entry or listening port");
  return lines;
}

// One badge per row saying how many agents this worktree owns, and how many are running.
function agentBadgeHtml(row) {
  const mine = agentsFor(row);
  if (!mine.length) return "";
  const running = agentsRunning(mine);
  // A parked approval is the one state that needs the reader, and it used to be invisible the moment
  // the row was collapsed — the badge only ever said "running".
  // `approvalDone` is deliberately absent: a turn whose FIRST approval was answered is not thereby un-parked when
  // its SECOND one arrives, and this badge is how the reader is told a human is needed (docs/steer-refusal.md §1.4).
  const waiting = mine.filter((c) => (c.turns || []).some((t) => approvalLive(t.approval) && turnLive(t))).length;
  const cls = waiting ? "sig-approval" : running ? "sig-panel" : "sig-panel-done";
  const bits = [waiting ? `${waiting} awaiting approval` : null, running ? `${running} running` : null].filter(Boolean);
  return `<button class="sig ${cls}" data-open-row="${esc(keyOf(row.project, row.path))}" title="${mine.length} agent${mine.length === 1 ? "" : "s"} owned by this worktree${waiting ? `, ${waiting} parked on a permission request — click to answer it` : running ? `, ${running} running` : ""} — click to open the row and its agents">⧉ ${mine.length}${bits.length ? ` · ${bits.join(" · ")}` : ""}</button>`;
}

function repaintAgentState() {
  invalidatePanelMap();
  for (const row of state.rows.values()) paintRowChips(row);
  // The ⧉ badge in a row's name cell carries "awaiting approval", so it has to be repainted here too —
  // it is not part of the chips, and it was the one thing left stale after an answer.
  paintAgentBadges();
  for (const name of state.projects.keys()) refreshChips(name);
  // An agent starting or finishing changes where its project belongs: bring it up (or let it settle)
  // without waiting for the next 30s snapshot, in every folder the reader is not working in.
  reorderProjects();
  // The HOT AGENTS bolt is drawn from the same list and by the same rule: a turn starting or stopping is exactly
  // when the marker has to appear or go, and this is the seam every turn change already passes through.
  paintHotButton();
  // Focus mode draws only the trees a live panel is working in, so a turn starting or stopping moves the board
  // itself. `repaintFocus` repaints only when that set actually changed (app.js owns the predicate).
  if (typeof repaintFocus === "function") repaintFocus();
}

// The project header: its title tooltip, its counts strip, and the host chip with its Discover strip.
function headTitle(name) {
  const open = projectDrawsOpen(name);
  // Focus mode draws every project that holds a live row expanded, so the header must not offer a fold the mode will
  // not make: name the gesture that does work instead.
  const what = focusModeOn() && projectHasFocusRow(name)
    ? "focus mode draws every project with a live panel expanded - double-click the header bar to fold projects again"
    : `${open ? "minimize" : "expand"} ${name}`;
  return `${what} - Ctrl+click to colour this project, Ctrl+Shift+click to clear it`;
}

function chipsHtml(name) {
  const rows = [...state.rows.values()].filter((r) => r.project === name);
  // THE TREE COUNT IS A TREE COUNT (queue row 1457). public/core/worktree-count.js is the one rule for what a worktree
  // row is, and it is read here every time this strip is drawn. It used to be `rows.length` - every row the chart holds
  // - so a turnover CONTAINER row (a branch with no worktree) and the ORPHAN group were counted as trees: the capsule on
  // ruleset-multi read 24 where `git worktree list` listed 14, and 10 of those rows were containers and the group. The
  // number is never a stored total and never read from `lastScanAt`, so a tree the panel removes or prunes leaves it on
  // the same event that takes its row, not at the next scan. It is read FIRST because the bar's own sentence states the
  // same number (`counts(rows, { worktrees })`), and two numbers on one strip may not differ.
  //
  // AND THE ROWS THE CHART IS HOLDING BACK ARE PART OF THAT ONE SENTENCE, NOT A CAPSULE OF THEIR OWN (queue row 1388).
  // A project whose chart draws the top N used to grow a second capsule reading "35 more hidden" beside this one - the
  // only chip in the strip that reported on the CHART rather than on the project - and the reader asked for it to go.
  // The fact had to survive it: "47 worktrees" is a quiet lie whenever the fold is holding trees back. So the count is
  // handed to the one rule that writes the capsule's sentence, which appends it as that sentence's last clause, and
  // the same sentence is the capsule's accessible name. `held` is the chart's own number (chartTopSplit: the rows below
  // the top N in newest-activity order, the same number the chart's bottom arrow prints) and it is 0 the moment that
  // chart is asked for everything. The capsule's LABEL is left alone: "47 worktrees" is what three other surfaces on
  // this row state (the bar's denominator, its sentence and the server's `worktreeCount`), so a "47 of 82" label here
  // would put the chart's fold into a number a reader compares with `git worktree list` - the tooltip is where that
  // fact belongs.
  const topCount = chartTopLimit();
  // ASKED OF THE CHART, NOT WORKED OUT AGAIN (queue row 1419): the strip and the chart's own arrow print the same
  // number, and this was the one place that rebuilt the split beside them - a sort inside a rebuild that had already
  // worked the project's rows out. chartHeldChipCount reads that same answer and applies the reader's "show the rest"
  // choice, which is the only difference the strip ever had.
  const held = chartHeldChipCount(name);
  const trees = wtWorktreeCount.read(rows, { at: state.projects.get(name)?.lastScanAt || null, held, topCount });
  // THE FOUR VERDICT COUNTS ARE ONE BAR NOW (public/core/project-tally.js). The reader said he reads none of the
  // four capsules - "N merged", "N no commits", "N unmerged", "N dirty" - and reads only the violet panels one;
  // the mix is one proportional bar, and the exact numbers, `N safe to remove` with them, are SPOKEN on its
  // aria-label, its title and the panel its hover opens instead of being drawn as four more capsules.
  // THE BAR COUNTS THE PROJECT'S TREES, NOT ITS CHART ROWS (queue row 1457). A container row's verdict is empty, and an
  // empty verdict falls through every test into "unmerged": on ruleset-multi the bar painted the nine container rows and
  // the orphan group as ten trees with work waiting to merge. The rows it is handed are the worktree rows, so the bar's
  // denominator, its segments and the number its own sentence opens with are the capsule's number.
  //
  // THE "N RECLASSIFYING" CHIP IS INSIDE THAT BAR (row 1159): a row whose verdict is still being computed is the
  // bar's OWN last segment, a clear share with the card showing through it, so the count that used to be a separate
  // capsule is `N still classifying` on that same aria-label, title and hover. Nothing counts it twice and no chip
  // counts it separately, because a stale verdict is painted instead of counted as one.
  // THE BAR IS THE GROUP'S LAST ELEMENT (row 1148). It used to be pushed third, in the slot the four capsules held,
  // so every chip after it - serving, hermes, claude, the violet panels one, attention - drew to its
  // right. The reader asked for it all the way on the right, so it is the one thing emitted after every other chip;
  // its own markup, segments, hover and aria are untouched.
  const tally = wtProjectTally.counts(rows.filter(wtWorktreeCount.isWorktree), { worktrees: trees.worktrees });
  const serving = rows.filter((r) => r.signals?.ports?.on).length;
  // Every agent whose home is a row in this project. Violet while any of them is working; amber as
  // soon as they are all idle, because "a live panel" is only true when something is actually running.
  const panelAgents = rows.flatMap((r) => agentsFor(r));
  const panelAgentCount = panelAgents.length;
  const panelRunningCount = panelAgents.filter(convLive).length;
  // THE TREES, ONE CAPSULE, WITH THE FOLD IN ITS ONE SENTENCE. `role="img"` is what makes that long sentence a name a
  // screen reader actually announces (the tally bar at the end of this strip is built the same way: a bare aria-label
  // on a generic span is dropped by assistive tech), and the reader asked for the held count to reach a screen reader
  // too, not only the pointer.
  const out = [`<span class="chip" role="img" aria-label="${esc(trees.say)}" title="${esc(trees.say)}">${trees.label}</span>`];
  // THE BRANCHES WITH NO WORKTREE, IN ONE NUMBER WITH ITS OWN LABEL (queue row 1783). This slot used to draw
  // "41 turnover branches with no tree" while the sweep beside it printed "treeless 63", and both were right: the chip
  // counted the turnover NAMES the chart draws as container rows and the sweep counted every local head with no
  // worktree - cleanup/, backup/, keep/, salvage/, fix/ and stranded/ names included. Nothing on either surface said
  // that, so the reader reconciled two numbers by hand. The chip is now the SWEEP'S number, derived by the one function
  // both of them use (public/core/no-tree-count.js `counts`, through lib/turnover-prune.js `sweepCounts`), fed from the
  // split the panel stamps on the project from its own ref read (server.js `checkTurnoverRefs`) and, once a dry run has
  // answered in this pane, from that plan's own counts - so the chip and the COUNTS block one line under it cannot
  // disagree. The label names the set and, when a sweep has measured it, the deletable half; the tooltip carries the
  // definition, the age and the narrower turnover number the chart's container rows still are.
  const sweepBar = sweepBarOf(name);
  const noTree = wtNoTreeCount.read({
    project: name,
    split: state.projects.get(name)?.turnoverRef?.split || null,
    sweep: sweepBar?.counts ? { ...sweepBar.counts, at: sweepBar.at || "" } : null,
    containers: trees.containers,
  });
  if (noTree.count) out.push(`<span class="chip" title="${esc(noTree.say)}">${esc(noTree.label)}</span>`);
  // THE SWEEP'S PRESS SITS BESIDE THE COUNT IT CLEANS UP (queue row 1719). It used to be drawn only for a project with
  // container rows, which is a NARROWER set than the one the press acts on: a checkout whose treeless branches are all
  // cleanup/ or fix/ names had no count and no press at all. The count is the sweep's now, so the press follows it.
  if (noTree.count) out.push(sweepPressHtml(name));
  if (trees.stale) out.push(`<span class="chip warn" title="${esc(trees.staleSay)}">${trees.staleLabel}</span>`);
  // NOTHING IS PUSHED FOR THE CHART'S FOLD (queue row 1388): the rows this chart is holding back are the last clause of
  // `trees.say` above, so a project whose chart is collapsed still says how many of its trees are below the top N - on
  // the capsule that is already there - and the strip grows no second capsule to say it.
  if (serving) out.push(`<span class="chip info">${serving} serving</span>`);
  // Violet in both states, like the ⧉ hermes chip: this is a Hermes-agent fact, not a warning. Amber
  // made every project with finished agents look like it wanted attention; the tooltip still says how
  // many are running right now.
  // How many agents are working RIGHT NOW, from every source: the panel's own cards and any Hermes
  // session (CLI or otherwise) whose turn is leased. The split is in the tooltip, so the chip stays the
  // answer to one question — "is anything running".
  // Hermes agents that are NOT this panel's, read the way the panel chip is: how many sessions the project
  // has, and how many of them are executing right now. Grey while they are all sitting there, violet as soon
  // as one is running, so the colour answers "is someone working" without parsing the numbers.
  const hermesRunning = rows.reduce((n, r) => n + (Number(r.signals?.hermes?.running) || 0), 0);
  const hermesIdle = rows.reduce((n, r) => n + (Number(r.signals?.hermes?.idle) || 0), 0);
  const hermesTotal = hermesRunning + hermesIdle;
  if (hermesTotal) {
    const busy = hermesRunning > 0;
    const head = busy
      ? `${hermesTotal} Hermes session${hermesTotal === 1 ? "" : "s"} from outside this panel in this project · ${hermesRunning} executing a turn right now`
      : `${hermesTotal} Hermes session${hermesTotal === 1 ? "" : "s"} from outside this panel in this project · none executing right now`;
    const titles = rows.flatMap((r) => [
      ...(r.signals?.hermes?.titles || []),
      ...((r.signals?.hermes?.idleList || []).map((s) => s.title).filter(Boolean)),
    ]);
    const tag = busy ? ` · ${hermesRunning} running` : "";
    out.push(
      `<span class="chip hermes${busy ? " on" : ""}" title="${esc(hermesTitle(head, titles))}">${hermesTotal} hermes${tag}</span>`,
    );
  }
  // Claude Code sessions, counted the same way as the Hermes ones above.
  const claudeRunning = rows.reduce((n, r) => n + (Number(r.signals?.claude?.running) || 0), 0);
  const claudeOpen = rows.reduce((n, r) => n + (r.signals?.claude?.on ? (r.signals.claude.titles || []).length : 0) + (Number(r.signals?.claude?.idle) || 0), 0);
  if (claudeOpen) {
    const busy = claudeRunning > 0;
    const head = `${claudeOpen} Claude Code session${claudeOpen === 1 ? "" : "s"} from outside this panel in this project · ${busy ? `${claudeRunning} executing a turn right now` : "none executing right now"}`;
    const titles = rows.flatMap((r) => r.signals?.claude?.titles || []).filter(Boolean);
    out.push(
      `<span class="chip claude${busy ? " on" : ""}" title="${esc(hermesTitle(head, titles))}">${claudeOpen} claude${busy ? ` · ${claudeRunning} running` : ""}</span>`,
    );
  }
  // The panel's own agents: how many cards, and how many of them are executing. The colour IS the state —
  // violet while something runs, grey while the panel is quiet — so a reader does not have to parse the
  // number to know whether anything is working.
  if (panelAgentCount) {
    const trees = rows.filter((r) => agentsFor(r).length).length;
    const busy = panelRunningCount > 0;
    const title = `${panelAgentCount} agent card${panelAgentCount === 1 ? "" : "s"} across ${trees} worktree${trees === 1 ? "" : "s"} in this project${busy ? ` · ${panelRunningCount} running right now` : " · none running"}`;
    const tag = busy ? ` · ${panelRunningCount} running` : "";
    const body = `⧉ ${panelAgentCount} panel${panelAgentCount === 1 ? "" : "s"}${tag}`;
    // Always a button: busy it jumps to the agent that is working, quiet it jumps to the top agent card.
    const cls = `chip${busy ? " agents" : ""} chip-jump`;
    const hint = busy ? "click to jump to the running agent" : "click to jump to the top agent";
    out.push(
      `<button type="button" class="${cls}" data-jump-panel="${esc(name)}" data-jump-running="${busy ? "1" : "0"}" title="${esc(title)} — ${hint}">${body}</button>`,
    );
  }
  // ONE CHIP FOR EVERYTHING WAITING ON A HUMAN. It used to be an amber span that could not be pressed; it is a real
  // button now, counting the agents parked on a permission request (the same rule as the row's badge: the park on the
  // card is the signal, not the record of an earlier answer) PLUS the clarify questions this project is still waiting
  // on. It exists only when that sum is above zero, and its press lands where the wait is - the approvals dock while
  // an approval is waiting, the clarify history otherwise (app.js's delegated press, `data-jump-attention`).
  const parkedTurns = panelAgents
    .flatMap((c) => (c.turns || []).filter((t) => approvalLive(t.approval) && turnLive(t)))
    .filter(Boolean);
  const attention = wtProjectTally.attention({
    approvals: panelAgents.filter((c) => (c.turns || []).some((t) => approvalLive(t.approval) && turnLive(t))).length,
    clarifies: clarifyWaitingFor(name),
    project: name,
  });
  if (attention) out.push(attentionChipHtml(name, attention, parkedTurns.map((t) => t.approval?.id).filter(Boolean)));
  // LAST, ALWAYS: the coloured bar closes the group, so nothing - a chip added here later included - can draw to
  // its right. Same markup, segments, hover and aria as before; only its place in the group moved (row 1148).
  out.push(tallyChipHtml(tally));
  return out.join("");
}

// The mix as ONE capsule: a proportional bar of the project's merged / no-commits / unmerged / dirty rows. No number
// is drawn - the exact counts and `N safe to remove` are the chip's accessible name, its title and the panel its
// hover opens (`.chip-hover`) - so the strip spends one capsule where it spent five. The segments come from
// public/core/project-tally.js, which also says why a dirty tree counts twice.
function tallyChipHtml(tally) {
  const say = wtProjectTally.barSay(tally);
  const note = wtProjectTally.barNote(tally);
  const segs = wtProjectTally
    .segments(tally)
    .map((s) => `<span class="tally-seg ${s.cls}" style="flex-grow:${s.count}"></span>`)
    .join("");
  return (
    `<span class="chip tally" role="img" aria-label="${esc(say)}" title="${esc(say)}">` +
    `<span class="tally-track">${segs}</span>` +
    `<span class="chip-hover" aria-hidden="true">${esc(note)}</span>` +
    `</span>`
  );
}

// The clarify half of the attention chip: the questions this project is still WAITING on. The source is the page's own
// live read of /api/clarify/history?cards=1 (public/clarify-history.js) - every card that is waiting carries the
// `project` it was asked from, written at ask time by lib/jobs.js - so this reads a list the page already keeps current
// (a 4 s tick and every job frame) and never fires a second fetch of its own.
//
// WAITING, NOT MERELY LISTED (queue row 1741). The route puts a card in `open` only while it is waiting - its asking
// run is live, its cap has not passed, it is not queued behind another card - and a card whose run has ended rides in
// `late` instead, answerable as a reply and never counted here. The `waiting !== false` guard is the second half of
// the same rule: a payload from an older build has no such field and its cards count as they always did, while a card
// that says it is not waiting can never be counted however it arrived.
function clarifyWaitingFor(name) {
  const cards = typeof clarifyHist !== "undefined" ? clarifyHist?.cards?.open : null;
  if (!Array.isArray(cards)) return 0;
  const want = String(name || "");
  return cards.filter((c) => String(c?.project || "") === want && c?.waiting !== false).length;
}

// The one chip that says a human is needed here, and where pressing it goes. `words.surface` is what the press opens;
// `approvalIds` is the first card to scroll to, so the dock opens ON the question rather than at its top.
function attentionChipHtml(name, words, approvalIds) {
  const first = (approvalIds || [])[0] || "";
  return (
    `<button type="button" class="chip sig-approval chip-attention" data-jump-attention="${esc(name)}" data-attention-surface="${esc(words.surface)}"${first ? ` data-attention-approval="${esc(first)}"` : ""}` +
    ` aria-label="${esc(words.say)}" title="${esc(words.say)}">\u26a0 ${esc(words.label)}` +
    `<span class="chip-hover" aria-hidden="true">${esc(words.say)}</span></button>`
  );
}

// The attention chip's press, in app.js's delegated block beside the violet panels chip's. It reuses the two gestures
// the page already owns rather than inventing a third: the dock's unfold is the same one `[data-approval-jump]` makes
// (unfold, then scroll its own list - scrollIntoView on a fixed dock only moves the page), and the clarify history is
// opened by its own opener, SCOPED to this project - the list is the array this chip counted, not a text search over
// the store that could match another project's question or miss a card whose words do not carry the name (row 1741).
function jumpToProjectAttention(project, { surface = "", approval = "" } = {}) {
  const name = String(project || "");
  if (surface !== "approvals") {
    if (typeof window.clarifyHistoryOpenProject === "function") window.clarifyHistoryOpenProject(name);
    else if (typeof window.clarifyHistoryOpenSearch === "function") window.clarifyHistoryOpenSearch();
    return true;
  }
  const dock = document.getElementById("approvals");
  try {
    localStorage.setItem(APPROVALS_FOLDED_KEY, "0"); // a jump always unfolds: the cards live inside
  } catch {
    /* the jump still happens */
  }
  if (typeof applyApprovalsFold === "function") applyApprovalsFold(dock);
  // A record that arrived after the dock's last paint is drawn now: the press is on the card it counted.
  if (typeof renderApprovals === "function") renderApprovals();
  const card = approval ? document.querySelector(`.approval[data-approval="${CSS.escape(approval)}"]`) : null;
  if (card) {
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    card.classList.add("jump");
    setTimeout(() => card.classList.remove("jump"), 1600);
  }
  return true;
}

// The project headers a clarify count can change: the same strip `repaintAgentState` refreshes, narrowed to the
// headers, so a question arriving (or being answered) moves the attention chip without a board repaint.
function repaintProjectChips() {
  for (const name of state.projects.keys()) if (typeof refreshChips === "function") refreshChips(name);
}

// Where a project's branches and PRs live: the header's chip and its Discover strip.
// The board links a branch and a PR to whatever host the project's mapping names (logs/hosts.json, lib/hosts.js). That
// mapping is data, so it has to be visible and fillable from the page: the chip says which host a project resolves to
// (or that it has none, and why), and pressing it reads the project's own remote and offers the mapping it implies.
// The proposal is never written until the reader presses the button that writes it — a mapping the panel guessed is
// not a mapping, and a guessed URL is worse than the plain text this whole feature replaced.
function hostChipHtml(name) {
  const v = state.hosts?.projects?.[name];
  if (!v) return "";
  const coords = v.coordinates ? Object.values(v.coordinates).filter(Boolean).join("/") : "";
  const label = v.host ? `host: ${v.host}` : "no host";
  const title = v.host
    ? `links come from ${v.host}${coords ? ` (${coords})` : ""}${v.derived ? " · read from this project's own remote, not written in hosts.json" : ""}${v.landing ? " · its landing doctrine is in the merge prompt" : " · no landing doctrine"}${v.links?.repo ? ` · ${v.links.repo}` : ""} - click to change or re-discover the mapping`
    : `${v.why} — click to read this project's remote and propose a mapping for you to confirm`;
  return `<button type="button" class="btn-host${v.host ? " is-mapped" : " is-unmapped"}" data-host-project="${esc(name)}" title="${esc(title)}">${esc(label)}${coords ? ` <span class="host-coords">${esc(coords)}</span>` : ""}</button>`;
}

function hostPanelHtml(name) {
  const panel = state.hostPanel;
  if (!panel || panel.project !== name) return "";
  const ids = Object.keys(state.hosts?.hosts || {});
  const opts = ids.length ? ids.map((id) => `<option value="${esc(id)}"${id === panel.host ? " selected" : ""}>${esc(id)}</option>`).join("") : `<option value="">(no host records)</option>`;
  return `<div class="host-form" data-host-form="${esc(name)}">
      <span class="mono host-line${panel.error ? " clone-err" : ""}" data-host-line>${esc(panel.line || "")}</span>
      <span class="host-fields">
      ${pushControlsHtml(name)}
      <label class="host-field">host <select data-host-select="${esc(name)}"${panel.busy ? " disabled" : ""}>${opts}</select></label>
      <label class="host-field">coordinates <input type="text" class="mono" data-host-coords="${esc(name)}" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off" spellcheck="false" placeholder="owner/repo or PROJECT/slug" value="${esc(panel.coords || "")}"${panel.busy ? " disabled" : ""}></label>
      <button type="button" data-host-save="${esc(name)}"${panel.busy ? " disabled" : ""}>Use this mapping</button>
      <button type="button" data-host-cancel="${esc(name)}">Cancel</button>
      </span>
    </div>`;
}

// The host bar lives INSIDE the grey strip's stack now (see "the rules bar" below), so its repaint is the stack's,
// narrowed to one bar: a rule being saved must not rebuild the mapping form the reader is typing a coordinate into.
function repaintHostPanel(name) {
  repaintBar(name, "host");
}

async function proposeHostMapping(name) {
  // A second press on the same chip closes the strip; it is a toggle, not a dialog.
  if (state.hostPanel?.project === name) {
    state.hostPanel = null;
    closeBar(name, "host");
    repaintHostPanel(name);
    return;
  }
  const current = state.hosts?.projects?.[name] || {};
  state.hostPanel = { project: name, host: current.host || "", coords: "", line: "reading the remote…", busy: true };
  openBar(name, "host");
  repaintHostPanel(name);
  try {
    const res = await apiFetch("/api/hosts/propose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: name }),
    });
    const out = await res.json().catch(() => ({}));
    if (state.hostPanel?.project !== name) return;
    if (!res.ok) {
      state.hostPanel = { ...state.hostPanel, busy: false, error: true, line: out.error || `could not read the remote (HTTP ${res.status})` };
      repaintHostPanel(name);
      return;
    }
    const prop = out.proposal || {};
    const coords = prop.ok ? Object.values(prop.coordinates || {}).filter(Boolean).join("/") : "";
    state.hostPanel = {
      project: name,
      host: prop.ok ? prop.host : current.host || Object.keys(state.hosts?.hosts || {})[0] || "",
      coords,
      busy: false,
      error: !prop.ok,
      line: prop.ok
        ? `${prop.remoteUrl} -> ${prop.host}`
        : `no proposal: ${prop.why || "unknown reason"}`,
    };
    repaintHostPanel(name);
    document.querySelector(`[data-host-coords="${CSS.escape(name)}"]`)?.focus();
  } catch (e) {
    if (state.hostPanel?.project !== name) return;
    state.hostPanel = { ...state.hostPanel, busy: false, error: true, line: `could not read the remote: ${e.message}` };
    repaintHostPanel(name);
  }
}

async function saveHostMapping(name) {
  const panel = state.hostPanel;
  if (!panel || panel.project !== name) return;
  const host = document.querySelector(`[data-host-select="${CSS.escape(name)}"]`)?.value || panel.host;
  const coords = document.querySelector(`[data-host-coords="${CSS.escape(name)}"]`)?.value ?? panel.coords;
  if (!host) {
    state.hostPanel = { ...panel, error: true, line: "pick a host id first — logs/hosts.json and hosts.seed.json define them" };
    repaintHostPanel(name);
    return;
  }
  state.hostPanel = { ...panel, busy: true, error: false, line: "writing the mapping…" };
  repaintHostPanel(name);
  try {
    const res = await apiFetch("/api/hosts/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: name, host, coordinates: String(coords || "").trim() }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      state.hostPanel = { ...state.hostPanel, busy: false, error: true, line: out.error || `could not write the mapping (HTTP ${res.status})` };
      repaintHostPanel(name);
      return;
    }
    state.hostPanel = null;
    closeBar(name, "host");
    repaintHostPanel(name);
    showBanner(`host mapping: ${name} → ${host}${out.mapping?.links?.repo ? ` (${out.mapping.links.repo})` : ""}`);
    // The rows carry their link as a scan result, so the cells catch up on the next pass; this resync brings the new
    // chip and the project's own coordinates back immediately.
    void resync();
  } catch (e) {
    state.hostPanel = { ...state.hostPanel, busy: false, error: true, line: `could not write the mapping: ${e.message}` };
    repaintHostPanel(name);
  }
}

// ---- a project's rules: the chip, the bar, and the editor inside it --------------------------------------------
// The rule list is the reader's, one line each, stored on the project's `projects[]` entry in config.json
// (lib/project-rules.js). The snapshot carries it on the project record - lib/projects.js normalises the entry
// discovery merged - so the chip can count it on the first paint with no round trip; `/api/project-rules` is the read
// the bar opens with and the write every gesture goes through.
//
// The chip is ALWAYS drawn, zero included: a count that only appears once there is something to count is a control
// the reader cannot find on the project they want to give a rule to. The bar it opens is the SAME grey strip the host
// chip opens (`.host-form`), and the two share ONE stack per project so a rules bar opened while the host bar is up
// sits directly ABOVE it - the most recently opened bar on top.
// Only the editor's numbers BEFORE the first read answers (`/api/project-rules` carries the real pair, from
// lib/project-rules.js, and `state.ruleCaps` replaces these the moment a bar is opened).
const RULES_FALLBACK_CAPS = { max: 40, maxChars: 200 };

function rulesCaps() {
  const caps = state.ruleCaps;
  return caps && Number.isFinite(caps.max) && Number.isFinite(caps.maxChars) ? caps : RULES_FALLBACK_CAPS;
}

// A project's list, as the page holds it. Absence reads as empty, the same rule lib/project-rules.js applies.
function rulesFor(name) {
  const list = state.projects.get(name)?.rules;
  return Array.isArray(list) ? list : [];
}

function rulesBarOpen(name) {
  return barsOf(name).includes("rules");
}

function rulesChipSig(name) {
  return `${rulesFor(name).length}|${rulesBarOpen(name) ? "1" : "0"}`;
}

function rulesChipHtml(name) {
  const n = rulesFor(name).length;
  const open = rulesBarOpen(name);
  const title = n
    ? `${n} rule${n === 1 ? "" : "s"} for ${name} - one line each, read in this order. Click to open the rules bar and add, edit, reorder or delete one.`
    : `${name} has no rules yet. Click to open the rules bar and write one - a one-line rule a worker in this project is meant to obey.`;
  return `<button type="button" class="btn-rules${n ? " has-rules" : ""}${open ? " is-open" : ""}" data-rules-chip="${esc(name)}" data-rules-project="${esc(name)}" data-rules-sig="${esc(rulesChipSig(name))}" aria-expanded="${open ? "true" : "false"}" title="${esc(title)}">rules: ${n}</button>`;
}

// Repaint the chip in place when the count or the open state moved. The same reasoning as `refreshChips`: a snapshot
// ticks every few seconds and rebuilding a node that reads exactly as it did is pure churn.
//
// The node is found through `projectNode` (public/dom.js) rather than a bare `document.querySelector`, because this
// runs on that same per-snapshot path and a by-attribute walk cannot use the id/class fast paths: the cached node is
// what makes the second refresh of a project ask the document NOTHING (test/board-lookups.test.js counts it).
function refreshRulesChip(name) {
  const el = projectNode("data-rules-chip", name);
  if (!el) return;
  if (el.dataset.rulesSig === rulesChipSig(name)) return;
  el.outerHTML = rulesChipHtml(name);
}

// ---- a project's turnover branch: the chip, and the one field it opens ------------------------------------------
// The branch a cut for this project starts from, and the branch a worker's work rolls up into before anybody lands
// it (lib/project-turnover.js). It is a reader-set fact on the project's `config.json` row, so the snapshot carries
// it on the project record and the chip paints from the first snapshot; `/api/project-turnover` is the read the bar
// opens with and the write the save goes through. The chip is the fourth of the head line: host (where the links
// come from), rules (what a worker here is told), turnover (where its work goes), board (who claims the repo now).
//
// The editor's cap BEFORE the first read answers; `/api/project-turnover` carries the real one and `state.turnoverCaps`
// replaces this the moment a bar is opened - the same pair of numbers the writer refuses past.
const TURNOVER_FALLBACK_MAX = 120;

function turnoverMaxChars() {
  const n = Number(state.turnoverCaps?.maxChars);
  return Number.isFinite(n) && n > 0 ? n : TURNOVER_FALLBACK_MAX;
}

function turnoverFor(name) {
  return turnoverEntries(name)[0]?.branch || "";
}

// EVERY BRANCH THE PROJECT NAMES, with the key each one serves. The record is `turnoverBranches` (lib/project-turnover.js
// `turnoverBranchesOf`, merged onto the project by lib/projects.js), and the page reads THAT list and nothing else: the
// old single key is read once, at the config-file boundary, and comes to the page already normalized as one entry. THE
// CHIP READ ONLY THE SINGULAR until row 650: a project with one branch and a project with eight looked the same, and a
// save wrote the one name the field held, so the other seven were dropped by pressing save. The list is the chip's
// source now, and the singular fallback this function used to carry was removed with the wire mirror it read (row 570).
function turnoverEntries(name) {
  const p = state.projects.get(name);
  const out = [];
  const seen = new Set();
  const add = (entry) => {
    const branch = String(entry && typeof entry === "object" ? entry.branch || "" : entry || "").trim();
    if (!branch || seen.has(branch.toLowerCase())) return;
    // A BRANCH THE CHECK FOUND ABSENT IS NOT OFFERED (queue row 1217), and neither is one that LANDED (queue row 1390):
    // both are names git answers nothing for, so a SPAWN cut from either would fail. The snapshot already drops them from
    // the offered list; this filter is the page's own half, so a raw list copied onto the projection by a route answer
    // cannot make the chip name a branch a SPAWN would fail to cut from.
    if (entry && typeof entry === "object" && (entry.state === "absent" || entry.state === "released")) return;
    seen.add(branch.toLowerCase());
    const key = String((entry && typeof entry === "object" && entry.key) || "").trim();
    out.push({ branch, key });
  };
  for (const entry of Array.isArray(p?.turnoverBranches) ? p.turnoverBranches : []) add(entry);
  return out;
}

// THE TURNOVER BRANCHES THE CHECK FOUND ABSENT: name, the sha it used to carry, when that tip was recorded, and the
// FACTS of why it no longer resolves (queue row 1383). Carried beside the offered list on the project record by
// server.js. The bar prints them as a folded table (one row per branch); the chip's tooltip still spells each one out,
// because a tooltip is where a reader asks for the long version.
function turnoverAbsentList(name) {
  const p = state.projects.get(name);
  const out = [];
  for (const row of Array.isArray(p?.turnoverAbsent) ? p.turnoverAbsent : []) {
    const branch = String(row && typeof row === "object" ? row.branch || "" : row || "").trim();
    if (!branch) continue;
    out.push({
      branch,
      key: String((row && row.key) || "").trim(),
      sha: String((row && row.sha) || "").trim(),
      at: String((row && row.at) || "").trim(),
      verdict: String((row && row.verdict) || "").trim(),
      carrier: String((row && row.carrier) || "").trim(),
      carriers: Array.isArray(row?.carriers) ? row.carriers.map((n) => String(n ?? "").trim()).filter(Boolean) : [],
    });
  }
  return out;
}

// THE TURNOVER BRANCHES THAT LANDED (queue row 1390): a name whose pull request merged and whose head branch the merge
// deleted. It is not offered (a cut from it would fail) and it is not gone (it landed). The bar draws ONE grey row per
// entry - the branch, the word released, the pull request's number - and never a sentence, because the sentence ("its
// last recorded tip is carried by nothing") explained a LOSS, and this is not a loss.
function turnoverReleasedList(name) {
  const p = state.projects.get(name);
  const out = [];
  for (const row of Array.isArray(p?.turnoverReleased) ? p.turnoverReleased : []) {
    const branch = String(row && typeof row === "object" ? row.branch || "" : row || "").trim();
    if (!branch) continue;
    out.push({
      branch,
      key: String((row && row.key) || "").trim(),
      sha: String((row && row.sha) || "").trim(),
      releasedAt: String((row && row.releasedAt) || "").trim(),
      releasedPr: Number(row?.releasedPr) > 0 ? Math.trunc(Number(row.releasedPr)) : 0,
      prUrl: String((row && row.prUrl) || "").trim(),
    });
  }
  return out;
}

// THE TURNOVER BRANCHES WITH NO WORKTREE (queue row 1478): a container whose branch resolves and whose tree does not
// stand. `turnoverNoTree` is the ledger's own written answer - the tip and the release record - so the bar can say
// "released, no tree" from a fact rather than from a branch that merely resolved.
function turnoverNoTreeList(name) {
  const p = state.projects.get(name);
  const out = [];
  for (const row of Array.isArray(p?.turnoverNoTree) ? p.turnoverNoTree : []) {
    const branch = String(row && typeof row === "object" ? row.branch || "" : row || "").trim();
    if (!branch) continue;
    out.push({
      branch,
      key: String((row && row.key) || "").trim(),
      sha: String((row && row.sha) || "").trim(),
      treeReleasedAt: String((row && row.treeReleasedAt) || "").trim(),
      treeReleasedSha: String((row && row.treeReleasedSha) || "").trim(),
    });
  }
  return out;
}

// WHAT A GONE BRANCH IS, in one short phrase: the table's verdict column. The WORDS are the view's, the FACTS are
// lib/turnover-ref.js's (`verdict`, `carrier`, `carriers`) - so the table spends a column where the old bar spent a
// 250-character sentence per branch, and the sentence itself is still one press away (the chip's tooltip, the cell's
// title).
function turnoverGoneVerdict(row) {
  if (row.verdict === "no-tip") return "no tip recorded";
  if (row.verdict === "carried") return row.carrier ? `tip now carried by ${row.carrier}` : "tip still carried";
  if (row.verdict === "shared") return row.carriers.length ? `tip shared by ${row.carriers.join(", ")}` : "tip shared by several branches";
  return "dropped";
}

// The same verdict said as the clause the old text printed, for a tooltip or the chip's listing: the phrase the table
// column spends is short enough to need this beside it.
function turnoverGoneClause(row) {
  const sha = row.sha ? row.sha.slice(0, 12) : "";
  const where = "no longer resolves under refs/heads or the remote";
  if (row.verdict === "no-tip") return `${where}, and the panel has no recorded tip for it`;
  if (row.verdict === "carried") return `${where}, and its last recorded tip ${sha} now names \`${row.carrier || "(no branch)"}\`, which is already another turnover branch of this project`;
  if (row.verdict === "shared") return `${where}, and ${row.carriers.length} branches carry its last recorded tip ${sha} (${row.carriers.map((n) => `\`${n}\``).join(", ")}), so the panel cannot tell which one is the renamed turnover`;
  return `${where}, and no current branch carries its last recorded tip ${sha}`;
}

// One absent entry said on one line: the branch, the tip it carried, and why. The chip's tooltip is the one surface
// that keeps the sentence (it costs no text until it is hovered); the bar prints the table instead.
function turnoverAbsentSay(row) {
  const carried = row.sha ? ` (last tip ${row.sha.slice(0, 12)}${row.at ? ` at ${row.at}` : ""})` : "";
  return `${row.branch} is absent${carried} - ${turnoverGoneClause(row)}`;
}

// One entry said in full: the branch, and the key it serves. "no key" is printed rather than left blank, because an
// entry with no key is a legacy branch a cut reaches only by name - a fact the reader has to see to fix it.
function turnoverEntrySay(entry) {
  return `${entry.branch} - ${entry.key ? `key ${entry.key}` : "no key"}`;
}

// EVERY branch with its key, one line each. The chip's tooltip, its aria-label and the bar's line all come from here,
// so the three surfaces cannot list different branches.
//
// THE RELEASED ONES ARE COUNTED, NOT ROLL-CALLED (queue row 1390): 100 of them, one line each, is the list the bar
// already draws as 100 grey rows, and a tooltip is where a reader asks "what happened", not "name them all again". The
// count and the one thing it means are the answer here; the names are one press away, in the bar.
function turnoverListing(name) {
  const entries = turnoverEntries(name);
  const absent = turnoverAbsentList(name);
  const released = turnoverReleasedList(name);
  const noTree = turnoverNoTreeList(name);
  if (!entries.length && !absent.length && !released.length) return "no turnover branch";
  const said = [...entries.map(turnoverEntrySay), ...absent.map(turnoverAbsentSay)];
  // ONE LINE PER CONTAINER WITH NO WORKTREE (queue row 1478), because it is the row's own answer: released, when, and at
  // which tip - or that no tree was ever started. A count alone would leave the reader unable to tell the two apart.
  for (const row of noTree) {
    const when = row.treeReleasedAt ? `released at ${row.treeReleasedAt}` : "";
    const tip = row.treeReleasedSha ? ` (tip ${row.treeReleasedSha.slice(0, 12)})` : "";
    said.push(
      when || tip
        ? `${row.branch} - no tree: ${when}${tip}; the branch resolves and its row offers a fresh tree`
        : `${row.branch} - no tree: no tree has been started on it yet; the branch resolves and its row offers the first one`,
    );
  }
  if (released.length) {
    said.push(
      `${released.length} released - ${released.length === 1 ? "its pull request merged" : "their pull requests merged"} and the head branch went with the merge; the bar lists each with its pull request`,
    );
  }
  return said.join("\n");
}

// Which BASE-REF KIND this project's cuts are made on. The snapshot carries the normalised answer (lib/projects.js
// `baseRefKindOf`), so a project that names a branch and states no kind reads `turnover` here exactly as the cut
// reads it; a project with neither reads `checkout`.
function turnoverKindFor(name) {
  const p = state.projects.get(name);
  const kind = String(p?.baseRefKind || "").trim();
  if (kind === "local-turnover" || kind === "turnover" || kind === "checkout") return kind;
  return turnoverFor(name) ? "turnover" : "checkout";
}

const TURNOVER_KINDS = ["checkout", "turnover", "local-turnover"];
// The FALLBACK words, drawn only for the one paint between a bar opening and `/api/project-turnover` answering. The
// read carries `kindLabels` from lib/base-ref-kind.js, and the bar draws THOSE once they arrive - the same rule the
// policy select follows, so the page cannot hold a second copy of the reader's words that drifts from the route's.
// The CONTROL is labelled `base`: the word kind now means the tree's kind (lib/branch-kind.js), and the stored key
// stays `baseRefKind` so nothing in config.json migrates.
const TURNOVER_KIND_LABELS = {
  checkout: "the checkout's branch, fetched first",
  turnover: "the branch this project names",
  "local-turnover": "local turnover branch - ask if none exist",
};

function turnoverKinds() {
  const list = Array.isArray(state.turnoverKinds) ? state.turnoverKinds.filter(Boolean) : [];
  return list.length ? list : TURNOVER_KINDS;
}

function turnoverKindLabel(kind) {
  const read = state.turnoverKindLabels && typeof state.turnoverKindLabels === "object" ? state.turnoverKindLabels : null;
  return String(read?.[kind] || TURNOVER_KIND_LABELS[kind] || kind || "");
}

// The chip's short answer: the third kind has no name to print, because it has no name yet - it is found at the cut,
// and asking is what happens when nothing is found. Otherwise the one branch by name, and SEVERAL branches by their
// count - the name of a branch plus the initiative id it serves is longer than the head line has room for, so the full
// list (every branch with its key) is the chip's title and the bar it opens, never a shortened name that reads as the
// only branch.
function turnoverKindShort(name) {
  const kind = turnoverKindFor(name);
  if (kind === "local-turnover") return "local turnover";
  const entries = turnoverEntries(name);
  const absent = turnoverAbsentList(name);
  // BOTH COUNTS, AND THE GONE ONE IS NEVER HIDDEN (queue row 1465). The label used to print the offered count alone, and
  // that number was read as a statement about the record: "59 branches" was drawn while 192 names behind it resolved
  // nowhere. The gone count is `turnoverAbsent` on this same record, and it is drawn even at 0 so the reader can see the
  // number that used to be invisible. Released names are not counted here - they landed, and the bar says so in its own
  // count; "gone" means gone with no landing record.
  //
  // THE NO-TREE COUNT IS THE ROWS' OWN STATE (queue row 1478). `entries` is what the chart draws a row for, and a
  // container whose tree was released is one of them - so the count is stated beside the number it qualifies rather than
  // left for the reader to notice a row with nothing on it. A project with none draws nothing extra, and the numbers now
  // answer the same question the rows do: N branches means N container rows on the screen.
  const gone = absent.length;
  const noTree = turnoverNoTreeList(name).length;
  const noTreeSay = noTree ? ` (${noTree} no tree)` : "";
  if (!entries.length) return gone ? `0 branches, ${gone} gone` : turnoverReleasedList(name).length ? `0 branches, 0 gone, ${turnoverReleasedList(name).length} released` : "none";
  if (entries.length === 1) return `${entries[0].branch}${noTreeSay}, ${gone} gone`;
  return `${entries.length} branches${noTreeSay}, ${gone} gone`;
}

// HOW OLD THE ANSWER IS, AND WHETHER IT IS TOO OLD TO READ AS TODAY'S (queue row 1465). `turnoverCheckedAt` is the
// stamp's instant on the wire and `turnoverStaleAfterMs` is twice the clock the check actually runs on - the project
// pass, carried with the record because the page cannot know the panel's cadence. A stamp older than that is MARKED, not
// hidden: the count stays on the label and the mark says how much of it to trust. That is the defect the row exists for
// - a chip drew 51 dead containers off a 19-minute-old stamp, and nothing on it said so.
function turnoverChecked(name) {
  const p = state.projects.get(name);
  const at = String(p?.turnoverCheckedAt || "").trim();
  if (!at) return { at: "", age: "", stale: false, after: 0 };
  const age = wtWorktreeCount && typeof wtWorktreeCount.agoText === "function" ? wtWorktreeCount.agoText(at) : "";
  const after = Number(p?.turnoverStaleAfterMs);
  const t = Date.parse(at);
  const stale = Number.isFinite(after) && after > 0 && Number.isFinite(t) ? Date.now() - t > after : false;
  return { at, age, stale, after: Number.isFinite(after) ? after : 0 };
}

// WHAT A CUT FOR THIS PROJECT ACTUALLY STARTS FROM, said from the stored base (baseRefKind) rather than from whether
// the branch field happens to hold a name. The bar's old hint asserted "a tree cut for this project starts from this
// branch" whenever there was a name, which is a falsehood on a record that stores `checkout`: that cut starts at the
// named branch only because lib/jobs.js prefers a named branch over the checkout, and the sentence has to say which
// of the two is in force. One wording per shape, and the named branch is called out as the winner:
//
//   checkout        the checkout's branch, fetched first, with the named branch as the roll-up destination - and the
//                   named branch WINS even when the checkout stands on main, and keeps winning after it lands
//   turnover        the branch this project names IS the base's answer, so the cut starts there
//   local-turnover  the branch the panel FINDS at the cut, and the question when none qualifies
function turnoverKindSentence(name) {
  const kind = turnoverKindFor(name);
  const entries = turnoverEntries(name);
  const branch = entries[0]?.branch || "";
  const label = turnoverKindLabel(kind);
  if (kind === "local-turnover") {
    return `base ${label}: a cut starts from the local turnover branch the panel finds (a pushed, unmerged branch named YYYYMMDD_HHMM_<phrase>, YYYYMMDD_HHMM_<TICKET>_<phrase>, or the legacy YYYYMMDD_HHMM_<KEY>_<slug>), and it asks when none exists instead of cutting from main.`;
  }
  // ONE BRANCH PER INITIATIVE. A keyed list is not a list of interchangeable parents: a cut starts from the branch filed
  // under the initiative it NAMES, and one that names nothing is refused rather than starting from the first entry.
  // The keys themselves are the rows below, one per branch (queue row 1383): a 54-branch project spelled them out here
  // as well, which is the same fact a third time.
  if (kind === "turnover" && entries.length > 1) {
    return `base ${label}: a cut starts from the branch filed under the initiative it names - ${entries.length} branches, one per initiative, each row below with its key. A cut that names no initiative is refused rather than starting from the first branch.`;
  }
  if (kind === "turnover" && branch) {
    return `base ${label}: a cut starts from ${branch}, the branch this project names, and its worker merges back into it locally (no push, no pull request). A named branch wins over the checkout even when the checkout stands on main, and a branch that has landed keeps winning for as long as it exists.`;
  }
  if (kind === "turnover") {
    return `base ${label}: no turnover branch is named, so a cut falls back to the checkout's branch, fetched first, and its worker pushes and opens a pull request.`;
  }
  if (entries.length > 1) {
    return `base ${label}: a cut starts at the checkout's branch, fetched first, and the branch filed under the initiative it NAMES is where its work rolls up into - ${entries.length} branches, one per initiative, listed in the bar with their keys. A named branch still wins over the checkout: lib/jobs.js cuts from the keyed entry even when the checkout stands on main.`;
  }
  if (branch) {
    return `base ${label}: a cut starts at the checkout's branch, fetched first, and ${branch} is where its work rolls up into. A named branch wins: lib/jobs.js cuts from ${branch} even when the checkout stands on main, so the checkout base is not in force, and a branch that has landed keeps winning for as long as it exists.`;
  }
  return `base ${label}: a cut starts at the checkout's branch, fetched first, and no branch is named for its work to roll up into.`;
}

// WHAT THE PAIR MEANS TOGETHER: the one sentence under the two controls. `base` answers where a cut starts and
// `policy` answers who decides when a new feature branch is needed; the policy's own words come from the read's
// `policyLabels` (lib/project-turnover.js TURNOVER_POLICY_INFO), so the page and the writer cannot describe the same
// policy differently.
function turnoverPairSentence(name) {
  return `base says where a cut starts, and policy says who decides when a new feature branch is needed - ${turnoverPolicyLabel(turnoverPolicyFor(name))}.`;
}

// The project's TURNOVER POLICY, the third control of the bar: free adds a new turnover branch at once, ask waits
// for the reader's answer, and one per feature does the same AND refuses a second branch for a task or initiative key
// that already has one (lib/project-turnover.js `planTurnoverSave`). The snapshot carries the normalised value on the
// project record (lib/projects.js reads it through `turnoverPolicyOf`, so an absent key reads `ask`), and the WORDS
// come from the read's own `policyLabels` - never a second copy of them here, because the writer and the page would
// then be able to disagree about what a policy means. Before a bar has opened there is no read yet, so the ids stand
// in as their own labels for the one paint between the open and its answer; the answer repaints with the real words.
const TURNOVER_POLICIES_FALLBACK = ["free", "ask", "one-per-feature"];
const TURNOVER_POLICY_FALLBACK = "ask";

function turnoverPolicies() {
  const list = Array.isArray(state.turnoverPolicies) ? state.turnoverPolicies.filter(Boolean) : [];
  return list.length ? list : TURNOVER_POLICIES_FALLBACK;
}

function turnoverPolicyFor(name) {
  const value = String(state.projects.get(name)?.turnoverPolicy || "").trim().toLowerCase();
  return turnoverPolicies().includes(value) ? value : TURNOVER_POLICY_FALLBACK;
}

function turnoverPolicyLabel(id) {
  return String(state.turnoverPolicyLabels?.[id] || id || "");
}

// What the bar's line says after a policy save: the label the read gave the id the ANSWER named.
function turnoverPolicyLine(name) {
  return `${name}: turnover policy ${turnoverPolicyLabel(turnoverPolicyFor(name))}`;
}

function turnoverBarOpen(name) {
  return barsOf(name).includes("turnover");
}

function turnoverChipSig(name) {
  const entries = turnoverEntries(name).map((e) => `${e.branch}=${e.key}`).join(",");
  const absent = turnoverAbsentList(name).map((e) => `${e.branch}=${e.sha}`).join(",");
  const released = turnoverReleasedList(name).map((e) => `${e.branch}=${e.releasedPr}`).join(",");
  // A CONTAINER THAT GOES NO-TREE MUST REPAINT (queue row 1478): its state is on the chip's label, and a signature that
  // only names the branches would leave the label saying "2 branches" over a row that has just been released.
  const noTree = turnoverNoTreeList(name).map((e) => `${e.branch}=${e.treeReleasedAt || e.sha}`).join(",");
  const checked = turnoverChecked(name);
  return `${entries}|${absent}|${released}|${noTree}|${turnoverKindFor(name)}|${turnoverKindLabel(turnoverKindFor(name))}|${turnoverBarOpen(name) ? "1" : "0"}|${checked.at}|${checked.stale ? "stale" : "fresh"}`;
}

function turnoverChipHtml(name) {
  const entries = turnoverEntries(name);
  const absent = turnoverAbsentList(name);
  const kind = turnoverKindFor(name);
  const open = turnoverBarOpen(name);
  // THE AGE IS ON THE CHIP (queue row 1465): the short label carries both counts, and the checked age rides beside it so
  // a reader can see how much of the answer is history. Past twice the check clock the chip is MARKED stale, because a
  // stamp inherited across a restart is exactly what drew 51 dead containers as today's.
  const checked = turnoverChecked(name);
  const ageSay = checked.age ? ` · checked ${checked.age} ago` : "";
  const staleSay = checked.stale ? " · stale" : "";
  // The chip's tooltip is the SAME kind-drawn sentence the bar prints, so the two surfaces cannot disagree about
  // where a cut starts; it used to assert the branch was the start whenever one was named, whatever kind was stored.
  // The LISTING comes first: one line per branch with the key it serves, and one line per ABSENT branch with the tip
  // it carried and why it is not offered (queue row 1217), so the chip answers "which branches, for which initiatives,
  // and what happened to the one that is gone" without opening anything.
  const ageLine = checked.at
    ? `\n\nThe ref check that drew this answer ran ${checked.age ? `${checked.age} ago` : "at an unknown time"}${checked.stale ? ", which is older than twice the check clock - the counts above may have moved since" : ""}.`
    : "";
  const title = `${turnoverListing(name)}\n\n${turnoverKindSentence(name)}${ageLine} Click to change the base, the branches or the policy.`;
  const label = `turnover: ${turnoverKindShort(name)}${ageSay}${staleSay}${entries.length > 1 ? ` - ${entries.map((e) => (e.key ? e.key : "no key")).join(", ")}` : ""}`;
  return `<button type="button" class="btn-turnover${entries.length || kind === "local-turnover" ? " has-turnover" : ""}${checked.stale ? " is-stale" : ""}${open ? " is-open" : ""}" data-turnover-chip="${esc(name)}" data-turnover-project="${esc(name)}" data-turnover-sig="${esc(turnoverChipSig(name))}" aria-expanded="${open ? "true" : "false"}" aria-label="${esc(label)}" title="${esc(title)}">turnover: ${esc(turnoverKindShort(name))}${esc(ageSay)}${esc(staleSay)}</button>`;
}

// Repaint the chip in place when the branches or the open state moved - the same rule refreshRulesChip applies, on the
// same per-snapshot path, through the same cached node lookup.
function refreshTurnoverChip(name) {
  const el = projectNode("data-turnover-chip", name);
  if (!el) return;
  if (el.dataset.turnoverSig === turnoverChipSig(name)) return;
  el.outerHTML = turnoverChipHtml(name);
}

// THE LINE COUNTS, it does not roll-call (queue row 1383). It used to name every branch with its key, which is the
// list the bar's own rows print one row at a time underneath it: 51 names came to 32,851 characters, twice over with
// the gone branches' sentences beside them. Counts are the same facts in three numbers, and the rows are the names.
//
// A RELEASED BRANCH IS SAID ONCE HERE (queue row 1390): one count, never one clause per branch. The rows underneath say
// which ones they are and which pull request merged each.
function turnoverLine(name) {
  const kind = turnoverKindFor(name);
  const entries = turnoverEntries(name);
  const absent = turnoverAbsentList(name);
  const released = turnoverReleasedList(name);
  const noTree = turnoverNoTreeList(name);
  const gone = absent.length ? `; ${absent.length} no longer resolve` : "";
  const landed = released.length ? `; ${released.length} released` : "";
  // A CONTAINER WITH NO WORKTREE IS SAID IN THE LINE TOO (queue row 1478): the count the reader acted on lives here, and
  // a number that hid a released container would be the same defect in a different place.
  const bare = noTree.length ? `; ${noTree.length} with no tree` : "";
  if (kind === "local-turnover") return `${name}: cut on ${turnoverKindLabel(kind)}`;
  if (!entries.length) {
    return absent.length || released.length
      ? `${name}: no turnover branch to cut from${gone}${landed}`
      : `${name}: no turnover branch - a cut starts where the checkout stands`;
  }
  const keyed = entries.filter((e) => e.key).length;
  const branches = `${entries.length} turnover branch${entries.length === 1 ? "" : "es"}`;
  return `${name}: ${branches}, ${keyed} keyed, ${entries.length - keyed} unkeyed${bare}${gone}${landed}`;
}

// WHICH PROJECTS HAVE THE GONE TABLE OPEN. A Set rather than a flag on `state.turnoverBar`: every save and every policy
// change repaints the bar from a fresh bar object, and a fold that shut itself after a save would undo a press the
// reader made. The table is DRAWN only while it is open, so a folded bar's text does not grow with the gone branches.
const turnoverGoneProjects = new Set();

function turnoverGoneOpen(name) {
  return turnoverGoneProjects.has(name);
}

function turnoverGoneToggleLabel(name, open) {
  const n = turnoverAbsentList(name).length;
  return `${n} gone ${open ? "▾" : "▸"}`;
}

// THE GONE BRANCHES AS A TABLE: branch, the last tip it carried in SEVEN characters, the verdict in a phrase, and the
// drop control the row already carries. One row per branch and nothing else - no sentence, no sha twice, no repeat of
// the branch name inside its own explanation.
function turnoverGoneTableHtml(name) {
  const absent = turnoverAbsentList(name);
  if (!absent.length) return "";
  // The drop control addresses the ENTRY ROW the save reads, so the index is the branch's position in the list the bar
  // draws (`state.turnoverBar.entries`, the route's raw list). A branch that is not in that list yet - the one paint
  // between opening the bar and its read answering - gets no control rather than one that cannot work.
  const typed = Array.isArray(state.turnoverBar?.entries) ? state.turnoverBar.entries : turnoverEntries(name);
  const indexOf = (branch) =>
    typed.findIndex((entry) => String(entry?.branch || "").trim().toLowerCase() === branch.toLowerCase());
  const rows = absent
    .map((row) => {
      const index = indexOf(row.branch);
      const tip = row.sha ? row.sha.slice(0, 7) : "-";
      const tipTitle = row.sha
        ? `its last recorded tip was ${row.sha}${row.at ? `, recorded ${row.at}` : ""}`
        : "the panel never recorded a tip for this branch";
      const drop = index >= 0
        ? `<button type="button" class="turnover-drop" data-turnover-drop="${esc(name)}" data-turnover-index="${index}" title="drop this branch from the save - nothing is written until you press save">✕</button>`
        : "";
      return `<tr class="turnover-gone-row" data-turnover-gone-row="${esc(row.branch)}" data-turnover-gone-index="${index >= 0 ? index : ""}" data-turnover-gone-key="${esc(row.key)}">
          <td class="mono turnover-gone-branch${row.sha ? "" : " turnover-gone-notip"}" title="${esc(`${row.branch}${row.key ? ` - key ${row.key}` : ""}: ${turnoverGoneClause(row)}`)}">${esc(row.branch)}</td>
          <td class="mono turnover-gone-tip${row.sha ? "" : " turnover-gone-notip"}" title="${esc(tipTitle)}">${esc(tip)}</td>
          <td class="mono turnover-gone-verdict" title="${esc(turnoverGoneClause(row))}">${esc(turnoverGoneVerdict(row))}</td>
          <td class="turnover-gone-action">${drop}</td>
        </tr>`;
    })
    .join("");
  return `<table class="turnover-gone" data-turnover-gone="${esc(name)}">
        <thead><tr><th class="mono">branch</th><th class="mono">last tip</th><th class="mono">verdict</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
}

// THE FOLD, in the DOM only. Rebuilding the bar would repaint the branch rows from state and throw away a name the
// reader had half-typed, so a press moves the table node and the button's own label, and nothing else.
function toggleTurnoverGone(name) {
  const open = !turnoverGoneOpen(name);
  if (open) turnoverGoneProjects.add(name);
  else turnoverGoneProjects.delete(name);
  const bar = document.querySelector(`[data-turnover-bar="${CSS.escape(name)}"]`);
  if (!bar) return;
  bar.querySelector("[data-turnover-gone]")?.remove();
  const button = bar.querySelector("[data-turnover-gone-toggle]");
  if (!button) return;
  button.setAttribute("aria-expanded", String(open));
  button.textContent = turnoverGoneToggleLabel(name, open);
  if (open) button.insertAdjacentHTML("afterend", turnoverGoneTableHtml(name));
}

// ONE ROW PER BRANCH, each with the key it serves. The bar used to carry ONE branch field, so it could only save the
// single name it held - that is the pinning the reader named: a project with a branch per initiative was edited down to
// one branch by pressing save. Every row is read at save and posted as the list; the ✕ drops a row from the save and
// "add branch" adds an empty one, and neither writes anything on its own.
function turnoverEntryRowHtml(name, entry, i, busy, local) {
  return `<span class="turnover-row" data-turnover-row="${i}">
        <input class="mono turnover-input" type="text" maxlength="${turnoverMaxChars()}" data-turnover-branch="${esc(name)}" data-turnover-index="${i}" value="${esc(entry.branch)}" placeholder="a branch name, e.g. 20261128_0930_WAMGUI-1_css-surfaces"${busy}${local ? " disabled" : ""} data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off" spellcheck="false" aria-label="turnover branch ${i + 1} for ${esc(name)}">
        <input class="mono turnover-key" type="text" maxlength="${turnoverMaxChars()}" data-turnover-entry-key="${esc(name)}" data-turnover-index="${i}" value="${esc(entry.key)}" placeholder="the initiative id it serves"${busy}${local ? " disabled" : ""} data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off" spellcheck="false" aria-label="the initiative key for turnover branch ${i + 1} of ${esc(name)}">
        <button type="button" class="turnover-drop" data-turnover-drop="${esc(name)}" data-turnover-index="${i}" title="drop this branch from the save - nothing is written until you press save"${busy}>✕</button>
      </span>`;
}

// ONE RELEASED ENTRY, AS ONE GREY ROW (queue row 1390): the branch, the word, and the pull request's number as a page.
// Three facts on one line, and never a sentence - the sentences this replaces were 250 characters each and explained a
// LOST tip, which is the wrong story for a branch that landed. It is not an input: the branch is gone, so there is
// nothing to edit, and it carries no ✕ - the name is the parent record that hangs child trees under their container and
// only a human decides to part with it. The save still carries the entry, so its stamp is never lost by pressing save.
function turnoverReleasedRowHtml(name, row, i) {
  const said = row.releasedPr ? ` #${row.releasedPr}` : "";
  const on = row.releasedAt ? ` on ${row.releasedAt.slice(0, 10)}` : "";
  const title = `${row.releasedPr ? `pull request #${row.releasedPr}` : "its pull request"} merged${on} and its head branch was deleted - the name is kept because the trees cut from it hang under it`;
  const link = row.prUrl
    ? `<a class="pr-link" href="${esc(row.prUrl)}" target="_blank" rel="noopener">${esc(said.trim())}</a>`
    : `<span>${esc(said.trim())}</span>`;
  return `<span class="turnover-row mono dimmer" data-turnover-released-row="${esc(row.branch)}" data-turnover-released-project="${esc(name)}" data-turnover-released-index="${i >= 0 ? i : ""}" data-turnover-released-key="${esc(row.key)}" data-turnover-released-at="${esc(row.releasedAt)}" data-turnover-released-pr="${row.releasedPr || ""}" title="${esc(title)}"> <span>${esc(row.branch)}</span> <span>released</span> ${link} </span>`;
}

function turnoverBarHtml(name) {
  if (!turnoverBarOpen(name)) return "";
  const bar = state.turnoverBar?.project === name ? state.turnoverBar : null;
  const entries = turnoverEntries(name);
  const kind = turnoverKindFor(name);
  const busy = bar?.busy ? " disabled" : "";
  const kinds = turnoverKinds().map(
    (k) => `<option value="${esc(k)}"${kind === k ? " selected" : ""}>${esc(turnoverKindLabel(k))}</option>`,
  ).join("");
  const policy = turnoverPolicyFor(name);
  const policies = turnoverPolicies().map(
    (id) => `<option value="${esc(id)}"${policy === id ? " selected" : ""} title="${esc(turnoverPolicyLabel(id))}">${esc(turnoverPolicyLabel(id))}</option>`,
  ).join("");
  const local = kind === "local-turnover";
  // THE BAR EDITS WHAT IS STORED, the chip offers what resolves. `bar.entries` is the route's raw list (every entry the
  // config row names, absent ones included) so a dead name can still be seen and dropped; falling back to the offered
  // list for the one paint between opening the bar and its read.
  const typed = Array.isArray(bar?.entries) ? bar.entries : entries;
  const absent = turnoverAbsentList(name);
  const released = turnoverReleasedList(name);
  // THE ROWS ARE THE BRANCHES THAT EXIST (queue row 1383). A gone entry gets no row of its own: its row is in the folded
  // table below, one line of facts instead of two inputs and a drop control apiece. That is what makes the folded bar's
  // text the same with 1 gone branch as with 400, and the save still carries every one of them, because
  // turnoverRowsTyped reads the table's rows beside these.
  //
  // A RELEASED ENTRY GETS ITS OWN GREY ROW IN THE SAME LIST (queue row 1390) and is kept OUT of that table: one is a
  // branch that landed and the other is a name that vanished, and a table that drew them together would answer the
  // reader's question with the wrong word. Each row carries its position in the stored list, so the save is still the
  // same list in the same order.
  const goneNames = new Set([...absent, ...released].map((row) => row.branch.toLowerCase()));
  const indexIn = (branch) => typed.findIndex((entry) => String(entry?.branch || "").trim().toLowerCase() === String(branch).toLowerCase());
  const liveTyped = typed
    .map((entry, i) => ({ entry, i }))
    .filter(({ entry }) => !goneNames.has(String(entry?.branch || "").trim().toLowerCase()));
  const rows = liveTyped.length
    ? liveTyped.map(({ entry, i }) => turnoverEntryRowHtml(name, entry, i, busy, local)).join("")
    : `<span class="mono dimmer turnover-empty" data-turnover-empty>no turnover branch to cut from for ${esc(name)} - add one below</span>`;
  const releasedRows = released
    .map((row) => turnoverReleasedRowHtml(name, row, indexIn(row.branch)))
    .join("");
  // THE GONE BRANCHES, FOLDED. One button says how many, and the table is drawn only while it is open - so the bar's
  // text is the same with 1 gone branch as with 400, and opening it costs one row per branch.
  const goneNote = absent.length
    ? `<span class="turnover-gone-line" data-turnover-gone-line="${esc(name)}"><button type="button" class="turnover-gone-toggle" data-turnover-gone-toggle="${esc(name)}" aria-expanded="${turnoverGoneOpen(name) ? "true" : "false"}" title="${esc(`the ${absent.length} branch${absent.length === 1 ? "" : "es"} that no longer resolve under refs/heads or the remote - open the table for each one's last tip and verdict, and to drop it from the save`)}">${esc(turnoverGoneToggleLabel(name, turnoverGoneOpen(name)))}</button></span>${turnoverGoneOpen(name) ? turnoverGoneTableHtml(name) : ""}`
    : "";
  return `<div class="host-form turnover-form" data-turnover-bar="${esc(name)}">
      <span class="mono host-line${bar?.error ? " clone-err" : ""}" data-turnover-status>${esc(bar?.line || turnoverLine(name))}</span>
      <span class="turnover-body">
        <label class="turnover-base" title="where a tree cut for this project starts: the checkout's branch, fetched first; the branch this project names; or a local turnover branch the panel finds and asks about">base <select class="turnover-select" data-turnover-kind="${esc(name)}" aria-label="the base for ${esc(name)}"${busy}>${kinds}</select></label>
        <label class="turnover-policy" title="what adding a turnover branch to this project does: free adds it at once, ask waits for your answer, one per feature also refuses a second branch for a task or initiative key that already has one - a change saves at once">policy <select class="turnover-select" data-turnover-policy="${esc(name)}" aria-label="the turnover policy for ${esc(name)}" title="${esc(turnoverPolicyLabel(policy))}"${busy}>${policies}</select></label>
        <button type="button" data-turnover-add="${esc(name)}" title="add an empty branch row to this save - nothing is written until you press save"${busy}${local ? " disabled" : ""}>add branch</button>
      </span>
      <span class="mono dimmer turnover-hint turnover-pair-hint" data-turnover-pair-line>${esc(turnoverPairSentence(name))}</span>
      <span class="turnover-list" data-turnover-rows="${esc(name)}">${rows}${releasedRows}</span>
      ${goneNote}
      <span class="turnover-body">
        <button type="button" data-turnover-save="${esc(name)}" title="store this base and the whole branch list on the project's config.json row - every row is saved with the key it serves, and an empty list clears the branches"${busy}>save</button>
        <button type="button" data-turnover-close="${esc(name)}" title="close the turnover bar">close</button>
      </span>
      <span class="mono dimmer turnover-hint turnover-kind-hint" data-turnover-kind-line>${esc(turnoverKindSentence(name))}</span>
    </div>`;
}

async function toggleTurnoverBar(name) {
  if (turnoverBarOpen(name)) {
    closeTurnoverBar(name);
    return;
  }
  state.turnoverBar = { project: name, line: turnoverLine(name), busy: false, error: false };
  openBar(name, "turnover");
  repaintBars(name);
  refreshTurnoverChip(name);
  try {
    const res = await apiFetch(`/api/project-turnover?project=${encodeURIComponent(name)}`);
    const out = await res.json().catch(() => ({}));
    if (state.turnoverBar?.project !== name) return;
    if (!res.ok) {
      state.turnoverBar = { ...state.turnoverBar, error: true, line: out.error || `could not read the turnover branch (HTTP ${res.status})` };
      repaintBar(name, "turnover");
      return;
    }
    // The cap travels with the read, so the field's `maxlength` and the writer's refusal are one number.
    if (Number.isFinite(Number(out.maxChars))) state.turnoverCaps = { maxChars: Number(out.maxChars) };
    // The policy's ids and words travel with the same read: the select draws ITS list, not a copy of it, so a policy
    // the server stops offering disappears from the page the next time a bar opens. The KIND's ids and words travel
    // with it too (kindLabels comes from lib/base-ref-kind.js), and the sentence built from the kind draws THOSE.
    if (Array.isArray(out.policies) && out.policies.length) state.turnoverPolicies = out.policies.map(String);
    if (out.policyLabels && typeof out.policyLabels === "object") state.turnoverPolicyLabels = { ...out.policyLabels };
    if (Array.isArray(out.kinds) && out.kinds.length) state.turnoverKinds = out.kinds.map(String);
    if (out.kindLabels && typeof out.kindLabels === "object") state.turnoverKindLabels = { ...out.kindLabels };
    const p = state.projects.get(name);
    // The LIST is the record the bar draws: every branch with the key it serves, including one the check found absent
    // (the chip filters those, the settings editor must show them so the reader can remove a dead name). Kept on the
    // BAR's own state, never copied onto the projection: a route answer carrying the raw list must not make the chip
    // offer a branch the snapshot had filtered out.
    if (state.turnoverBar?.project === name && Array.isArray(out.turnoverBranches)) state.turnoverBar.entries = out.turnoverBranches;
    if (p && out.baseRefKind) p.baseRefKind = String(out.baseRefKind);
    if (p && out.turnoverPolicy) p.turnoverPolicy = String(out.turnoverPolicy);
    // ...and the finished bar keeps its own raw list: this line settles the busy/line state, and a fresh object here
    // dropped the list the route had just delivered (the rows fell back to the offered list and an absent name vanished
    // from the editor it was opened to change).
    state.turnoverBar = { ...(state.turnoverBar || {}), project: name, line: turnoverLine(name), busy: false, error: false };
    repaintBar(name, "turnover");
    refreshTurnoverChip(name);
  } catch (e) {
    if (state.turnoverBar?.project !== name) return;
    state.turnoverBar = { ...state.turnoverBar, busy: false, error: true, line: `could not read the turnover branch: ${e.message}` };
    repaintBar(name, "turnover");
  }
}

function closeTurnoverBar(name) {
  if (state.turnoverBar?.project === name) state.turnoverBar = null;
  closeBar(name, "turnover");
  repaintBars(name);
  refreshTurnoverChip(name);
}

// ---- the sweep's press: the dry run's own lines, and the second press that removes what they named (queue row 1719) --
//
// THE PRESS THE COUNT NEVER HAD. The head line's chip says "N branches with no worktree" (it said "N turnover branches
// with no tree" before queue row 1783, and the sweep beside it counted a wider set), and until this row the
// only thing that could clean that up was `npm run sweep:branches` in a terminal - so the number was a fact the reader
// could do nothing about from the surface that showed it. The press beside the chip opens THIS bar:
//
//   1. opening it is a DRY RUN. It asks the panel's own route (GET /api/sweep/branches?project=<name>), which measures
//      every local head of the project's checkout and answers with the lines `npm run sweep:branches` prints - verbatim,
//      produced by the same lib/sweep-landed-branches.js `planLines` the command prints from. Nothing is removed, and the
//      bar says so on its own line.
//   2. THE SECOND PRESS IS THE SWEEP. The `remove N branches` control posts the plan the dry run answered with, and the
//      route re-measures every row before it removes it (a branch whose tip moved is refused by name). The answer's own
//      lines replace the plan's, so the reader reads what happened in the same words.
//
// WHAT IT CANNOT DO, because the rule is the server's and the tool's: it cannot remove a branch a worktree stands on, a
// live run holds, or whose tree has uncommitted changes; it never touches backup/, salvage/ or keep/; it never pushes,
// never deletes a remote ref and never removes a worktree. The bar's list is the proof per branch, and its kept lines
// are the refusals shown verbatim.
//
// THE PRESS HAS TO ANSWER BEFORE THE READ DOES (queue row 1742). The dry run is a read of every local head of the
// checkout: correct as designed, and 27 to 50 seconds on this project's own 120-branch checkout. A reader pressed this
// chip, saw nothing move and reported the control as inert - and he was right to, because the only feedback was a line
// inside a bar that opens BELOW the strip he was looking at. Three things now answer the press AT the press, and none
// of them changes what the read does or what the second press can remove:
//
//   1. THE CHIP IS THE BUSY STATE. `state.sweepBar.busy` is drawn on the chip itself (`is-busy`, `disabled`,
//      `aria-busy="true"`, spinner, clock), so the control says "a read is in flight" on the frame it is pressed. A
//      second press cannot be mistaken for a no-op because the chip is not squeezable - and a press that reaches the
//      handler anyway (a stale node, a keyboard, a test) is REFUSED rather than toggling the bar shut. The toggle it
//      used to be threw away the read already in flight: measured on the old build, the second press closed the bar, the
//      answer was discarded by its own `state.sweepBar?.project !== name` guard, and the counts took a second 52.3 s
//      read to come back.
//   2. THE WAIT IS LEGIBLE. `sweepClockText` ticks once a second, in place (no repaint, no re-render: two text nodes),
//      on the chip and on the bar's own line - so 27 seconds reads as work rather than as silence.
//   3. THE ANSWER LANDS WHERE THE READER IS LOOKING. A bar that opens off screen is scrolled into view when it opens,
//      through `programmaticScroll` so the board's follow logic does not read it as the reader scrolling - and NOT
//      scrolled when it is already in view, so a press from a card in the middle of the window never jumps the board.
//
// AND THE READ ANSWERS TWICE. `?stage=heads` is three git reads (the base, the heads, the worktrees) and lands in well
// under a second with the numbers the slow half ends on; the plan then arrives in the same request this chip always
// made. A first answer inside a second with the rest following is worth more than any spinner, and the spinner is
// there too.
function sweepBarOf(name) {
  return state.sweepBar && state.sweepBar.project === name ? state.sweepBar : null;
}

function sweepBarOpen(name) {
  return barsOf(name).includes("sweep");
}

/** Is a read in flight for this project? The router asks this before it toggles, so a press during the wait is refused
 *  instead of closing the bar (the answer would be discarded with it). */
function sweepBusy(name) {
  return Boolean(sweepBarOf(name)?.busy);
}

/** The one clock format the chip and the bar share: `0:07`. Minutes are not padded - a read that runs past an hour is
 *  a stopped read, not a formatting case. */
function sweepClockText(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** How long the current read has been running, read from `startedAt` - the press, not the render, so a repaint never
 *  restarts the clock. */
function sweepElapsedText(bar) {
  const from = Number(bar?.startedAt) || 0;
  return sweepClockText(from ? Date.now() - from : 0);
}

/** The press in the chip strip, drawn beside the container count: one control, and its sentence is what it will and will
 *  not do. While a read is in flight the SAME control is the busy state - spinner, clock and no second press - so the
 *  chip answers before the bar does. A project with no container rows draws nothing: the count this press answers is
 *  not on the line. */
function sweepPressHtml(name) {
  const bar = sweepBarOf(name);
  const open = sweepBarOpen(name);
  const busy = Boolean(bar?.busy);
  const title = busy
    ? `the dry run is measuring ${name}'s checkout right now - ${sweepElapsedText(bar)} elapsed. The press is refused until it answers: nothing has been removed, and pressing again or closing the bar cannot cancel the read.`
    : `sweep the local branches of ${name} that have no tree and whose work has landed: this opens the DRY RUN, every branch it measured with the fact that decided it, in the words npm run sweep:branches prints - and NOTHING is removed until you press the bar's remove control. It refuses a branch a worktree stands on, one a live run holds, and one whose tree has uncommitted changes; it never touches backup/, salvage/ or keep/, never pushes, never deletes a remote ref and never removes a worktree.`;
  const label = busy
    ? `<span class="sweep-spin" aria-hidden="true"></span>sweep <span class="sweep-clock" data-sweep-elapsed="${esc(name)}">${esc(sweepElapsedText(bar))}</span>`
    : "sweep...";
  return `<button type="button" class="btn-sweep${open ? " is-open" : ""}${busy ? " is-busy" : ""}" data-sweep-project="${esc(name)}" aria-expanded="${open ? "true" : "false"}" aria-busy="${busy ? "true" : "false"}" aria-controls="sweep-bar-${esc(name)}" title="${esc(title)}"${busy ? " disabled" : ""}>${label}</button>`;
}

/** The bar's one sentence: what the plan measured and whether anything has been removed. While a read is in flight the
 *  sentence says WHICH half is running and, once the cheap stage has answered, how much there is to measure - the
 *  clock beside it is the part that moves. */
function sweepBarLine(name, bar) {
  if (!bar) return `${name}: the dry run has not run`;
  if (bar.busy) {
    if (bar.stage === "apply") return `${name}: re-measuring every row the plan named and removing the ones that still match...`;
    if (bar.stage === "plan" && Number.isFinite(Number(bar.heads))) {
      const at = bar.baseSha ? ` at ${String(bar.baseSha).slice(0, 12)}` : "";
      return `${name}: base ${bar.base || "the project's main"}${at}; ${Number(bar.heads)} local heads, ${Number(bar.trees) || 0} worktrees, ${Number(bar.treeless) || 0} with no tree - testing each treeless branch's files against the base, which is the slow half...`;
    }
    return `${name}: reading the checkout's local heads and worktrees - the plan follows...`;
  }
  const counts = bar.counts || null;
  if (!counts) return String(bar.line || "").trim();
  const removed = Number.isFinite(Number(bar.result?.removed)) ? Number(bar.result.removed) : null;
  const refused = Number.isFinite(Number(bar.result?.refused)) ? Number(bar.result.refused) : null;
  const tail = removed === null ? "nothing has been removed" : `removed ${removed}, refused ${refused}`;
  return `${name}: ${counts.total} local heads read, ${counts.deletable} removable now (pile 1), ${counts.pile2} work the base does not have, ${counts.kept} kept by a fact, ${counts.awaiting} awaiting your decision - ${tail}.`;
}

/** The bar: the plan as the command prints it, the counts, and the one control that can remove anything. */
function sweepBarHtml(name) {
  const bar = sweepBarOf(name);
  const busy = bar?.busy ? " disabled" : "";
  const plan = bar?.plan && Array.isArray(bar.plan.rows) ? bar.plan : null;
  const pressable = plan ? plan.rows.filter((r) => r.deletable === "sweep") : [];
  const lines = Array.isArray(bar?.lines) ? bar.lines : [];
  // THE LINES ARE THE CLI'S, ONE FOR ONE, and the block is one <pre> so its textContent IS the command's output: a gate
  // compares the whole block with the lines the route answered, which is what "exactly as the CLI prints it" means.
  const planText = lines.length ? lines.join("\n") : "the dry run has not answered yet";
  const removeLabel = pressable.length
    ? `remove ${pressable.length} branch${pressable.length === 1 ? "" : "es"}`
    : bar?.result
      ? "nothing left to remove"
      : "nothing to remove";
  const title = pressable.length
    ? `remove the ${pressable.length} pile-1 branch${pressable.length === 1 ? "" : "es"} the dry run above named: each one is re-measured first, and a branch whose tip moved, or whose files no longer match the base, is refused by name. LOCAL refs only - it never pushes, never deletes a remote ref and never removes a worktree.`
    : "the dry run named no branch this press would remove - nothing is lost by leaving it unpressed";
  // THE CLOCK RIDES THE LINE, and its node is what the ticker rewrites once a second: the sentence stays the sentence.
  const clock = bar?.busy
    ? ` <span class="sweep-clock" data-sweep-elapsed="${esc(name)}" title="how long this read has been running - a dry run of a 120-branch checkout is a 27 to 50 second read, not a hang">${esc(sweepElapsedText(bar))}</span>`
    : "";
  return `<div class="host-form sweep-form" id="sweep-bar-${esc(name)}" data-sweep-bar="${esc(name)}">
      <span class="mono host-line${bar?.error ? " clone-err" : ""}" data-sweep-status>${esc(sweepBarLine(name, bar))}${clock}</span>
      <pre class="sweep-plan" data-sweep-plan>${esc(planText)}</pre>
      <span class="sweep-actions">
        <button type="button" class="sweep-remove" data-sweep-apply="${esc(name)}" title="${esc(title)}"${busy}${pressable.length ? "" : " disabled"}>${esc(removeLabel)}</button>
        <button type="button" data-sweep-close="${esc(name)}" title="${esc(bar?.busy ? "the dry run is still reading - the bar cannot be dismissed until it answers (closing it never removed anything, and the read has nowhere to land without it)" : "close the sweep - nothing is removed by closing it")}"${busy}>close</button>
        <span class="sweep-hint dimmer" data-sweep-hint>opening this bar removed nothing; the press on the left re-measures every row before it removes one, and the base and the audit are the command's own.</span>
      </span>
    </div>`;
}

// ONE INTERVAL, ONLY WHILE A SWEEP IS MEASURING. It writes the clock's text node in place - never a repaint - and it
// stops itself the moment nothing is busy, so a quiet board carries no sweep timer at all. The read it is timing holds
// `startedAt`; this only draws it.
let sweepClockTimer = null;
function paintSweepClocks() {
  const bar = state.sweepBar;
  if (!bar || !bar.busy) {
    stopSweepClock();
    return;
  }
  const text = sweepElapsedText(bar);
  for (const el of document.querySelectorAll("[data-sweep-elapsed]")) {
    if (el.textContent !== text) el.textContent = text;
  }
}
function startSweepClock() {
  if (sweepClockTimer) return;
  sweepClockTimer = setInterval(paintSweepClocks, 1000);
  paintSweepClocks();
}
function stopSweepClock() {
  if (!sweepClockTimer) return;
  clearInterval(sweepClockTimer);
  sweepClockTimer = null;
}

/** THE PRESS IS ANSWERED WHERE IT IS. `refreshChips` redraws the strip from `state`, which is where `busy` came from,
 *  so the chip is busy on the next frame whatever else repaints it; the fallback paints the one node for a page whose
 *  strip builder is not loaded. */
function paintSweepChip(name) {
  if (typeof refreshChips === "function") {
    refreshChips(name);
    return;
  }
  const el = document.querySelector(`[data-sweep-project="${CSS.escape(name)}"]`);
  if (el) el.outerHTML = sweepPressHtml(name);
}

/** THE ANSWER LANDS IN VIEW. A bar that opens below the fold is scrolled to, once, when it opens - through
 *  `programmaticScroll` so the board's follow does not read it as the reader leaving. A bar already fully in the window
 *  is left exactly where it is: a press must never move the board under a reader who can already see the answer. */
function revealSweepBar(name) {
  const bar = document.querySelector(`section.project[data-project="${CSS.escape(name)}"] [data-sweep-bar]`);
  if (!bar) return false;
  const box = bar.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= window.innerHeight) return false;
  if (typeof programmaticScroll === "function") programmaticScroll();
  bar.scrollIntoView({ block: "nearest" });
  return true;
}

/** A press that arrived while the read is in flight: refused, and said so on the control that was pressed. Nothing in
 *  `state` moves - the bar, the plan and the pending read stay exactly where they are. */
function refuseSweepPress(name) {
  const el = document.querySelector(`[data-sweep-project="${CSS.escape(name)}"]`);
  if (!el) return false;
  el.classList.add("is-refused");
  setTimeout(() => el.classList.remove("is-refused"), 520);
  return false;
}

async function toggleSweepBar(name) {
  const current = sweepBarOf(name);
  // A READ IN FLIGHT IS NOT A TOGGLE. Closing the bar here would discard the answer the read is about to produce (its
  // own guard drops a reply for a bar that is gone), which is exactly the 27 seconds a second press used to cost.
  if (current?.busy) return refuseSweepPress(name);
  if (sweepBarOpen(name)) {
    closeSweepBar(name);
    return;
  }
  state.sweepBar = { project: name, busy: true, stage: "heads", startedAt: Date.now(), base: "", baseSha: "", heads: null, trees: null, treeless: null, error: false, line: "", lines: [], plan: null, counts: null, result: null };
  openBar(name, "sweep");
  repaintBars(name);
  paintSweepChip(name);
  startSweepClock();
  revealSweepBar(name);
  // THE CHEAP HALF FIRST: three git reads on the server, and the bar can say how much there is to measure. A refusal
  // here is not the read failing - the full request below is the answer that matters, and it says so on its own line.
  try {
    const quick = await apiFetch(`/api/sweep/branches?project=${encodeURIComponent(name)}&stage=heads`, {}, { timeoutMs: 20000 });
    const heads = await quick.json().catch(() => ({}));
    if (state.sweepBar?.project !== name || !state.sweepBar.busy) return;
    if (quick.ok && heads.ok !== false && heads.stage === "heads") {
      state.sweepBar = { ...state.sweepBar, stage: "plan", base: heads.base || "", baseSha: heads.baseSha || "", heads: Number(heads.heads) || 0, trees: Number(heads.trees) || 0, treeless: Number(heads.treeless) || 0 };
      repaintBar(name, "sweep");
      paintSweepChip(name);
      startSweepClock();
    }
  } catch {
    // The first answer is a convenience; the plan below is the read.
  }
  try {
    const res = await apiFetch(`/api/sweep/branches?project=${encodeURIComponent(name)}`, {}, { timeoutMs: 120000 });
    const out = await res.json().catch(() => ({}));
    if (state.sweepBar?.project !== name) return;
    if (!res.ok || out.ok === false) {
      state.sweepBar = {
        ...state.sweepBar,
        busy: false,
        error: true,
        line: out.error || `the dry run could not be read (HTTP ${res.status})`,
        lines: Array.isArray(out.lines) ? out.lines : [],
      };
      repaintBar(name, "sweep");
      paintSweepChip(name);
      return;
    }
    state.sweepBar = {
      ...state.sweepBar,
      busy: false,
      error: false,
      line: "",
      lines: Array.isArray(out.lines) ? out.lines : [],
      plan: out.plan && Array.isArray(out.plan.rows) ? out.plan : null,
      counts: out.counts || null,
      // WHEN THE PLAN MEASURED, for the chip that prints the same counts (queue row 1783): the number and its age are
      // one statement, and this is the instant the server read them.
      at: String(out.at || ""),
      result: null,
    };
    repaintBar(name, "sweep");
    paintSweepChip(name);
    revealSweepBar(name);
  } catch (e) {
    if (state.sweepBar?.project !== name) return;
    state.sweepBar = { ...state.sweepBar, busy: false, error: true, line: `the dry run could not be read: ${e.message}` };
    repaintBar(name, "sweep");
    paintSweepChip(name);
  } finally {
    if (!state.sweepBar?.busy) stopSweepClock();
  }
}

function closeSweepBar(name) {
  if (sweepBusy(name)) return refuseSweepPress(name);
  if (state.sweepBar?.project === name) state.sweepBar = null;
  closeBar(name, "sweep");
  repaintBars(name);
  // The chip's own `is-open` reads `state.bars`, so the strip is redrawn rather than waiting for the next scan: a press
  // that closed the bar must leave the chip looking closed on the frame it was pressed.
  paintSweepChip(name);
  stopSweepClock();
}

/** THE SECOND PRESS. The plan the dry run answered with goes back verbatim; the route re-measures every row, and the
 *  answer's own lines replace the plan's so the reader reads what happened rather than what was proposed. */
async function pressSweepBranches(name) {
  const bar = sweepBarOf(name);
  if (!bar || !bar.plan || bar.busy) return false;
  const plan = bar.plan;
  // The apply is a second wait, not a third: its own clock starts now, so the chip and the line say how long THIS press
  // has been out rather than carrying the dry run's total.
  state.sweepBar = { ...bar, busy: true, stage: "apply", startedAt: Date.now(), error: false };
  repaintBar(name, "sweep");
  paintSweepChip(name);
  startSweepClock();
  try {
    const res = await apiFetch(
      "/api/sweep/branches",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, plan }) },
      { timeoutMs: 180000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.sweepBar?.project !== name) return false;
    const ok = res.ok && out.ok !== false;
    state.sweepBar = {
      ...state.sweepBar,
      busy: false,
      error: !ok,
      line: ok ? "" : out.error || `the press answered HTTP ${res.status}`,
      lines: Array.isArray(out.lines) && out.lines.length ? out.lines : state.sweepBar.lines,
      counts: state.sweepBar.counts,
      result: { removed: Number(out.removed) || 0, refused: Number(out.refused) || 0, held: Number(out.held) || 0 },
      // THE PLAN IS SPENT: every row was re-measured against the checkout as it is now, so pressing the same plan again
      // would be a second question to a checkout that has moved. A refused row (a moved tip) still needs a fresh dry run.
      plan: null,
    };
    repaintBar(name, "sweep");
    paintSweepChip(name);
    if (typeof showBanner === "function") {
      showBanner(`${name}: sweep removed ${Number(out.removed) || 0} branches, refused ${Number(out.refused) || 0} - the lines above are each row's own.`);
    }
    // The refs changed under the board: ask for the snapshot rather than wait for the next scan.
    if (typeof resync === "function") void resync();
    return ok;
  } catch (e) {
    if (state.sweepBar?.project !== name) return false;
    state.sweepBar = { ...state.sweepBar, busy: false, error: true, line: `the press answered: ${e.message}` };
    repaintBar(name, "sweep");
    paintSweepChip(name);
    return false;
  } finally {
    if (!state.sweepBar?.busy) stopSweepClock();
  }
}

// ---- end the sweep's press

// ONE save. Every row is read BEFORE the repaint that shows "saving" (a paint rebuilds the rows from state, so reading
// them afterwards would save the stored names, not the typed ones). The body is the LIST with each row's key, which is
// the shape `turnoverBranches` is: a single-name save is the legacy form, and this bar no longer has a single name to
// send. A refusal keeps what the server holds and says why on the bar's own line, so typed branches are never silently
// dropped.
//
// THE LIST COMES FROM THREE PLACES (queue rows 1383, 1390): a row for a branch that exists, a table row for one that no
// longer resolves, and a grey row for one that landed. Every one carries the entry's position in the stored list, so the
// save is the same list in the same order - and a gone entry the reader dropped is simply absent from it, which is the
// whole point of the table's drop control. A released entry carries its STAMP as well as its name, so a save from this
// page cannot turn a landed branch back into a lost tip.
function turnoverRowsTyped(name) {
  const typed = [];
  const place = (index, branch, key, released = null) => {
    if (!branch) return;
    typed.push({ index: Number.isFinite(index) ? index : Number.MAX_SAFE_INTEGER, branch, key, released });
  };
  for (const row of document.querySelectorAll(`[data-turnover-row]`)) {
    const input = row.querySelector(`[data-turnover-branch="${CSS.escape(name)}"]`);
    if (!input) continue;
    const keyInput = row.querySelector("[data-turnover-entry-key]");
    place(
      Number(input.dataset.turnoverIndex),
      String(input.value || "").replace(/\s+/g, " ").trim(),
      String(keyInput?.value || "").replace(/\s+/g, " ").trim(),
    );
  }
  const table = document.querySelector(`[data-turnover-gone="${CSS.escape(name)}"]`);
  for (const row of table ? [...table.querySelectorAll("[data-turnover-gone-row]")] : []) {
    const index = String(row.dataset.turnoverGoneIndex || "").trim();
    place(
      index === "" ? Number.MAX_SAFE_INTEGER : Number(index),
      String(row.dataset.turnoverGoneRow || "").trim(),
      String(row.dataset.turnoverGoneKey || "").trim(),
    );
  }
  for (const row of document.querySelectorAll("[data-turnover-released-row]")) {
    if (String(row.dataset.turnoverReleasedProject || "") !== name) continue;
    const index = String(row.dataset.turnoverReleasedIndex || "").trim();
    const releasedAt = String(row.dataset.turnoverReleasedAt || "").trim();
    const releasedPr = Number(row.dataset.turnoverReleasedPr);
    place(
      index === "" ? Number.MAX_SAFE_INTEGER : Number(index),
      String(row.dataset.turnoverReleasedRow || "").trim(),
      String(row.dataset.turnoverReleasedKey || "").trim(),
      releasedAt || (Number.isInteger(releasedPr) && releasedPr > 0) ? { ...(releasedAt ? { releasedAt } : {}), ...(releasedPr > 0 ? { releasedPr } : {}) } : null,
    );
  }
  typed.sort((a, b) => a.index - b.index);
  return typed.map(({ branch, key, released }) => ({ branch, ...(key ? { key } : {}), ...(released || {}) }));
}

async function saveProjectTurnover(name) {
  const select = document.querySelector(`[data-turnover-kind="${CSS.escape(name)}"]`);
  const kind = String(select?.value || "").trim() || turnoverKindFor(name);
  // The third kind has no name to send: it is found at the cut, so the branch rows are not this selection's and must
  // not be stored beside it. Sending the empty list CLEARS the branches while keeping the kind, which is the same
  // answer the old single field gave with "".
  const entries = kind === "local-turnover" ? [] : turnoverRowsTyped(name);
  const bar = state.turnoverBar?.project === name ? state.turnoverBar : { project: name };
  state.turnoverBar = { ...bar, busy: true, error: false, line: "saving..." };
  repaintBar(name, "turnover");
  try {
    const res = await apiFetch(
      "/api/project-turnover",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, turnoverBranches: entries, baseRefKind: kind }) },
      { timeoutMs: 20000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.turnoverBar?.project !== name) return false;
    if (!res.ok) {
      state.turnoverBar = { ...state.turnoverBar, busy: false, error: true, line: out.error || `could not save the turnover branches (HTTP ${res.status})` };
      repaintBar(name, "turnover");
      return false;
    }
    // The server's answer, never the request echoed back: a name the writer trimmed reads as the writer stored it, and
    // a save the policy PARKED (202) answers no branches at all - drawing the typed rows then would claim a write that
    // has not happened. The line names the card, and the rows come back when the answer applies the save.
    const p = state.projects.get(name);
    if (out.asked) {
      state.turnoverBar = { ...state.turnoverBar, busy: false, error: false, line: String(out.note || "the question is in the dock, bottom right - the branches are added when you answer it") };
      repaintBar(name, "turnover");
      return true;
    }
    if (p && Array.isArray(out.turnoverBranches)) p.turnoverBranches = out.turnoverBranches;
    if (p && out.baseRefKind) p.baseRefKind = String(out.baseRefKind);
    // THE RAW LIST IS KEPT, not just the offered one: the gone table's drop control addresses an entry by its position in
    // the stored list, and a fresh bar object with no `entries` would leave every one of those controls pointing at
    // nothing until the bar was reopened (queue row 1383). The answer's list IS the stored one.
    state.turnoverBar = {
      ...(state.turnoverBar || {}),
      project: name,
      busy: false,
      error: false,
      line: out.note || turnoverLine(name),
      ...(Array.isArray(out.turnoverBranches) ? { entries: out.turnoverBranches } : {}),
    };
    repaintBar(name, "turnover");
    refreshTurnoverChip(name);
    return true;
  } catch (e) {
    if (state.turnoverBar?.project !== name) return false;
    state.turnoverBar = { ...state.turnoverBar, busy: false, error: true, line: `could not save the turnover branches: ${e.message}` };
    repaintBar(name, "turnover");
    return false;
  }
}

// ADD A ROW, in the DOM only: the list is written by save, so an added branch that is never saved does not exist and a
// half-typed one cannot be posted by a press the reader did not make. Its index is ONE PAST the highest row already
// drawn, not the row count: the rows carry their entry's position in the stored list, and a count would collide with
// the index of a row that sits after a gone branch in that list (queue row 1383).
function addTurnoverRow(name) {
  const list = document.querySelector(`[data-turnover-rows="${CSS.escape(name)}"]`);
  if (!list) return;
  const empty = list.querySelector("[data-turnover-empty]");
  if (empty) empty.remove();
  const index = [...list.querySelectorAll("[data-turnover-row]")].reduce(
    (next, row) => Math.max(next, (Number(row.dataset.turnoverRow) || 0) + 1),
    0,
  );
  list.insertAdjacentHTML("beforeend", turnoverEntryRowHtml(name, { branch: "", key: "" }, index, "", false));
  const input = list.querySelector(`[data-turnover-row="${index}"] [data-turnover-branch]`);
  input?.focus();
}

// DROP A ROW, in the DOM only, by its position at the moment of the press. The row indices are redrawn on the next
// paint, so a later edit cannot address a row that moved. ONE ENTRY, ONE PRESS: a branch that exists is a row, a gone
// branch is a table row, and the same control drops whichever of the two the entry is drawn as (queue row 1383) - a
// table row that outlived the entry it drops would be a control that looks like it worked.
function dropTurnoverRow(name, index) {
  const at = Number(index);
  const list = document.querySelector(`[data-turnover-rows="${CSS.escape(name)}"]`);
  const row = list?.querySelector(`[data-turnover-row="${at}"]`);
  if (row) {
    row.remove();
    if (!list.querySelector("[data-turnover-row]")) {
      list.insertAdjacentHTML("beforeend", `<span class="mono dimmer turnover-empty" data-turnover-empty>no turnover branch to cut from for ${esc(name)} - add one below</span>`);
    }
  }
  const bar = document.querySelector(`[data-turnover-bar="${CSS.escape(name)}"]`);
  const table = bar?.querySelector("[data-turnover-gone]");
  table?.querySelector(`[data-turnover-gone-index="${at}"]`)?.remove();
  // Nothing left to fold: the button and the table go together, the same way an emptied row list says so rather than
  // drawing a table of nothing. A paint restores both if the save is not made.
  if (table && !table.querySelector("[data-turnover-gone-row]")) {
    table.remove();
    bar?.querySelector(`[data-turnover-gone-line="${CSS.escape(name)}"]`)?.remove();
  }
}

// ONE policy save, on the select's CHANGE: no save button, because a policy is one word with nothing to type and the
// reader has already chosen it. The body is the policy ALONE - `{ project, turnoverPolicy }` - which is what
// routes/project-turnover.js accepts as a save of its own (`entries` stays undefined, and `setProjectTurnover` leaves
// the branch list exactly as it stands). Sending `turnoverBranches` unchanged beside it would be a second copy of the
// list to validate, and a list save is the path that parks a permission card under `ask`; a policy is not a branch
// creation, so it must not be able to become one.
//
// The bar redraws from the ANSWER: the writer decides what was stored (it lowercases, and it answers `ask` for the
// default), and drawing the select's own typed value instead would show a policy the file does not hold. A refusal
// puts the route's sentence on the bar's line VERBATIM - a swallowed failure is a control that looks like it worked.
async function saveProjectTurnoverPolicy(name, value) {
  const bar = state.turnoverBar?.project === name ? state.turnoverBar : { project: name };
  state.turnoverBar = { ...bar, busy: true, error: false, line: "saving the turnover policy..." };
  repaintBar(name, "turnover");
  try {
    const res = await apiFetch(
      "/api/project-turnover",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, turnoverPolicy: String(value ?? "") }) },
      { timeoutMs: 20000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.turnoverBar?.project !== name) return false;
    if (!res.ok) {
      state.turnoverBar = { ...state.turnoverBar, busy: false, error: true, line: out.error || `could not save the turnover policy (HTTP ${res.status})` };
      repaintBar(name, "turnover");
      return false;
    }
    const p = state.projects.get(name);
    const answered = String(out.turnoverPolicy || "").trim().toLowerCase();
    if (p && answered) p.turnoverPolicy = answered;
    // The answer's branch list is the project's branch list: a policy save leaves it alone, and drawing the answer's
    // copy proves the page reads what the file holds rather than assuming nothing moved. The singular mirror the answer
    // also carries is for old callers; the page reads the list.
    if (p && Array.isArray(out.turnoverBranches)) p.turnoverBranches = out.turnoverBranches;
    // The raw list is kept here too: the gone table addresses an entry by its position in the STORED list, and a policy
    // save must not leave those controls pointing at nothing (queue row 1383).
    state.turnoverBar = {
      ...(state.turnoverBar || {}),
      project: name,
      busy: false,
      error: false,
      line: turnoverPolicyLine(name),
      ...(Array.isArray(out.turnoverBranches) ? { entries: out.turnoverBranches } : {}),
    };
    repaintBar(name, "turnover");
    refreshTurnoverChip(name);
    return true;
  } catch (e) {
    if (state.turnoverBar?.project !== name) return false;
    state.turnoverBar = { ...state.turnoverBar, busy: false, error: true, line: `could not save the turnover policy: ${e.message}` };
    repaintBar(name, "turnover");
    return false;
  }
}

// ---- end a project's turnover branch --------------------------------------------------------------------------

// ---- the gate chip ----------------------------------------------------------------------------------------------
// A project's own GATE, recorded on its config.json row (lib/project-gate.js): the fast command its workers run while
// they work, the verify list a row's surface is checked with, and whether the full suite belongs to a turnover landing
// only. The chip says all three at a glance and opens an editor for exactly those three fields. NOTHING HERE RUNS
// ANYTHING: the record is what the prompt composer reads, and the bar only writes it.
//
// It is drawn at "not set" too, like the rules chip: the control that gives a project its first gate has to be findable
// on a project that has none. `none` is the reader's explicit answer and reads differently from "not set", because a
// worker is told the difference: no block means the panel's default testing paragraph stands, and an empty block means
// this project records no gate at all.
const GATE_FALLBACK_POLICIES = ["turnover-only", "any-row", "never"];
const GATE_FALLBACK_POLICY = "turnover-only";
const GATE_POLICY_FALLBACK_LABELS = {
  "turnover-only": "turnover landings only",
  "any-row": "any row that asks",
  never: "never",
};

function gatePolicies() {
  const list = Array.isArray(state.gatePolicies) ? state.gatePolicies.filter(Boolean).map(String) : [];
  return list.length ? list : GATE_FALLBACK_POLICIES;
}

function gateDefaultPolicy() {
  const read = String(state.gateDefaultPolicy || "").trim();
  return gatePolicies().includes(read) ? read : GATE_FALLBACK_POLICY;
}

function gatePolicyLabel(id) {
  const key = String(id || "").trim();
  return String(state.gatePolicyLabels?.[key] || GATE_POLICY_FALLBACK_LABELS[key] || key || "");
}

// The page's copy of the record: the snapshot carries lib/projects.js's normalized block, and the bar's read carries
// the same shape. The coercion below is for a tab that was open while the server changed under it, not a second
// normalizer: an unknown policy falls to the panel's default, and junk reads as not recorded.
function gateOf(name) {
  const raw = state.projects.get(name)?.gate;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const policy = String(raw.fullPolicy || "").trim().toLowerCase();
  return {
    fast: String(raw.fast || "").trim(),
    verify: Array.isArray(raw.verify) ? raw.verify.map((v) => String(v || "").trim()).filter(Boolean) : [],
    full: String(raw.full || "").trim(),
    fullPolicy: gatePolicies().includes(policy) ? policy : gateDefaultPolicy(),
  };
}

function gateIsNone(gate) {
  return Boolean(gate) && !gate.fast && !gate.verify.length && !gate.full;
}

// The command without its runner, for the chip: `npm run test:changed` reads as `test:changed`, `gradle test` as
// `test`. The FULL command stays in the title and the bar, so shortening the pill never hides what will be briefed.
function gateCommandShort(command) {
  const cmd = String(command || "").replace(/\s+/g, " ").trim();
  if (!cmd) return "";
  const node = /^(?:npm|pnpm|yarn)\s+run\s+(\S+)$/.exec(cmd);
  if (node) return node[1];
  const gradle = /^(?:\.\/)?(?:gradlew|gradle)\s+(\S+)$/.exec(cmd);
  if (gradle) return gradle[1];
  const maven = /^(?:\.\/)?(?:mvnw|mvn)(?:\s+-[^\s]+)*\s+(\S+)$/.exec(cmd);
  if (maven) return maven[1];
  const make = /^make\s+(\S+)$/.exec(cmd);
  if (make) return make[1];
  return cmd.length > 40 ? `${cmd.slice(0, 39)}…` : cmd;
}

function gatePolicyShort(id) {
  const key = gatePolicies().includes(String(id || "").trim()) ? String(id).trim() : gateDefaultPolicy();
  if (key === "turnover-only") return "turnover only";
  if (key === "any-row") return "any row";
  return key;
}

function gateSummary(name) {
  const gate = gateOf(name);
  if (!gate) return "not set";
  if (gateIsNone(gate)) return "none";
  const fast = gate.fast ? gateCommandShort(gate.fast) : "none";
  const names = gate.verify.map((v) => gateCommandShort(v).replace(/^verify:/, ""));
  const verify = !names.length
    ? ""
    : names.length <= 2
      ? ` / verify ${names.join(",")}`
      : ` / verify ${names.slice(0, 2).join(",")} +${names.length - 2}`;
  const full = gate.full ? gateCommandShort(gate.full) : "none";
  return `fast ${fast}${verify} / full ${full} - ${gatePolicyShort(gate.fullPolicy)}`;
}

function gateTitle(name) {
  const gate = gateOf(name);
  if (!gate) {
    return (
      `no gate is recorded for ${name}, so its workers read the panel's default testing paragraph. ` +
      "Click to record the fast gate, the verify list and the full-suite policy - nothing here is ever run."
    );
  }
  if (gateIsNone(gate)) {
    return (
      `${name} records that it has NO gate: no fast test, no verify script and no full-suite command. Its workers are ` +
      "told that. Click to change it - nothing here is ever run."
    );
  }
  const fast = gate.fast ? `\`${gate.fast}\`` : "none";
  const verify = gate.verify.length ? gate.verify.map((v) => `\`${v}\``).join(", ") : "none";
  const full = gate.full ? `\`${gate.full}\`` : "none";
  return (
    `fast gate: ${fast}. verify list: ${verify}. full suite: ${full} - ${gatePolicyLabel(gate.fullPolicy)}. ` +
    "This chip only records what the worker's brief says; nothing here is ever run. Click to edit."
  );
}

function gateLine(name) {
  const gate = gateOf(name);
  if (!gate) return `no gate is recorded for ${name} - the detected candidates are below; press save to record them`;
  return `gate: ${gateSummary(name)} - edit below, then press save`;
}

function gateBarOpen(name) {
  return barsOf(name).includes("gate");
}

function gateChipSig(name) {
  const gate = gateOf(name);
  return `${gate ? `${gate.fast}|${gate.verify.join(",")}|${gate.full}|${gate.fullPolicy}` : "-"}|${gateBarOpen(name) ? "1" : "0"}`;
}

function gateChipHtml(name) {
  const open = gateBarOpen(name);
  const set = Boolean(gateOf(name));
  const label = `gate: ${gateSummary(name)}`;
  return `<button type="button" class="btn-gate${set ? " has-gate" : ""}${open ? " is-open" : ""}" data-gate-chip="${esc(name)}" data-gate-project="${esc(name)}" data-gate-sig="${esc(gateChipSig(name))}" aria-expanded="${open ? "true" : "false"}" aria-label="${esc(label)}" title="${esc(gateTitle(name))}">gate: ${esc(gateSummary(name))}</button>`;
}

function refreshGateChip(name) {
  const el = projectNode("data-gate-chip", name);
  if (!el) return;
  if (el.dataset.gateSig === gateChipSig(name)) return;
  el.outerHTML = gateChipHtml(name);
}

// The candidates the read brought: complete commands, each with the short name it is drawn by. The three fields all
// offer the whole list ("none" always first) because a reader may keep a verify script as the fast gate; the ROLE only
// decides what is preselected.
function gateCandidates() {
  return Array.isArray(state.gateCandidates) ? state.gateCandidates.filter((c) => c && typeof c.command === "string" && c.command) : [];
}

function gateOptions(current) {
  const want = String(current || "").trim();
  const out = [`<option value=""${want ? "" : " selected"}>none</option>`];
  const seen = new Set([""]);
  for (const c of gateCandidates()) {
    if (seen.has(c.command)) continue;
    seen.add(c.command);
    const label = String(c.label || gateCommandShort(c.command) || c.command);
    out.push(`<option value="${esc(c.command)}"${c.command === want ? " selected" : ""} title="${esc(c.command)}">${esc(label)}</option>`);
  }
  // A recorded command the detector no longer offers stays selectable, selected: opening the editor and pressing save
  // must not silently drop a script that was renamed or removed from the build file.
  if (want && !seen.has(want)) out.push(`<option value="${esc(want)}" selected title="${esc(want)}">${esc(gateCommandShort(want))} (recorded)</option>`);
  return out.join("");
}

function gateVerifyRowHtml(name, value, i, busy) {
  return `<span class="gate-row" data-gate-row="${i}">
        <select class="gate-select" data-gate-verify="${esc(name)}" data-gate-index="${i}" aria-label="verify command ${i + 1} for ${esc(name)}"${busy}>${gateOptions(value)}</select>
        <button type="button" class="gate-drop" data-gate-drop="${esc(name)}" data-gate-index="${i}" title="drop this verify row from the save - nothing is written until you press save"${busy}>✕</button>
      </span>`;
}

function gateDetectionHint() {
  const det = state.gateDetected;
  if (!det || !det.kind) return "no package.json, build.gradle, pom.xml or Makefile in this checkout - the only candidate is none";
  return `detected from ${det.file} (${det.kind}) - a candidate is recorded as the command the brief will name`;
}

function gateBarHtml(name) {
  if (!gateBarOpen(name)) return "";
  const bar = state.gateBar?.project === name ? state.gateBar : null;
  const gate = gateOf(name);
  const suggested = state.gateDetected?.suggested || {};
  const fast = gate ? gate.fast : String(suggested.fast || "");
  const full = gate ? gate.full : String(suggested.full || "");
  const policy = gate ? gate.fullPolicy : gateDefaultPolicy();
  const rows = Array.isArray(bar?.verify) ? bar.verify : gate ? gate.verify : [];
  const busy = bar?.busy ? " disabled" : "";
  const verifyRows = (rows.length ? rows : [""]).map((value, i) => gateVerifyRowHtml(name, value, i, busy)).join("");
  const policies = gatePolicies()
    .map((id) => `<option value="${esc(id)}"${policy === id ? " selected" : ""} title="${esc(gatePolicyLabel(id))}">${esc(gatePolicyLabel(id))}</option>`)
    .join("");
  return `<div class="host-form gate-form" data-gate-bar="${esc(name)}">
      <span class="mono host-line${bar?.error ? " clone-err" : ""}" data-gate-status>${esc(bar?.line || gateLine(name))}</span>
      <span class="gate-body">
        <label class="gate-field" title="the command a worker in this project runs while it works - the fast gate">fast <select class="gate-select" data-gate-fast="${esc(name)}" aria-label="the fast gate for ${esc(name)}"${busy}>${gateOptions(fast)}</select></label>
      </span>
      <span class="gate-body">
        <span class="gate-field gate-verify-field" title="the commands this project calls its verify list, one per surface - a worker runs the one its row names">verify</span>
        <span class="gate-list" data-gate-rows="${esc(name)}">${verifyRows}</span>
        <button type="button" data-gate-add="${esc(name)}" title="add an empty verify row to this save - nothing is written until you press save"${busy}>add verify</button>
      </span>
      <span class="gate-body">
        <label class="gate-field" title="the full-suite command, or none when the project has no suite worth naming">full <select class="gate-select" data-gate-full="${esc(name)}" aria-label="the full-suite command for ${esc(name)}"${busy}>${gateOptions(full)}</select></label>
        <label class="gate-field" title="when the full suite may run: a turnover landing only, a row that asks for it, or never - this is what the brief says">policy <select class="gate-select" data-gate-policy="${esc(name)}" aria-label="the full-suite policy for ${esc(name)}"${busy}>${policies}</select></label>
      </span>
      <span class="gate-body">
        <button type="button" data-gate-save="${esc(name)}" title="store the fast gate, the whole verify list and the full-suite policy on this project's config.json row - nothing is run"${busy}>save</button>
        <button type="button" data-gate-close="${esc(name)}" title="close the gate bar">close</button>
      </span>
      <span class="mono dimmer gate-hint">${esc(gateDetectionHint())}</span>
    </div>`;
}

async function toggleGateBar(name) {
  if (gateBarOpen(name)) {
    closeGateBar(name);
    return;
  }
  const saved = gateOf(name);
  state.gateBar = { project: name, line: gateLine(name), busy: false, error: false, verify: saved ? saved.verify.slice() : [] };
  state.gateCandidates = [];
  state.gateDetected = null;
  openBar(name, "gate");
  repaintBars(name);
  refreshGateChip(name);
  try {
    const res = await apiFetch(`/api/project-gate?project=${encodeURIComponent(name)}`);
    const out = await res.json().catch(() => ({}));
    if (state.gateBar?.project !== name) return;
    if (!res.ok) {
      state.gateBar = { ...state.gateBar, busy: false, error: true, line: out.error || `could not read the project gate (HTTP ${res.status})` };
      repaintBar(name, "gate");
      return;
    }
    // The policies and their words come from the read, never a second copy here: a policy the server stops offering
    // disappears from the page the next time a bar opens, and the two cannot describe the same id differently.
    if (Array.isArray(out.policies) && out.policies.length) state.gatePolicies = out.policies.map(String);
    if (out.policyLabels && typeof out.policyLabels === "object") state.gatePolicyLabels = { ...out.policyLabels };
    if (out.defaultPolicy) state.gateDefaultPolicy = String(out.defaultPolicy);
    if (Number.isFinite(Number(out.maxChars))) state.gateCaps = { maxChars: Number(out.maxChars) };
    if (Number.isFinite(Number(out.verifyMax))) state.gateCaps = { ...(state.gateCaps || {}), verifyMax: Number(out.verifyMax) };
    state.gateCandidates = Array.isArray(out.detection?.commands) ? out.detection.commands : [];
    state.gateDetected = out.detection || null;
    const p = state.projects.get(name);
    if (p) p.gate = out.gate && typeof out.gate === "object" ? out.gate : null;
    const gate = gateOf(name);
    const draft = gate ? gate.verify.slice() : Array.isArray(out.detection?.suggested?.verify) ? out.detection.suggested.verify.slice() : [];
    state.gateBar = { project: name, line: gateLine(name), busy: false, error: false, verify: draft };
    repaintBar(name, "gate");
    refreshGateChip(name);
  } catch (e) {
    if (state.gateBar?.project !== name) return;
    state.gateBar = { ...state.gateBar, busy: false, error: true, line: `could not read the project gate: ${e.message}` };
    repaintBar(name, "gate");
  }
}

function closeGateBar(name) {
  if (state.gateBar?.project === name) state.gateBar = null;
  closeBar(name, "gate");
  repaintBars(name);
  refreshGateChip(name);
}

// What the reader selected, read BEFORE the repaint that shows "saving": a paint rebuilds the rows from state, so
// reading them afterwards would save the values the bar was drawn with, not the ones on screen.
function gateVerifyTyped(name) {
  const out = [];
  for (const el of document.querySelectorAll("[data-gate-verify]")) {
    if (String(el.dataset.gateVerify || "") !== String(name)) continue;
    const command = String(el.value || "").replace(/\s+/g, " ").trim();
    if (command) out.push(command);
  }
  return out;
}

function gateFieldTyped(name, attr) {
  for (const el of document.querySelectorAll(`[${attr}]`)) {
    if (String(el.dataset[attr.replace("data-", "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())] || "") === String(name)) return String(el.value || "").trim();
  }
  return "";
}

function addGateVerify(name) {
  const typed = gateVerifyTyped(name);
  const bar = state.gateBar?.project === name ? state.gateBar : { project: name };
  state.gateBar = { ...bar, verify: [...typed, ""] };
  repaintBar(name, "gate");
}

function dropGateVerify(name, index) {
  const typed = gateVerifyTyped(name);
  const at = Number(index);
  if (Number.isFinite(at) && at >= 0) typed.splice(at, 1);
  state.gateBar = { ...(state.gateBar?.project === name ? state.gateBar : { project: name }), verify: typed };
  repaintBar(name, "gate");
}

async function saveProjectGate(name) {
  const fast = gateFieldTyped(name, "data-gate-fast");
  const full = gateFieldTyped(name, "data-gate-full");
  const policy = gateFieldTyped(name, "data-gate-policy") || gateDefaultPolicy();
  const verify = gateVerifyTyped(name);
  const bar = state.gateBar?.project === name ? state.gateBar : { project: name };
  state.gateBar = { ...bar, busy: true, error: false, line: "saving..." };
  repaintBar(name, "gate");
  try {
    const res = await apiFetch(
      "/api/project-gate",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, gate: { fast, verify, full, fullPolicy: policy } }) },
      { timeoutMs: 20000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.gateBar?.project !== name) return false;
    if (!res.ok) {
      // The route's own sentence, verbatim, and the editor keeps every row the reader selected.
      state.gateBar = { ...state.gateBar, busy: false, error: true, line: out.error || `could not save the project gate (HTTP ${res.status})` };
      repaintBar(name, "gate");
      return false;
    }
    const p = state.projects.get(name);
    if (p) p.gate = out.gate && typeof out.gate === "object" ? out.gate : null;
    const gate = gateOf(name);
    state.gateBar = { project: name, busy: false, error: false, line: `gate saved: ${out.gateLabel || gateSummary(name)}`, verify: gate ? gate.verify.slice() : [] };
    repaintBar(name, "gate");
    refreshGateChip(name);
    return true;
  } catch (e) {
    if (state.gateBar?.project !== name) return false;
    state.gateBar = { ...state.gateBar, busy: false, error: true, line: `could not save the project gate: ${e.message}` };
    repaintBar(name, "gate");
    return false;
  }
}

// ---- end the gate chip -----------------------------------------------------------------------------------------

// ---- the landing chip ------------------------------------------------------------------------------------------
// A project's LANDING POLICY, recorded on its config.json row (lib/landing-policy.js): how a turnover container lands
// its work. pr-only is the shipped default - open the pull request and stop, and the row parks on the reviewer with the
// PR and head sha; self-merge is for a repository the reader owns end to end - open the PR, land it with land:pr, read
// back MERGED and prove the touched files on origin/main. The chip says the mode in force beside the gate chip, and
// opens a one-select bar that writes it through POST /api/project-landing.
//
// IT DRAWS THE RESOLVED MODE, not the project's own value: lib/projects.js stamps `landingMode` and `landingSource`
// after the project -> remote repository -> shipped-default walk, so a project that never stated a mode shows the one
// its repository gives it, with the tooltip saying where that came from. NOTHING HERE RUNS ANYTHING: the record is what
// the prompt composer reads, and the bar only writes it.
const LANDING_FALLBACK_MODES = ["pr-only", "self-merge"];
const LANDING_FALLBACK_MODE = "pr-only";
const LANDING_FALLBACK_LABELS = {
  "pr-only": "PR only - open it and stop",
  "self-merge": "self-merge - land it yourself",
};
const LANDING_FALLBACK_SENTENCES = {
  "pr-only": "open the pull request and stop; the row then parks on the reviewer with the PR and head sha",
  "self-merge": "open the pull request and land it with `npm run land:pr`, read back MERGED, and prove the touched files on origin/main",
};
const LANDING_FALLBACK_NOTES = {
  "pr-only": "the row stays open until the PR reads MERGED",
  "self-merge": "a row closes only when the PR reads MERGED and origin/main carries the tree",
};

function landingModes() {
  const list = Array.isArray(state.landingModes) ? state.landingModes.filter(Boolean).map(String) : [];
  return list.length ? list : LANDING_FALLBACK_MODES;
}

function landingDefaultMode() {
  const read = String(state.landingDefaultMode || "").trim();
  return landingModes().includes(read) ? read : LANDING_FALLBACK_MODE;
}

function landingModeLabel(id) {
  const key = String(id || "").trim();
  return String(state.landingModeLabels?.[key] || LANDING_FALLBACK_LABELS[key] || key || "");
}

function landingSentence(id) {
  const key = landingModes().includes(String(id || "").trim()) ? String(id).trim() : landingDefaultMode();
  return String(state.landingModeSentences?.[key] || LANDING_FALLBACK_SENTENCES[key] || "");
}

function landingNote(id) {
  const key = landingModes().includes(String(id || "").trim()) ? String(id).trim() : landingDefaultMode();
  return String(LANDING_FALLBACK_NOTES[key] || "");
}

// The mode IN FORCE for this project: the record's stamped answer, else the project's own block, else the panel's
// default. A tab open across a server change reads the same three in the same order, so it cannot show a word the
// composer would not use.
function landingOf(name) {
  const rec = state.projects.get(name) || {};
  const stamped = String(rec.landingMode || "").trim().toLowerCase();
  if (landingModes().includes(stamped)) return stamped;
  const own = String(rec.landing?.mode || "").trim().toLowerCase();
  if (landingModes().includes(own)) return own;
  return landingDefaultMode();
}

function landingSourceWords(name) {
  const rec = state.projects.get(name) || {};
  const source = String(rec.landingSource || "").trim();
  const repo = String(rec.landingRepo || "").trim();
  if (source === "project") return "set on the project's own row";
  if (source === "repo" && rec.landingRepoDefault === true) return `the shipped default for ${repo || "this repository"}`;
  if (source === "repo") return `set for ${repo || "this repository"} in the panel settings`;
  return "the panel's shipped default (no project or repository value)";
}

function landingSummary(name) {
  return `landing: ${landingOf(name)}`;
}

function landingTitle(name) {
  const mode = landingOf(name);
  return (
    `${name} lands its turnover containers by ${mode} - ${landingSourceWords(name)}. ` +
    `In force: ${landingSentence(mode)} - ${landingNote(mode)}. ` +
    "Click to change it; nothing here is ever run."
  );
}

function landingLine(name) {
  return `landing: ${landingOf(name)} (${landingSourceWords(name)}) - how this project's turnover container lands: ${landingSentence(landingOf(name))}`;
}

function landingBarOpen(name) {
  return barsOf(name).includes("landing");
}

function landingChipSig(name) {
  const rec = state.projects.get(name) || {};
  return `${landingOf(name)}|${String(rec.landingSource || "")}|${String(rec.landingRepo || "")}|${rec.landingRepoDefault === true ? "1" : "0"}|${landingBarOpen(name) ? "1" : "0"}`;
}

function landingChipHtml(name) {
  const open = landingBarOpen(name);
  const mode = landingOf(name);
  const label = `${landingSummary(name)} - ${landingSentence(mode)}`;
  return `<button type="button" class="btn-landing${mode === "self-merge" ? " is-self" : ""}${open ? " is-open" : ""}" data-landing-chip="${esc(name)}" data-landing-project="${esc(name)}" data-landing-sig="${esc(landingChipSig(name))}" aria-expanded="${open ? "true" : "false"}" aria-label="${esc(label)}" title="${esc(landingTitle(name))}">${esc(landingSummary(name))}</button>`;
}

function refreshLandingChip(name) {
  const el = projectNode("data-landing-chip", name);
  if (!el) return;
  if (el.dataset.landingSig === landingChipSig(name)) return;
  el.outerHTML = landingChipHtml(name);
}

function landingBarHtml(name) {
  if (!landingBarOpen(name)) return "";
  const bar = state.landingBar?.project === name ? state.landingBar : null;
  const mode = landingOf(name);
  const busy = bar?.busy ? " disabled" : "";
  const options = landingModes()
    .map((id) => `<option value="${esc(id)}"${id === mode ? " selected" : ""} title="${esc(landingSentence(id))}">${esc(landingModeLabel(id))}</option>`)
    .join("");
  return `<div class="host-form landing-form" data-landing-bar="${esc(name)}">
      <span class="mono host-line${bar?.error ? " clone-err" : ""}" data-landing-status>${esc(bar?.line || landingLine(name))}</span>
      <span class="gate-body">
        <label class="gate-field" title="how this project's turnover container lands: open the PR and stop, or open it and land it - this is what the brief says">mode <select class="gate-select" data-landing-mode="${esc(name)}" aria-label="the landing policy for ${esc(name)}"${busy}>${options}</select></label>
        <button type="button" data-landing-save="${esc(name)}" title="store this project's landing policy on its config.json row - nothing is run"${busy}>save</button>
        <button type="button" data-landing-close="${esc(name)}" title="close the landing bar">close</button>
      </span>
      <span class="mono dimmer gate-hint">${esc(`in force: ${landingSentence(mode)} - ${landingNote(mode)}`)}</span>
    </div>`;
}

async function toggleLandingBar(name) {
  if (landingBarOpen(name)) {
    closeLandingBar(name);
    return;
  }
  state.landingBar = { project: name, line: landingLine(name), busy: false, error: false };
  openBar(name, "landing");
  repaintBars(name);
  refreshLandingChip(name);
  try {
    const res = await apiFetch(`/api/project-landing?project=${encodeURIComponent(name)}`);
    const out = await res.json().catch(() => ({}));
    if (state.landingBar?.project !== name) return;
    if (!res.ok) {
      state.landingBar = { ...state.landingBar, busy: false, error: true, line: out.error || `could not read the landing policy (HTTP ${res.status})` };
      repaintBar(name, "landing");
      return;
    }
    // The modes and their words come from the read, never a second vocabulary here: a mode the server stops offering
    // disappears from the bar the next time it opens, and the two cannot describe the same id differently.
    if (Array.isArray(out.modes) && out.modes.length) state.landingModes = out.modes.map(String);
    if (out.modeLabels && typeof out.modeLabels === "object") state.landingModeLabels = { ...out.modeLabels };
    if (out.modeSentences && typeof out.modeSentences === "object") state.landingModeSentences = { ...out.modeSentences };
    if (out.defaultMode) state.landingDefaultMode = String(out.defaultMode);
    const rec = state.projects.get(name);
    if (rec) {
      rec.landing = out.landing && typeof out.landing === "object" ? out.landing : null;
      rec.landingMode = String(out.mode || "").trim() || landingDefaultMode();
      rec.landingSource = String(out.source || "").trim();
      rec.landingRepo = String(out.repoLabel || out.repo || "").trim();
      rec.landingRepoDefault = out.repoDefault === true;
    }
    state.landingBar = { project: name, line: landingLine(name), busy: false, error: false };
    repaintBar(name, "landing");
    refreshLandingChip(name);
  } catch (e) {
    if (state.landingBar?.project !== name) return;
    state.landingBar = { ...state.landingBar, busy: false, error: true, line: `could not read the landing policy: ${e.message}` };
    repaintBar(name, "landing");
  }
}

function closeLandingBar(name) {
  if (state.landingBar?.project === name) state.landingBar = null;
  closeBar(name, "landing");
  repaintBars(name);
  refreshLandingChip(name);
}

async function saveProjectLanding(name) {
  const mode = gateFieldTyped(name, "data-landing-mode") || landingDefaultMode();
  const bar = state.landingBar?.project === name ? state.landingBar : { project: name };
  state.landingBar = { ...bar, busy: true, error: false, line: "saving..." };
  repaintBar(name, "landing");
  try {
    const res = await apiFetch(
      "/api/project-landing",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, landing: mode }) },
      { timeoutMs: 20000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.landingBar?.project !== name) return false;
    if (!res.ok) {
      // The route's own sentence, verbatim, and the bar keeps the value the reader selected.
      state.landingBar = { ...state.landingBar, busy: false, error: true, line: out.error || `could not save the landing policy (HTTP ${res.status})` };
      repaintBar(name, "landing");
      return false;
    }
    const rec = state.projects.get(name);
    if (rec) {
      rec.landing = out.landing && typeof out.landing === "object" ? out.landing : null;
      rec.landingMode = String(out.mode || "").trim() || landingDefaultMode();
      // A save writes the project's own value, so the source is the project's row; the repo label the chip's tooltip
      // needs is unchanged and is read on the next bar open.
      rec.landingSource = String(out.source || "").trim() || "project";
    }
    state.landingBar = { project: name, busy: false, error: false, line: `landing saved: ${out.label || landingSummary(name)} - ${landingSentence(landingOf(name))}` };
    repaintBar(name, "landing");
    refreshLandingChip(name);
    return true;
  } catch (e) {
    if (state.landingBar?.project !== name) return false;
    state.landingBar = { ...state.landingBar, busy: false, error: true, line: `could not save the landing policy: ${e.message}` };
    repaintBar(name, "landing");
    return false;
  }
}

// ---- end the landing chip --------------------------------------------------------------------------------------

// ---- a project's board: the chip, and the claims it opens ------------------------------------------------------
// The repo's own coordination board is `.agentboard/{PID}.json` at the checkout root (lib/activity.js
// boardEntries): one file per claim, alive while its PID is in the process list. The server summarises it on the
// project record (`p.board` = total / live[] / dead, projectBoardSummary), so the page has the split without a
// round trip of its own.
//
// The chip replaces the sentence this head line used to carry - "board: no live entries (0 stale)" - and it is
// the third chip of the line, after host: (where the links come from) and rules: (what a worker here is told):
// "board: N" is who claims this repo right now. The sentence was the only one of the three facts you could not
// press, so the one with records behind it had nowhere to go; the bar below is where they are listed.
function boardOf(name) {
  const b = state.projects.get(name)?.board;
  if (!b) return null;
  return { total: Number(b.total) || 0, live: Array.isArray(b.live) ? b.live : [], dead: Number(b.dead) || 0 };
}

function boardBarOpen(name) {
  return barsOf(name).includes("board");
}

// The chip's node is kept and swapped only when what it reads moved - the count, the stale figure, or the bar's
// open state - the same rule refreshRulesChip applies, on the same per-snapshot path.
function boardChipSig(name) {
  const b = boardOf(name);
  return `${b ? b.live.length : "x"}|${b ? b.dead : "x"}|${boardBarOpen(name) ? "1" : "0"}`;
}

function boardChipHtml(name) {
  const b = boardOf(name);
  if (!b) return "";
  const live = b.live.length;
  const open = boardBarOpen(name);
  const stale = b.dead ? ` (${b.dead} stale)` : "";
  const title = live
    ? `board: ${live} claim${live === 1 ? "" : "s"} in this repo's .agentboard name a PID that is alive right now${stale} - click to open the board and read who claims it`
    : `board: no live entries${b.dead ? stale : " (0 stale)"} - no .agentboard claim in this repo names a live PID; click to open the board`;
  return `<button type="button" class="btn-board${live ? " is-live" : ""}${open ? " is-open" : ""}" data-board-chip="${esc(name)}" data-board-project="${esc(name)}" data-board-sig="${esc(boardChipSig(name))}" aria-expanded="${open ? "true" : "false"}" title="${esc(title)}">board: ${live}</button>`;
}

function refreshBoardChip(name) {
  const el = projectNode("data-board-chip", name);
  if (!el) return;
  if (el.dataset.boardSig === boardChipSig(name)) return;
  el.outerHTML = boardChipHtml(name);
}

function boardLine(name, b) {
  const dir = `${String(state.projects.get(name)?.path || name).replace(/\\/g, "/")}/.agentboard`;
  if (!b) return `this project has no board summary yet - the next scan reads ${dir}`;
  return `${b.live.length} live claim${b.live.length === 1 ? "" : "s"} · ${b.dead} stale · ${dir}`;
}

function boardBarHtml(name) {
  if (!boardBarOpen(name)) return "";
  const b = boardOf(name);
  const rows = b ? b.live.map((e, i) => `<span class="board-row mono" data-board-entry="${i}"><span class="board-pid">pid ${esc(String(e.pid ?? "?"))}</span><span class="board-goal">${e.goal ? esc(String(e.goal)) : "<span class=\"dimmer\">no goal recorded</span>"}</span></span>`) : [];
  const body = rows.length ? rows.join("") : `<span class="board-empty mono dimmer">${b ? `no live entries (${b.dead} stale)` : "not read yet"}</span>`;
  return `<div class="host-form board-form" data-board-bar="${esc(name)}">
      <span class="mono host-line" data-board-line>${esc(boardLine(name, b))}</span>
      <span class="board-body">${body}</span>
      <button type="button" data-board-close="${esc(name)}" title="close the board">close</button>
    </div>`;
}

function toggleBoardBar(name) {
  if (boardBarOpen(name)) {
    closeBoardBar(name);
    return;
  }
  openBar(name, "board");
  repaintBars(name);
  refreshBoardChip(name);
}

function closeBoardBar(name) {
  closeBar(name, "board");
  repaintBars(name);
  refreshBoardChip(name);
}

// ---- the cleanup chip -------------------------------------------------------------------------------------------
// The fifth chip of the project head line, beside host, rules, turnover and board: one press reads every worktree of
// this project (the dry run), a second press does what the plan allowed (the apply), and the run leaves a page in the
// target repo with a row per worktree and the keep-or-drop call behind it.
//
// TWO PRESSES, not one, and the label says which press is next. A one-press delete of every merged tree in a project
// is not a control this board should carry: the plan is a read the reader can look at (it opens the page), and the
// press that acts only arms once that page exists. The chip never guesses at the state either - `cleanupStateCache`
// holds the last answer the server sent, keyed by project, and every label is drawn from it.
//
// The chip does not remove anything itself: a drop row's button posts the panel's OWN delete route
// (POST /api/worktree/delete), so a cleanup cannot arrive one guard short of the row's x. `keep` writes nothing at
// all - it drops the call from this list, which is the only thing the server has to do about a tree it kept.
let cleanupStateCache = null;
function cleanupRuns() {
  if (!cleanupStateCache) cleanupStateCache = new Map();
  return cleanupStateCache;
}

function cleanupOf(name) {
  return cleanupRuns().get(name) || null;
}

// What the chip needs to know changed, so a repaint of the strip does not rebuild a node nothing about it moved.
function cleanupChipSig(name) {
  const c = cleanupOf(name);
  if (!c) return "idle";
  // The drop-all's progress is in the signature: its label is a count that moves once per row, and a signature that
  // did not carry it would freeze the chip at "dropping 0 of 41" until the run ended.
  const prog = c.dropAll ? `:${c.dropAll.done}/${c.dropAll.total}` : "";
  // The failing step and the deadline hint travel too: a press that ended in the apply after one that ended in the
  // read must repaint, and two different sentences under one "err" marker would not.
  return `${c.phase}:${c.plan?.counts?.remove ?? ""}:${c.plan?.counts?.merge ?? ""}:${c.run?.counts?.remove ?? ""}:${c.report?.path || ""}:${c.error ? "err" : "ok"}:${c.step || ""}:${c.pageHint || ""}${prog}`;
}

function cleanupChipHtml(name) {
  const c = cleanupOf(name);
  const phase = c?.phase || "idle";
  const counts = c?.run?.counts || c?.plan?.counts || {};
  let label = "cleanup";
  let cls = "";
  let title = "read every worktree of this project and plan a cleanup: the trees and branches already in main, the branches still holding work, the locked and live ones this will not touch - nothing is removed until a second press";
  if (phase === "planning") {
    label = "cleanup: reading";
    cls = " is-busy";
    title = "reading every worktree of this project - a git status, a rev-list and a git cherry per tree";
  } else if (phase === "armed") {
    // The press acts on BOTH kinds of row. A plan with no drops but two merges still moves two branches, so a pill that
    // read "0 to drop" over a press that merges would be the one label that lies about what the second press does.
    const drop = Number(counts.remove) || 0;
    const merge = Number(counts.merge) || 0;
    const parts = [];
    if (drop) parts.push(`${drop} to drop`);
    if (merge) parts.push(`${merge} to merge`);
    label = parts.length ? `cleanup: ${parts.join(", ")} · apply` : "cleanup: nothing to do";
    cls = parts.length ? " is-armed" : "";
    title = parts.length
      ? `${drop} worktree${drop === 1 ? "" : "s"} and branch${drop === 1 ? "" : "es"} can go, ${merge} branch${merge === 1 ? "" : "es"} would be merged into a child, ${Number(counts.keep) || 0} kept and ${Number(counts.skip) || 0} left alone - press to APPLY, or read the plan page first`
      : `the plan has no row to act on - ${Number(counts.keep) || 0} kept and ${Number(counts.skip) || 0} left alone, so a second press only reads the project again`;
  } else if (phase === "applying") {
    label = "cleanup: applying";
    cls = " is-busy";
    title = "removing the trees the plan dropped and merging the branches it kept - no force, no push";
  } else if (phase === "dropping") {
    // The drop-all's own phase, distinct from the plan's apply: it removes one row at a time through the panel's
    // single-row delete and never merges anything, so it must not borrow the apply's words.
    const d = c.dropAll || {};
    label = `cleanup: dropping ${Number(d.done) || 0} of ${Number(d.total) || 0}`;
    cls = " is-busy";
    title = `dropping the worktrees labelled drop, one at a time through the panel's own delete route: ${Number(d.done) || 0} of ${Number(d.total) || 0}${d.name ? `, now ${d.name}` : ""} - a refusal is listed and the run carries on`;
  } else if (phase === "done") {
    label = `cleanup: ${Number(counts.remove) || 0} dropped · ${Number(counts.merge) || 0} merged`;
    cls = " is-done";
    title = `done at ${c.at || ""}${c.report?.path ? ` - report: ${c.report.path}` : ""} - press to read the project again`;
  } else if (phase === "error") {
    label = `cleanup failed: ${c.failing || name}`;
    cls = " is-error";
    title = `${c.error || "the run failed"} - the repo that failed is ${c.failing || name}`;
  }
  return `<button type="button" class="btn-cleanup${cls}" data-cleanup-chip="${esc(name)}" data-cleanup-sig="${esc(cleanupChipSig(name))}" title="${esc(title)}">${esc(label)}</button>`;
}

function refreshCleanupChip(name) {
  const el = projectNode("data-cleanup-chip", name);
  if (!el) return;
  if (el.dataset.cleanupSig === cleanupChipSig(name)) return;
  el.outerHTML = cleanupChipHtml(name);
}

// The row's short name, so the bar reads as a list of trees rather than a list of paths.
function cleanupTreeName(row) {
  const p = String(row?.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
  return p.slice(p.lastIndexOf("/") + 1) || p;
}

function cleanupRowHtml(name, row) {
  const call = row.call === "drop" ? "drop" : "keep";
  const verdict = String(row.verdict || "keep");
  const answered = Boolean(row.result);
  const why = String(row.result?.why || row.reason || "");
  const branch = row.branch ? `<code>${esc(row.branch)}</code>` : `<span class="dimmer">no branch</span>`;
  // A turnover container is the ref the fleet's name rule reserves for one feature's roll-up. The plan sets this
  // whenever the row IS one - kept or dropped - so a drop of the reader's own dead 2026-11-29 containers reads as
  // such rather than as an ordinary branch that happened to be landed.
  const container = row.turnoverContainer === true
    ? `<span class="cleanup-container dimmer" data-cleanup-container="1" title="a turnover container: no worktree row was cut from it, and main already carries every commit it holds">turnover container</span>`
    : "";
  // While another cleanup action runs, the per-row call is not pressable either: the drop-all removes one row at a
  // time through this same route, and a row's own press would join it.
  const frozen = cleanupDropAllBusy(name) ? ' disabled aria-disabled="true"' : "";
  // One button per call, and it only ever asks the server for something the server already offers: `drop` posts the
  // row's own delete route, `keep` writes nothing and takes the call off this list.
  const button = call === "drop"
    ? `<button type="button" class="cleanup-call is-drop" data-cleanup-call="drop" data-cleanup-project="${esc(name)}" data-cleanup-path="${esc(row.path || "")}" data-cleanup-branch="${esc(row.branch || "")}"${frozen} title="remove this worktree with the panel's own delete path - the branch stays, and the same locks and live jobs guard it">drop</button>`
    : `<button type="button" class="cleanup-call is-keep" data-cleanup-call="keep" data-cleanup-project="${esc(name)}" data-cleanup-path="${esc(row.path || "")}"${frozen} title="the plan keeps this one - press to take it off this list; nothing is written">keep</button>`;
  const merge = row.merge && row.merge.ok
    ? `<span class="cleanup-merge mono" title="merged --no-ff into a child of ${esc(row.merge.base || "")}">${esc(row.merge.child || "")} · ${Number(row.merge.files) || 0} file${Number(row.merge.files) === 1 ? "" : "s"} · ${Number(row.merge.bytes) || 0} bytes</span>`
    : "";
  return `<div class="cleanup-row${answered ? " is-done" : ""}" data-cleanup-row="${esc(row.path || "")}">
        <span class="cleanup-name mono" title="${esc(row.path || "")}">${esc(cleanupTreeName(row))}</span>
        <span class="cleanup-branch">${branch}</span>
        <span class="cleanup-verdict v-${esc(verdict)}">${esc(verdict)}</span>
        ${container}
        ${merge}
        <span class="cleanup-why dimmer" title="${esc(why)}">${esc(why)}</span>
        ${button}
      </div>`;
}

function cleanupBarHtml(name) {
  const c = cleanupOf(name);
  if (!c) return "";
  // The bar is drawn for a press that is reading or that FAILED even when no plan exists: the whole point of the
  // popup is that a reader who pressed a button gets the press's own sentence there. An earlier version returned ""
  // without a plan, so a first press that failed drew an empty bar under a chip that only said "failed".
  if (!c.plan && c.phase !== "error" && c.phase !== "planning") return "";
  const rows = (c.run?.rows || c.plan?.rows || []).filter((r) => !c.dismissed?.has?.(r.path));
  const counts = c.run?.counts || c.plan?.counts || {};
  // While the drop-all runs, the line IS the progress ("dropping 12 of 41 - <name>"): one row at a time, in place,
  // instead of a count that only moves when the whole run ends.
  const dropping = c.phase === "dropping" && c.dropAll ? c.dropAll : null;
  const what = dropping
    ? `dropping ${Number(dropping.done) || 0} of ${Number(dropping.total) || 0}${dropping.name ? ` - ${dropping.name}` : ""}`
    : !c.plan
      ? c.phase === "planning"
        ? "reading every worktree of this project - nothing has been touched yet"
        : "no plan was read: the press did not finish"
      : c.run
        ? `${counts.remove || 0} dropped, ${counts.merge || 0} merged, ${(counts.keep || 0) + (counts.skip || 0)} left alone${counts.failed ? `, ${counts.failed} failed` : ""}`
        : `${counts.remove || 0} to drop, ${counts.merge || 0} to merge, ${counts.keep || 0} kept, ${counts.skip || 0} left alone - nothing has been touched yet`;
  const report = c.report?.path ? ` · report <code>${esc(c.report.path)}</code>` : "";
  // The press's own sentence, in the popup and not only in a tooltip: the failing step, the row, and git's words when
  // git said them. `pageHint` is the second line for the two cases where the reader's next move is different: a
  // deadline that expired (the page may still land) and a 403 (the token this page holds may be gone).
  const failure =
    c.phase === "error" && c.error
      ? `<div class="cleanup-error" data-cleanup-error><b>cleanup failed</b> <span>${esc(c.error)}</span>${c.pageHint ? `<div class="small">${esc(c.pageHint)}</div>` : ""}</div>`
      : "";
  const body = rows.length
    ? rows.map((r) => cleanupRowHtml(name, r)).join("")
    : c.phase === "planning"
      ? `<span class="cleanup-empty dimmer mono">reading every worktree: a git status, a rev-list and a git cherry per tree</span>`
      : c.plan
        ? `<span class="cleanup-empty dimmer mono">every call on this list has been answered</span>`
        : `<span class="cleanup-empty dimmer mono">no worktree list to draw: the press did not finish</span>`;
  return `<div class="host-form cleanup-form" data-cleanup-bar="${esc(name)}">
      <span class="mono host-line" data-cleanup-line>${esc(name)}: ${esc(what)}${report}</span>
      ${failure}
      ${cleanupDropAllBlockHtml(name)}
      <div class="cleanup-rows">${body}</div>
      <span class="cleanup-actions">
        ${cleanupDropAllButtonHtml(name)}
        ${c.report?.path ? `<button type="button" data-cleanup-open="${esc(name)}" title="open the plan page the run wrote in ${esc(name)}">open report</button>` : ""}
        <button type="button" data-cleanup-close="${esc(name)}" title="close this list; the chip keeps its state">close</button>
      </span>
    </div>`;
}

// The rows a second press would act on: a drop removes, a merge moves a branch. Both are acts; either one earns the press.
function cleanupActs(c) {
  const counts = c?.plan?.counts || {};
  return (Number(counts.remove) || 0) + (Number(counts.merge) || 0);
}

// THE PRESS DEADLINES, read off measurements rather than chosen. The plan read of this board's own repo took 608 s and
// 586 s under a busy panel (the panel's slow-request log, 2026-12-03, the four presses that left four dry-run pages
// and no apply), against the 180 s the press used to allow: the answer arrived long after the page had given up, the
// chip never armed, and the second press could not happen at all. The two steps get their own deadlines because the
// act is the longer one, and both are generous enough for the measurement while still turning a hung panel into a
// sentence instead of a button that never settles.
const CLEANUP_PLAN_DEADLINE_MS = 900000;
const CLEANUP_APPLY_DEADLINE_MS = 1800000;

// The chip's own press: the first is the dry run, the second applies the plan it left armed.
async function runCleanupChip(name) {
  const cur = cleanupOf(name);
  if (cur && (cur.phase === "planning" || cur.phase === "applying")) return;
  // Armed with nothing to act on is not an apply: it would write an "APPLIED" report about an empty plan. The press
  // reads the project again instead, which is what the chip's own label says it will do.
  const apply = Boolean(cur && cur.phase === "armed" && cleanupActs(cur) > 0);
  const step = apply ? "the apply" : "the plan read";
  const next = { ...(cur || {}), phase: apply ? "applying" : "planning", step, error: "", failing: "", pageHint: "", dismissed: cur?.dismissed || new Set() };
  cleanupRuns().set(name, next);
  refreshCleanupUi(name);
  openBar(name, "cleanup");
  repaintBars(name);
  try {
    const res = await apiFetch(`/api/projects/${encodeURIComponent(name)}/cleanup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: !apply }),
    }, { timeoutMs: apply ? CLEANUP_APPLY_DEADLINE_MS : CLEANUP_PLAN_DEADLINE_MS });
    const body = await res.json().catch(() => ({}));
    // A 403 is its own sentence, not a bare status: the panel is readable without a token and writable only with one,
    // so a page that lost its token after a reload can still draw the whole board and can never write.
    if (res.status === 403) throw new Error(`the panel refused the write (403): ${body.error || "bad or missing x-panel-token"}`);
    if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status} from the panel`);
    const at = new Date().toLocaleTimeString();
    // An apply answers 200 even when a single row failed: the plan ran, and one tree refused it. That is an ERROR
    // state, and the sentence is the row's own (the tree, the step, git's words), so the popup repeats what the page
    // records rather than a summary that loses which tree it was.
    const failedRow = apply ? (body.run?.rows || []).find((r) => r.result && r.result.ok === false) || null : null;
    cleanupRuns().set(name, {
      phase: apply ? (failedRow ? "error" : "done") : "armed",
      plan: body.plan || next.plan || null,
      run: apply ? body.run || null : null,
      report: body.report || null,
      at,
      error: failedRow ? String(failedRow.result?.why || "the row failed") : "",
      failing: failedRow ? cleanupTreeName(failedRow) : "",
      step: failedRow ? String(failedRow.result?.step || "the apply") : step,
      pageHint: "",
      dismissed: new Set(),
    });
    refreshCleanupUi(name);
    repaintBars(name);
    // The page the run wrote is the point of the press: open it, through the panel's own opener, once the run ends.
    // A page that could NOT be written is said out loud: the run still happened, and a silent missing report is the
    // one outcome the reader cannot check.
    const target = body.report?.absPath || body.report?.path;
    if (target) void openQuestionFile(target);
    else if (body.report?.error) showBanner(`${name}: cleanup ran but its report was not written - ${body.report.error}`);
    if (apply) {
      const c = body.run?.counts || {};
      showBanner(`${name}: cleanup dropped ${c.remove || 0}, merged ${c.merge || 0}, left ${(c.keep || 0) + (c.skip || 0)} alone${c.failed ? `, ${c.failed} failed` : ""}`);
      // The rows changed under the board: ask for the snapshot rather than wait up to 30s for the next one.
      void resync();
    }
  } catch (e) {
    const msg = String((e && e.message) || e);
    const refused = /\(403\)/.test(msg);
    const timedOut = /did not answer within/.test(msg);
    // The sentence names the project, the step that failed, and the reason. The second line is the reader's next move:
    // a deadline that expired may still be a run in flight (its page lands under the target repo's docs/reports), and
    // a 403 is the token, not a crash.
    const sentence = `${name}: cleanup failed in ${step}: ${msg}`;
    const pageHint = timedOut
      ? `The panel may still be finishing this run. Its page, when it lands, is docs/reports/worktree-cleanup-<date>-<hhmm>.html in the repo, and the chip reads the project again on the next press.`
      : refused
        ? "A reload can drop the token this page holds: open the panel once with its ?token= link, then press again."
        : "";
    cleanupRuns().set(name, {
      ...next,
      phase: "error",
      error: sentence,
      step,
      pageHint,
      // The repo that failed: the project the press was about. It is named in the chip and in its tooltip, because a
      // banner over a board of twenty projects does not say which one broke.
      failing: name,
    });
    refreshCleanupUi(name);
    repaintBars(name);
    showBanner(sentence);
  }
}

// A keep-or-drop call from the bar. `drop` asks the panel's own delete route; `keep` writes nothing.
async function answerCleanupCall(kind, button) {
  const name = button?.dataset?.cleanupProject || "";
  const treePath = button?.dataset?.cleanupPath || "";
  if (!name || !treePath) return;
  if (kind === "keep") {
    const cur = cleanupOf(name);
    if (cur) {
      cur.dismissed = cur.dismissed || new Set();
      cur.dismissed.add(treePath);
      repaintBars(name);
    }
    return;
  }
  button.disabled = true;
  button.textContent = "dropping";
  try {
    const res = await apiFetch("/api/worktree/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: name, path: treePath, branch: button.dataset.cleanupBranch || null, cleanup: true }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) throw new Error(body.error || `HTTP ${res.status} from the panel`);
    const cur = cleanupOf(name);
    if (cur) {
      cur.dismissed = cur.dismissed || new Set();
      cur.dismissed.add(treePath);
    }
    repaintBars(name);
    void resync();
  } catch (e) {
    button.disabled = false;
    button.textContent = "drop";
    showBanner(`${name}: drop refused - ${String((e && e.message) || e)}`);
  }
}

function closeCleanupBar(name) {
  closeBar(name, "cleanup");
  repaintBars(name);
  refreshCleanupUi(name);
}

// ---- the cleanup chip's drop-all -----------------------------------------------------------------------------
// One button beside the chip (and the same button in the bar the chip opens), reading "drop all 41 suggested" with
// the count taken live from the plan. It acts on exactly the rows carrying the drop label and on nothing else: the
// selection is `wtCleanupDropAll.isDropSuggested` (public/core/cleanup-drop-all.js), a named predicate the unit tests
// call, not a selector written into this handler.
//
// THE PRESS IS TWO STEPS. The button opens a confirm that states the exact count and names every class it will not
// touch (the classes come from the same rows, so the numbers add up to the whole plan); the confirm's own button is
// focused the moment it opens, so the whole gesture is reachable from the keyboard. The confirm closes on Escape.
//
// THE RUN is the panel's own single-row delete, once per row (POST /api/worktree/delete), the same route the row's x
// and the per-row drop button use: no second deletion path, the same guards, the same history entry. Before the
// first drop the plan is read again - the confirm may be minutes old, and a tree that has picked up a commit or an
// uncommitted file since then is one the planner no longer calls drop. That row is refused with the fresh plan's own
// sentence and listed; the run carries on past it. A refusal from the remover is collected the same way. At the end
// the chip and this button are redrawn from a fresh read (so the count is the new state), the report path is the page
// that read wrote, and the list says what was removed and what was refused and why.
function cleanupDropAllBusy(name) {
  const c = cleanupOf(name);
  return Boolean(c && (c.phase === "planning" || c.phase === "applying" || c.phase === "dropping"));
}

function cleanupDropAllSig(name) {
  const c = cleanupOf(name);
  const rows = Array.isArray(c?.plan?.rows) ? c.plan.rows : [];
  const prog = c?.dropAll ? `${c.dropAll.done}/${c.dropAll.total}` : "";
  return `${c?.plan ? "plan" : "none"}:${wtCleanupDropAll.dropAllCount(rows)}:${cleanupDropAllBusy(name) ? "busy" : "ready"}:${prog}`;
}

// The one button, drawn in two places: the project head line (before the cleanup chip) and the bar's action row.
// It is drawn from the first render, like the chip, so a refresh always has a node to correct rather than having to
// create one: with no plan read yet it reads "nothing to drop" and says why in its tooltip.
function cleanupDropAllButtonHtml(name) {
  const c = cleanupOf(name);
  const rows = Array.isArray(c?.plan?.rows) ? c.plan.rows : [];
  const busy = cleanupDropAllBusy(name);
  const disabled = wtCleanupDropAll.dropAllDisabled(rows, { busy });
  const label = wtCleanupDropAll.dropAllLabel(rows);
  const title = !c?.plan
    ? "press the cleanup chip first: this button drops the worktrees that plan labels drop, and nothing has been read yet"
    : busy && wtCleanupDropAll.dropAllCount(rows)
      ? "another cleanup action is running in this project - this button is unavailable until it ends"
      : wtCleanupDropAll.dropAllTitle(rows);
  return `<button type="button" class="btn-cleanup-drop-all${disabled ? " is-off" : ""}" data-cleanup-drop-all="${esc(name)}" data-cleanup-drop-all-sig="${esc(cleanupDropAllSig(name))}"${disabled ? ' disabled aria-disabled="true"' : ""} title="${esc(title)}">${esc(label)}</button>`;
}

function refreshCleanupDropAll(name) {
  // The head line's copy, found by the same cached attribute lookup the chip uses (`projectNode`), so a snapshot's
  // repaint costs one lookup rather than a whole-document walk per row placed. The bar's copy is not refreshed here:
  // `repaintBars` rebuilds that block from `cleanupBarHtml`, which draws this button itself.
  const el = projectNode("data-cleanup-drop-all", name);
  if (!el) return;
  if (el.dataset.cleanupDropAllSig === cleanupDropAllSig(name)) return;
  const html = cleanupDropAllButtonHtml(name);
  if (html) el.outerHTML = html;
  else el.remove();
}

// One call for both controls: the chip and the button beside it are drawn from the same state, so every place that
// repaints one repaints the other.
function refreshCleanupUi(name) {
  refreshCleanupChip(name);
  refreshCleanupDropAll(name);
}

// The confirm, the run's progress and the list of what was refused: one block, in the bar the chip opens.
function cleanupDropAllBlockHtml(name) {
  const c = cleanupOf(name);
  if (!c || !c.plan) return "";
  const rows = Array.isArray(c.plan.rows) ? c.plan.rows : [];
  const out = [];
  if (c.confirmOpen) {
    const n = wtCleanupDropAll.dropAllCount(rows);
    out.push(`<div class="cleanup-confirm" data-cleanup-confirm="${esc(name)}" role="dialog" aria-modal="false" aria-label="confirm dropping every worktree labelled drop" aria-live="polite">
          <span class="cleanup-confirm-text">${esc(wtCleanupDropAll.dropAllConfirmText(rows))}</span>
          <button type="button" class="cleanup-confirm-go" data-cleanup-confirm-go="${esc(name)}" title="run the panel's own single-row drop once for each of the ${n} worktrees labelled drop, refusing any tree the plan no longer calls drop">drop ${n}</button>
          <button type="button" class="cleanup-confirm-cancel" data-cleanup-confirm-cancel="${esc(name)}" title="cancel this confirm - nothing is removed">cancel</button>
        </div>`);
  }
  const res = c.dropAllResult;
  if (res) {
    const fails = Array.isArray(res.failures) ? res.failures : [];
    out.push(`<div class="cleanup-drop-all-result${fails.length ? " has-failures" : ""}" data-cleanup-drop-all-result="${esc(name)}">
          <span class="mono">${esc(res.note || wtCleanupDropAll.dropAllNote(res))}</span>
          ${fails.length ? `<ul class="cleanup-drop-failures">${fails
            .map((f) => `<li data-cleanup-drop-all-failure="${esc(f.path || f.name || "")}"><code>${esc(f.name || f.path || "")}</code> <span class="dimmer">${esc(f.why || "")}</span></li>`)
            .join("")}</ul>` : ""}
        </div>`);
  }
  return out.join("");
}

function openCleanupDropAllConfirm(name) {
  const c = cleanupOf(name);
  if (!c || !c.plan) return;
  if (wtCleanupDropAll.dropAllDisabled(c.plan.rows || [], { busy: cleanupDropAllBusy(name) })) return;
  c.confirmOpen = true;
  cleanupRuns().set(name, c);
  openBar(name, "cleanup");
  repaintBars(name);
  refreshCleanupDropAll(name);
  // The confirm is focused, so the press that opened it can be answered from the keyboard alone.
  const go = document.querySelector(`section.project[data-project="${CSS.escape(name)}"] [data-cleanup-confirm-go="${CSS.escape(name)}"]`);
  if (go && typeof go.focus === "function") go.focus();
}

function closeCleanupDropAllConfirm(name) {
  const c = cleanupOf(name);
  if (!c || !c.confirmOpen) return;
  c.confirmOpen = false;
  cleanupRuns().set(name, c);
  repaintBars(name);
}

// The panel's own single-row drop, as one call, so the run below is a loop over rows rather than a second path.
function cleanupDropOne(name) {
  return async (row) => {
    const res = await apiFetch("/api/worktree/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: name, path: row.path, branch: row.branch || null, cleanup: true }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.ok === false) return { ok: false, why: String(body.error || `HTTP ${res.status} from the panel`) };
    return { ok: true, why: "" };
  };
}

// One read of a project's plan: the chip's dry run, and the guard the drop-all asks again before it acts.
async function readCleanupPlan(name) {
  const res = await apiFetch(`/api/projects/${encodeURIComponent(name)}/cleanup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dryRun: true }),
  }, { timeoutMs: 180000 });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status} from the panel`);
  return body;
}

async function runCleanupDropAll(name) {
  const c = cleanupOf(name);
  if (!c || !c.plan || cleanupDropAllBusy(name)) return;
  const planned = Array.isArray(c.plan.rows) ? c.plan.rows : [];
  const selection = wtCleanupDropAll.suggestedDropRows(planned);
  if (!selection.length) return;
  c.confirmOpen = false;
  c.phase = "dropping";
  c.dropAll = { done: 0, total: selection.length, name: "" };
  c.dropAllResult = null;
  c.error = "";
  c.failing = "";
  cleanupRuns().set(name, c);
  refreshCleanupUi(name);
  repaintBars(name);

  let summary;
  try {
    // THE GUARD, asked again: the plan the confirm named its count from, read afresh. A row this read no longer
    // calls drop is refused here, with the fresh plan's own sentence, and never handed to the remover.
    const fresh = await readCleanupPlan(name);
    const guard = wtCleanupDropAll.confirmAgainstFresh({ planned, fresh: (fresh.plan || {}).rows || [] });
    const run = await wtCleanupDropAll.runDropAll({
      rows: guard.rows,
      refused: guard.refused,
      onProgress: ({ done, total, name: tree, path: treePath }) => {
        const cur = cleanupOf(name);
        if (!cur) return;
        cur.dropAll = { done, total, name: tree, path: treePath };
        refreshCleanupUi(name);
        repaintBars(name);
      },
      dropOne: cleanupDropOne(name),
    });
    summary = run.summary;
  } catch (e) {
    const why = String((e && e.message) || e);
    summary = { attempted: 0, dropped: 0, refused: 0, failures: [], note: `nothing was dropped - the plan could not be re-read (${why})` };
  }

  const done = cleanupOf(name) || { dismissed: new Set() };
  done.dropAll = null;
  done.confirmOpen = false;
  done.dropAllResult = summary;
  done.dismissed = new Set();
  done.at = new Date().toLocaleTimeString();
  try {
    // The state AFTER the run, which is what the chip and this button are redrawn from: its counts are the trees
    // that are left, and its page is the report this run leaves behind.
    const after = await readCleanupPlan(name);
    done.plan = after.plan || done.plan;
    done.report = after.report || null;
    done.phase = "armed";
    done.error = "";
    done.failing = "";
  } catch (e) {
    done.phase = "done";
    done.error = String((e && e.message) || e);
    done.failing = "";
  }
  cleanupRuns().set(name, done);
  refreshCleanupUi(name);
  repaintBars(name);
  const refused = Number(summary.refused) || 0;
  showBanner(`${name}: ${summary.note}${refused && summary.failures.length ? " - the refused rows and their reasons are in the cleanup list" : ""}`);
  // The rows changed under the board: ask for the snapshot rather than wait up to 30s for the next one.
  void resync();
}

// ---- end the cleanup chip's drop-all

// ---- the grey strip's stack ------------------------------------------------------------------------------------
// `state.bars` is a Map of project -> the bar KINDS it has open, in the order they were opened. Rendering walks it
// backwards, so the most recent bar is the top one. It is kept here, not only in the DOM, for the same reason the
// host panel's proposal is: a section rebuild (a snapshot with a changed project set, another tab's save) redraws the
// whole project from state, and a bar that lived only in the DOM would go away with the section.
function barsOf(name) {
  const list = state.bars?.get?.(name);
  return Array.isArray(list) ? list : [];
}

function setBarOrder(name, kinds) {
  if (!state.bars) state.bars = new Map();
  if (kinds.length) state.bars.set(name, kinds);
  else state.bars.delete(name);
}

// Opening a bar that is already up MOVES it to the top rather than adding a second copy.
function openBar(name, kind) {
  setBarOrder(name, [...barsOf(name).filter((k) => k !== kind), kind]);
}

function closeBar(name, kind) {
  setBarOrder(name, barsOf(name).filter((k) => k !== kind));
}

// One bar's markup and the attribute that finds its node, by kind. Seven kinds now share the strip, so the two
// places that used to spell the pair out in a ternary chain (`projectBarsHtml` and `repaintBar`) ask these instead:
// a fourth kind is one line here, in both, and cannot be added to one and forgotten in the other.
function barHtml(name, kind) {
  if (kind === "host") return hostPanelHtml(name);
  if (kind === "rules") return rulesBarHtml(name);
  if (kind === "turnover") return turnoverBarHtml(name);
  if (kind === "gate") return gateBarHtml(name);
  if (kind === "landing") return landingBarHtml(name);
  if (kind === "board") return boardBarHtml(name);
  if (kind === "cleanup") return cleanupBarHtml(name);
  if (kind === "bugs") return bugsBarHtml(name);
  if (kind === "sweep") return sweepBarHtml(name);
  return "";
}

function barSelector(kind) {
  if (kind === "host") return "[data-host-form]";
  if (kind === "rules") return "[data-rules-bar]";
  if (kind === "turnover") return "[data-turnover-bar]";
  if (kind === "gate") return "[data-gate-bar]";
  if (kind === "landing") return "[data-landing-bar]";
  if (kind === "cleanup") return "[data-cleanup-bar]";
  if (kind === "bugs") return "[data-bugs-bar]";
  if (kind === "sweep") return "[data-sweep-bar]";
  return "[data-board-bar]";
}

// The stack itself. An empty stack draws nothing at all rather than an empty band.
function projectBarsHtml(name) {
  const kinds = barsOf(name).slice().reverse();
  if (!kinds.length) return "";
  const bars = kinds.map((kind) => barHtml(name, kind)).filter(Boolean);
  if (!bars.length) return "";
  return `<div class="proj-bars" data-bars="${esc(name)}">${bars.join("")}</div>`;
}

// Replace the whole stack: used when the ORDER moved (a bar was opened or closed), which no single-bar repaint can do.
function repaintBars(name) {
  const sec = document.querySelector(`section.project[data-project="${CSS.escape(name)}"]`);
  if (!sec) return;
  const html = projectBarsHtml(name);
  const old = sec.querySelector("[data-bars]");
  if (old) {
    if (html) old.outerHTML = html;
    else old.remove();
    return;
  }
  if (!html) return;
  const head = sec.querySelector(".project-head.meta-line");
  if (head) head.insertAdjacentHTML("afterend", html);
}

// Replace ONE bar inside the stack, leaving its neighbours' nodes (and whatever the reader typed in them) alone.
function repaintBar(name, kind) {
  const holder = document.querySelector(`section.project[data-project="${CSS.escape(name)}"] [data-bars]`);
  if (!holder) {
    // No stack yet: this bar is the first one open for the project.
    repaintBars(name);
    return;
  }
  const html = barHtml(name, kind);
  const old = holder.querySelector(barSelector(kind));
  if (old) {
    if (html) old.outerHTML = html;
    else old.remove();
  } else if (html) {
    // A bar that was opened while this one was already up goes on top, which is the order `openBar` recorded.
    holder.insertAdjacentHTML("afterbegin", html);
  }
  // The last bar to close takes the stack with it, rather than leaving an empty band in the card.
  if (!holder.children.length) holder.remove();
}

// ---- the rules bar and its editor ------------------------------------------------------------------------------
function ruleRowHtml(name, rule, i, count) {
  const busy = state.rulesBar?.project === name && state.rulesBar.busy ? " disabled" : "";
  const caps = rulesCaps();
  return `<span class="rule-row" data-rule-row="${i}">
      <span class="rule-n mono">${i + 1}</span>
      <input class="mono rule-input" type="text" maxlength="${caps.maxChars}" data-rule-text="${i}" data-rule-project="${esc(name)}" value="${esc(rule)}"${busy} data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off" spellcheck="false" aria-label="rule ${i + 1} for ${esc(name)}">
      <button type="button" class="rule-btn" data-rule-move="up" data-rule-index="${i}" data-rule-project="${esc(name)}" title="move this rule up - the order is the order a worker reads them in"${busy || i === 0 ? " disabled" : ""}>↑</button>
      <button type="button" class="rule-btn" data-rule-move="down" data-rule-index="${i}" data-rule-project="${esc(name)}" title="move this rule down"${busy || i === count - 1 ? " disabled" : ""}>↓</button>
      <button type="button" class="rule-btn rule-del" data-rule-delete="${i}" data-rule-project="${esc(name)}" title="delete this rule"${busy}>✕</button>
    </span>`;
}

function rulesLine(name) {
  const n = rulesFor(name).length;
  if (!n) return "no rules yet - one line each; the editor below adds one at a time";
  return `${n} rule${n === 1 ? "" : "s"} - one line each, in this order`;
}

function rulesBarHtml(name) {
  const bar = state.rulesBar;
  if (!bar || bar.project !== name) return "";
  const rules = rulesFor(name);
  const busy = bar.busy ? " disabled" : "";
  const caps = rulesCaps();
  const rows = rules.map((rule, i) => ruleRowHtml(name, rule, i, rules.length)).join("");
  return `<div class="host-form rules-form" data-rules-bar="${esc(name)}">
      <span class="mono host-line${bar.error ? " clone-err" : ""}" data-rules-line>${esc(bar.line || rulesLine(name))}</span>
      <span class="rules-body">
        ${rules.length ? `<span class="rules-list">${rows}</span>` : `<span class="rules-empty mono dimmer">no rules for ${esc(name)} yet</span>`}
        <span class="rules-add">
          <input class="mono" type="text" maxlength="${caps.maxChars}" data-rules-new="${esc(name)}" placeholder="a one-line rule for ${esc(name)}"${busy} data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off" spellcheck="false" aria-label="a new rule for ${esc(name)}">
          <button type="button" data-rules-add="${esc(name)}" title="add this line to the project's rules"${busy}>add</button>
          <button type="button" data-rules-close="${esc(name)}" title="close the rules bar">close</button>
        </span>
      </span>
    </div>`;
}

async function toggleRulesBar(name) {
  if (state.rulesBar?.project === name) {
    closeRulesBar(name);
    return;
  }
  state.rulesBar = { project: name, line: "reading the rules…", busy: false, error: false };
  openBar(name, "rules");
  repaintBars(name);
  refreshRulesChip(name);
  try {
    const res = await apiFetch(`/api/project-rules?project=${encodeURIComponent(name)}`);
    const out = await res.json().catch(() => ({}));
    if (state.rulesBar?.project !== name) return;
    if (!res.ok) {
      state.rulesBar = { ...state.rulesBar, error: true, line: out.error || `could not read the rules (HTTP ${res.status})` };
      repaintBar(name, "rules");
      return;
    }
    // The caps travel with the read, so the editor's `maxlength` and the writer's refusal are one pair of numbers.
    if (Number.isFinite(out.max) && Number.isFinite(out.maxChars)) state.ruleCaps = { max: out.max, maxChars: out.maxChars };
    setRules(name, out.rules || []);
    state.rulesBar = { project: name, busy: false, error: false, line: rulesLine(name) };
    repaintBar(name, "rules");
    refreshRulesChip(name);
  } catch (e) {
    if (state.rulesBar?.project !== name) return;
    state.rulesBar = { ...state.rulesBar, busy: false, error: true, line: `could not read the rules: ${e.message}` };
    repaintBar(name, "rules");
  }
}

function closeRulesBar(name) {
  if (state.rulesBar?.project === name) state.rulesBar = null;
  closeBar(name, "rules");
  repaintBars(name);
  refreshRulesChip(name);
}

// The page's copy of a saved list: the project record the chip counts and the bar draws. A save is the server's
// answer, never the request echoed back, so a rule the writer trimmed reads as the writer stored it.
function setRules(name, rules) {
  const p = state.projects.get(name);
  if (p) p.rules = Array.isArray(rules) ? rules.slice() : [];
}

// ONE save, for every gesture. The whole list goes up in the reader's order; a refusal keeps the list the server
// holds and puts the reason on the bar's own line, so a typed rule is never silently dropped.
async function saveProjectRules(name, next, { line = "saving…" } = {}) {
  const bar = state.rulesBar?.project === name ? state.rulesBar : { project: name };
  state.rulesBar = { ...bar, busy: true, error: false, line };
  repaintBar(name, "rules");
  try {
    const res = await apiFetch(
      "/api/project-rules",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project: name, rules: next }) },
      { timeoutMs: 20000 },
    );
    const out = await res.json().catch(() => ({}));
    if (state.rulesBar?.project !== name) return false;
    if (!res.ok) {
      state.rulesBar = { ...state.rulesBar, busy: false, error: true, line: out.error || `could not save the rules (HTTP ${res.status})` };
      repaintBar(name, "rules");
      return false;
    }
    setRules(name, out.rules || []);
    state.rulesBar = { project: name, busy: false, error: false, line: out.note || rulesLine(name) };
    repaintBar(name, "rules");
    refreshRulesChip(name);
    return true;
  } catch (e) {
    if (state.rulesBar?.project !== name) return false;
    state.rulesBar = { ...state.rulesBar, busy: false, error: true, line: `could not save the rules: ${e.message}` };
    repaintBar(name, "rules");
    return false;
  }
}

// The add gesture: the new-rule box's text, read BEFORE anything repaints (a paint refills the boxes from state, and
// the click has already moved the caret off the box).
function addRule(name) {
  const box = document.querySelector(`[data-rules-new="${CSS.escape(name)}"]`);
  const text = String(box?.value || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) {
    box?.focus();
    return;
  }
  const caps = rulesCaps();
  const rules = rulesFor(name);
  if (rules.length >= caps.max) {
    state.rulesBar = { ...(state.rulesBar || { project: name }), busy: false, error: true, line: `${name} already carries ${caps.max} rules - delete one before adding another` };
    repaintBar(name, "rules");
    return;
  }
  if (text.length > caps.maxChars) {
    state.rulesBar = { ...(state.rulesBar || { project: name }), busy: false, error: true, line: `that line is ${text.length} characters - the cap is ${caps.maxChars}` };
    repaintBar(name, "rules");
    return;
  }
  void saveProjectRules(name, [...rules, text], { line: "adding…" });
}

// An edit arrives from the input's own `change` (blur or Enter). A box the reader emptied is a DELETION they did not
// press ✕ on: nothing is posted, the stored line comes back, and the line says how to delete it. Posting the blank
// would either store it (a rule nobody can read) or drop the row behind their back.
function editRule(name, index, value) {
  const rules = rulesFor(name);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= rules.length) return;
  const text = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) {
    state.rulesBar = { ...(state.rulesBar || { project: name }), busy: false, error: true, line: "a rule cannot be blank - press ✕ on its row to delete it, or type the sentence you meant" };
    repaintBar(name, "rules");
    return;
  }
  if (text === rules[i]) return;
  const next = rules.slice();
  next[i] = text;
  void saveProjectRules(name, next, { line: "saving…" });
}

// Reorder: one position up or down, in the reader's hand, saved at once. The arrows are disabled at the ends, so the
// bounds check here is for a hand-written press only.
function moveRule(name, index, dir) {
  const rules = rulesFor(name);
  const i = Number(index);
  const j = dir === "up" ? i - 1 : i + 1;
  if (!Number.isInteger(i) || i < 0 || i >= rules.length || j < 0 || j >= rules.length) return;
  const next = rules.slice();
  [next[i], next[j]] = [next[j], next[i]];
  void saveProjectRules(name, next, { line: `moving rule ${i + 1} ${dir}…` });
}

function deleteRule(name, index) {
  const rules = rulesFor(name);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= rules.length) return;
  const next = rules.filter((_, at) => at !== i);
  void saveProjectRules(name, next, { line: "deleting…" });
}

// The row's detail block: the merge state, the description, the TODO strip, liveness and the agent slots.
// One file-list strip inside merge state: a one-line head carrying its count, its names folded away until the
// reader opens it. The fold's own key is the row's key plus the kind, so the two strips of a row (and the merge
// state strip around them) each open and close on their own. Nothing is emitted for an empty list, so a clean
// tree has no strips at all rather than two empty ones.
function gitSubHtml(key, kind, title, count, items) {
  const subKey = `${key}::${kind}`;
  const open = state.gitSubOpen.has(subKey);
  const what = kind === "modified" ? "changed" : "untracked";
  return `<div class="git-sub${open ? "" : " collapsed"}" data-git-sub="${esc(subKey)}">
        <div class="git-sub-head" data-toggle-git-sub="${esc(subKey)}" title="${open ? "fold" : "unfold"} the ${count} ${what} file${count === 1 ? "" : "s"}">
          <span class="chev">${open ? "▾" : "▸"}</span>
          <h4>${esc(title)} (${count})</h4>
        </div>
        <ul>${items.join("")}</ul>
      </div>`;
}

// The description as bullets: one per sentence. The split is the SAME boundary lib/descriptions.js used to cut the
// text down to two sentences in the first place (a full stop, question or bang mark, then whitespace and something
// that can start a sentence), so the panel shows the sentences the server recognised rather than re-parsing the prose
// its own way — and text with no sentence punctuation at all (the store's word-boundary fallback) stays one bullet.
const DESC_SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z0-9"'([])/;

function descLines(text) {
  const all = String(text ?? "").trim();
  if (!all) return [];
  return all
    .split(DESC_SENTENCE_BREAK)
    .map((s) => s.trim())
    .filter(Boolean);
}

// The worktree's TODO list.
// The section the reader asked for. FOLDED it reads the OLDEST incomplete item — the lowest id whose status is todo or
// doing — with a done/total count beside it, and deliberately NOT the most recently touched item: finishing out of
// order is the normal case, so "what is the first thing still open" is the only line worth having without opening
// anything. UNFOLDED it lists every item with its status glyph, its owner and its age, and offers the four things a
// reader can do to one — add, edit, complete, drop — plus reopening.
//
// The list itself is the server's (lib/todos.js holds it, keyed on the row, and the assistant and every agent in the
// tree write to it); nothing here derives a status or invents an item.
const TODO_GLYPH = { todo: "\u25a1", doing: "\u25b6", done: "\u2713", dropped: "\u2298" };

// A duration the way the row's other strips say them: seconds under a minute and a half, then minutes, hours, days.
function todoAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 90) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

// The oldest incomplete item. From the row's own list when the page holds it (a strip that has been unfolded, so the
// read has landed), and otherwise from the row's `oldest` - the server's own answer to the same question, computed by
// lib/todos.js `oldestOpen` over the list the snapshot no longer carries (queue row 1300). One rule, two carriers, so
// the folded line never needs a round trip: it draws the same item either way.
function todoOldest(todo) {
  const items = todo?.items || [];
  if (!items.length) return todo?.oldest || null;
  let best = null;
  for (const item of items) {
    if (item.status !== "todo" && item.status !== "doing") continue;
    if (!best || Number(item.id) < Number(best.id)) best = item;
  }
  return best;
}

// The list a strip draws: the row's own items when the page holds them, else the ones the per-worktree read brought
// (state.todoFull, filled by app.js loadTodoList when the reader unfolds the strip). Empty until that read lands.
function todoItemsOf(key) {
  const own = state.rows.get(key)?.todo?.items;
  if (Array.isArray(own) && own.length) return own;
  const read = state.todoFull && state.todoFull.get(key);
  return read && Array.isArray(read.items) ? read.items : [];
}

// The journal the unfolded strip quotes, from the same two carriers: the row's own copy when it still has one, else
// the read's. Newest last, exactly as the store keeps it.
function todoJournalOf(key) {
  const own = state.rows.get(key)?.todo?.journal;
  if (Array.isArray(own) && own.length) return own;
  const read = state.todoFull && state.todoFull.get(key);
  return read && Array.isArray(read.journal) ? read.journal : [];
}

// One item as one line: its id (the number every agent is told to write), its glyph, its words, and who and how long.
function todoLine(item) {
  if (!item) return "";
  const bits = [String(item.status || "todo")];
  if (item.owner) bits.push(String(item.owner));
  const age = todoAge(item.ageMs);
  if (age) bits.push(age);
  return `#${item.id} ${TODO_GLYPH[item.status] || "?"} ${item.text} · ${bits.join(" · ")}`;
}

// The folded line's peek, recomputed from the row's own state — used when the section is folded again in place (the
// head must go back to the OLDEST item still open, not to whatever was drawn last).
function todoPeekFor(key) {
  const todo = state.rows.get(key)?.todo;
  if (!todo) return "";
  const oldest = todoOldest(todo);
  if (oldest) return todoLine(oldest);
  const done = Number(todo.done) || 0;
  const total = Number(todo.total) || 0;
  return `nothing open — ${done}/${total} done${todo.dropped ? `, ${todo.dropped} dropped` : ""}`;
}

// Repaint ONE row's detail, in place, so a draft swap (the reader opening an input) lands without rebuilding the
// project. The node is rebuilt from state, so everything else in the row keeps its own remembered fold.
function repaintTodoBlock(key) {
  const row = state.rows.get(key);
  const detail = state.detailEls.get(key) || document.querySelector(`tr.detail[data-detail="${CSS.escape(key)}"]`);
  if (!row || !detail) return;
  // A <tbody> holder, like every other path that builds a <tr class="detail">. Parsed inside a <div> the `<tr>` start
  // tag is dropped by the HTML parser, so `firstElementChild` came back as the inner `<div class="detail-inner">` and
  // `replaceWith` put THAT in the tbody: the row's detail stopped being a `tr.detail[data-detail]`, every selector that
  // follows one (placeRow, the sweep, a second unfold) missed it, and the reader's fold was carried by a node the panel
  // could no longer find. One edit or add on any row did it.
  const holder = document.createElement("tbody");
  holder.innerHTML = detailHtml(row);
  const fresh = holder.firstElementChild;
  if (!fresh) return;
  markUnder(fresh, key);
  detail.replaceWith(fresh);
  state.detailEls.set(key, fresh);
  const input = fresh.querySelector(".todo-edit, .todo-add-input");
  if (input && typeof input.focus === "function") {
    input.focus();
    input.select?.();
  }
}

function todoBlockHtml(row, key) {
  const todo = row.todo;
  if (!todo) return "";
  // THE LIST ITSELF ARRIVES ON UNFOLD (queue row 1300). The snapshot carries the counts and the oldest open item; the
  // items and the journal come from GET /api/todos when the strip is opened (app.js loadTodoList). Both are read here
  // through the same pair of helpers the rest of the strip uses, so a page holding a full row draws exactly as before.
  const items = todoItemsOf(key);
  const total = Number(todo.total) || (Array.isArray(todo.items) ? todo.items.length : 0) || items.length;
  if (total <= 0) return "";
  const open = state.todoOpen.has(key);
  const oldest = todoOldest(todo);
  const done = Number(todo.done) || 0;
  const count = `${done}/${total}`;
  // The folded line: the count, then the OLDEST item still open. With nothing open it says so rather than showing the
  // last thing that moved.
  const peek = oldest
    ? todoLine(oldest)
    : `nothing open — ${done}/${total} done${todo.dropped ? `, ${todo.dropped} dropped` : ""}`;
  const draft = state.todoDraft && state.todoDraft.key === key ? state.todoDraft : null;
  const itemHtml = items.length
    ? items.map((item) => {
      const editing = draft && draft.id === item.id;
      const glyph = TODO_GLYPH[item.status] || "?";
      // The facts under this item are a disclosure of its OWN: folded unless the reader opened this item, and the key
      // carries the row as well as the id, so two worktrees' item #2 never share a fold.
      const factsKey = `${key}::${item.id}`;
      const factsOpen = state.todoFactsOpen.has(factsKey);
      // The facts about the item, ONE PER BULLET, as a nested list under its line. They used to be a single string
      // ridden to the far right of a full-width line (`margin-left:auto`), so on a 1,400px row the owner and age sat a
      // screen away from the words the reader was reading and both ends needed a zoomed-out browser. The fields are the
      // store's own (lib/todos.js): owner, by, the age since it last changed, plus the optional note and files.
      const age = todoAge(item.ageMs);
      const facts = [];
      if (item.owner) facts.push(`<li class="todo-fact" data-todo-fact="owner"><span class="todo-fact-label">owner</span> ${esc(item.owner)}</li>`);
      if (item.by) facts.push(`<li class="todo-fact" data-todo-fact="by"><span class="todo-fact-label">by</span> ${esc(item.by)}</li>`);
      if (age) facts.push(`<li class="todo-fact" data-todo-fact="updated"><span class="todo-fact-label">updated</span> ${esc(age)} ago</li>`);
      if (item.note) facts.push(`<li class="todo-fact todo-note dim" data-todo-fact="note">${esc(item.note)}</li>`);
      if ((item.files || []).length) facts.push(`<li class="todo-fact todo-files dimmer mono" data-todo-fact="files">${esc(item.files.join(" "))}</li>`);
      const factsHtml = facts.length
        ? `<ul class="todo-meta todo-facts mono" aria-label="who touched TODO #${item.id}, and when">${facts.join("")}</ul>`
        : "";
      const text = editing
        ? `<input class="todo-edit" type="text" maxlength="400" data-todo-edit="${item.id}" data-todo-key="${esc(key)}" value="${esc(draft.text)}" aria-label="edit TODO #${item.id}">
           <button type="button" class="todo-btn on" data-todo-op="edit-save" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="save this item">save</button>
           <button type="button" class="todo-btn" data-todo-op="edit-cancel" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="leave it as it was">cancel</button>`
        : `<span class="todo-text">${esc(item.text)}</span>
           <button type="button" class="todo-btn" data-todo-op="edit-start" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="edit this item (stored as by: reader)">✎</button>`;
      const actions = editing
        ? ""
        : `<button type="button" class="todo-btn" data-todo-op="doing" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="claim it — doing">▶</button>
           <button type="button" class="todo-btn" data-todo-op="done" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="mark it done">✓</button>
           <button type="button" class="todo-btn" data-todo-op="drop" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="drop it — it no longer applies">⊘</button>
           ${item.status === "done" || item.status === "dropped" ? `<button type="button" class="todo-btn" data-todo-op="reopen" data-todo-id="${item.id}" data-todo-key="${esc(key)}" title="reopen it — back to todo">↺</button>` : ""}`;
      // The item's own line is unchanged — glyph, id, its words, its controls — with ONE control in front of it: the
      // disclosure that folds its facts away. The facts still hang under the line, in the same list, indented the same
      // way; only whether they are showing is new, and that is the reader's to decide per item.
      const factsToggle = facts.length
        ? `<button type="button" class="todo-facts-btn" data-toggle-todo-facts="${item.id}" data-todo-key="${esc(key)}" aria-expanded="${factsOpen ? "true" : "false"}" aria-label="${factsOpen ? "hide" : "show"} the facts for TODO #${item.id}" title="${factsOpen ? "hide" : "show"} what the panel knows about TODO #${item.id} — its owner, who touched it and when"><span class="chev">${factsOpen ? "\u25be" : "\u25b8"}</span></button>`
        : "";
      return `<li class="todo-item todo-${esc(item.status)}${facts.length && !factsOpen ? " collapsed" : ""}" data-todo-item="${item.id}">
        <div class="todo-line">
          ${factsToggle}
          <span class="todo-glyph" title="${esc(item.status)}">${glyph}</span>
          <span class="todo-id mono dimmer">#${item.id}</span>
          ${text}
          ${actions}
        </div>
        ${factsHtml}
      </li>`;
    })
    .join("")
    : // The strip is open and the read is still in flight: say so in the list's own place rather than drawing an empty
      // block that reads as "this tree has no items".
      `<li class="todo-item todo-loading dim">reading this worktree's list…</li>`;
  const journal = todoJournalOf(key)
    .slice(-6)
    .map((j) => `<li>${esc(`${j.by || "?"} ${j.op || ""}${j.id ? ` #${j.id}` : ""}${j.text ? `: ${j.text}` : ""}`)}</li>`)
    .join("");
  const addOpen = Boolean(draft && draft.id === null);
  const addHtml = `<div class="todo-add">
      ${
        addOpen
          ? `<input class="todo-add-input" type="text" maxlength="400" data-todo-add-input="${esc(key)}" value="${esc(draft.text)}" placeholder="what has to happen" aria-label="add a TODO item">
             <button type="button" class="todo-btn on" data-todo-op="add-save" data-todo-key="${esc(key)}" title="add it to this worktree's list (stored as by: reader)">add</button>
             <button type="button" class="todo-btn" data-todo-op="add-cancel" data-todo-key="${esc(key)}" title="cancel">cancel</button>`
          : `<button type="button" class="todo-btn add" data-todo-op="add-start" data-todo-key="${esc(key)}" title="add an item to this worktree's TODO list">+ add</button>`
      }
    </div>`;
  // The head is a real <button>, so the section is keyboard reachable (Tab to it, Enter or Space to unfold) — the two
  // strips under it are click-only, and the brief asks for this one to be reachable.
  // The reconcile the last ⟳ wrote, on the badge: how many items the TREE's own commits and touched files make look
  // closed. Nothing is applied — it is a question, and the reader's ✓ is the only thing that closes an item.
  const proposal = Array.isArray(todo.proposal) ? todo.proposal : [];
  const proposalTitle = proposal.length
    ? `nothing is marked done by itself — this is what the last ⟳ found:\n${proposal.map((p) => `#${p.id} ${p.text}${p.because ? ` — ${p.because}` : ""}`).join("\n")}`
    : "";
  const proposalChip = proposal.length
    ? `<span class="todo-proposal mono" title="${esc(proposalTitle)}">${proposal.length} look${proposal.length === 1 ? "s" : ""} closed</span>`
    : "";
  return `<div class="todo-block${open ? "" : " collapsed"}" data-todo-block="${esc(key)}">
    <button type="button" class="todo-head" data-toggle-todo="${esc(key)}" aria-expanded="${open ? "true" : "false"}" title="${open ? "fold" : "unfold"} this worktree's TODO list — folded it reads the OLDEST item still open">
      <span class="chev">${open ? "▾" : "▸"}</span>
      <span class="todo-title">TODO</span>
      <span class="todo-count mono" title="${done} done of ${total}">${count}</span>
      ${proposalChip}
      ${open ? "" : `<span class="todo-first mono" title="${esc(peek)}">${esc(peek)}</span>`}
    </button>
    <div class="todo-body">
      <ul class="git-list todo-list">${itemHtml}</ul>
      ${journal ? `<div class="todo-journal mono dimmer"><span>journal</span><ul>${journal}</ul></div>` : ""}
      ${addHtml}
    </div>
  </div>`;
}

// The clock on a ⟳ journal line: the reader's own wall time, because the strip answers "when did I refresh this and what
// did it find" and a relative age would drift on a repaint.
function refreshClock(at) {
  const t = Date.parse(at || "");
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function detailHtml(row) {
  const dirty = row.dirtyFiles || [];
  const untr = row.untrackedFiles || [];
  const commits = row.unmergedCommits || [];
  const pm = state.projects.get(row.project) || {};
  // The key is what the folds in this row are remembered by (state.gitOpen, state.gitSubOpen), and the commit and
  // file strips below are built before the rest of the row, so it is taken here rather than further down.
  const key = keyOf(row.project, row.path);
  // The commits this tree carries off remote main are the reason the row is worth opening, so they are a list of
  // their own: full width of the row, one commit per line, and nothing is dropped when the list is long — the list
  // extends and the panel scrolls, it is never clipped. It used to be one of three columns in a flex row, where a
  // long commit list was cut off and a long file list was squeezed into 300px beside its neighbours.
  const commitsBlock = commits.length
    ? `<div class="git-commits">
        <h4>Commits not on ${esc(pm.remoteRef || "remote main")}${row.diffSummary ? ` · ${esc(row.diffSummary)}` : ""}</h4>
        <ul class="git-commits-list">${commits
          .map((c) => `<li><span class="dimmer">${esc(c.sha)}</span> ${esc(c.subject)}</li>`)
          .join("")}</ul>
      </div>`
    : "";
  // Modified and Untracked were the other two columns of that flex row, and a tree with forty changed files turned
  // into a wall of names above its agents. Each is a one-line strip now, carrying its count, and its names stay
  // folded away until the reader opens it. A clean tree, or one with nothing unmerged, simply has no strips here.
  const subStrips = [];
  if (dirty.length) {
    subStrips.push(
      gitSubHtml(
        key,
        "modified",
        "Modified",
        dirty.length,
        dirty.map((f) => `<li><span class="dimmer">${esc(f.code)}</span> ${esc(f.path)}</li>`),
      ),
    );
  }
  if (untr.length) {
    subStrips.push(gitSubHtml(key, "untracked", "Untracked", untr.length, untr.map((f) => `<li>${esc(f)}</li>`)));
  }
  // The git side of the row (state, commit list, dirty files, diff summary) folds into one line:
  // opening a worktree is about seeing its agents and what is unmerged, not a wall of file names.
  // Liveness evidence folds too; collapsed, its strongest line stays visible to the right of the
  // header, because "why is this row live" is the one thing worth seeing without unfolding.
  const liveLines = livenessLines(row);
  const liveOpen = state.liveOpen.has(key);
  const liveBlock = `<div class="live-block${liveOpen ? "" : " collapsed"}" data-live-block="${esc(key)}">
      <div class="live-head" data-toggle-live="${esc(key)}" title="${liveOpen ? "fold" : "unfold"} the liveness evidence">
        <span class="chev">${liveOpen ? "\u25be" : "\u25b8"}</span>
        <h4>Liveness evidence</h4>
        ${liveOpen ? "" : `<span class="live-first mono" title="${esc(liveLines[0] || "no evidence")}">${esc(liveLines[0] || "no evidence")}</span>`}
      </div>
      <ul>${liveLines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
    </div>`;
  // WHERE THE TREE WAS CUT FROM: one line in the Merge state block, from the record the row carries. `row.parentLine`
  // is stamped by the server (server.js `withParentLines` -> lib/parent-line.js), which is the only place the five
  // sayings are decided: a recorded cut, a reconstruction (labelled as one), an unknown with its reason, a main
  // branch named as the project base, or a turnover container with nothing above it. The block's own classes are the
  // whole styling - `.dim` for the label, `.mono` for the branch - so no stylesheet rule is added. A row that carries
  // no line (the project's own checkout, or a snapshot from before this landed) draws nothing.
  const parentItem =
    row.parentLine && row.parentLine.text
      ? `<li class="git-parent" title="${esc(row.parentLine.title || row.parentLine.text)}"><span class="dim">parent</span> <span class="mono">${esc(row.parentLine.text)}</span></li>`
      : "";
  const gitOpen = state.gitOpen.has(key);
  const gitSummary = [
    row.verdict || "…",
    row.branch ? `branch ${row.branch}` : null,
    dirty.length ? `${dirty.length} modified` : null,
    untr.length ? `${untr.length} untracked` : null,
    commits.length ? `${commits.length} not on ${pm.remoteRef || "remote main"}` : null,
    row.diffSummary || null,
    row.lastCommit ? `last commit ${relTime(row.lastCommit)} ago` : null,
  ].filter(Boolean).join(" · ");
  // Each of these was a fragment of one long "·"-joined line, so the reader had to hunt for "cherry" inside it.
  // They are list items now, and the head's summary joins them as the first item while the block is open.
  const metaItems = [
    row.isAncestor === true ? "ancestor of remote main" : row.isAncestor === false ? "not an ancestor" : null,
    `cherry +${row.cherryPlus ?? 0}/−${row.cherryMinus ?? 0}`,
    row.reflogEntries ? `branch reflog: ${row.reflogEntries} distinct commit(s)` : null,
    row.everMoved === true
      ? `branch carried its own commits${row.mergedCount ? ` (${row.mergedCount} since ${esc(String(row.branchBase || "").slice(0, 7))})` : ""}`
      : row.everMoved === false
        ? "branch never moved — it has no commits of its own"
        : null,
    `remote branch: ${esc(row.remoteBranch || "?")}`,
    // Why the branch cell is plain text rather than a link (or the page it links to), in the reader's own words.
    row.branchUrl ? `remote page: ${esc(row.branchUrl)}` : row.branchWhy ? `branch link: ${esc(row.branchWhy)}` : null,
    row.lastCommit ? `last commit ${relTime(row.lastCommit)} ago` : null,
    row.error ? `error: ${esc(row.error)}` : null,
  ].filter(Boolean);
  // orderedAgents: with "Stabilize reordering" on and an open card in this row, the cards keep the slots they have on
  // screen instead of sorting to newest-turn-first under the one the reader is reading.
  const agents = orderedAgents(row, agentsFor(row));
  // No heading: the row's own badge already says how many agents it owns and how many are running, and the
  // cards are the first thing under the row - a title above them only pushed them down.
  // A slot per card, not a copy of it: placeRow() moves the card that is already on the board into its slot.
  // Rebuilding the cards here destroyed their consoles on every scan - several times a second while a turn ran -
  // and every rebuild is a chance for a scroll position to be lost.
  // The add-agent bar is the full width of an agent card, half its height, a white + in the middle. Its position is a
  // setting (Settings > Display > Add-agent bar at top): above the cards when on, under them when off.
  // It is what the row's green ▶ used to do, because the ▶ now probes the agents the worktree already has. It stays
  // when the row has no agents at all - that is exactly when it is needed. Clicking it turns the bar into the text
  // field below (same footprint, so the row does not move), and Enter starts the run from there.
  const addKey = keyOf(row.project, row.path);
  const addOpen = state.addAgent && state.addAgent.key === addKey;
  const addBar = addAgentBarHtml({
    key: addKey,
    path: row.path,
    name: row.name,
    project: row.project,
    value: addOpen ? state.addAgent.value : null,
  });
  const agentsHtml = `<div class="agents-block">${agents.map((c) => `<div class="agent-slot" data-agent-slot="${esc(c.thread)}"></div>`).join("")}${addBar}</div>`;
  // Sessions the row says are here but that have no card: the conversation lives in the gateway, and
  // the panel's job store is what held the card. Reviving one puts a card back you can reply to —
  // offered one at a time, because a tree collects every session ever run in it.
  const known = knownThreads();
  const idleSessions = (row.signals?.hermes?.idleList || []).filter((s) => s && s.id && !known.has(s.id));
  const sessionsHtml = idleSessions.length
    ? `<div class="sessions-block">
        ${idleSessions
          .map(
            // Shaped like an agent card's head — glyph, chevron, then a pill-sized revive button in the
            // status column — so a session with no card reads as the same kind of thing, one level down.
            // The glyph is grey rather than the purple of a live agent: this session has no card.
            (s) => `<div class="session-row">
            <span class="agent-glyph" title="a Hermes session in this worktree with no card on the board">\u29c9</span>
            <span class="chev" title="no card on the board">\u25b8</span>
            <button type="button" class="btn-revive" data-revive-session="${esc(s.id)}" data-revive-path="${esc(row.path)}" title="put this session back on the board as a card — the conversation is in the gateway, so a reply continues it where it stopped">revive</button>
            <span class="session-when mono" title="${esc(s.lastActivityAt ? new Date(s.lastActivityAt).toLocaleString() : "last use unknown")}">${esc(fmtAgo(s.lastActivityAt))}</span>
            <span class="session-name mono dim">${esc(s.title || "(untitled session)")}</span>
            <span class="session-id mono" title="${esc(s.id)}">${esc(String(s.id).slice(0, 16))}…</span>
          </div>`,
          )
          .join("")}
      </div>`
    : "";
  // What this branch was STARTED to do, in the words of its first run's own brief. The MERGE STATE below says where
  // the branch got to; this says what it was for, which is the question an old row actually raises. The text is the
  // server's (lib/descriptions.js, written down once per tree from the earliest run in it) — nothing here derives or
  // summarises anything beyond cutting it into its own sentences — and a tree the panel has no run for has no block at
  // all, so the section simply goes away rather than standing there empty.
  //
  // A bullet list, one bullet per sentence, and FOLDED to start with — the same shape as the two strips under it
  // (`ul.git-list`, one fact per `<li>`, the head's own line repeated as the first item). Folded, the first bullet
  // rides to the right of the header as the peek, exactly as the merge state's summary and the liveness block's first
  // line do, so the three strips read as one column of one-line headers.
  const desc = row.description && row.description.text ? row.description : null;
  const descOpen = desc ? state.openDescs.has(key) : false;
  const descBullets = desc ? descLines(desc.text) : [];
  const descFrom = desc?.from
    ? ["first run in this tree", desc.from.thread || null, desc.from.at ? `started ${relTime(desc.from.at)} ago` : null]
        .filter(Boolean)
        .join(" · ")
    : "";
  const descBlock = desc
    ? `<div class="desc-block${descOpen ? "" : " collapsed"}" data-desc-block="${esc(key)}">
      <div class="desc-head" data-toggle-desc="${esc(key)}" title="${descOpen ? "fold" : "unfold"} what this branch was started to do">
        <span class="chev">${descOpen ? "\u25be" : "\u25b8"}</span>
        <h4>Description</h4>
        ${descOpen ? "" : `<span class="desc-first mono">${esc(descBullets[0] || desc.text)}</span>`}
      </div>
      <div class="desc-body">
        <ul class="git-list desc-list">
          ${descBullets.map((line, i) => `<li${i === 0 ? ` class="git-summary-line"` : ""}>${esc(line)}</li>`).join("")}
        </ul>
        ${descFrom ? `<div class="desc-from mono">${esc(descFrom)}</div>` : ""}
      </div>
    </div>`
    : "";
  // What the row's own ⟳ found: one dim line per action it took, newest first. The journal is the server's (kept per row
  // beside the panel's other stores), so the strip survives a reload — and a row nobody has refreshed by hand has no
  // strip at all rather than an empty one.
  const refreshJournal = Array.isArray(row.refreshJournal) && row.refreshJournal.length
    ? `<div class="refresh-journal mono dimmer" data-refresh-journal="${esc(key)}" title="what the ⟳ on this row found — newest first, one line per action">${row.refreshJournal
        .map((j) => `<div class="rj-line"><span class="rj-at">⟳ ${esc(refreshClock(j.at))}</span> ${esc(j.text)}</div>`)
        .join("")}</div>`
    : "";
  // Merge state and liveness evidence lead the block again, but as two folded one-line strips: they are reference
  // material and were taking a block's worth of height above the agents when they sat open here.
  // Ten columns, not nine: the row-actions cell is the tenth, and a colspan of 9 left the card area short of the
  // table's right edge by that column, so the expanded agent section ended in a bare strip of panel on the right
  // while the left was flush. (The delete confirmation row below already spans 10.)
  // A RELEASE request a worker asked for (lib/worktrees.js): the tree, when it was asked for, the run that asked, why
  // it said it was finished, and what the panel's executor answered — `removed`, or `refused: <gate>`. It is one line,
  // never a block: a reader needs the verdict and the reason, and the gates are named in the sentence. A tree nobody
  // has asked about has no `release` field and draws nothing here.
  const rel = row.release || null;
  const relWhen = rel ? relTime(rel.at || rel.requestedAt) : "";
  const relState = rel ? String(rel.state || "") : "";
  const releaseBlock = rel
    ? `<div class="release-block ${esc(relState)}" data-release="${esc(key)}" title="${esc(
        [
          rel.outcome ? `outcome ${rel.outcome}` : "no outcome yet — the executor has not run",
          rel.detail || null,
          rel.runId ? `asked by run ${rel.runId}` : null,
          rel.requestedAt ? `requested ${new Date(rel.requestedAt).toLocaleString()}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
      )}">
        <span class="release-mark">⇢</span>
        <span class="release-word">release</span>
        <span class="release-state">${esc(rel.outcome || "requested")}</span>
        <span class="release-when mono">${esc(relWhen)} ago${rel.runId ? ` · run ${esc(rel.runId)}` : ""}</span>
        <span class="release-why">${esc(rel.why || "")}</span>
      </div>`
    : "";
  return `<tr class="detail" data-detail="${esc(key)}"><td colspan="${wtColspan()}"><div class="detail-inner">
    ${releaseBlock}
    ${descBlock}
    ${todoBlockHtml(row, key)}
    <div class="git-block${gitOpen ? "" : " collapsed"}" data-git-block="${esc(key)}">
      <div class="git-head" data-toggle-git="${esc(key)}" title="${gitOpen ? "fold" : "unfold"} the merge state, commit and diff detail">
        <span class="chev">${gitOpen ? "\u25be" : "\u25b8"}</span>
        <h4>Merge state</h4>
        <span class="git-summary mono">${esc(gitSummary)}</span>
      </div>
      <div class="git-body">
        <ul class="git-list">
          <li class="git-summary-line">${esc(gitSummary)}</li>
          ${parentItem}
          ${ownerDetailHtml(row)}
          ${metaItems.map((m) => `<li>${m}</li>`).join("")}
        </ul>
        ${commitsBlock}
        ${subStrips.join("")}
      </div>
    </div>
    ${refreshJournal}
    ${liveBlock}
    ${agentsHtml}
    ${sessionsHtml}
  </div></td></tr>`;
}

// THE COLLISION CARD reads the RECORD, never a guess of its own. `resolution` is the answer the store gave when the
// worker's note was filed (lib/collisions.js `resolveCounterpart`): another tree, this same tree, or nothing. Only the
// first can be ruled on, and only with measured paths between the two branches - so:
//
//   same tree        "same tree, not a collision", one side drawn, no press at all;
//   no match         the words the worker typed, said back with "no row matches", no press;
//   no shared file   "no shared file" and no press, whether the set is empty or git could not compute it;
//   superseded       in HISTORY only: the landing that ended the pair is named, and there is nothing to press.
//
// THE EVIDENCE IS MEASURED, not the worker's prose: the paths both branches changed against their merge base, printed
// as chips. `evidence.ok === false` says git could not answer, which is a different sentence from "nothing in common"
// and gets its own - a reader is never told a measurement happened when it did not.
//
// THE TWO PRESSES are the ruling: which side goes first. The panel files the priority into both assistants' queues and
// stores it against the PAIR, so the same overlap never asks again - it renders as "already ruled" with the side named
// and a withdraw beside it. "Bring it to me" exists only while the pair is still with the assistants and there is
// evidence to bring: it is the reader's own way in before the pass would have handed it over.
//
// A STAND-DOWN IS SAID OUT LOUD. When one side closed or parked its filed notice the pair stops waiting on the reader,
// and the card says which side yielded and why ("its notice #12 was done") - on both rows. A quiet stand-down is the
// hand reconciliation this surface exists to replace.
function collisionEvidence(rec) {
  const rels = Array.isArray(rec.relations) ? rec.relations : [];
  const bits = [];
  for (const rel of rels) {
    if (rel.kind === "shared-file") bits.push(`both trees touch ${rel.files.length} shared file${rel.files.length === 1 ? "" : "s"}`);
    else if (rel.kind === "merge-target") bits.push(`${rel.branch ? `branch ${rel.branch}` : "one tree"} lands into ${rel.target}`);
    else if (rel.kind === "sibling" || rel.kind === "sibling-turnover")
      bits.push(`both children of ${rel.parent} change ${rel.files.length} of the same file${rel.files.length === 1 ? "" : "s"}`);
  }
  return bits.join("; ");
}

// A SIDE OF THE PAIR, and the TASK that side is working. The tree and its branch were already here; what a reader
// could not see was whether the two sides were on the SAME work or merely both landing into main - which is the whole
// question a collision card exists to answer. So each side names the queue row that owns its tree: the row's number,
// its own title, the assistant whose queue holds it and its state, in that order beside the tree and branch.
//
// TWO PLACES, TWO JOBS. The SUMMARY line wears the whole identity in one line per side - role, tree, branch, task
// number and state - and the task's own title clamped to one line beneath it, so both sides, the shared files and the
// two ruling presses fit above the fold on a 560px card. The full title, the assistant whose queue holds it and the
// tree's path are the side's own accordion section, below.
//
// A tree no queue row owns says so ("no task row on this tree") rather than leaving the line blank: a blank reads as
// "nothing to see" and is exactly the ambiguity this card removes. A row that is done or parked is named with its
// state and the side reads as already stood down, because a collision against finished work is not one the reader
// has to arbitrate.
function collisionTaskChip(task, finished) {
  if (!task) return `<span class="collision-side-task is-none" title="no queue row on this board names this tree in its worktree field">no task row on this tree</span>`;
  return `<span class="collision-side-task${finished ? " is-finished" : ""}" data-collision-task="${esc(task.id)}" data-task-state="${esc(task.state || "")}" title="the queue row that owns this tree, matched on its own worktree field">
      <span class="collision-task" title="the queue task standing in this tree">#${esc(task.id)}</span>
      ${task.state ? `<span class="collision-task-state is-${esc(task.state)}">${esc(task.state)}</span>` : ""}
    </span>`;
}

function collisionSideSummaryHtml(rec, side, mine) {
  if (!side) return "";
  const role = side === rec.a ? "a" : "b";
  const task = side.task || null;
  const finished = Boolean(task && task.open === false);
  return `<div class="collision-side is-${role}${mine ? " is-mine" : " is-other"}${finished ? " is-finished" : ""}" data-collision-side="${role}">
    <div class="collision-side-top">
      <span class="collision-side-role">${mine ? "this row" : "counterpart"}</span>
      <b class="collision-side-name">${esc(side.name || side.path || "a tree")}</b>
      ${side.branch ? `<span class="collision-branch mono" title="branch">${esc(side.branch)}</span>` : ""}
      ${collisionTaskChip(task, finished)}
    </div>
    ${task && task.name ? `<div class="collision-side-title" title="${esc(task.name)}"><span class="collision-task-name">${esc(task.name)}</span></div>` : ""}
  </div>`;
}

// The accordion section's own body: everything the summary line had to clamp or leave out. Labels are dim and the
// values are what a reader copies (a path) or reads twice (a task's whole title).
function collisionSideDetailHtml(rec, side, mine) {
  if (!side) return "";
  const task = side.task || null;
  const path = side.path || "";
  const out = [];
  out.push(
    `<div class="collision-acc-line"><span class="collision-acc-label">tree</span><b>${esc(side.name || path || "a tree")}</b>${
      side.branch ? ` <span class="collision-branch mono" title="branch">${esc(side.branch)}</span>` : ""
    }</div>`,
  );
  if (task && task.name) out.push(`<div class="collision-acc-line"><span class="collision-acc-label">task</span><span class="collision-task-name">${esc(task.name)}</span></div>`);
  out.push(
    task
      ? `<div class="collision-acc-line"><span class="collision-acc-label">queue</span>#${esc(task.id)}${
          task.assistant ? ` · <span class="collision-task-who">${esc(task.assistant)}</span>` : ""
        }${task.state ? ` · <span class="collision-task-state is-${esc(task.state)}">${esc(task.state)}</span>` : ""}</div>`
      : `<div class="collision-acc-line"><span class="collision-acc-label">queue</span><span class="collision-acc-none">no queue row on this board names this tree in its worktree field</span></div>`,
  );
  if (path) out.push(`<div class="collision-acc-path mono">${esc(path)}</div>`);
  return out.join("");
}

// ONE COLLAPSED SECTION. A real <button> header, so Tab reaches it and Enter/Space opens it for free; the header
// keeps its one-line key info (the task numbers, the git verdict, the shared-file count) so a minimised section
// still says what is inside it. The body is `hidden` rather than merely styled away: a closed section is not in the
// tab order and not in a screen reader's read of the card.
function collisionAccordionHtml(id, title, keyInfo, bodyHtml, open = false) {
  return `<section class="collision-acc${open ? " is-open" : ""}" data-collision-acc="${esc(id)}">
    <button type="button" class="collision-acc-head" data-collision-acc-toggle="${esc(id)}" aria-expanded="${open ? "true" : "false"}" aria-controls="cacc-${esc(id)}">
      <span class="collision-acc-chev" aria-hidden="true">${open ? "\u25be" : "\u25b8"}</span>
      <span class="collision-acc-title">${esc(title)}</span>
      <span class="collision-acc-key mono" title="${esc(keyInfo)}">${esc(keyInfo)}</span>
    </button>
    <div class="collision-acc-body" id="cacc-${esc(id)}"${open ? "" : " hidden"}>${bodyHtml}</div>
  </section>`;
}

// The press that opens and closes one section. The chevron and `aria-expanded` are the whole visual difference, and
// the body is shown/hidden by the attribute rather than a class, so a keyboard reader and a pointer reader see the
// same thing.
function toggleCollisionSection(section) {
  if (!section) return false;
  const head = section.querySelector(".collision-acc-head");
  const body = section.querySelector(".collision-acc-body");
  if (!head || !body) return false;
  const open = head.getAttribute("aria-expanded") === "true";
  head.setAttribute("aria-expanded", open ? "false" : "true");
  section.classList.toggle("is-open", !open);
  body.hidden = open;
  const chev = head.querySelector(".collision-acc-chev");
  if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
  return true;
}

// A press on a header is the section's own: it never closes the popup it sits in (the row-chip wiring treats a press
// inside the card as the card's). Registered here because this markup is this file's.
document.addEventListener("click", (e) => {
  const head = e.target.closest && e.target.closest("[data-collision-acc-toggle]");
  if (!head) return;
  e.preventDefault();
  e.stopPropagation();
  toggleCollisionSection(head.closest(".collision-acc"));
});

function collisionBlockHtml(row, key) {
  const live = Array.isArray(row?.collisions) ? row.collisions : [];
  const history = Array.isArray(row?.collisionHistory) ? row.collisionHistory : [];
  const blockFor = (rec, lane) => {
    // The ANSWER the store gave for this record: another tree, this same tree, or nothing. Every press and every
    // sentence below is decided by it, so a card can no longer print a stranger's words as a counterpart.
    const resolution = rec.resolution && typeof rec.resolution === "object" ? rec.resolution : null;
    const kind = resolution?.kind || (rec.other?.path ? "tree" : rec.otherTarget ? "none" : "tree");
    const superseded = rec.superseded && typeof rec.superseded === "object" ? rec.superseded : null;
    // THE VERDICT, when the panel settled this note without a second side: no row on the board and no live agent
    // answers to the name (lib/collisions.js `absent`). The card prints it as the answer it is - settled, nothing to
    // press, not waiting on anybody - instead of the old "no row matches" line beside a card that still read live.
    const absent = rec.absent && typeof rec.absent === "object" ? rec.absent : null;
    const target = resolution?.target || rec.otherTarget || "";
    const other = kind === "same-tree" ? target || row.name || "this tree" : rec.other?.name || rec.otherTarget || "an unnamed tree";
    const otherPath = kind === "tree" ? rec.other?.path || "" : "";
    const otherBranch = kind === "tree" ? rec.other?.branch || "" : "";
    const state = rec.state || "assistants";
    const files = Array.isArray(rec.files) ? rec.files : [];
    // MEASURED, OR NOT SAID. `evidence.ok === true` is git's own answer; a false one is "could not be computed" and is
    // printed as that, never as a set of zero files. With no measurement at all the card says what it has: the worker's
    // sentence, named as such.
    const evidence = rec.evidence && typeof rec.evidence === "object" ? rec.evidence : null;
    const measured = evidence?.ok === true;
    // THE SHARED FILES ARE THE SUMMARY'S, the explanation of an empty set is the Merge check section's: a chip row is
    // something a reader scans, and a sentence about git is something they open.
    const chipsHtml = files.length
      ? `<ul class="collision-chips" aria-label="the files both branches changed against their merge base">${files.map((f) => `<li class="collision-chip mono" title="${esc(f)}">${esc(f)}</li>`).join("")}</ul>`
      : "";
    const noFilesSay = files.length
      ? ""
      : measured
        ? `<span class="collision-none" data-collision-files="none">no shared file: both branches changed nothing in common against their merge base</span>`
        : evidence && evidence.ok === false
          ? `<span class="collision-none" data-collision-files="unknown" title="${esc(evidence.error || "git could not compute the overlap")}">no shared file - the overlap could not be computed (${esc(evidence.error || "git did not answer")})</span>`
          : `<span class="collision-none" data-collision-files="none">no shared file is named: the evidence is the worker's own sentence</span>`;
    const when = rec.firstAt ? `${relTime(rec.firstAt)} ago` : "";
    // The sides whose OWN task is finished. Derived by the store on every read (lib/collisions.js `finishedSides`),
    // so it is never a stale flag: work that starts again in that tree brings the pair back as a live one.
    const stoodByTask = Array.isArray(rec.stoodByTask) ? rec.stoodByTask : [];
    // AN AUTOMATIC PICK IS NOT THE READER'S RULING and does not read like one: it says who chose and why, and the
    // withdraw beside it is the reader's one press to overrule it (withdrawing an automatic pick stops the sweep from
    // putting the same order straight back, so the pair becomes his).
    const auto = state === "ruled" && Boolean(rec.ruling?.auto);
    // A LAND ORDER: the version line alone put this pair together, and the land step settles it - the tree with the
    // lower number goes first, and the higher number rebases onto the current main on top of it. It is named with both
    // numbers and it is never a question, so the card must not read like a pick the reader has to check, which is what
    // "auto-settled from git's own merge check" would say about it.
    const order = rec.landOrder && typeof rec.landOrder === "object" ? rec.landOrder : null;
    const orderVersions = order?.versions && typeof order.versions === "object" ? order.versions : rec.versionCheck?.versions || {};
    const orderLowPick = order?.pick === "b" ? "b" : "a";
    const orderLow = orderLowPick === "b" ? rec.b : rec.a;
    const orderHigh = orderLowPick === "b" ? rec.a : rec.b;
    const orderLowVersion = orderLowPick === "b" ? orderVersions.b : orderVersions.a;
    const orderHighVersion = orderLowPick === "b" ? orderVersions.a : orderVersions.b;
    // THE PILL IS A WORD, NOT A PARAGRAPH. It used to print the whole stand-down - "already stood down: <tree>
    // (<task title>) is parked, <tree> ... is done" - which is the same prose the History section repeats in full,
    // and it is why the card's first screen was a wall of text. At a glance a reader needs to know WHICH of these
    // states the pair is in; who yielded and why is History's job, one press away.
    const stateWord = superseded
      ? `superseded by ${esc(superseded.short || String(superseded.commit || "").slice(0, 12))}`
      : absent
        ? "resolved by absence"
        : kind === "same-tree"
          ? "same tree, not a collision"
          : kind === "none"
            ? "no row matches"
            : order
              ? `land order: ${esc(orderLow?.name || "the lower version")} ${esc(orderLowVersion || "")} goes first`
              : auto
                ? `auto-settled: ${esc(rec.ruling?.name || "a side")} goes first`
                : state === "ruled"
                  ? `already ruled: ${esc(rec.ruling?.name || "a side")}${rec.ruling?.taskId ? ` (#${esc(rec.ruling.taskId)})` : ""} goes first`
                  : stoodByTask.length
                    ? "stood down"
                    : state === "reader"
                      ? "yours to rule on"
                      : "with both assistants";
    // WHAT GIT SAID, when it said "the reader's": both directions conflict, or it could not answer. A card that asked
    // for a decision with no reason visible is the bare flag this whole surface exists to avoid.
    const dirs = rec.merge || null;
    const bothConflict = Boolean(dirs && dirs.aFirst?.clean === false && dirs.bFirst?.clean === false);
    const gitUnknown = Boolean(dirs && (dirs.aFirst?.error || dirs.bFirst?.error));
    const anyClean = Boolean(dirs && (dirs.aFirst?.clean === true || dirs.bFirst?.clean === true));
    const conflictSay = bothConflict
      ? `git: both directions conflict${Array.isArray(dirs.aFirst.conflicts) && dirs.aFirst.conflicts.length ? ` (${dirs.aFirst.conflicts.slice(0, 3).join(", ")})` : ""} - the order is yours`
      : gitUnknown
        ? "git could not answer the merge question - the order is yours"
        : "";
    // THE MERGE CHECK SECTION'S ONE LINE: git's own verdict on the order, and how many files the two branches share.
    // That is the whole reason to open the section, said in its header so a closed section still reads.
    const mergeKey = [
      order
        ? "version line only"
        : bothConflict
          ? "both directions conflict"
          : gitUnknown
            ? "git could not answer"
            : anyClean
              ? "clean one way"
              : "not checked",
      files.length ? `${files.length} shared file${files.length === 1 ? "" : "s"}` : measured ? "no shared file" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    // THE RULE: two trees, and paths measured between them. A card with no shared file, no counterpart or a counterpart
    // that IS this tree offers no press - there is nothing to order, and a press between one tree and itself is the
    // defect this card was fixed for.
    const canRule = !superseded && kind === "tree" && Boolean(rec.other?.path) && files.length > 0;
    const ruleBtn = (pick, label, title) =>
      `<button class="btn-collision-rule" type="button" data-collision-rule="${esc(rec.key)}" data-collision-pick="${pick}" title="${esc(title)}">${esc(label)}</button>`;
    const mine = row.name || "this tree";
    // The picks are the RECORD's sides (a/b), not this row's: the pair is carried by both rows and a row can be side
    // b. Labelling by role is what keeps "⇢ this tree goes first" pointing at the tree the reader is looking at.
    const minePick = rec.role === "b" ? "b" : "a";
    const otherPick = minePick === "a" ? "b" : "a";
    const actions = [];
    if (canRule) {
      actions.push(ruleBtn(minePick, "⇢ this tree goes first", `rule that ${mine} goes first: the priority is filed into both assistants' queues and stored against this pair`));
      actions.push(ruleBtn(otherPick, `⇢ ${other} goes first`, `rule that ${other} goes first: the priority is filed into both assistants' queues and stored against this pair`));
    }
    if (state === "ruled" && !superseded) {
      actions.push(
        `<button class="btn-collision-clear" type="button" data-collision-rule="${esc(rec.key)}" data-collision-pick="clear" title="${
          order
            ? "withdraw this land order - the pair becomes yours to rule, and the sweep will not put the same version order back"
            : auto
              ? "withdraw this automatic pick - the panel will not put the same order back, so the pair is yours to rule"
              : "withdraw the ruling - the pair goes back to the assistants' own pass"
        }">withdraw the ruling</button>`,
      );
    } else if (rec.canAsk && canRule) {
      actions.push(`<button class="btn-collision-ask" type="button" data-collision-ask="${esc(rec.key)}" title="bring this pair to you now, instead of waiting for the assistants' pass">bring it to me</button>`);
    }
    const mineSide = rec.role === "b" ? rec.b : rec.a;
    const otherSide = rec.role === "b" ? rec.a : rec.b;
    const stood = [
      (Array.isArray(rec.stoodDown) ? rec.stoodDown : []).map((s) => {
        const who = s.name || (s.side === "a" ? rec.a?.name : rec.b?.name) || "one side";
        const why = s.taskId ? `its notice #${s.taskId} was ${s.state || "closed"}` : "its notice was closed";
        return `${who} stood down: ${why} - the pair is not waiting on you`;
      }),
      // A side whose OWN task is done or parked: the work the collision was about has been laid down, so the reader is
      // not the one to decide. Said on both rows, with the task named, because "why is this pair quiet?" is the same
      // question the notice stand-down answers.
      stoodByTask.map((f) => {
        const who = f.tree || "one side";
        const what = f.taskId ? `its task #${f.taskId}${f.name ? ` (${f.name})` : ""} is ${f.state || "finished"}` : `its task is ${f.state || "finished"}`;
        return `${who} is already stood down: ${what} - the collision is with finished work, so the pair is not waiting on you`;
      }),
    ]
      .flat()
      .join("; ");
    // The measured stamp names the merge base the paths were read against, so a reader can tell a measurement from a
    // sentence without trusting either.
    const measuredSay = measured && files.length ? `git: both branches against merge base ${String(evidence.base || "").slice(0, 12)} - ${files.length} shared` : "";
    const peerLine = kind === "tree"
      ? `<div class="collision-peer mono" title="the other tree, as the scanner knows it">${esc(otherPath)}${rec.filed && rec.filed.length ? ` · filed with ${esc(rec.filed.map((f) => f.assistantId).join(", "))}` : ""}</div>`
      : kind === "same-tree"
        ? `<div class="collision-peer" data-collision-resolution="same-tree">the counterpart named here is <span class="mono">${esc(target || row.path)}</span> - the tree this card is drawn on. There is no second side and nothing to order.</div>`
        : absent
          ? `<div class="collision-peer" data-collision-resolution="none">no row on this board answers to <span class="mono">${esc(target || "that name")}</span>, and no live agent is standing in a tree it names - there is no second side to rule against.</div>`
          : `<div class="collision-peer" data-collision-resolution="none">no row on this board answers to <span class="mono">${esc(target || "that name")}</span> - there is no second side to rule against.</div>`;
    // THE FOUR SECTIONS, COLLAPSED. Each header keeps the one line a minimised section still has to say: the side's
    // task number, assistant and state; git's verdict and the shared-file count; the task numbers and their states.
    const sideKeyInfo = (side) => {
      const t = side?.task || null;
      return t ? [`#${t.id}`, t.assistant, t.state].filter(Boolean).join(" · ") : "no task row on this tree";
    };
    const historyKey =
      [
        ...stoodByTask.map((f) => `#${f.taskId}${f.state ? ` ${f.state}` : ""}`),
        ...(Array.isArray(rec.stoodDown) ? rec.stoodDown : []).map((s) => `notice #${s.taskId}${s.state ? ` ${s.state}` : ""}`),
        superseded ? `superseded ${superseded.short || String(superseded.commit || "").slice(0, 7)}` : "",
        absent ? "resolved by absence" : "",
        order ? `land order: ${order.pick === "b" ? rec.b?.name || "a side" : rec.a?.name || "a side"} first` : "",
        rec.ruling ? `${rec.ruling.auto ? "auto-picked" : "ruled"}: ${rec.ruling.name || "a side"}` : "",
      ]
        .filter(Boolean)
        .slice(0, 5)
        .join(" · ") || "nothing stood down";
    const mergeBody = [
      collisionEvidence(rec) ? `<div class="collision-say">${esc(collisionEvidence(rec))}</div>` : "",
      measuredSay ? `<div class="collision-say collision-measured">${esc(measuredSay)}</div>` : "",
      conflictSay ? `<div class="collision-say collision-merge-say">${esc(conflictSay)}</div>` : "",
      noFilesSay ? `<div class="collision-say">${noFilesSay}</div>` : "",
    ].join("");
    const historyBody = [
      stood ? `<div class="collision-stood">${esc(stood)}</div>` : "",
      peerLine,
      rec.notes && rec.notes.length ? `<ul class="collision-notes">${rec.notes.map((n) => `<li>“${esc(n.text)}”</li>`).join("")}</ul>` : "",
      order
        ? `<div class="collision-ruling-note collision-land-order" data-collision-land-order="${esc(order.at || "")}">a land order, not a file fight: ${esc(
            orderLow?.name || "one tree",
          )} carries ${esc(orderLowVersion || "the lower version")} and ${esc(orderHigh?.name || "the other tree")} carries ${esc(
            orderHighVersion || "the higher version",
          )}, so ${esc(orderLow?.name || "the first")} goes first and the higher number lands on top - the land step rebases onto main and keeps it, so nothing here waits on you</div>`
        : auto
          ? `<div class="collision-ruling-note">settled by the panel from git's own merge check - withdraw it to make this pair yours</div>`
          : rec.ruling?.note
            ? `<div class="collision-ruling-note">your note: ${esc(rec.ruling.note)}</div>`
            : "",
      superseded
        ? `<div class="collision-ruling-note collision-superseded" data-collision-superseded="${esc(superseded.commit)}">the landing <span class="mono">${esc(superseded.short || superseded.commit)}</span> carried ${esc(superseded.side === "b" ? rec.b?.name || "the other side" : rec.a?.name || "this side")} into ${esc(superseded.main || "main")}${superseded.landedAt ? ` ${relTime(superseded.landedAt)} ago` : ""}, after this report was stamped${superseded.reportAt ? ` (${esc(String(superseded.reportAt))})` : ""} - the pair is history and asks nothing of you</div>`
        : "",
      absent
        ? `<div class="collision-ruling-note collision-absent" data-collision-absent="${esc(absent.at || "")}">recorded as resolved by absence${absent.at ? ` ${relTime(absent.at)} ago` : ""}: ${esc(absent.why || "the target names nothing on this board and no live agent stands in a tree it names")} - kept so the report stays readable, and it is not waiting on you</div>`
        : "",
    ].join("");
    // An id that survives a repaint and stays unique on a card carrying several pairs: the record's key, the lane
    // and the section's own slug, with everything a browser refuses in an id folded to a dash.
    const secId = (slug) => `${String(rec.key || key).replace(/[^A-Za-z0-9]+/g, "-")}-${lane}-${slug}`;
    return `<div class="collision-block is-${esc(state)}${lane === "history" ? " is-history" : ""}" data-collision-block="${esc(key)}" data-collision-key="${esc(rec.key)}" data-collision-pair="${esc(rec.key)}" data-collision-lane="${esc(lane)}">
      <div class="collision-head">
        <span class="collision-mark" role="img" aria-label="${order ? "land order" : "collision"} with ${esc(other)}">◆</span>
        <h4>${order ? "Land order" : "Collision"}</h4>
        <span class="collision-other">with <b>${esc(other)}</b>${otherBranch ? ` <span class="collision-branch mono">${esc(otherBranch)}</span>` : ""}</span>
        <span class="collision-state is-${esc(state)}">${stateWord}</span>
        <span class="collision-when mono">${esc([when, rec.source === "reported" ? "reported by its worker" : ""].filter(Boolean).join(" · "))}</span>
      </div>
      <div class="collision-summary">
        <div class="collision-sides">${collisionSideSummaryHtml(rec, mineSide, true)}${kind === "tree" ? collisionSideSummaryHtml(rec, otherSide, false) : ""}</div>
        ${kind === "tree" && chipsHtml ? `<div class="collision-files"><span class="collision-files-label">shared</span>${chipsHtml}</div>` : ""}
        ${actions.length ? `<div class="collision-actions">${actions.join("")}</div>` : ""}
      </div>
      <div class="collision-accordion">
        ${collisionAccordionHtml(secId("this-row"), "This row", sideKeyInfo(mineSide), collisionSideDetailHtml(rec, mineSide, true))}
        ${kind === "tree" ? collisionAccordionHtml(secId("counterpart"), "Counterpart", sideKeyInfo(otherSide), collisionSideDetailHtml(rec, otherSide, false)) : ""}
        ${kind === "tree" ? collisionAccordionHtml(secId("merge"), "Merge check", mergeKey, mergeBody) : ""}
        ${collisionAccordionHtml(secId("history"), "History", historyKey, historyBody)}
      </div>
    </div>`;
  };
  const blocks = live.map((rec) => blockFor(rec, "live"));
  if (history.length) {
    blocks.push(`<div class="collision-history" data-collision-history="${esc(key)}">
      <div class="collision-history-head">history - a landing ended ${history.length === 1 ? "this pair" : "these pairs"}; kept so the reason is still readable</div>
      ${history.map((rec) => blockFor(rec, "history")).join("")}
    </div>`);
  }
  return blocks.join("");
}

// THE RESULT CARD. A row whose last run left something to check carries one: the one-line summary the run ended
// with, the report it named as a real anchor through the panel's own open-file route, and its next steps as chips.
//
// WHO EMITS IT, AND WHEN. The PANEL, from the stored delivery (lib/review-inbox.js), every time the row's result CHIP
// is opened - never the agent inside the run, and never at the run's own moment. The card is the chip's popup now: the
// row itself carries only the chip (the summary's first clause, the age, "reviewed"), so the tall card costs the board
// nothing until somebody asks for it. That is what makes an unanswered card free: the record is written after the run
// settled, and this card exists whether or not anybody ever presses Reviewed. Nothing here waits, times out, or
// reports back to a run.
//
// The anchor carries the TREE as its base (the same `data-open-file-base` a clarify card carries), because the
// report path is relative to the worktree the run worked in - resolved against the project's checkout it would name
// a file that is not there.
//
// A delivery with no report and no steps still draws its card: the summary is the deliverable, and the card says so
// in a sentence rather than leaving a blank space where a report would have been.
function reviewBlockHtml(row, key) {
  const rec = row && row.review;
  if (!rec || !rec.summary) return "";
  const awaiting = typeof wtReviewLane !== "undefined" && wtReviewLane ? wtReviewLane.awaiting(row) : !rec.reviewedAt;
  const when = rec.at ? `${relTime(rec.at)} ago` : "";
  const next = Array.isArray(rec.next) ? rec.next : [];
  const anchor = rec.report
    ? fileAnchor(rec.report, {
        label: tailPath(rec.report),
        base: row.path,
        title: `open ${rec.report} in your browser - the report this run left, opened by the panel's own file route`,
      }) || `<span class="review-path mono">${esc(rec.report)}</span>`
    : `<span class="review-none">no report path - the summary above is the whole of what this run left</span>`;
  const chipList = next.length
    ? `<ul class="review-chips" aria-label="next steps this run named">${next.map((s) => `<li class="review-chip" title="${esc(s)}">${esc(s)}</li>`).join("")}</ul>`
    : `<span class="review-none">no next steps were named</span>`;
  return `<div class="review-block${awaiting ? " is-awaiting" : " is-reviewed"}" data-review-block="${esc(key)}">
      <div class="review-head">
        <span class="review-mark" role="img" aria-label="${esc(awaiting ? "result awaiting review" : "result reviewed")}" title="${esc(awaiting ? "result awaiting review" : "result reviewed")}">${awaiting ? "\u25a3" : "\u2713"}</span>
        <h4>Result</h4>
        <span class="review-summary">${esc(rec.summary)}</span>
        <span class="review-when mono">${esc([when, rec.runId ? `run ${rec.runId}` : ""].filter(Boolean).join(" · "))}</span>
        ${awaiting
          ? `<button class="btn-review-done" type="button" data-review-done="${esc(key)}" data-review-project="${esc(row.project)}" data-review-path="${esc(row.path)}" title="mark this result reviewed - it leaves the review lane and the header count, and this card stays with what the run left">\u2713 Reviewed</button>`
          : `<span class="review-stamp mono" title="you checked this result; the card stays so it is still readable">reviewed${rec.reviewedAt ? ` ${relTime(rec.reviewedAt)} ago` : ""}</span>`}
      </div>
      <div class="review-body">
        <div class="review-anchor" data-review-anchor="${esc(key)}">${anchor}</div>
        ${chipList}
      </div>
    </div>`;
}

// ---- THE SAME TWO CARDS AS ONE-LINE CHIPS --------------------------------------------------------------------
// The result block and the collision blocks above are TALL: drawn in the row's detail they cost a paragraph each, and
// only existed once the reader had opened the row - the reader opened the row to find out whether there was anything
// worth opening. Both are chips in the row's chip strip now (public/render-projects.js draws them beside the name,
// with the violet mark and the amber one), so a row carries them without growing a pixel: the strip is one line, the
// name ellipsises beside them, and the CARD is a popup behind the chip.
//
// WHAT EACH CONTROL SAYS. The result chip is the first clause of the run's summary, the run's age, and "reviewed" once
// it has been checked (public/core/row-chips.js `resultLabel`). It carries NO chevron and NO path while collapsed: the
// report path is the one thing the expansion exists to show, and the chevron appears only when the chip is open, so a
// collapsed strip stays a strip of facts. The collision side is ONE diamond per row, not a chip: the row's pairs are
// counted from the store's own records (`tally`) and said in words by the control's accessible name and title, filled
// while a pair is open and outlined when every one of them is resolved.
//
// THE POPUP IS THE EXISTING CARD, not a second renderer: `reviewBlockHtml` / `collisionBlockHtml` are drawn into a
// body-level panel anchored to the chip, with the report anchor, the next steps, both sides' task names and the two
// ruling presses exactly as they were - only the place changed. Placement is measured from the chip's own rect and
// clamped to the viewport, so neither popup is clipped at 768 wide.
//
// REMEMBERED PER ROW AND PER CARD. `wm.openRowChips` holds "<kind>|<row key>" for the chips the reader opened, and
// only OPENING is remembered - a row nobody has opened starts collapsed. A repaint replaces the row's chip nodes, so
// `paintRowChipPops` re-anchors an open popup onto the new chip and repaints its body only when the record it draws
// actually changed: the row's details being redrawn is not news about the card, and a card that snapped shut on every
// scan would be a card the reader cannot read.
const ROWCHIP_STORE_KEY = "wm.openRowChips";
// Wide enough for the pair card's two sides and its two ruling presses, never wider than the viewport: at 768 the
// panel takes the room the window has and the card inside it wraps rather than being cut off at the edge.
const ROWCHIP_POP_MAX = 560;
let rowChipOpenSet = null;

function rowChipStore() {
  if (rowChipOpenSet) return rowChipOpenSet;
  let raw = "[]";
  try {
    raw = localStorage.getItem(ROWCHIP_STORE_KEY) || "[]";
  } catch {
    /* no storage: every chip starts collapsed, and the expansion simply will not survive a reload */
  }
  rowChipOpenSet = typeof wtRowChips !== "undefined" ? wtRowChips.readOpen(raw) : new Set();
  return rowChipOpenSet;
}

function saveRowChipStore() {
  try {
    localStorage.setItem(ROWCHIP_STORE_KEY, typeof wtRowChips !== "undefined" ? wtRowChips.storeValue(rowChipStore()) : "[]");
  } catch {
    /* no storage: the expansion is this session's, and a reload folds it again */
  }
}

function rowChipIsOpen(kind, key) {
  return typeof wtRowChips !== "undefined" && wtRowChips.isOpen(rowChipStore(), kind, key);
}

function setRowChipOpen(kind, key, on) {
  const open = rowChipIsOpen(kind, key);
  if (open === Boolean(on)) return;
  rowChipOpenSet = typeof wtRowChips !== "undefined" ? wtRowChips.toggle(rowChipStore(), kind, key) : rowChipStore();
  if (!on) rowChipOpenSet.delete(`${kind}|${key}`);
  saveRowChipStore();
}

// The chip's own sentence. It names the gesture, not the card: the card is what the press opens.
function rowChipTitle(kind, row, open) {
  if (kind === "result") {
    const rec = (row && row.review) || {};
    const label = typeof wtRowChips !== "undefined" ? wtRowChips.resultLabel(rec, rec.at ? `${relTime(rec.at)} ago` : "") : "the result";
    return open
      ? `collapse the result - ${label}; the card carries the whole summary, the report and the next steps`
      : `expand the result - ${label}. The card behind this chip carries the whole summary, the docs/reports link and every next step the run named`;
  }
  const live = Array.isArray(row && row.collisions) ? row.collisions : [];
  const history = Array.isArray(row && row.collisionHistory) ? row.collisionHistory : [];
  // HISTORY COUNTS AS RESOLVED, and a row with ONLY history still carries the diamond: the pair is over, and the card
  // behind it is where the reader finds out which landing ended it. Dropping the control would make the collision
  // vanish as if it had never been reported.
  const list = live.concat(history);
  const counts = typeof wtRowChips !== "undefined" ? wtRowChips.tally(list, row && row.project) : { open: 0, resolved: 0 };
  return wtRowChips.collisionDiamondLabel(counts, open);
}

// THE COLLISION DIAMOND, and the ONE control a row with a collision carries. It used to be two things: a violet mark
// per pair (up to three of them) and, further along the line, a chip reading "0 open . 1 resolved". The chip was the
// width the reader complained about, and the second diamond said the same thing again. Now: ONE diamond per row
// whenever the row has any pair at all, filled ◆ while a pair is open and outlined ◇ once every one is resolved, and
// the chip's press moved onto it - so a press opens the card that lists ALL pairs on this worktree, not the first one.
//
// IT IS A REAL BUTTON, not a mark with a click listener: it is keyboard reachable in the row's own tab order, Enter
// and Space activate it for free, it carries `aria-expanded`, and its accessible name (and title) say the state and
// the count in words (`collisionDiamondLabel`), so nothing but the width was given up. The 24x24 box it needs is
// bought with a negative block margin, so the row's one-line height does not move (public/chart.css).
function collisionDiamondHtml(row, key) {
  const live = Array.isArray(row && row.collisions) ? row.collisions : [];
  const history = Array.isArray(row && row.collisionHistory) ? row.collisionHistory : [];
  const list = live.concat(history);
  if (!list.length) return "";
  if (typeof wtRowChips === "undefined") return "";
  const counts = wtRowChips.tally(list, row.project);
  if (!counts.total) return "";
  const open = rowChipIsOpen("collision", key);
  // The bright accent stays the pairs waiting on the READER (the mark's is-reader ink); an open pair with both
  // assistants is the calmer red (#ff8f87). Both are filled diamonds - the fill is what "something is open" means -
  // and only the resolved state changes the SHAPE, so colour is never the only channel.
  const waiting = list.some((rec) => rec && rec.state === "reader" && !wtRowChips.pairResolved(rec));
  const state = counts.open ? (waiting ? "is-waiting" : "is-open") : "is-resolved";
  const say = rowChipTitle("collision", row, open);
  const glyph = counts.open ? "\u25c6" : "\u25c7";
  return `<button type="button" class="collision-mark collision-diamond ${state}" data-rowchip="collision" data-rowchip-key="${esc(key)}" data-collision-diamond="${esc(key)}" aria-expanded="${open ? "true" : "false"}" aria-label="${esc(say)}" title="${esc(say)}"><span class="collision-diamond-glyph" aria-hidden="true">${glyph}</span></button>`;
}

// THE RESULT CHIP. Absent on a row with no delivery, exactly as the amber mark is: nothing to read, nothing drawn.
function resultChipHtml(row, key) {
  const rec = row && row.review;
  if (!rec || !rec.summary) return "";
  if (typeof wtRowChips === "undefined") return "";
  const open = rowChipIsOpen("result", key);
  const label = wtRowChips.resultLabel(rec, rec.at ? `${relTime(rec.at)} ago` : "");
  const awaiting = typeof wtReviewLane !== "undefined" && wtReviewLane ? wtReviewLane.awaiting(row) : !rec.reviewedAt;
  return `<button type="button" class="rowchip result-chip${awaiting ? " is-awaiting" : " is-reviewed"}" data-rowchip="result" data-rowchip-key="${esc(key)}" aria-expanded="${open ? "true" : "false"}" title="${esc(rowChipTitle("result", row, open))}"><span class="rowchip-glyph" aria-hidden="true">\u25a3</span><span class="rowchip-text">${esc(label)}</span>${open ? `<span class="rowchip-chev" aria-hidden="true">\u25be</span>` : ""}</button>`;
}

// The card behind a chip, from the row the board holds now.
function rowChipInner(kind, row, key) {
  return kind === "result" ? reviewBlockHtml(row, key) : collisionBlockHtml(row, key);
}

// What the popup draws, so a repaint only replaces its body when the record it draws moved: `state` and `ruling` on a
// pair, the delivery's own fields on a result. A scan that changed nothing leaves the reader's popup exactly as it is.
function rowChipSig(kind, row) {
  if (!row) return "";
  if (kind === "result") {
    const rec = row.review || {};
    return JSON.stringify([rec.summary, rec.report, rec.next, rec.reviewedAt, rec.at, rec.runId]);
  }
  const list = (Array.isArray(row.collisions) ? row.collisions : []).concat(Array.isArray(row.collisionHistory) ? row.collisionHistory : []);
  return JSON.stringify(
    list.map((rec) => [
      rec.key,
      rec.state,
      rec.ruling ? [rec.ruling.pick, rec.ruling.name, rec.ruling.auto === true, rec.ruling.taskId] : null,
      Array.isArray(rec.stoodDown) ? rec.stoodDown.length : 0,
      Array.isArray(rec.stoodByTask) ? rec.stoodByTask.length : 0,
      rec.canAsk === true,
      // A pair that has been superseded changes what the popup says without changing anything above it, so the landing
      // is part of the signature: the open card repaints to "history" the moment the sweep finds it.
      rec.superseded ? [rec.superseded.commit, rec.superseded.landedAt] : null,
      // The absence verdict, for the same reason: a note the panel settles without a second side must stop reading as
      // an open report the moment the verdict is on the record.
      rec.absent ? [rec.absent.at, rec.absent.upgraded === true] : null,
      rec.resolution ? [rec.resolution.kind, rec.resolution.target] : null,
      rec.evidence ? [rec.evidence.ok === true, Array.isArray(rec.evidence.files) ? rec.evidence.files.length : 0] : null,
      Array.isArray(rec.files) ? rec.files.length : 0,
    ]),
  );
}

function rowChipAnchor(kind, key) {
  return document.querySelector(`[data-rowchip=${JSON.stringify(kind)}][data-rowchip-key=${JSON.stringify(key)}]`);
}

function rowChipPopEl(kind, key) {
  for (const el of document.querySelectorAll(".rowchip-pop")) {
    if (el.dataset.rowchipPop === kind && el.dataset.popKey === key) return el;
  }
  return null;
}

function rowChipPopHtml(kind, key, row) {
  const label = kind === "result" ? "this run's result" : "the collisions on this row";
  return `<div class="rowchip-pop" data-rowchip-pop="${esc(kind)}" data-pop-key="${esc(key)}" role="dialog" aria-label="${esc(label)}">
    <button type="button" class="rowchip-pop-x" data-rowchip-close="${esc(kind)}" data-rowchip-key="${esc(key)}" title="close the card - Escape">\u2715</button>
    <div class="rowchip-pop-body">${rowChipInner(kind, row, key)}</div>
  </div>`;
}

// MEASURED FROM THE CHIP AND CLAMPED TO THE WINDOW. Two things a fixed panel gets wrong by itself: it runs off the
// right edge on a row whose chip is near it, and it runs off the bottom on a row near the end of the board. So the
// width never exceeds the viewport minus a gutter (that is the 768 case), it slides left to fit, and it flips above
// the chip when there is no room below.
function placeRowChipPop(pop, anchor) {
  if (!pop || !anchor || !anchor.isConnected) return;
  const gutter = 10;
  const vw = Math.max(320, window.innerWidth || document.documentElement.clientWidth || 0);
  const vh = Math.max(320, window.innerHeight || 0);
  const width = Math.max(240, Math.min(ROWCHIP_POP_MAX, vw - gutter * 2));
  pop.style.width = `${width}px`;
  pop.style.maxHeight = `${Math.round(vh * 0.7)}px`;
  const rect = anchor.getBoundingClientRect();
  let left = rect.left;
  if (left + width > vw - gutter) left = vw - gutter - width;
  if (left < gutter) left = gutter;
  const height = Math.min(pop.offsetHeight || 0, Math.round(vh * 0.7));
  let top = rect.bottom + 6;
  if (top + height > vh - gutter) top = Math.max(gutter, rect.top - 6 - height);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function rowChipFocusables(pop) {
  if (!pop) return [];
  return [...pop.querySelectorAll("button, a[data-open-file], a[href], [tabindex]:not([tabindex='-1'])")].filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

function openRowChipPop(kind, key, { focus = false } = {}) {
  const row = state.rows.get(key);
  const anchor = rowChipAnchor(kind, key);
  if (!row || !anchor) return false;
  let pop = rowChipPopEl(kind, key);
  const sig = rowChipSig(kind, row);
  if (!pop) {
    const holder = document.createElement("div");
    holder.innerHTML = rowChipPopHtml(kind, key, row);
    pop = holder.firstElementChild;
    if (!pop) return false;
    document.body.appendChild(pop);
  } else if (pop._sig !== sig) {
    // The record moved under an open card (a ruling landed, a check was made): the body is redrawn, and the reader's
    // caret is put back on the same control rather than dropped on the document by the node it was standing on. An
    // ACCORDION the reader opened is part of what they were reading, so the sections they had open are reopened on
    // the redrawn body before the caret is placed - otherwise a scan would fold the section under their eyes.
    const at = rowChipFocusables(pop).indexOf(document.activeElement);
    const opened = kind === "collision" ? [...pop.querySelectorAll(".collision-block")].map((blk, i) => [...blk.querySelectorAll(".collision-acc.is-open")].map((sec) => [i, sec.dataset.collisionAcc || ""])) : [];
    const body = pop.querySelector(".rowchip-pop-body");
    if (body) {
      body.innerHTML = rowChipInner(kind, row, key);
      for (const [bi, slug] of opened.flat()) {
        if (!slug) continue;
        const blk = body.querySelectorAll(".collision-block")[bi];
        const sec = blk?.querySelector(`.collision-acc[data-collision-acc="${CSS.escape(slug)}"]`);
        if (sec && sec.querySelector(".collision-acc-head")?.getAttribute("aria-expanded") !== "true") toggleCollisionSection(sec);
      }
    }
    if (at >= 0) {
      const again = rowChipFocusables(pop)[at];
      if (again) {
        try {
          again.focus({ preventScroll: true });
        } catch {
          again.focus();
        }
      }
    }
  }
  pop._sig = sig;
  pop._anchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  placeRowChipPop(pop, anchor);
  syncRowChipListeners();
  if (focus) {
    const first = rowChipFocusables(pop)[0];
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch {
        first.focus();
      }
    }
  }
  return true;
}

function closeRowChipPop(kind, key, { focusChip = false } = {}) {
  const pop = rowChipPopEl(kind, key);
  if (pop) pop.remove();
  syncRowChipListeners();
  const anchor = rowChipAnchor(kind, key);
  if (anchor) {
    anchor.setAttribute("aria-expanded", "false");
    const chev = anchor.querySelector(".rowchip-chev");
    if (chev) chev.remove();
    const row = state.rows.get(key);
    if (row) {
      const say = rowChipTitle(kind, row, false);
      anchor.title = say;
      if (anchor.hasAttribute("data-collision-diamond")) anchor.setAttribute("aria-label", say);
    }
  }
  if (focusChip && anchor) {
    try {
      anchor.focus({ preventScroll: true });
    } catch {
      anchor.focus();
    }
  }
}

// The press, and the one place the remembered state changes. One card at a time: opening a chip closes any other
// popup and forgets it, because a reader who has moved to another card has stopped reading the first one.
function toggleRowChip(kind, key) {
  const wasOpen = rowChipIsOpen(kind, key);
  for (const pop of [...document.querySelectorAll(".rowchip-pop")]) {
    if (pop.dataset.rowchipPop === kind && pop.dataset.popKey === key) continue;
    closeRowChipPop(pop.dataset.rowchipPop, pop.dataset.popKey);
    setRowChipOpen(pop.dataset.rowchipPop, pop.dataset.popKey, false);
  }
  setRowChipOpen(kind, key, !wasOpen);
  if (wasOpen) closeRowChipPop(kind, key, { focusChip: true });
  else openRowChipPop(kind, key, { focus: true });
  // The chip's own marks (the ring, `aria-expanded` and the chevron that appears only when it is open) are one
  // painter, the same one a repaint calls, so a press and a rebuild cannot disagree about what an open chip looks like.
  paintRowChipMarkers(key);
  const row = state.rows.get(key);
  const anchor = rowChipAnchor(kind, key);
  if (anchor && row) anchor.title = rowChipTitle(kind, row, !wasOpen);
  return !wasOpen;
}

// The chips on ONE row, repainted in place: the chevron and `aria-expanded` are the whole visual difference, and a
// full board repaint for them would be a repaint that also moved the reader's scroll. The collision diamond takes no
// chevron - it has no text to keep on one line, and a second glyph beside it would spend the width it just gave back -
// so its open state is `aria-expanded` and the ring public/chart.css draws for it, and its sentence is re-said for the
// new state.
function paintRowChipMarkers(key) {
  for (const kind of ["result", "collision"]) {
    const anchor = rowChipAnchor(kind, key);
    if (!anchor) continue;
    const open = rowChipIsOpen(kind, key);
    anchor.setAttribute("aria-expanded", open ? "true" : "false");
    if (anchor.hasAttribute("data-collision-diamond")) {
      const row = state.rows.get(key);
      if (row) {
        const say = rowChipTitle("collision", row, open);
        anchor.title = say;
        anchor.setAttribute("aria-label", say);
      }
      continue;
    }
    const chev = anchor.querySelector(".rowchip-chev");
    if (open && !chev) anchor.insertAdjacentHTML("beforeend", `<span class="rowchip-chev" aria-hidden="true">\u25be</span>`);
    if (!open && chev) chev.remove();
  }
}

// AFTER EVERY REPAINT. A rebuilt row replaces the chip nodes, so an open popup's own anchor is a detached element: it
// is re-anchored onto the row's new chip (and its body repainted only if the record moved), a chip with no popup that
// the store says is open gets one back, and a popup whose row has left the board is closed.
function paintRowChipPops(project = null) {
  const wanted = typeof wtRowChips !== "undefined" ? wtRowChips.entries(rowChipStore()) : [];
  for (const pop of [...document.querySelectorAll(".rowchip-pop")]) {
    const kind = pop.dataset.rowchipPop;
    const key = pop.dataset.popKey;
    const anchor = rowChipAnchor(kind, key);
    const want = wanted.some((w) => w.kind === kind && w.key === key);
    if (!want || !anchor) {
      pop.remove();
      continue;
    }
    if (pop._anchor !== anchor) {
      pop._anchor = anchor;
      anchor.setAttribute("aria-expanded", "true");
      openRowChipPop(kind, key);
      continue;
    }
    if (project) placeRowChipPop(pop, anchor);
  }
  for (const w of wanted) {
    if (rowChipPopEl(w.kind, w.key)) continue;
    const row = state.rows.get(w.key);
    if (!row) continue;
    if (project && row.project !== project) continue;
    if (!rowChipAnchor(w.kind, w.key)) continue;
    openRowChipPop(w.kind, w.key);
  }
  syncRowChipListeners();
}

// ARROWS STEP THE POPUP's own controls, the way a menu's do; Escape closes it and hands the caret back to the chip.
function stepRowChipPop(pop, by) {
  const items = rowChipFocusables(pop);
  if (!items.length) return false;
  const at = items.indexOf(document.activeElement);
  const next = items[(at < 0 ? 0 : at + by + items.length) % items.length];
  if (!next) return false;
  try {
    next.focus({ preventScroll: true });
  } catch {
    next.focus();
  }
  return true;
}

// The wiring, registered here rather than in app.js: these chips are this file's markup, and the handlers read only
// this file's own state and the page's row map. `stopPropagation` matters - the row's name cell has its own presses.
document.addEventListener("click", (e) => {
  const chip = e.target.closest && e.target.closest("[data-rowchip]");
  if (chip && chip.dataset.rowchip) {
    e.preventDefault();
    e.stopPropagation();
    toggleRowChip(chip.dataset.rowchip, chip.dataset.rowchipKey || "");
    return;
  }
  const close = e.target.closest && e.target.closest("[data-rowchip-close]");
  if (close) {
    e.preventDefault();
    e.stopPropagation();
    const kind = close.dataset.rowchipClose;
    const key = close.dataset.rowchipKey || "";
    setRowChipOpen(kind, key, false);
    closeRowChipPop(kind, key, { focusChip: true });
    return;
  }
  // A press inside the open card is the card's own (a ruling, the report anchor, Reviewed): it stays open. A press
  // anywhere else is the reader leaving it, and leaving it is a close - which forgets the open state, so the next
  // repaint cannot bring back a card the reader put away.
  if (document.querySelector(".rowchip-pop") && !(e.target.closest && e.target.closest(".rowchip-pop"))) {
    for (const pop of [...document.querySelectorAll(".rowchip-pop")]) {
      setRowChipOpen(pop.dataset.rowchipPop, pop.dataset.popKey, false);
      closeRowChipPop(pop.dataset.rowchipPop, pop.dataset.popKey);
    }
  }
});

document.addEventListener("keydown", (e) => {
  const pop = e.target.closest && e.target.closest(".rowchip-pop");
  if (pop) {
    const kind = pop.dataset.rowchipPop;
    const key = pop.dataset.popKey || "";
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setRowChipOpen(kind, key, false);
      closeRowChipPop(kind, key, { focusChip: true });
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (stepRowChipPop(pop, e.key === "ArrowDown" ? 1 : -1)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    return;
  }
  const chip = e.target.closest && e.target.closest("[data-rowchip]");
  if (chip && e.key === "Escape" && chip.getAttribute("aria-expanded") === "true") {
    e.preventDefault();
    e.stopPropagation();
    const kind = chip.dataset.rowchip;
    const key = chip.dataset.rowchipKey || "";
    setRowChipOpen(kind, key, false);
    closeRowChipPop(kind, key, { focusChip: true });
  }
});

// The popup is fixed, so it does not travel with its chip: a scroll or a resize re-measures it. A chip that left the
// page takes its card with it. Listeners are attached only while a `.rowchip-pop` is open.
let rowChipListenersOn = false;
const rowChipReposition = () => {
  for (const pop of [...document.querySelectorAll(".rowchip-pop")]) {
    if (!pop._anchor || !pop._anchor.isConnected) {
      setRowChipOpen(pop.dataset.rowchipPop, pop.dataset.popKey, false);
      pop.remove();
      continue;
    }
    placeRowChipPop(pop, pop._anchor);
  }
  syncRowChipListeners();
};
function syncRowChipListeners() {
  const hasPop = Boolean(document.querySelector(".rowchip-pop"));
  if (hasPop && !rowChipListenersOn) {
    document.addEventListener("scroll", rowChipReposition, true);
    window.addEventListener("resize", rowChipReposition);
    rowChipListenersOn = true;
  } else if (!hasPop && rowChipListenersOn) {
    document.removeEventListener("scroll", rowChipReposition, true);
    window.removeEventListener("resize", rowChipReposition);
    rowChipListenersOn = false;
  }
}
// ---- end the two cards as chips

// The refresh offer: the card the row's own refresh opens, and the wiring that keeps it under its row.
// The card the offer opens: the panel's own in-place question (the same `row-confirm` shape the ✕ asks in), under the
// row it belongs to, because the whole point is that the agent starts in THAT worktree.
function refreshOfferHtml(offer) {
  const row = state.rows.get(offer.key);
  if (!row) return "";
  const evidence = (offer.evidence || []).filter(Boolean);
  const what = evidence.length ? evidence.join(" · ") : "a mismatch the cheap pass cannot resolve by itself";
  return `<tr class="row-confirm refresh-offer" data-refresh-offer="${esc(offer.key)}">
      <td colspan="${wtColspan()}">
        <div class="row-confirm-cell">
          <span class="rc-msg"><span class="dimmer">⟳ re-read</span> <b>${esc(row.name)}</b> <span class="dimmer">found</span> <span class="mono">${esc(what)}</span>
            <span class="dimmer">— start one agent in this worktree to double-check the TODO, the description and the merge state? It reads the tree itself and reports back; nothing is pushed or merged.</span></span>
          <span class="rc-actions"><button class="btn-del-no" type="button" data-refresh-offer-no="${esc(offer.key)}" title="leave it — the cheap pass's journal line is already under the row">not now</button><button class="btn-refresh-yes" type="button" data-refresh-offer-yes="${esc(offer.key)}" title="start an agent in ${esc(row.path)} to double-check what the ⟳ found">start agent</button></span>
        </div>
      </td>
    </tr>`;
}

// Put the card under its row (one copy), or take it away when there is no offer for that key.
function paintRefreshOffer(key) {
  const rowEl = document.querySelector(`tr.row[data-key="${CSS.escape(key)}"]`);
  for (const old of document.querySelectorAll(`tr.refresh-offer[data-refresh-offer="${CSS.escape(key)}"]`)) old.remove();
  const offer = state.refreshOffers.get(key);
  if (!offer || !rowEl) return false;
  const holder = document.createElement("tbody");
  holder.innerHTML = refreshOfferHtml(offer);
  const card = holder.firstElementChild;
  if (!card) return false;
  markUnder(card, key);
  rowEl.after(card);
  return true;
}

// Every open card, after a rebuild that emptied a project's tbody.
function paintRefreshOffers(project = null) {
  for (const offer of [...state.refreshOffers.values()]) {
    if (project && offer.project !== project) continue;
    paintRefreshOffer(offer.key);
  }
}

function clearRefreshOffer(key) {
  state.refreshOffers.delete(key);
  for (const old of document.querySelectorAll(`tr.refresh-offer[data-refresh-offer="${CSS.escape(key)}"]`)) old.remove();
}

// ---- the frame this board is drawn from (queue row 1326) -------------------------------------------------------
// A boot paints the text the LAST process assembled (lib/snapshot-cache.js, queue row 1312) and marks it by cutting
// `snapshotFrame: { cached, at, ageMs }` in as the payload's first key. Nothing drew that marker, so a board one
// second old and a board an hour old looked the same, and a reader watching a worker settle could be looking at a
// frame from before the settle. These two functions are the whole reading of it.
//
// THE MARKER IS RECOGNISED BY ITS FIRST KEY, never by parsing the frame: the payload is five megabytes, which is the
// build this feature exists to avoid paying twice. `markCachedFrame` writes the marker as the object's first key, so
// a cached frame's bytes begin with it; the inner object carries no nesting, so the first `}` closes it.
const FRAME_MARKER_KEY = '{"snapshotFrame":';

// The marker, or null when the frame carries none (a frame this process built carries no such field).
function frameMarkerOf(text) {
  if (typeof text !== "string" || !text.startsWith(FRAME_MARKER_KEY)) return null;
  const end = text.indexOf("}");
  if (end < 0) return null;
  let marker = null;
  try {
    const head = JSON.parse(text.slice(0, end + 1) + "}");
    marker = head && head.snapshotFrame;
  } catch {
    return null;
  }
  if (!marker || marker.cached !== true) return null;
  // `null` is not zero: Number(null) is 0, and an age that reads 0 s is the fresh-looking lie this must not draw.
  const stamped = marker.ageMs === null || marker.ageMs === undefined ? NaN : Number(marker.ageMs);
  return {
    at: typeof marker.at === "string" ? marker.at : null,
    ageMs: Number.isFinite(stamped) ? stamped : null,
  };
}

// THE WORDS, in the same shape wherever the age goes. A cached frame with a readable build time reads its age; one
// with nothing readable reads "age unknown" and never "fresh"; and the frame this process assembled says so IN THE
// SAME PLACE, so the age cannot quietly become a zero or a blank the reader takes for current.
//
// THE AGE IS MEASURED WHEN IT IS DRAWN, from the frame's own build time (`at`). A tab that attaches minutes into a
// boot would otherwise print the age the boot measured then. With no build time the marker's own `ageMs` is counted
// from the moment this page received the frame (`seenAt`); with neither, the age is unknown.
function frameStampOf(frame, now = Date.now()) {
  if (!frame) return { text: "", title: "" };
  if (frame.cached !== true) {
    return {
      text: "board frame assembled here",
      title:
        "the board you are looking at was assembled by this panel, not served from the frame the last process left: " +
        "every frame after it is a change on top of it",
    };
  }
  const at = typeof frame.at === "string" ? Date.parse(frame.at) : NaN;
  let ageMs = null;
  // `null` is not zero here either: Number(null) is 0, which would draw an unknown frame as one built this second.
  const stamped = frame.ageMs === null || frame.ageMs === undefined ? NaN : Number(frame.ageMs);
  if (Number.isFinite(at)) ageMs = Math.max(0, now - at);
  else if (Number.isFinite(stamped)) {
    ageMs = Math.max(0, stamped + Math.max(0, now - (Number(frame.seenAt) || now)));
  }
  if (ageMs === null) {
    return {
      text: "board frame cached · age unknown",
      title:
        "this board is the frame the last panel process assembled, served while this one builds its own - and that " +
        "frame carries no readable build time, so its age is unknown. It is not a fresh frame: the fresh one " +
        "replaces it in place and this line says so when it lands",
    };
  }
  return {
    text: `board frame cached · built ${fmtDur(ageMs)} ago`,
    title:
      `this board is the frame the last panel process assembled, served while this one builds its own: built ` +
      `${frame.at}, ${fmtDur(ageMs)} old. The rows are the board as it was then - a worker that settled since does ` +
      `not show here yet. The fresh frame replaces it in place, and this line says so when it lands`,
  };
}
