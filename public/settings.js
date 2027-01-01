// settings.js - the page's settings appliers: every `apply*` function that takes a stored or arrived
// value and puts it on the page. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js held 20,561 lines and one file was one lane. This is step 6 of the order
// of work in docs/reports/module-map-2026-11-07.html ("settings.js out of app.js. Larger, but the apply* cluster
// is already cohesive"), and it takes the whole cluster together: the 32 apply* declarations, moved line for
// line. Not one body was rewritten and not one call site was touched.
//
// WHAT IS HERE
//
//   the page's look            zoom, the two font settings, the three text styles, panel contrast, the add-agent
//                              bar's green and its place, the flash duration and the grey flash, and the
//                              question box's look
//   the board's own folds      a fixed card, a root folder, a project card and one folder's filter, plus the
//                              project hue the reader chose
//   the settings payloads      the snapshot's settings merge, the saved provider profile, the scan roots answer
//                              and the remote-write policy
//   approvals and turns        the approvals dock's fold, an approval answered, a question answered, the
//                              previous-turn plan and its mode
//   the chart's columns        the fit mode, the column widths and the stabilize switch
//   the snapshot and the       the job half, the whole snapshot merge, the ranked order for the rows a caller is
//   page's focus               about to draw, and the caret a spawn leaves in the new agent's reply box
//   the skills folds           one group's open state, the same two writes the search and the reader use
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   state, $, esc               the page's state literal, the cached node lookup and the escaper
//   the region helpers          whatever each body called before: the settings readers and writers, the paint
//                              functions, the renderers, the stores and the constants, all still in app.js or in
//                              the module that owns them
//   localStorage                the keys the appliers save under, in their own try/catch as before
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `let` is a binding every other script reads by bare name.
// This file DECLARES ONLY: it has no top-level statement, no listener and no read of an app.js binding while it
// loads, so being loaded before app.js costs nothing. public/app.js re-exports these names on
// window.WMApp.settings.

function applyFixedCollapse(name) {
  const sec = document.getElementById(name);
  if (!sec) return;
  const open = !state.collapsedFixed.has(name);
  sec.classList.toggle("fixed-collapsed", !open);
  const head = sec.querySelector(".project-head[data-toggle-fixed]");
  if (head) {
    head.title = `${open ? "minimize" : "expand"} this card`;
    const chev = head.querySelector(".chev");
    if (chev) chev.textContent = open ? "\u25be" : "\u25b8";
  }
}

function applyRootCollapse(root) {
  const sec = document.querySelector(`section.root-group[data-root="${CSS.escape(root)}"]`);
  if (!sec) return;
  const open = !state.collapsedRoots.has(root);
  sec.classList.toggle("collapsed", !open);
  const head = sec.querySelector(".root-head[data-toggle-root]");
  if (head) {
    head.title = `${open ? "collapse" : "expand"} ${labelRoot(root)}`;
    const chev = head.querySelector(".chev");
    if (chev) chev.textContent = open ? "\u25be" : "\u25b8";
  }
}

function applyRootFilter(root) {
  const sec = document.querySelector(`section.root-group[data-root="${CSS.escape(root)}"]`);
  if (!sec) return;
  const q = rootFilterValue(root).trim().toLowerCase();
  const sections = [...sec.querySelectorAll(".root-body section.project")];
  let shown = 0;
  for (const s of sections) {
    const p = state.projects.get(s.dataset.project) || { name: s.dataset.project };
    const hay = `${p.name || ""} ${p.path || ""}`.toLowerCase();
    const hit = !q || hay.includes(q);
    s.classList.toggle("is-filtered-out", !hit);
    if (hit) shown += 1;
  }
  const count = sec.querySelector("[data-root-count]");
  if (count) {
    count.textContent = q ? `${shown}/${sections.length}` : "";
    count.classList.toggle("on", Boolean(q));
  }
  const empty = sec.querySelector("[data-root-empty]");
  if (empty) {
    // A folder with nothing in it is not an error — a root the reader has just named holds no repo yet — so the card
    // says which of the two cases it is instead of drawing a bare header over nothing.
    const typed = rootFilterValue(root).trim();
    empty.classList.toggle("is-on", typed ? shown === 0 : sections.length === 0);
    empty.textContent = typed
      ? `no project in this folder matches \u201c${typed}\u201d`
      : sections.length === 0
        ? "no git repo in this folder yet — a repository checked out directly under it appears here on the next read"
        : "";
  }
  const clear = sec.querySelector("[data-root-search-clear]");
  if (clear) clear.classList.toggle("is-on", Boolean(q));
}

// Toggle the class in place rather than re-rendering: the rows stay painted underneath, so
// expanding is instant and a collapse costs no DOM churn.
function applyProjectCollapse(name) {
  const sec = document.querySelector(`section.project[data-project="${CSS.escape(name)}"]`);
  if (!sec) return;
  // The same fold the rows are built from, not the stored one: focus mode force-expands every project that holds a
  // live row (app.js projectDrawsOpen), and the class below is what shows or hides that project's chart.
  const open = projectDrawsOpen(name);
  sec.classList.toggle("collapsed", !open);
  const head = sec.querySelector(".project-head[data-toggle-project]");
  if (head) {
    // One sentence, from the one place that writes it: `headTitle` answers for a forced-open project too, so the
    // tooltip never promises a fold the mode will not make.
    head.title = headTitle(name);
    const chev = head.querySelector(".chev");
    if (chev) chev.textContent = open ? "\u25be" : "\u25b8";
  }
}

// The route accepted the answer: clear every copy now rather than waiting for the next snapshot, and record the
// decision the way the server did. Both renderers are called because the board card and the assistant's floating
// chat are separate surfaces - a clear that only reaches one leaves the other offering a request that is over.
function applyApprovalAnswered(turnId, requestId, choice) {
  const rid = String(requestId || "").trim();
  const threads = new Set();
  let dockChanged = false;
  for (const j of state.jobs.values()) {
    const a = j.approval;
    const same = rid ? a && String(a.requestId || "") === rid : j.id === turnId;
    if (!same) continue;
    j.approvalDone = { choice: String(choice || ""), command: a.command || "", at: new Date().toISOString(), here: true };
    j.approval = null;
    // The dock's copy of the same request retires with the card's, now rather than on the next snapshot
    // (public/board/approvals.js applyRunApproval).
    if (typeof applyRunApproval === "function" && applyRunApproval(j)) dockChanged = true;
    threads.add(j.thread || j.id);
  }
  if (dockChanged) renderApprovals();
  if (!threads.size && turnId) threads.add(turnId);
  for (const thread of threads) {
    renderConversation(thread);
    if (assistantSessionFor(thread) && typeof window.__assistantRenderChat === "function") window.__assistantRenderChat(thread);
  }
}

function applyQLook(next = {}, { save = true } = {}) {
  const look = { ...qLookState, ...next };
  if (!Q_TINTS.includes(look.tint)) look.tint = "violet";
  const n = Number(look.size);
  look.size = Math.min(Q_SIZE_MAX, Math.max(Q_SIZE_MIN, Number.isFinite(n) && n > 0 ? n : Q_SIZE_DEFAULT));
  const w = Number(look.width);
  look.width = Math.min(Q_WIDTH_MAX, Math.max(Q_WIDTH_MIN, Number.isFinite(w) && w > 0 ? w : 0));
  look.compact = Boolean(look.compact);
  look.typed = Boolean(look.typed);
  qLookState = look;
  const root = document.documentElement;
  for (const tint of Q_TINTS) root.classList.toggle(`q-tint-${tint}`, tint === look.tint);
  root.classList.toggle("q-compact", look.compact);
  // Purely for the Settings sample, which has its typed row in its markup; a live card omits the row.
  root.classList.toggle("q-no-typed", !look.typed);
  root.style.setProperty("--q-size", `${look.size}px`);
  // 0 is not a width: it means "take the console's box", so no cap and no centring.
  root.classList.toggle("q-width-set", look.width > 0);
  if (look.width > 0) root.style.setProperty("--q-width", `${look.width}px`);
  else root.style.removeProperty("--q-width");
  paintQLook(look);
  if (save) {
    try {
      localStorage.setItem(Q_LOOK_KEY, JSON.stringify(look));
    } catch {
      /* private mode: the look still applies for this page */
    }
  }
  return look;
}

// The answer was accepted: clear every copy NOW rather than waiting for the next snapshot. The job records
// are updated first, so any repaint from any host agrees with the cards, then each affected thread is drawn
// again. The board card is `renderConversation`; the assistant's floating chat is its own renderer, and
// calling both is what makes two surfaces clear together - `renderConversation` only reaches the board.
function applyQuestionAnswered(turnId, requestId, answer) {
  const rid = String(requestId || "").trim();
  const threads = new Set();
  for (const j of state.jobs.values()) {
    const q = j.question;
    const same = rid ? q && String(q.requestId || "") === rid : j.id === turnId;
    if (!same) continue;
    j.questionDone = { answer: String(answer ?? ""), at: new Date().toISOString(), here: true };
    j.question = null;
    threads.add(j.thread || j.id);
  }
  if (!threads.size && turnId) threads.add(turnId);
  // The clarify store's card lists are the other surface that draws this card. Dropping it there in the same call
  // is what stops a store-drawn card surviving an answer that the job record has already taken.
  if (typeof clarifyCardsAnswered === "function") clarifyCardsAnswered(rid);
  for (const thread of threads) {
    renderConversation(thread);
    if (assistantSessionFor(thread) && typeof window.__assistantRenderChat === "function") window.__assistantRenderChat(thread);
  }
}

// THE WAIT IS OVER AND NOTHING WAS SENT: the gateway answered the press with `approval_not_pending`, so the card has
// to stop being answerable in the same paint, not at the next snapshot. The job records are closed HERE (the same
// shape lib/jobs.js `closeQuestion` writes) and every surface is redrawn, so the box becomes the closed trace with the
// question, its choices and the reason instead of staying a live card with a red protocol word under it.
function applyQuestionClosed(turnId, requestId, why = "timed out") {
  const rid = String(requestId || "").trim();
  const threads = new Set();
  for (const j of state.jobs.values()) {
    const q = j.question;
    const same = rid ? q && String(q.requestId || "") === rid : j.id === turnId;
    if (!same) continue;
    j.questionDone = {
      ...(j.questionDone || {}),
      key: q.key || null,
      requestId: q.requestId || rid || null,
      jobId: String(j.id || "") || null,
      thread: j.thread || null,
      answer: "",
      closed: true,
      why: String(why || "timed out"),
      at: new Date().toISOString(),
      question: String(q.question || ""),
      questionChars: Math.max(0, Number(q.questionChars) || String(q.question || "").length),
      questionCut: Math.max(0, Number(q.questionCut) || 0),
      choices: (Array.isArray(q.choices) ? q.choices : []).map(String),
      askedAt: q.at || null,
    };
    j.question = null;
    threads.add(j.thread || j.id);
  }
  if (!threads.size && turnId) threads.add(turnId);
  if (typeof clarifyCardsAnswered === "function") clarifyCardsAnswered(rid);
  for (const thread of threads) {
    renderConversation(thread);
    if (assistantSessionFor(thread) && typeof window.__assistantRenderChat === "function") window.__assistantRenderChat(thread);
  }
}

function applyPreviousTurnPlan(plan) {
  for (const op of plan) {
    // `undefined` is the plan's own "leave that flag alone": "leave as is" is one of the answers, so a mode must be
    // able to say nothing about a turn rather than writing a flag that would re-open one the reader folded.
    if (op.open === true) wtTurnFold.setOpen(state, op.id, true);
    else if (op.open === false) wtTurnFold.setOpen(state, op.id, false);
  }
}

function applyPrevTurnMode(mode) {
  const value = PREV_TURN_MODES.includes(mode) ? mode : "minimize";
  const sel = $("prev-turn-mode");
  if (sel) sel.value = value;
  try {
    localStorage.setItem(PREV_TURN_KEY, value);
  } catch {
    /* private mode: the choice just will not persist */
  }
}

function applyApprovalsFold(dock = $("approvals")) {
  if (!dock) return;
  const folded = approvalsFolded();
  dock.classList.toggle("is-folded", folded);
  const btn = $("btn-dock-approvals");
  if (btn) btn.textContent = folded ? "\u25b8" : "\u25be";
}

function applyRemoteWrites(rw) {
  state.rwPolicy = (rw && rw.policy) || state.rwPolicy;
  state.rwPending.clear();
  for (const r of (rw && rw.pending) || []) {
    // A snapshot built before the answer can arrive after it: a request this page has already answered is not a
    // card again, and the receipt in `rwDecided` is the proof it was answered (the 90 s receipt outlives the race).
    if (!r || !r.id || state.rwDecided.has(String(r.id))) continue;
    state.rwPending.set(r.id, r);
  }
  // Reviews ride the snapshot too (the panel keeps them for its own window), so a reload inside the receipt's 90 s
  // comes back to the record of a write nobody was asked about instead of losing it.
  state.rwReviews.clear();
  for (const r of (rw && rw.reviews) || []) if (r && r.id) state.rwReviews.set(r.id, r);
  renderApprovals();
}

// After a spawn the reader wants to be typing, not hunting: put that agent's card in view and its
// reply box under the cursor. Both have to survive the repaint that follows a spawn (the first job
// event rebuilds the card), so the target is remembered and re-applied after every render until it
// takes — or until the reader starts typing somewhere else, which is never interrupted.
function applyPendingFocus() {
  const pending = state.pendingFocus;
  if (!pending) return;
  if (Date.now() > pending.until) {
    state.pendingFocus = null;
    return;
  }
  // No "is something else focused" guard on purpose: right after a spawn the caret is still in the
  // New-agent box, which is exactly the state we are replacing. The reader taking over is signalled by
  // a click outside the card, a keypress or a wheel scroll, and each clears the target on its own.
  focusReplyBox(pending.thread);
  // The jump needs the same treatment as the caret: a smooth scroll is cancelled when the card is
  // rebuilt mid-animation, and that is why the page only sometimes followed the new agent. Keep the
  // card in view for a few seconds, and only until the reader takes over.
  if (!pending.placed && Date.now() < (pending.scrollUntil || 0)) {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(pending.thread)}"]`);
    if (card) {
      const r = card.getBoundingClientRect();
      const outOfView = r.top < 48 || r.bottom > window.innerHeight - 48;
      pending.placed = true; // once is a welcome; repeating it is the page fighting the reader
      if (outOfView) {
        programmaticScroll();
        card.scrollIntoView({ block: "center", behavior: "auto" });
      }
    }
  }
}

// The ranked order for the rows a caller is about to draw or move. Age-hidden rows are ranked too, so a row that
// comes back takes its slot rather than appearing at the bottom.
function applyRowRank(rows) {
  if (!rows.length) return rows;
  const project = rows[0].project;
  const byKey = new Map(rows.map((r) => [keyOf(r.project, r.path), r]));
  const all = [...state.rows.values()].filter((r) => r.project === project).map((r) => keyOf(r.project, r.path));
  const order = orderedByRank(`rows:${project}`, all, rowRankCtx(Date.now()));
  return order.map((k) => byKey.get(k)).filter(Boolean);
}

// Paint a project box in the hue it was given (or take the colour away). The section is rebuilt on every
// render, and projectSection() carries the class and the variable, so this only has to touch what is on
// screen right now.
function applyProjectHue(name) {
  const hue = state.projectHues.get(name);
  const sec = document.querySelector(`section.project[data-project="${CSS.escape(name)}"]`);
  if (sec) {
    sec.classList.toggle("has-hue", hue != null);
    if (hue != null) sec.style.setProperty("--proj-hue", String(hue));
    else sec.style.removeProperty("--proj-hue");
  }
  const head = sec?.querySelector(".project-head[data-toggle-project]");
  if (head) head.title = headTitle(name);
  updateColorsRow();
}

// CSS owns the animation, so the durations are handed over as variables; the class-removal timeouts below
// use the same numbers, so a flash cannot keep a class after it has finished fading.
function applyFlashTime() {
  const root = document.documentElement;
  root.style.setProperty("--flash-row", `${flashRowMs()}ms`);
  root.style.setProperty("--flash-project", `${flashProjectMs()}ms`);
  root.style.setProperty("--flash-ring", `${flashRingMs()}ms`);
}

function applyColumnWidths(table, widths) {
  headerCells(table).forEach((th, p) => {
    th.style.width = `${Math.max(24, Math.round(widths[p]))}px`;
  });
}

// Writes the mode onto the page: the class the CSS uses for the card's own horizontal scroller, and the table's
// min-width, which is the sum of the column floors while the card is narrower than them. Both are cleared when the
// floors fit again, so a reader who hides a column (or widens the window, or closes the assistant rail) gets the
// fitting chart back without a reload and without a stale floor keeping a scrollbar under a card that no longer
// needs one.
function applyFitMode(table, fit) {
  if (!fit.wrap) return;
  const scroll = fit.scroll === true;
  fit.wrap.classList.toggle("is-scroll", scroll);
  if (scroll) table.style.minWidth = `${fit.total}px`;
  else if (table.style.minWidth) table.style.minWidth = "";
  if (fit.wrap.style.getPropertyValue("--wt-visible")) fit.wrap.style.removeProperty("--wt-visible");
}

function applyStabilize(on) {
  const box = $("stabilize-reorder");
  if (box) box.checked = on;
  try {
    localStorage.setItem(STABILIZE_KEY, on ? "1" : "0");
  } catch {
    /* private mode: the choice just will not persist */
  }
  // Turned on, the current order is the order worth keeping: take it before the next paint re-sorts anything.
  rememberAgentOrders();
  renderAll();
  scheduleRenderJobs();
}

// The job half of a snapshot: the records the server still lists, and the console buffers that go with them.
//
// The whole store was replaced on every poll and `state.jobLines` was only ever ADDED to, so a turn the panel had
// forgotten kept its buffer for the life of the tab. Measured on a real page (docs/console-memory-growth.md): after
// the reader's own "Clear finished" emptied the board, all 19 buffers and all 752 lines stayed; the same held when
// the panel was swapped for a fresh one with an empty store. A turn the server no longer lists has no record, no
// card and no frames coming, so its buffer is released here.
//
// A turn that WAS live before this snapshot is kept even when the list has not caught up with it: a record that has
// not arrived yet is not the same fact as a record that is gone, and dropping a running turn's buffer would empty a
// console the run is still writing into. The next snapshot settles it.
function applyJobSnapshot(jobs) {
  const prev = new Map(state.jobs);
  state.jobs.clear();
  const listed = new Set();
  for (const j of jobs) {
    listed.add(j.id);
    state.jobs.set(j.id, j);
  }
  for (const id of [...state.jobLines.keys()]) {
    if (listed.has(id)) continue;
    if (turnLive(prev.get(id))) continue;
    state.jobLines.delete(id);
  }
}

// EVERY PANE a snapshot carries except the project rows: the tree list, settings, the two folders, hosts, the spawn
// transport, the job cards, approvals, remote writes and the assistant. Extracted so the full frame and the delta
// frame cannot drift apart - both hand their own `data` to this one body, and a key a delta did not carry is simply
// not applied, because every block below is `if (data.x)`.
function applySnapshotPanes(data) {
  // The tree list's own state FIRST: the rows below are the ones it describes, and the page's row rule
  // (isHomelessConv) and order hold both read it. It is the same object /api/state answers with.
  if (data.treeList) applyTreeList(data.treeList);
  state.settings = data.settings || state.settings;
  // THE FRAME SPEAKS FOR THE SETTINGS (queue row 1353). The boot starts its own GET /api/config beside the stream
  // rather than in front of it, so that answer can land after this frame has painted; a page holding a frame's
  // settings must not then be handed an older read of them, and a save another tab made in between reached here
  // through the stream. public/app.js applyBootConfig reads this flag and applies only the per-folder existence.
  if (data.settings) state.settingsFromFrame = true;
  // THE PANEL'S FOUR LOOKS come from the server's record now (config.json `looks`), and this is the one place a
  // snapshot reaches them: the project theme colours, the console's size and weight and its row spacing. It paints
  // through the same appliers the gestures use, is a no-op when the record has not moved, and posts this browser's
  // cache ONCE when the server answers with no record at all - the reader's colours surviving the upgrade
  // (public/core/looks.js states the contract). Before the sections are built below, so the first paint carries them.
  if (typeof wtLooks === "object" && wtLooks) wtLooks.applySettings(state.settings);
  // The General tab draws from these numbers, and the pane's frame is one of them (`dockMode`). A snapshot is how a
  // value this page migrated at boot, or another tab saved, reaches that row and the frame — the settings EVENT is
  // not always heard: the migration's own save can land before this tab's stream is open. Both hooks are cheap and
  // idempotent (the painter writes only what changed, `applyFrame` returns early when the mode has not moved).
  if (typeof paintGeneralSettings === "function") paintGeneralSettings(state.settings);
  // The header's sentence and the General tab's two cadences, from the same record (queue row 1353): on a first
  // load the frame is what paints them now, because the boot connects before it waits for /api/config. Both painters
  // read `state.settings` and write only what moved, so a frame that changed none of it costs one comparison.
  if (typeof paintConfigLine === "function") paintConfigLine();
  if (typeof paintScanCadence === "function") paintScanCadence();
  if (typeof window.__assistantFrame === "function") window.__assistantFrame();
  // The push controls ride every snapshot, and a project's repository is only known once discovery has probed its
  // remote URL. The cards and the Settings sections are repainted here so that fact arrives where it is drawn,
  // without waiting for a full board render.
  paintPushPermissions();
  syncPushControls();
  // The task card's price limit (queue row 1322) rides every snapshot for the same reason the push controls do: the box
  // and the sentence under it are drawn from `state.settings`, and a tab that opened before the reader moved the limit
  // has to show the number the cards are coloured against. It is not painted from app.js's boot block because
  // public/app.js is a LANE this row shares, and this hook reaches the same first paint (`applySnapshotPanes`).
  paintTaskPriceLimitSetting();
  // The reasoning rows' own side margin (queue row 1308) rides the same payload and takes the same hook: the CSS
  // variable is written here, so a tab that opened before the reader moved the number draws the same inset, and a
  // hand-edited config.json reaches the page on the first snapshot after a reload.
  applyConThoughtSide();
  paintConThoughtSideSetting();
  // The reasoning block's own width (queue row 1475) rides the same payload for the same reason: the CSS variable is
  // written here, so a tab opened before the reader moved the number draws the same column, and a hand-edited
  // config.json reaches the page on the first snapshot after a reload.
  applyConThoughtMeasure();
  paintConThoughtMeasureSetting();
  // The folders list is drawn from `settings`, which every snapshot carries: repaint only when the list actually
  // moved (a settings write in another tab, a hand-edited config), so a board ticking every few seconds does not
  // rebuild the rows — or stat the folders — for nothing.
  {
    const rootsSig = `${(state.settings?.scanRootsConfigured || []).join("|")}#${state.settings?.scanRootsFallback === true}`;
    if (rootsSig !== state.scanRootsSig) {
      state.scanRootsSig = rootsSig;
      void refreshScanRootsAnswer();
    }
  }
  // The panel's own two folders and their sizes. A snapshot is the only thing that carries them, so the Settings
  // row repaints from here as well as from its own presses — the clean's answer, a boot that migrated, a job event.
  if (data.paths) {
    state.paths = data.paths;
    paintPaths();
  }
  if (data.hosts) state.hosts = data.hosts;
  // The panel's own stats, and the events-per-second series riding them (queue row 1227): the header's number and
  // sparkline are painted from HERE, so a series the panel recorded before this tab opened is drawn on its first
  // paint. A delta frame carries no stats, and the guard keeps the last series it had.
  if (data.stats) state.stats = { ...(state.stats || {}), ...data.stats };
  // THE PROVIDER'S PACE, SERVED BESIDE THE JOBS (lib/turn-latency.js poolTurnLatency, queue row 1286): median and p95
  // of the live runs' completed turn gaps, with the count of turns behind them. The header prints THIS and computes
  // nothing of its own, so the figure on the bar is the one the panel measured over the cards it served.
  if (data.turnLatencyPool) state.turnLatencyPool = data.turnLatencyPool;
  if (Array.isArray(data.scanRoots)) state.scanRoots = data.scanRoots;
  if (data.spawn) {
    state.spawn = data.spawn;
    const t = data.spawn.transport || {};
    const caps = t.capabilities || {};
    const reasoning = $("job-reasoning");
    if (reasoning) {
      reasoning.disabled = !t.reachable || caps.modelOptions !== true;
      reasoning.title = reasoning.disabled
        ? "Per-agent reasoning is unavailable: the gateway must advertise model_options and the panel must support it. Restart the panel after updating it."
        : "Per-agent reasoning effort; replies keep this choice. Default uses Hermes settings. Models may map unsupported levels to their nearest supported level.";
    }
    $("chip-key").textContent = t.reachable ? `api: up${caps.steer ? " · steer" : ""}` : "api: down";
    $("chip-key").title = t.error || `${t.url || ""}${caps.version ? ` · hermes ${caps.version}` : ""}`;
    $("chip-bin").textContent = String(t.url || "").replace(/^https?:\/\//, "") || "no gateway";
    $("chip-bin").title = caps.runCwd
      ? "the gateway advertises per-run cwd — measured 2026-10-27: it is accepted, and a run's tools still start in the gateway's directory, so the prompt carries the path too"
      : "the gateway ignores per-run cwd (hermes-runs-api-knobs.diff not applied) — agents run in the gateway's directory";
    syncProjectPicker(data.spawn.projects || []);
  }
  if (data.skipped) {
    $("skipped-note").textContent = data.skipped.length
      ? `skipped under scanRoots (not git repos): ${data.skipped.map((s) => String(s.dir).split(/[\\/]/).pop()).join(", ")}`
      : "";
  }
  if (data.jobs) {
    applyJobSnapshot(data.jobs);
    renderJobs();
    invalidatePanelMap();
  }
  if (Array.isArray(data.approvals)) {
    state.approvals.clear();
    for (const r of data.approvals) {
      // The same stale-snapshot race as the panel's own cards: an answered approval is not drawn again.
      if (!r || !r.id || state.rwDecided.has(String(r.id))) continue;
      state.approvals.set(r.id, r);
    }
    // Instrumented on purpose (0.91.0): `/api/approvals` is the approval-transport plugin's own long-poll feed,
    // while this is what the page's snapshot carried. When the two disagree — the plugin feed empty while a
    // worker is genuinely parked — this line and `state.approvalsSeen` say which feed the reader's card came from.
    const count = state.approvals.size;
    if (count !== state.approvalsSeen.count) {
      state.approvalsSeen = { at: Date.now(), count, ids: [...state.approvals.keys()] };
      console.info(`panel: approvals from /api/state: ${count} pending${count ? ` (${state.approvalsSeen.ids.join(", ")})` : ""}`);
    }
    renderApprovals();
  }
  // The panel's own permission requests travel with the snapshot like the CLI-transport approvals: a reload comes
  // back to the same open question (a push still parked on an answer) rather than losing it.
  if (data.remoteWrites) applyRemoteWrites(data.remoteWrites);
  // The assistant's scratchpad, alerts and thread id travel with the snapshot (assistant.js owns the panel).
  if (data.assistant && typeof applyAssistant === "function") applyAssistant(data.assistant);
  // The reset control's select is drawn from that same roster, so a snapshot is when a newly created assistant
  // becomes a choice here. It keeps the reader's current pick; with one assistant the select stays hidden.
  if (typeof paintResetRow === "function") paintResetRow();
}

// THE SEQUENCE ON A FRAME (queue row 1343). The panel numbers every frame it serves, and this page remembers the
// number of the state it is holding so the poll can ask for the difference instead of the whole board. A frame
// without a number (a boot paint from the last process, a board frame, a build before this one) leaves the last number
// alone: the poll then asks from a state this page really holds, and the server answers the full frame if it cannot
// name it any more.
function noteStateSeq(data) {
  if (!data || !Number.isFinite(data.seq)) return;
  state.stateSeq = data.seq;
}

// Ask the next read for the whole frame by name. The reader's escape hatch, and the page's own after a delta it could
// not apply: with no sequence the poll is answered with the frame instead of a difference measured from a state this
// page may no longer be drawing (routes/state.js reads ?shape=full).
function forgetStateSeq() {
  state.stateSeq = null;
}

// THE FULL FRAME: a first load, a reconnect, or /api/state's anti-entropy answer. The project list is authoritative
// about which projects and rows exist, so anything not in it is gone (this is what a delta must never do).
function applySnapshot(data) {
  noteStateSeq(data);
  // The stream's push after a first load is a delta (see applySnapshotDelta below): route it before any of the full
  // frame's authority rules can run, because a delta's project list is partial by design.
  if (data && data.delta) return applySnapshotDelta(data);
  // Captured before anything is mutated: if the set of projects is the same afterwards, the
  // sections on screen are still valid and a full re-render would be pure cost.
  const beforeSig = [...state.projects.keys()].sort().join("|");
  applySnapshotPanes(data);
  // A snapshot refreshes what it carries; it does not retract rows. Only an explicit "drop"
  // event retires a worktree, so a snapshot arriving mid-scan can never blank the table.
  const incomingProjects = data.projects || [];
  // ...and a snapshot that knows of NO projects is not evidence that there are none: it is what the
  // server reports while its first discovery sweep is still running (a restart, or a sweep that
  // failed). Keeping the board and saying so beats flashing "No git repos found under scanRoots".
  if (!incomingProjects.length && state.projects.size) {
    $("health").className = "dot warn";
    return;
  }
  const seen = new Set();
  for (const p of incomingProjects) {
    seen.add(p.name);
    state.projects.set(p.name, p);
    // A project's own activityAt seeds its window once, so the folder order is smoothed from the first paint.
    seedProjectRank(p);
    const wts = Array.isArray(p.worktrees) ? p.worktrees : [];
    if (wts.length) {
      for (const [k, r] of [...state.rows]) if (r.project === p.name) state.rows.delete(k);
      for (const w of wts) {
        const row = { ...w, project: p.name };
        state.rows.set(keyOf(p.name, w.path), row);
        noteScan(row);
        // Seed the ranking windows from the life the row already carries, so the first paint is smoothed.
        seedRankWindows(row);
      }
    }
    // The project's turnover branches that no worktree stands on are chart rows of their own, so their children have
    // a container to hang under. AFTER the snapshot's rows (a real row on the branch wins) and for every project, so
    // one with no worktrees at all still draws its containers.
    if (typeof applyTurnoverRows === "function") applyTurnoverRows(p.name);
  }
  // A snapshot is authoritative about WHICH projects exist: the server drops a project when it
  // disappears from the roots (or was only ever a config fallback before discovery ran), and the
  // client must drop it too instead of keeping a section nothing will ever repaint.
  for (const name of [...state.projects.keys()]) if (!seen.has(name)) state.projects.delete(name);
  for (const [k, r] of [...state.rows]) {
    if (!seen.has(r.project)) {
      state.rows.delete(k);
      state.rowEls.delete(k);
      state.detailEls.delete(k);
    }
  }
  const afterSig = [...state.projects.keys()].sort().join("|");
  if (beforeSig !== afterSig || !document.querySelector("section.project[data-project]")) {
    // The set of projects changed: sections have to be built (or removed) wholesale.
    renderAll();
  } else {
    // Same projects: repaint what THIS FRAME moved, and only that (queue row 1352, plan item 2). A frame changes about
    // 1.3 percent of the board, and this loop used to rebuild every project's chip strip and every open project's
    // tbody for it: 180 to 213 ms on a closed board that replaced zero nodes, 5,400 ms with every project open.
    // `paintProjectFromFrame` compares the project's own fields, its fold, the review and focus modes, the drawn row
    // order and each drawn row's print (public/board/row-order.js `projectFrameSig`), and repaints only when one of
    // those moved. A project it cannot vouch for takes the old path, so a missing section costs a repaint, never a stale
    // row. The four carries stay where they were: a project that is repainted is repainted by the same
    // renderProjectRows, which captures and restores the anchor, the caret, the console scroll and the fold itself.
    for (const p of state.projects.values()) {
      if (typeof paintProjectFromFrame === "function") paintProjectFromFrame(p.name, p);
      else {
        refreshChips(p.name);
        renderProjectRows(p.name); // no-ops for a collapsed project
      }
    }
  }
  reorderProjects();
  // THE REVIEW LANE's header count, and - while its filter is on - the narrowed table itself. A delivery lands when a
  // run settles and a row can be reviewed in another tab, so both facts have to reach this page without a press.
  if (typeof paintReviewChip === "function") {
    if (typeof reviewModeOn === "function" && reviewModeOn()) paintReviewTable();
    else paintReviewChip();
  }
  $("health").className = "dot ok";
  // A healthy snapshot clears a green confirmation (it was about one gesture, and the board is fine) but never a
  // red one: a failure is the reader's to dismiss with its ✕, and a poll every few seconds would wipe it before it
  // could be read.
  const b = $("banner");
  if (b && b.classList.contains("ok")) hideBanner();
}

// THE DELTA's job pane: the cards that moved, merged the way a `job` frame merges one (`updateJob`), never the
// wholesale replacement applyJobSnapshot does - a delta's list is partial by design, and reading it as "these are
// all the jobs there are" would empty every other card on the board.
//
// The merge runs in BATCH mode (public/render-jobs.js jobsBatch/flushJobBatch): a boot's or a reconnect's delta
// carries the whole job list at once, and the per-card path repaints the page once per card - renderConversation
// falls back to a full list rebuild for every card whose row is collapsed, and repaintAgentState sweeps every row
// and project. Measured on the seeded sandbox (2026-11-27): worst cold-load long task 15.7s, 13.4s of it
// querySelector self time inside those passes. In batch mode each card is still merged and an on-page card still
// repainted in place; only the global repaints (the one list rebuild, the owner rows, the landings) are deferred to
// the single flush below, which runs AFTER repaintAgentState() so the rows and chips it paints are the final ones.
function applyJobDelta(jobs, dropped) {
  for (const job of jobs) if (job && job.id) updateJob(job, { batch: true });
  for (const id of dropped) {
    const prev = state.jobs.get(id);
    state.jobs.delete(id);
    // A turn that was live when the record left is kept: a record that has not arrived yet is not the same fact as
    // one that is gone (the same rule applyJobSnapshot applies).
    if (prev && turnLive(prev)) continue;
    state.jobLines.delete(id);
  }
  if (dropped.length) scheduleRenderJobs();
  repaintAgentState();
  flushJobBatch();
  invalidatePanelMap();
}

// THE DELTA FRAME. The stream's push after a first load is not a snapshot: it is the panes that moved, the rows that
// moved and the rows/projects that left (lib/snapshot-delta.js, server.js broadcastSnapshot). It is applied here
// through the SAME pane body the full frame uses and the SAME per-row painter a `row` frame uses (`queueRow` ->
// placeRow), so a todo edit patches one row instead of clearing and rebuilding 185 sections - which is what the
// board did on every write, and what made the 4.29 MB pushes cost a re-render on top of the parse.
//
// It must never behave like a full frame: no project is authoritative, no row is dropped for being absent, and an
// empty project list is not "there are no projects" (that is the boot's first discovery, and a delta has nothing to
// say about it). A project this page has never seen arrives with `added: true` and its rows, and the answer is a
// structural rebuild; everything else lands in place.
function applySnapshotDelta(data) {
  noteStateSeq(data);
  const beforeSig = [...state.projects.keys()].sort().join("|");
  // The job pane travels as the cards that moved (lib/snapshot-delta.js), so it is merged through the same
  // `updateJob` a `job` frame uses - never through applyJobSnapshot, which reads its list as "every card there is".
  const panes = { ...data };
  if (Array.isArray(data.jobs)) {
    applyJobDelta(data.jobs, data.droppedJobs || []);
    delete panes.jobs;
  }
  delete panes.droppedJobs;
  applySnapshotPanes(panes);
  let structure = false;
  const touched = new Set();
  for (const entry of data.projects || []) {
    if (!entry || !entry.name) continue;
    const fields = { ...entry };
    delete fields.added;
    const cur = state.projects.get(entry.name);
    if (cur) state.projects.set(entry.name, { ...cur, ...fields });
    else {
      state.projects.set(entry.name, { ...fields, worktrees: [] });
      structure = true;
    }
    touched.add(entry.name);
  }
  for (const entry of data.rows || []) {
    if (!entry || !entry.project || !entry.row) continue;
    // A row for a project this page was never told about would draw into no section. The next full read carries it,
    // and the sequence is forgotten so that read is the FRAME rather than another difference measured from a state
    // this page is not drawing (queue row 1343).
    if (!state.projects.has(entry.project)) {
      forgetStateSeq();
      continue;
    }
    queueRow(entry.project, { ...entry.row, project: entry.project }, { flash: false });
    touched.add(entry.project);
  }
  for (const entry of data.droppedRows || []) {
    if (entry && entry.project && entry.path) removeRow(entry.project, entry.path);
  }
  for (const name of data.droppedProjects || []) {
    if (!state.projects.has(name)) continue;
    state.projects.delete(name);
    for (const [k, r] of [...state.rows]) {
      if (r.project !== name) continue;
      state.rows.delete(k);
      state.rowEls.delete(k);
      state.detailEls.delete(k);
    }
    structure = true;
  }
  const afterSig = [...state.projects.keys()].sort().join("|");
  if (structure || beforeSig !== afterSig) renderAll();
  else {
    for (const name of touched) refreshChips(name);
    reorderProjects();
  }
  if (typeof paintReviewChip === "function") {
    if (typeof reviewModeOn === "function" && reviewModeOn()) paintReviewTable();
    else paintReviewChip();
  }
  $("health").className = "dot ok";
}

function applyZoom(pct, { save = true } = {}) {
  const n = Number(pct);
  const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number.isFinite(n) ? Math.round(n / 10) * 10 : 100));
  state.zoom = z;
  // `zoom` scales layout, not just paint, so the sticky header and the table stay coherent.
  document.documentElement.style.zoom = z === 100 ? "" : String(z / 100);
  const label = $("zoom-pct");
  if (label) label.textContent = `${z}%`;
  // The zoom is a layout scale, so it changes how much room the columns have without a resize event to say so:
  // without this the chart kept a split measured for the previous scale (and, on a phone, the wrong idea of
  // whether it should be scrolling sideways).
  fitAllColumns();
  // The banner's three sides are measured client lengths written back as layout lengths, so a zoom moves them too.
  placeBanner();
  if (save) {
    try {
      localStorage.setItem(ZOOM_KEY, String(z));
    } catch {
      /* private mode: the zoom just will not persist */
    }
  }
}

function applyFont(kind, id, { save = true } = {}) {
  const set = FONT_SETS[kind] || FONT_SETS.ui;
  const font = set.list.find((f) => f.id === id) || set.list[0];
  document.documentElement.style.setProperty(set.varName, withEmojiFallback(font.stack));
  const sel = $(set.select);
  if (sel && sel.value !== font.id) sel.value = font.id;
  const preview = $(set.preview);
  if (preview) preview.style.fontFamily = font.stack;
  if (save) {
    try {
      localStorage.setItem(set.key, font.id);
    } catch {
      /* private mode: the choice just will not persist */
    }
  }
}

function applyTermStyle({ save = false, size = null, weight = null } = {}) {
  const n = size === null ? termSize() : Number(size) || 11.5;
  const w = weight === null ? termWeight() : String(weight);
  document.documentElement.style.setProperty("--term-size", `${n}px`);
  document.documentElement.style.setProperty("--term-weight", w);
  const sizeSel = $("term-size-select");
  if (sizeSel && sizeSel.value !== String(n)) sizeSel.value = String(n);
  const weightSel = $("term-weight-select");
  if (weightSel && weightSel.value !== w) weightSel.value = w;
  // The preview must show what it describes, or it is just decoration.
  const preview = $("term-preview");
  if (preview) {
    preview.style.fontSize = `${n}px`;
    preview.style.fontWeight = w;
  }
  // The row-spacing row states its multiplier in PIXELS of this console, so a size change rewrites that readout.
  if (typeof paintConRowSpace === "function") paintConRowSpace();
  if (save) {
    try {
      localStorage.setItem("wtgui.termSize", String(n));
      localStorage.setItem("wtgui.termWeight", w);
    } catch {
      /* private mode: the choice just will not persist */
    }
    // The two keys above are this browser's fast first frame; the record in config.json is the panel's, and a comment
    // in public/core/looks.js says why (an origin is not a reader). The values are handed over rather than re-read,
    // because a browser that refused the storage write would still answer the OLD size to a reader.
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ termSize: n, termWeight: w });
  }
}

// `color` / `size` left out read the stored value; "" / 0 mean the default. Only a value this panel offers is applied
// or kept, so a hand-edited key cannot write nonsense into a stylesheet.
function applyTextStyle(kind, { save = false, color, size } = {}) {
  const set = TEXT_STYLES[kind];
  if (!set) return;
  const root = document.documentElement.style;
  const c = color === undefined ? textStyleColor(kind) : TEXT_COLOR_RE.test(String(color).toLowerCase()) ? String(color).toLowerCase() : "";
  if (c) root.setProperty(set.colorVar, c);
  else root.removeProperty(set.colorVar);
  const input = $(set.color);
  if (input && input.value !== (c || set.fallback)) input.value = c || set.fallback;
  const state = $(set.state);
  if (state) state.textContent = c || "default";
  let n = 0;
  if (set.sizeKey) {
    n = size === undefined ? textStyleSize(kind) : TERM_SIZES.includes(Number(size)) ? Number(size) : 0;
    if (n) root.setProperty(set.sizeVar, `${n}px`);
    else root.removeProperty(set.sizeVar);
    const sel = $(set.size);
    const want = n ? String(n) : "";
    if (sel && sel.value !== want) sel.value = want;
  }
  if (save) {
    try {
      if (c) localStorage.setItem(set.colorKey, c);
      else localStorage.removeItem(set.colorKey);
      if (set.sizeKey) {
        if (n) localStorage.setItem(set.sizeKey, String(n));
        else localStorage.removeItem(set.sizeKey);
      }
    } catch {
      /* private mode: the choice just will not persist */
    }
  }
}

const THEME_KEY = "wtgui.theme";
const THEME_IDS = Object.freeze([
  "slate",
  "nordic-frost",
  "espresso-amber",
  "catppuccin-mocha",
  "linear-oled",
  "paper-daylight",
]);

function normalizeThemeId(id) {
  const s = typeof id === "string" ? id : String(id ?? "");
  return THEME_IDS.includes(s) ? s : "slate";
}

function themeSetting() {
  try {
    return normalizeThemeId(localStorage.getItem(THEME_KEY));
  } catch {
    return "slate";
  }
}

function activeThemeId() {
  const docEl = document.documentElement;
  const raw = docEl && docEl.dataset ? docEl.dataset.theme : "";
  return normalizeThemeId(raw || "slate");
}

function applyTheme(id, { save = true } = {}) {
  const value = normalizeThemeId(id);
  const docEl = document.documentElement;
  if (docEl) {
    if (docEl.dataset) {
      if (value === "slate") delete docEl.dataset.theme;
      else docEl.dataset.theme = value;
    } else if (value === "slate" && typeof docEl.removeAttribute === "function") {
      docEl.removeAttribute("data-theme");
    } else if (typeof docEl.setAttribute === "function") {
      docEl.setAttribute("data-theme", value);
    }
  }
  const sel = $("theme");
  if (sel && sel.value !== value) sel.value = value;
  const swatches = document.querySelectorAll ? document.querySelectorAll("[data-theme-set]") : [];
  for (const btn of swatches) {
    const on = btn.dataset && btn.dataset.themeSet === value;
    if (btn.classList) btn.classList.toggle("is-active", on);
    if (typeof btn.setAttribute === "function") btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  const isSlate = value === "slate";
  const contrastInput = $("contrast");
  if (contrastInput) {
    contrastInput.disabled = !isSlate;
    contrastInput.title = isSlate ? "" : "Panel contrast applies to the Slate theme";
  }
  const contrastRow = $("contrast-row");
  if (contrastRow && contrastRow.classList) contrastRow.classList.toggle("is-theme-disabled", !isSlate);
  const contrastNote = $("theme-contrast-note");
  if (contrastNote) contrastNote.hidden = isSlate;
  const root = docEl && docEl.style;
  if (isSlate) {
    if (typeof contrastSetting === "function") applyContrast(contrastSetting(), { save: false });
  } else if (root && typeof root.removeProperty === "function" && typeof CONTRAST_MAX === "object" && CONTRAST_MAX) {
    for (const name of Object.keys(CONTRAST_MAX)) root.removeProperty(name);
    root.removeProperty("--path-ink");
  }
  if (save) {
    try {
      localStorage.setItem(THEME_KEY, value);
    } catch {
      /* private mode: the choice just will not persist */
    }
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ theme: value });
  }
  return value;
}

function applyContrast(pct, { save = true } = {}) {
  const p = Math.max(0, Math.min(100, Math.round(Number(pct)) || 0));
  const k = p / 100;
  const root = document.documentElement.style;
  if (activeThemeId() === "slate") {
    for (const [name, target] of Object.entries(CONTRAST_MAX)) root.setProperty(name, contrastColor(target, k));
    // The head path's ink is part of the same scale: it is lifted only where the raised surface it sits on needs it,
    // so the path reads at every stop instead of failing above a third of the slider.
    root.setProperty("--path-ink", contrastPathInk(k));
  }
  const input = $("contrast");
  if (input && Number(input.value) !== p) input.value = String(p);
  const label = $("contrast-pct");
  if (label) label.textContent = `${p}%`;
  if (save) {
    try {
      localStorage.setItem(CONTRAST_KEY, String(p));
    } catch {
      /* private mode: the choice just will not persist */
    }
  }
}

function applyAddBarBrightness(pct, { save = true } = {}) {
  const p = Math.max(0, Math.min(100, Math.round(Number(pct)) || 0));
  const root = document.documentElement.style;
  for (const [name, value] of Object.entries(addBarColors(p))) root.setProperty(name, value);
  const input = $("addbar-bright");
  if (input && Number(input.value) !== p) input.value = String(p);
  const label = $("addbar-pct");
  if (label) label.textContent = `${p}%`;
  if (save) {
    try {
      localStorage.setItem(ADDBAR_KEY, String(p));
    } catch {
      /* private mode: the choice just will not persist */
    }
    // The key above is this browser's fast first frame; the record in config.json is the panel's and every browser
    // draws it (public/core/looks.js). The reader's green used to live here alone, so a restart that reopened the
    // board on another origin (0.0.0.0, localhost, 127.0.0.1) painted the compiled 40% over it.
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ addBarBright: p });
  }
}

function applyAddBarTop(on, { save = true } = {}) {
  const top = Boolean(on);
  document.body.classList.toggle("addbar-top", top);
  const box = $("addbar-top");
  if (box && box.checked !== top) box.checked = top;
  if (save) {
    try {
      localStorage.setItem(ADDBAR_TOP_KEY, top ? "1" : "0");
    } catch {
      /* private mode: the choice just will not persist */
    }
    // The bar's place is a panel-wide Display value, not a browser's: it used to be the cache alone, so the restart
    // that opened the board on another origin put the bar back at the top (public/core/looks.js).
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ addBarTop: top });
  }
}

function applyGreyFlash(on) {
  document.body.classList.toggle("no-grey-flash", !on);
  const box = $("grey-flash");
  if (box && box.checked !== on) box.checked = on;
  try {
    localStorage.setItem("wtgui.greyFlash", on ? "1" : "0");
  } catch {
    /* private mode: the choice just will not persist */
  }
}

// The whole of a group's open state is these two writes: the attribute the caret and a screen reader read, and the
// body's own `hidden`. Nothing else is stored here, so the search can open a group for the duration of a query
// without touching what the reader chose.
function applySkillsFold(head, body, open) {
  if (head) {
    head.setAttribute("aria-expanded", String(open));
    if (head.dataset.skillsFoldLabel) head.title = skillsFoldTitle(open, head.dataset.skillsFoldLabel);
  }
  if (body) body.hidden = !open;
}

async function applyProviderProfile() {
  const chosen = selectedProfile();
  if (!chosen || !providerStateCache?.editable) return;
  const preview = $("provider-profile-preview");
  if (preview) {
    preview.textContent = `applying ${chosen.name}…`;
    preview.classList.remove("bad");
  }
  try {
    const r = await apiFetch("/api/settings/provider/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: chosen.id }),
    });
    const d = await r.json();
    providerStateCache = d;
    // The key box is emptied on the way through, whether or not the write landed: what it held belonged to
    // the pair just replaced, and a later Save with it still in the box would put that old key back.
    const key = $("provider-key");
    if (key) key.value = "";
    if (!r.ok) {
      paintProviderSetting(d.error || `HTTP ${r.status}`);
      paintProviderProfiles(d.error || `HTTP ${r.status}`);
      return;
    }
    paintProviderSetting();
    paintProviderProfiles();
    showBanner(d.note || `profile "${chosen.name}" applied`);
  } catch (e) {
    paintProviderSetting(e.message);
    paintProviderProfiles(e.message);
  }
}

// What the server answered about the list: what config.json says, whether the fallback is in force, which folder that
// is, what discovery walks, and per-row existence. Every one of those travels in the answer so the tab never has to
// guess a folder's state from a path it typed.
function applyScanRootsAnswer(d) {
  if (!d) return;
  if (Array.isArray(d.scanRootsConfigured)) {
    state.settings = {
      ...(state.settings || {}),
      scanRootsConfigured: d.scanRootsConfigured.map((p) => String(p || "")).filter(Boolean),
      scanRootsFallback: d.scanRootsFallback === true,
      scanRootsFallbackPath: d.scanRootsFallbackPath || state.settings?.scanRootsFallbackPath || "",
    };
  }
  if (Array.isArray(d.scanRoots)) state.scanRoots = d.scanRoots.map((p) => String(p || "")).filter(Boolean);
  if (Array.isArray(d.scanRootsDetail)) {
    state.scanRootsDetail = new Map(d.scanRootsDetail.map((x) => [String(x.path || "").toLowerCase(), { exists: Boolean(x.exists) }]));
  }
}

// Settings that arrive from the SERVER apply here, in one place: a snapshot carries them, and a `settings` event
// carries them after a change made anywhere else (another tab, or "Always allow" in the permission box).
function applySettings(settings) {
  if (!settings) return;
  // Which columns are drawn is the one setting here that changes the table's SHAPE: another tab (or a hand-edited
  // config the panel re-broadcasts) can hide a column, and a board that only repainted its cells would leave the old
  // header over rows that no longer match it.
  const colsBefore = (state.settings?.hiddenColumns || []).join(",");
  state.settings = { ...(state.settings || {}), ...settings };
  // A save made in another tab (or a hand-edited config the panel re-broadcasts) moves the panel's looks here too:
  // the same hook the snapshot uses, and the same signature guard, so a settings event that says nothing new costs
  // nothing (public/core/looks.js).
  if (typeof wtLooks === "object" && wtLooks) wtLooks.applySettings(state.settings);
  paintConfigLine();
  const scanMode = $("scan-mode");
  if (scanMode) scanMode.value = state.settings.scanMode === "visible" ? "visible" : "all";
  paintRemotePolicy();
  // The push controls ride the same snapshot and the same event, so a change made in another tab (or by the
  // permission box's Always allow) is what this page draws — both the Settings sections and every card's pair.
  paintPushPermissions();
  syncPushControls();
  paintChartColumns();
  paintScanRoots();
  paintCollapseAfterSetting();
  // The task card's price limit (queue row 1322) rides the same snapshot and the same event: a save in another tab, or a
  // hand-edited config the panel re-broadcasts, has to move this box and recolour every open card without a reload.
  paintTaskPriceLimitSetting();
  // The reasoning rows' own side margin (queue row 1308) rides the same event for the same reason: a save in another
  // tab, or a hand-edited config the panel re-broadcasts, has to move the drawn inset on this one without a reload.
  applyConThoughtSide();
  paintConThoughtSideSetting();
  // ...and so does the block's own width: a save in another tab has to move the drawn column on this one at once.
  applyConThoughtMeasure();
  paintConThoughtMeasureSetting();
  // The two live-tree caps ride the same snapshot: a save in another tab, or a hand-edited config the panel
  // re-broadcasts, must move the boxes on this one without a reload.
  paintTreeCapSettings();
  // The pane's frame is the panel's now, and a change made in another tab has to re-frame this one: the row on the
  // General tab is painted from these same numbers, and the painter lives in public/assistant.js.
  if (typeof paintGeneralSettings === "function") paintGeneralSettings(state.settings);
  if (typeof window.__assistantFrame === "function") window.__assistantFrame();
  if ((state.settings.hiddenColumns || []).join(",") !== colsBefore) renderAll();
}

// ---- the task card's price limit (queue row 1322) --------------------------------------------------------------
//
// The number a task card's total is coloured against. It is a PANEL setting, not a browser one: it lives in this
// panel's config.json (POST /api/settings/task-price-limit), so it survives a restart and applies to every browser, and
// the card reads it where the chip's band is decided (public/board/queue-row.js) rather than keeping a second copy of
// the figure. Ten dollars is the server's default (TASK_PRICE_LIMIT_USD_DEFAULT), which is what the card coloured
// against before this setting existed, so a panel nobody has touched draws exactly what it drew before.
//
// ZERO OR EMPTY IS NO LIMIT, and the row says so in words rather than only by an empty box: the preview under it names
// the neutral colour the chip will draw and says nothing is marked. That sentence is the reader's, so it is on the
// page; the box's title carries the rest.
const TASK_PRICE_LIMIT_MAX_UI = 100000;

function taskPriceLimitStored() {
  const raw = state.settings?.taskPriceLimitUsd;
  if (raw === null || raw === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(TASK_PRICE_LIMIT_MAX_UI, n) : 10;
}

function taskPriceLimitSentence(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) {
    return "no limit: every task's total is drawn NEUTRAL, and nothing is marked over or safe";
  }
  return `a task's total is green under ${fmtUsd(n / 2)}, amber from there to ${fmtUsd(n)}, red at or over it`;
}

function paintTaskPriceLimitSetting(note = "", bad = false) {
  const stored = taskPriceLimitStored();
  const input = $("task-price-limit");
  // A rejected save leaves what was typed in the box: snapping back to the stored number reads as "it saved that", when
  // the save is exactly what failed.
  if (input && !bad && document.activeElement !== input) input.value = stored > 0 ? String(stored) : "";
  const preview = $("task-price-limit-preview");
  if (!preview) return;
  // The box is only read while the reader is IN it: an unfocused box shows what is saved, and its own (possibly
  // half-typed) text is what the preview describes while they type. Reading it always would describe an empty box as
  // "no limit" on every snapshot, which is the state the reader cleared, not the one the panel is in.
  const focused = Boolean(input && document.activeElement === input);
  const typed = focused ? String(input.value).trim() : "";
  const live = Number(typed);
  const usd = !focused ? stored : typed === "" ? 0 : Number.isFinite(live) && live >= 0 ? Math.min(TASK_PRICE_LIMIT_MAX_UI, live) : stored;
  const bits = [
    taskPriceLimitSentence(usd),
    "set in config.json, so it applies to every browser and survives a restart",
  ];
  preview.textContent = bad
    ? `NOT SAVED - ${note}. config.json still says: ${taskPriceLimitSentence(stored)}.`
    : note
      ? `${note} - ${bits.join(" · ")}`
      : bits.join(" · ");
  preview.classList.toggle("bad", bad);
}

async function saveTaskPriceLimitSetting(value) {
  const raw = String(value ?? "").trim();
  // An EMPTY box is the reader clearing the limit, so it is sent as 0 rather than as nothing: the route stores the
  // decision, and the next boot reads no limit rather than the default.
  const want = raw === "" ? 0 : Number(raw);
  if (raw !== "" && (!Number.isFinite(want) || want < 0)) {
    paintTaskPriceLimitSetting(`${JSON.stringify(raw)} is not a number of dollars`, true);
    return;
  }
  const n = Math.min(TASK_PRICE_LIMIT_MAX_UI, want);
  const preview = $("task-price-limit-preview");
  if (preview) {
    preview.textContent = "saving…";
    preview.classList.remove("bad");
  }
  try {
    const r = await apiFetch(
      "/api/settings/task-price-limit",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usd: n }),
      },
      { timeoutMs: 10000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings.taskPriceLimitUsd = Number.isFinite(Number(d.usd)) ? Number(d.usd) : n;
    paintTaskPriceLimitSetting(taskPriceLimitSentence(state.settings.taskPriceLimitUsd));
    // THE CARD'S COLOUR IS DECIDED ON THE PAGE, so the pane is redrawn from the new number at once: a save that only
    // moved state would leave every open card wearing the band the old limit gave it until the next poll.
    if (typeof renderAssistantQueue === "function") renderAssistantQueue();
    showBanner(
      Number(state.settings.taskPriceLimitUsd) > 0
        ? `task price limit: ${fmtUsd(Number(state.settings.taskPriceLimitUsd))}`
        : "task price limit: none - a task card's total is drawn neutral",
    );
  } catch (err) {
    paintTaskPriceLimitSetting(String((err && err.message) || err), true);
  }
}

$("task-price-limit")?.addEventListener("change", (e) => void saveTaskPriceLimitSetting(e.target.value));

// ---- the reasoning rows' own side margin (queue rows 1308 and 1461) ----------------------------------------------
//
// The inset a thinking block keeps inside the console's box, counted from the console's BOX EDGE the way Console text
// side margin counts the rest of the text - which is what the Settings copy says and what the stylesheet computes
// (public/console.css). The number is a PANEL setting: it lives in this panel's config.json
// (POST /api/settings/con-thought-side), so it survives a restart and applies to every browser, and the stylesheet reads
// it as one CSS variable with today's console margin as the fallback, so nothing here draws a margin of its own.
//
// TEN MEANS "FOLLOW THE CONSOLE", AND IT IS ALSO THE FLOOR. Ten px is the default and exactly the inset the thoughts
// take today, so at ten this applier writes NO variable at all: the row keeps resolving to Console text side margin,
// which is what a reader who widened that margin expects of reasoning they never set apart. Ten is also the smallest
// number the setting takes (queue row 1461): the row's margin is this number MINUS the console's own margin, so any
// value under ten is a negative margin on a console at its default margin - the state that slid the reasoning out over
// the console's left padding. The route refuses it by name rather than storing a number the row cannot draw honestly,
// and a stored 0..9 from the wider range row 1308 shipped is migrated up to ten by the panel at boot (server.js
// loadConfig) and announced on its boot line, so this page is never handed one and nothing is reinterpreted silently.
const CON_THOUGHT_SIDE_DEFAULT = 10;
const CON_THOUGHT_SIDE_MIN = 10;
const CON_THOUGHT_SIDE_MAX = 60;
const CON_THOUGHT_SIDE_VAR = "--con-thought-side";

function conThoughtSideStored() {
  const raw = state.settings?.conThoughtSide;
  if (raw === null || raw === "" || raw === undefined) return CON_THOUGHT_SIDE_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return CON_THOUGHT_SIDE_DEFAULT;
  return Math.min(CON_THOUGHT_SIDE_MAX, Math.max(CON_THOUGHT_SIDE_MIN, Math.round(n)));
}

// The one writer of the variable. `removeProperty` for the default is the whole of "no change for anyone who never
// touches it": an absent property is what the row's own fallback chain reads as "the console's margin".
function applyConThoughtSide(px = conThoughtSideStored()) {
  const n = Number(px);
  const v = Number.isFinite(n) ? Math.min(CON_THOUGHT_SIDE_MAX, Math.max(CON_THOUGHT_SIDE_MIN, Math.round(n))) : CON_THOUGHT_SIDE_DEFAULT;
  const root = document.documentElement;
  if (v === CON_THOUGHT_SIDE_DEFAULT) root.style.removeProperty(CON_THOUGHT_SIDE_VAR);
  else root.style.setProperty(CON_THOUGHT_SIDE_VAR, `${v}px`);
  return v;
}

// The box shows the store, never what a half-typed keystroke left in it: a clamp lands on the save, not on a keystroke.
function paintConThoughtSideSetting() {
  const input = $("con-thought-side");
  if (!input || document.activeElement === input) return;
  const stored = String(conThoughtSideStored());
  if (String(input.value) !== stored) input.value = stored;
}

// A save REPAINTS from the number the route answers with rather than from what was typed, so the box and the drawn
// margin cannot disagree after a refusal.
async function saveConThoughtSide(value) {
  const raw = String(value ?? "").trim();
  const px = raw === "" ? CON_THOUGHT_SIDE_DEFAULT : Number(raw);
  if (!Number.isInteger(px) || px < CON_THOUGHT_SIDE_MIN || px > CON_THOUGHT_SIDE_MAX) {
    showBanner(
      `thought side margin: ${JSON.stringify(raw)} is not a whole number of px from ${CON_THOUGHT_SIDE_MIN} to ${CON_THOUGHT_SIDE_MAX}` +
        ` - under ${CON_THOUGHT_SIDE_MIN} the reasoning would leave the console's text column`,
    );
    applyConThoughtSide();
    paintConThoughtSideSetting();
    return;
  }
  try {
    const r = await apiFetch(
      "/api/settings/con-thought-side",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ px }),
      },
      { timeoutMs: 10000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings.conThoughtSide = Number.isFinite(Number(d.px)) ? Number(d.px) : px;
    applyConThoughtSide(state.settings.conThoughtSide);
    paintConThoughtSideSetting();
    showBanner(
      state.settings.conThoughtSide === CON_THOUGHT_SIDE_DEFAULT
        ? "thought side margin: default - the reasoning follows the console's text margin"
        : `thought side margin: ${state.settings.conThoughtSide}px, the reasoning rows only`,
    );
  } catch (err) {
    applyConThoughtSide();
    paintConThoughtSideSetting();
    showBanner(`thought side margin: ${String((err && err.message) || err)}`);
  }
}

// Back to the default THROUGH THE ROUTE, so the store says default rather than the page only looking as if it does.
function resetConThoughtSide() {
  return saveConThoughtSide(CON_THOUGHT_SIDE_DEFAULT);
}

$("con-thought-side")?.addEventListener("input", (e) => applyConThoughtSide(e.target.value));
$("con-thought-side")?.addEventListener("change", (e) => void saveConThoughtSide(e.target.value));
// THE CARD'S OWN "use defaults" PRESS RESETS THE REASONING TOO: this row stands among the card's margins, so the one
// press under them puts all of them back rather than all but one. The listener is added here rather than in app.js's
// own handler so nothing of the card's seven moves.
$("cmd-look-reset")?.addEventListener("click", () => void resetConThoughtSide());

// ---- the reasoning block's own WIDTH (queue row 1475) ------------------------------------------------------------
//
// The MEASURE of a thinking block: how many characters wide its reading column is. Rows 1461 and 1466 settled where
// that column sits - the row's clamped inset and the centring - but its width was a hard-coded 68ch in
// public/console.css, so "Thought side margin" could move the row and could never widen the column the reader was
// looking at. This is that width as a PANEL setting (POST /api/settings/con-thought-measure), kept in this panel's
// config.json beside the side margin, and drawn through one CSS variable (--con-thought-measure) that BOTH of the
// sheet's hard-coded uses read: the block's max-width and the row's 92px live-mark reservation, so a wider column
// reserves its own room instead of being drawn under the live mark.
//
// SIXTY-EIGHT IS THE DEFAULT AND IT WRITES NOTHING: 68ch is exactly the number the sheet hard-coded, so at 68 this
// applier REMOVES the property and the sheet's fallback draws the row every reader already has. A panel that never
// touches this row is byte-for-byte the console it drew before the setting existed. The range is 40..140: under 40
// the column stops reading as the measure row 1389 built, and past 140 it no longer fits any console the board
// draws, so the block fills the row and the dial would be lying about what it controls.
const CON_THOUGHT_MEASURE_DEFAULT = 68;
const CON_THOUGHT_MEASURE_MIN = 40;
const CON_THOUGHT_MEASURE_MAX = 140;
const CON_THOUGHT_MEASURE_VAR = "--con-thought-measure";

function conThoughtMeasureStored() {
  const raw = state.settings?.conThoughtMeasure;
  if (raw === null || raw === "" || raw === undefined) return CON_THOUGHT_MEASURE_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return CON_THOUGHT_MEASURE_DEFAULT;
  return Math.min(CON_THOUGHT_MEASURE_MAX, Math.max(CON_THOUGHT_MEASURE_MIN, Math.round(n)));
}

// The one writer of the variable. `removeProperty` at the default is the whole of "no change for anyone who never
// touches it": the sheet's fallback IS 68ch, so the absent property draws exactly the column it has always drawn.
function applyConThoughtMeasure(ch = conThoughtMeasureStored()) {
  const n = Number(ch);
  const v = Number.isFinite(n) ? Math.min(CON_THOUGHT_MEASURE_MAX, Math.max(CON_THOUGHT_MEASURE_MIN, Math.round(n))) : CON_THOUGHT_MEASURE_DEFAULT;
  const root = document.documentElement;
  if (v === CON_THOUGHT_MEASURE_DEFAULT) root.style.removeProperty(CON_THOUGHT_MEASURE_VAR);
  else root.style.setProperty(CON_THOUGHT_MEASURE_VAR, `${v}ch`);
  return v;
}

// The box shows the store, never a half-typed keystroke: a clamp lands on the save, not on an input event.
function paintConThoughtMeasureSetting() {
  const input = $("con-thought-measure");
  if (!input || document.activeElement === input) return;
  const stored = String(conThoughtMeasureStored());
  if (String(input.value) !== stored) input.value = stored;
}

// A save REPAINTS from the number the route answers with rather than from what was typed, so the box and the drawn
// column cannot disagree after a refusal.
async function saveConThoughtMeasure(value) {
  const raw = String(value ?? "").trim();
  const ch = raw === "" ? CON_THOUGHT_MEASURE_DEFAULT : Number(raw);
  if (!Number.isInteger(ch) || ch < CON_THOUGHT_MEASURE_MIN || ch > CON_THOUGHT_MEASURE_MAX) {
    showBanner(`thought width: ${JSON.stringify(raw)} is not a whole number of ch from ${CON_THOUGHT_MEASURE_MIN} to ${CON_THOUGHT_MEASURE_MAX}`);
    applyConThoughtMeasure();
    paintConThoughtMeasureSetting();
    return;
  }
  try {
    const r = await apiFetch(
      "/api/settings/con-thought-measure",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ch }),
      },
      { timeoutMs: 10000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings.conThoughtMeasure = Number.isFinite(Number(d.ch)) ? Number(d.ch) : ch;
    applyConThoughtMeasure(state.settings.conThoughtMeasure);
    paintConThoughtMeasureSetting();
    showBanner(
      state.settings.conThoughtMeasure === CON_THOUGHT_MEASURE_DEFAULT
        ? "thought width: default - the reasoning block is its usual 68 characters"
        : `thought width: ${state.settings.conThoughtMeasure}ch, the reasoning block only`,
    );
  } catch (err) {
    applyConThoughtMeasure();
    paintConThoughtMeasureSetting();
    showBanner(`thought width: ${String((err && err.message) || err)}`);
  }
}

// Back to the default THROUGH THE ROUTE, so the store says default rather than the page only looking as if it does.
function resetConThoughtMeasure() {
  return saveConThoughtMeasure(CON_THOUGHT_MEASURE_DEFAULT);
}

$("con-thought-measure")?.addEventListener("input", (e) => applyConThoughtMeasure(e.target.value));
$("con-thought-measure")?.addEventListener("change", (e) => void saveConThoughtMeasure(e.target.value));
// The same "use defaults" press puts the width back too: it stands in the same group, under both reasoning rows.
$("cmd-look-reset")?.addEventListener("click", () => void resetConThoughtMeasure());
